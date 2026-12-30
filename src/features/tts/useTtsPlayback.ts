import { useCallback, useEffect, useRef, useState } from "react";
import { localEdition } from "@/deployment";
import { ApiError, responseError } from "@/lib/api";
import { splitTtsSegments } from "../../../shared/tts";
import type { Preferences } from "../../../shared/contracts";
import {
  clearWebTtsCache, getWebTtsAudio, putWebTtsAudio, webTtsCacheKey,
} from "./webTtsCache";
import { getWebTtsProvider, synthesizeWebTts } from "./webTtsProvider";

export type TtsPlaybackStatus = "idle" | "loading" | "playing" | "paused" | "completed" | "error";

type PlaybackSession = {
  token: number;
  controller: AbortController;
  audio?: HTMLAudioElement;
  objectUrl?: string;
  browser: boolean;
};

function browserVoice(voices: SpeechSynthesisVoice[], locale: string, preferred: string) {
  const exact = locale.toLowerCase();
  const base = exact.split("-")[0];
  return voices.find(voice => voice.voiceURI === preferred && voice.lang.toLowerCase().split("-")[0] === base)
    ?? voices.find(voice => voice.lang.toLowerCase() === exact)
    ?? voices.find(voice => voice.lang.toLowerCase().split("-")[0] === base);
}

function browserAvailable() {
  return typeof window !== "undefined" && "speechSynthesis" in window &&
    typeof window.SpeechSynthesisUtterance === "function";
}

function cancelledError() {
  return new DOMException("Cancelled", "AbortError");
}

function cacheScope(kind: "connected" | "standalone", userId: string) {
  return `${kind}:${window.location.origin}:${userId}`;
}

export function useTtsPlayback({
  preferences, userId, voices,
}: {
  preferences: Preferences;
  userId: string;
  voices: SpeechSynthesisVoice[];
}) {
  const [status, setStatus] = useState<TtsPlaybackStatus>("idle");
  const [error, setError] = useState("");
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [segmentCount, setSegmentCount] = useState(0);
  const session = useRef<PlaybackSession | null>(null);
  const token = useRef(0);
  const last = useRef<{ text: string; locale: string } | null>(null);
  const mounted = useRef(true);
  const preferencesRef = useRef(preferences);
  useEffect(() => {
    preferencesRef.current = preferences;
  }, [preferences]);

  const stop = useCallback(() => {
    token.current++;
    const active = session.current;
    session.current = null;
    active?.controller.abort();
    if (active?.audio) active.audio.pause();
    if (active?.objectUrl) URL.revokeObjectURL(active.objectUrl);
    if (browserAvailable()) window.speechSynthesis.cancel();
    if (mounted.current) {
      setStatus("idle");
      setCurrentIndex(-1);
      setSegmentCount(0);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stop();
    };
  }, [stop]);

  const browserPlay = useCallback(async (text: string, locale: string, active: PlaybackSession) => {
    if (!browserAvailable()) throw new ApiError(400, "tts_unsupported");
    const speech = window.speechSynthesis;
    const utterance = new SpeechSynthesisUtterance(text);
    const preferred = browserVoice(voices, locale, preferencesRef.current.speechVoice);
    if (preferred) utterance.voice = preferred;
    utterance.lang = preferred?.lang ?? locale;
    utterance.rate = preferencesRef.current.speechRate;
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => active.controller.signal.removeEventListener("abort", abort);
      const abort = () => {
        cleanup();
        speech.cancel();
        reject(cancelledError());
      };
      if (active.controller.signal.aborted) return abort();
      active.controller.signal.addEventListener("abort", abort, { once: true });
      utterance.onend = () => { cleanup(); resolve(); };
      utterance.onerror = event => {
        cleanup();
        if (active.controller.signal.aborted || ["interrupted", "canceled"].includes(event.error)) reject(cancelledError());
        else reject(new ApiError(400, "tts_unsupported"));
      };
      speech.speak(utterance);
    });
  }, [voices]);

  const playBlob = useCallback(async (blob: Blob, active: PlaybackSession) => {
    if (active.controller.signal.aborted) throw cancelledError();
    const objectUrl = URL.createObjectURL(blob);
    const audio = new Audio(objectUrl);
    active.audio = audio;
    active.objectUrl = objectUrl;
    try {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => active.controller.signal.removeEventListener("abort", abort);
        const abort = () => {
          cleanup();
          audio.pause();
          reject(cancelledError());
        };
        if (active.controller.signal.aborted) return abort();
        active.controller.signal.addEventListener("abort", abort, { once: true });
        audio.onended = () => { cleanup(); resolve(); };
        audio.onerror = () => { cleanup(); reject(new ApiError(502, "tts_upstream_invalid_audio")); };
        void audio.play().catch(failure => {
          cleanup();
          reject(failure instanceof DOMException && failure.name === "NotAllowedError"
            ? new ApiError(403, "tts_playback_blocked") : failure);
        });
      });
    } finally {
      if (active.audio === audio) active.audio = undefined;
      if (active.objectUrl === objectUrl) active.objectUrl = undefined;
      URL.revokeObjectURL(objectUrl);
    }
  }, []);

  const connectedAudio = useCallback(async (
    text: string, active: PlaybackSession,
  ) => {
    const prefs = preferencesRef.current;
    const format = prefs.ttsFormat;
    const language = prefs.ttsLanguage;
    const scope = cacheScope("connected", userId);
    const provider = `connected:${prefs.ttsServiceId || "default"}`;
    const cacheKey = prefs.ttsCacheEnabled ? await webTtsCacheKey({
      scope, text, language, provider, model: prefs.ttsModel, voice: prefs.ttsVoice,
      speed: prefs.speechRate, format,
    }) : "";
    let blob = cacheKey ? (await getWebTtsAudio(cacheKey, scope))?.blob ?? null : null;
    if (!blob) {
      const response = await fetch("/api/tts/speech", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        signal: active.controller.signal,
        body: JSON.stringify({
          requestId: crypto.randomUUID(), input: text, language: language || undefined,
          model: prefs.ttsModel || undefined, voice: prefs.ttsVoice || undefined,
          responseFormat: format, speed: prefs.speechRate, source: "translation", clientVersion: "web",
        }),
      });
      if (!response.ok) throw await responseError(response);
      const mimeType = response.headers.get("Content-Type")?.split(";", 1)[0] ?? "audio/wav";
      blob = await response.blob();
      if (!blob.size) throw new ApiError(502, "tts_upstream_invalid_audio");
      if (cacheKey) await putWebTtsAudio({
        key: cacheKey, scope, blob, mimeType,
      }, prefs.ttsCacheLimitMb * 1024 * 1024);
    }
    await playBlob(blob, active);
  }, [playBlob, userId]);

  const standaloneAudio = useCallback(async (
    text: string, locale: string, active: PlaybackSession,
  ) => {
    const prefs = preferencesRef.current;
    const record = await getWebTtsProvider(userId);
    if (!record || !record.enabled) throw new ApiError(404, "tts_not_configured");
    if (["cloud", "newapi"].includes(record.kind) && !prefs.ttsAllowCloud) {
      throw new ApiError(403, "tts_provider_disabled");
    }
    const language = record.capabilities.languages
      ? prefs.ttsLanguage || record.language || locale : "";
    const scope = cacheScope("standalone", userId);
    const provider = `standalone:${record.provider}:${record.baseUrl}`;
    const format = record.responseFormat;
    const voice = record.capabilities.voices ? record.voice : "";
    const cacheKey = prefs.ttsCacheEnabled ? await webTtsCacheKey({
      scope, text, language, provider, model: record.modelId, voice,
      speed: prefs.speechRate, format,
    }) : "";
    let blob = cacheKey ? (await getWebTtsAudio(cacheKey, scope))?.blob ?? null : null;
    if (!blob) {
      const result = await synthesizeWebTts(record, {
        input: text, model: record.modelId, ...(voice ? { voice } : {}), responseFormat: format,
        speed: prefs.speechRate, ...(language ? { language } : {}),
      }, { signal: active.controller.signal });
      blob = new Blob([result.bytes], { type: result.mimeType });
      if (cacheKey) await putWebTtsAudio({
        key: cacheKey, scope, blob, mimeType: result.mimeType,
      }, prefs.ttsCacheLimitMb * 1024 * 1024);
    }
    await playBlob(blob, active);
  }, [playBlob, userId]);

  const play = useCallback(async (text: string, locale: string | null) => {
    const value = text.trim();
    const language = locale || navigator.language || "en";
    if (!value) return;
    stop();
    last.current = { text: value, locale: language };
    const currentToken = token.current;
    const active: PlaybackSession = {
      token: currentToken, controller: new AbortController(), browser: false,
    };
    session.current = active;
    const prefs = preferencesRef.current;
    const segments = splitTtsSegments(value, { lowMemory: prefs.ttsEnabled !== false && prefs.ttsProvider !== "browser" && prefs.ttsLowMemory });
    const mode = prefs.ttsEnabled === false || prefs.ttsProvider === "browser" ? "browser" : prefs.ttsProvider;
    const connectedBlocked = mode === "connected" && (!prefs.ttsAllowCloud || localEdition);
    setSegmentCount(segments.length);
    setError("");
    if (connectedBlocked) {
      setError("tts_provider_disabled");
      if (!prefs.ttsFallbackBrowser) {
        setStatus("error");
        return;
      }
    }
    for (let index = 0; index < segments.length; index++) {
      if (session.current !== active || active.controller.signal.aborted) return;
      setCurrentIndex(index);
      setStatus("loading");
      try {
        if (connectedBlocked) {
          active.browser = true;
          setStatus("playing");
          await browserPlay(segments[index], language, active);
        } else if (mode === "connected") {
          await connectedAudio(segments[index], active);
        } else if (mode === "standalone") {
          await standaloneAudio(segments[index], language, active);
        } else {
          active.browser = true;
          setStatus("playing");
          await browserPlay(segments[index], language, active);
        }
      } catch (failure) {
        if (session.current !== active || active.controller.signal.aborted) return;
        if (failure instanceof DOMException && failure.name === "AbortError") return;
        const code = failure instanceof ApiError ? failure.code : "tts_upstream_unreachable";
        const mayFallback = prefs.ttsFallbackBrowser && browserAvailable() &&
          !["tts_cancelled", "tts_quota_exceeded", "device_unauthorized", "extensions_disabled"].includes(code);
        if (mode !== "browser" && !connectedBlocked && mayFallback) {
          active.browser = true;
          setError(code);
          setStatus("playing");
          try {
            await browserPlay(segments[index], language, active);
            continue;
          } catch (fallbackFailure) {
            if (session.current === active) {
              setError(fallbackFailure instanceof ApiError ? fallbackFailure.code : "tts_unsupported");
            }
          }
        } else {
          setError(code);
        }
        if (mounted.current) setStatus("error");
        return;
      }
    }
    if (session.current === active) {
      session.current = null;
      if (active.objectUrl) URL.revokeObjectURL(active.objectUrl);
      if (mounted.current) {
        setStatus("completed");
        setCurrentIndex(-1);
      }
    }
  }, [browserPlay, connectedAudio, standaloneAudio, stop]);

  const pause = useCallback(() => {
    const active = session.current;
    if (!active) return;
    if (active.audio && !active.audio.paused) active.audio.pause();
    if (active.browser && browserAvailable() && window.speechSynthesis.speaking) window.speechSynthesis.pause();
    setStatus("paused");
  }, []);

  const resume = useCallback(() => {
    const active = session.current;
    if (!active) return;
    if (active.audio) void active.audio.play().catch(() => setStatus("error"));
    if (active.browser && browserAvailable()) window.speechSynthesis.resume();
    setStatus("playing");
  }, []);

  const replay = useCallback(() => {
    if (last.current) void play(last.current.text, last.current.locale);
  }, [play]);

  const clearCache = useCallback(() => clearWebTtsCache(), []);

  return {
    status, error, currentIndex, segmentCount,
    speaking: ["loading", "playing", "paused"].includes(status),
    play, stop, pause, resume, replay, clearCache,
  };
}
