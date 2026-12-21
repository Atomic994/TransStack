import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Mic } from "lucide-react";
import { localEdition } from "@/deployment";
import { label as l } from "@/i18n/ui";
import { api, ApiError, humanError } from "@/lib/api";
import { speechLanguage, speechMaxBytes, speechMaxSeconds, speechMime, speechPresets,
  type SpeechOptions, type SpeechProfile, type SpeechResult } from "../../../../shared/speech";
import { clipBlob, pcmWave, recorderOptions } from "../services/voiceRecording";

export type VoiceDraft = { revision: number; text: string; caret: number; source: string };
type Phase = "idle" | "loading" | "disclosure" | "permission" | "recording" | "finishing" | "pending" | "sending" | "preview";
type Meter = { context: AudioContext; analyser?: AnalyserNode; checks: number; audible: boolean };
type Attempt = {
  controller: AbortController;
  draft: VoiceDraft;
  service: SpeechProfile;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  chunks: Blob[];
  bytes: number;
  started: number;
  interval?: number;
  limit?: number;
  finalization?: number;
  submitted?: boolean;
  clip?: Blob;
  meter?: Meter;
};
const serviceKey = (service: SpeechProfile) => service.id + ":" + service.revision;

function release(recording: Attempt) {
  window.clearInterval(recording.interval);
  window.clearTimeout(recording.limit);
  window.clearTimeout(recording.finalization);
  if (recording.recorder) {
    recording.recorder.onstop = null;
    recording.recorder.ondataavailable = null;
    recording.recorder.onerror = null;
    recording.recorder.onpause = null;
    if (recording.recorder.state !== "inactive") {
      try { recording.recorder.stop(); } catch { /* Tracks will be stopped below. */ }
    }
    recording.recorder = undefined;
  }
  recording.stream?.getTracks().forEach(track => { track.onended = null; track.stop(); });
  recording.stream = undefined;
  if (recording.meter && recording.meter.context.state !== "closed") void recording.meter.context.close().catch(() => {});
  recording.meter = undefined;
  recording.chunks = [];
}

function microphoneError(error: unknown) {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "speech_permission_denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "speech_no_microphone";
  if (name === "NotReadableError") return "speech_microphone_busy";
  return "speech_interrupted";
}

export default function VoiceInput(props: {
  sourceLanguage: string;
  children: ReactNode;
  readDraft: () => VoiceDraft;
  onBusy: (busy: boolean) => void;
  onInsert: (text: string, caret: number) => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [service, setService] = useState<SpeechProfile>();
  const [services, setServices] = useState<SpeechProfile[]>([]);
  const [remember, setRemember] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [notice, setNotice] = useState("");
  const [preview, setPreview] = useState("");
  const [inserted, setInserted] = useState(false);
  const current = useRef<Attempt>(null);
  const lookup = useRef<AbortController>(null);
  const consent = useRef<string>(null);
  const callbacks = useRef(props);
  const panel = useRef<HTMLDivElement>(null);
  const mic = useRef<HTMLButtonElement>(null);
  const heading = useId();
  useLayoutEffect(() => { callbacks.current = props; }, [props]);

  useEffect(() => {
    function abort() {
      lookup.current?.abort();
      lookup.current = null;
      const recording = current.current;
      if (recording) {
        current.current = null;
        recording.controller.abort();
        release(recording);
        recording.clip = undefined;
      }
    }
    function interrupt() {
      if (!current.current && !lookup.current) return;
      abort();
      callbacks.current.onBusy(false);
      setPhase("idle");
      setPreview("");
      setNotice(humanError(new ApiError(400, "speech_interrupted")));
    }
    function visibility() {
      if (document.visibilityState === "hidden") interrupt();
    }
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", interrupt);
    window.addEventListener("translator-session-ended", interrupt);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", interrupt);
      window.removeEventListener("translator-session-ended", interrupt);
      abort();
    };
  }, []);

  useEffect(() => {
    if (phase === "disclosure" || phase === "recording" || phase === "pending" || phase === "sending" || phase === "preview") {
      panel.current?.focus({ preventScroll: true });
    }
  }, [phase]);

  function finish(message = "", focus = false) {
    lookup.current?.abort();
    lookup.current = null;
    const recording = current.current;
    if (recording) {
      current.current = null;
      recording.controller.abort();
      release(recording);
      recording.clip = undefined;
    }
    callbacks.current.onBusy(false);
    setPhase("idle");
    setPreview("");
    setNotice(message);
    if (focus) window.requestAnimationFrame(() => mic.current?.focus({ preventScroll: true }));
  }

  function fail(error: unknown) {
    if (error instanceof ApiError && ["speech_changed", "speech_not_configured"].includes(error.code)) {
      consent.current = null;
      setService(undefined);
    }
    finish(humanError(error), true);
  }

  async function send(recording: Attempt) {
    const clip = recording.clip;
    if (!clip || current.current !== recording || recording.submitted) return;
    recording.submitted = true;
    recording.clip = undefined;
    const { signal } = recording.controller;
    setPhase("sending");
    try {
      const { services: available } = await api<SpeechOptions>("/speech/options", { signal });
      const active = available.find(item => item.id === recording.service.id);
      if (!active || active.revision !== recording.service.revision) throw new ApiError(409, "speech_changed");
      const mime = speechMime(clip.type);
      const body = mime && active.formats.includes(mime) ? clip : await pcmWave(clip, signal);
      signal.throwIfAborted();
      const result = await api<SpeechResult>("/speech/transcribe", { method: "POST", body, signal, headers: {
        "X-Speech-Service-Id": active.id, "X-Speech-Revision": active.revision, "X-Speech-Language": recording.draft.source,
      } });
      if (current.current !== recording || document.visibilityState === "hidden") return;
      if (typeof result.text !== "string" || !result.text.trim()) throw new ApiError(400, "speech_empty");
      const latest = callbacks.current.readDraft();
      if (latest.revision !== recording.draft.revision) {
        setPreview(result.text);
        setPhase("preview");
      } else {
        const { text, caret } = recording.draft;
        const head = text.slice(0, caret);
        const tail = text.slice(caret);
        const before = /[\p{L}\p{N}]$/u.test(head) && /^[A-Za-z0-9]/.test(result.text) ? " " : "";
        const after = /[A-Za-z0-9]$/.test(result.text) && /^[\p{L}\p{N}]/u.test(tail) ? " " : "";
        const insertion = head + before + result.text;
        apply(insertion + after + tail, insertion.length);
      }
    } catch (error) {
      if (current.current === recording) fail(error);
    }
  }

  function apply(text: string, caret: number) {
    callbacks.current.onInsert(text, caret);
    setInserted(true);
    finish(l("已填入原文。检查或编辑后点击「翻译」。", "Added to the source. Review or edit it, then choose Translate."));
  }

  function stopCapture(recording: Attempt, submit: boolean) {
    if (current.current !== recording || recording.recorder?.state !== "recording") return;
    window.clearInterval(recording.interval);
    window.clearTimeout(recording.limit);
    recording.finalization = window.setTimeout(() => {
      if (current.current === recording) fail(new ApiError(400, "speech_interrupted"));
    }, 2500);
    const recorder = recording.recorder;
    recorder.onstop = () => {
      if (current.current !== recording) return;
      try {
        const meter = recording.meter;
        if (performance.now() - recording.started < 150 || (meter && meter.checks >= 3 && !meter.audible)) {
          throw new ApiError(400, "speech_empty");
        }
        recording.clip = clipBlob(recording.chunks, recorder.mimeType);
        release(recording);
        if (submit) void send(recording);
        else setPhase("pending");
      } catch (error) {
        fail(error);
      }
    };
    setPhase("finishing");
    try { recorder.stop(); } catch { fail(new ApiError(400, "speech_interrupted")); }
  }

  function start(selected: SpeechProfile) {
    const draft = callbacks.current.readDraft();
    const language = speechLanguage(draft.source);
    if (!selected.auto && !selected.languages?.includes(language)) {
      fail(new ApiError(400, "speech_language_required"));
      return;
    }
    if (selected.formats.every(mime => mime === "audio/wav") && typeof OfflineAudioContext === "undefined") {
      fail(new ApiError(400, "speech_format"));
      return;
    }
    if (remember) consent.current = serviceKey(selected);
    setNotice("");
    setInserted(false);
    const recording: Attempt = { controller: new AbortController(), draft, service: selected, chunks: [], bytes: 0, started: 0 };
    current.current = recording;
    callbacks.current.onBusy(true);
    setPhase("permission");
    try {
      const context = new AudioContext();
      recording.meter = { context, checks: 0, audible: false };
      void context.resume().catch(() => {});
    } catch { /* A meter is optional. The server still validates the audio. */ }

    void navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
      if (current.current !== recording || document.visibilityState === "hidden") {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      recording.stream = stream;
      const interrupted = () => {
        if (current.current === recording) fail(new ApiError(400, "speech_interrupted"));
      };
      stream.getAudioTracks().forEach(track => { track.onended = interrupted; });
      try {
        const recorder = recording.recorder = new MediaRecorder(stream, recorderOptions());
        const meter = recording.meter;
        try {
          if (meter) {
            meter.analyser = meter.context.createAnalyser();
            meter.context.createMediaStreamSource(stream).connect(meter.analyser);
          }
        } catch { /* The recording can proceed without measurement. */ }
        recorder.onerror = interrupted;
        recorder.onpause = interrupted;
        recorder.onstop = interrupted;
        recorder.ondataavailable = event => {
          if (current.current !== recording || !event.data.size) return;
          recording.bytes += event.data.size;
          if (recording.bytes > speechMaxBytes) fail(new ApiError(413, "speech_too_large"));
          else recording.chunks.push(event.data);
        };
        recorder.start(250);
        recording.started = performance.now();
        const sample = meter?.analyser ? new Float32Array(meter.analyser.fftSize) : undefined;
        const tick = () => {
          setElapsed(Math.floor((performance.now() - recording.started) / 1000));
          if (sample && meter?.analyser && meter.context.state === "running" && !meter.audible) {
            meter.analyser.getFloatTimeDomainData(sample);
            meter.checks += 1;
            meter.audible = sample.some(value => Math.abs(value) >= 0.00015);
          }
        };
        recording.interval = window.setInterval(tick, 100);
        // The server's 30 s limit includes codec padding.
        recording.limit = window.setTimeout(() => stopCapture(recording, false), speechMaxSeconds * 1000 - 250);
        setElapsed(0);
        setPhase("recording");
      } catch (error) {
        fail(new ApiError(400, error instanceof DOMException && error.name === "NotSupportedError" ? "speech_format" : "speech_interrupted"));
      }
    }).catch(error => {
      if (current.current === recording) fail(new ApiError(400, microphoneError(error)));
    });
  }

  async function open() {
    setNotice("");
    if (localEdition) { setNotice(humanError(new ApiError(404, "speech_local"))); return; }
    if (!window.isSecureContext && location.protocol !== "https:") {
      setNotice(humanError(new ApiError(400, "speech_https")));
      return;
    }
    if (window.top !== window.self || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setNotice(humanError(new ApiError(400, "speech_unsupported")));
      return;
    }
    lookup.current?.abort();
    const controller = new AbortController();
    lookup.current = controller;
    setPhase("loading");
    try {
      const { defaultServiceId, services: available } = await api<SpeechOptions>("/speech/options", { signal: controller.signal });
      if (lookup.current !== controller) return;
      if (!available.length) throw new ApiError(404, "speech_not_configured");
      const preferred = available.find(item => item.id === service?.id)
        ?? available.find(item => item.id === defaultServiceId) ?? available[0];
      setServices(available);
      setService(preferred);
      if (available.length === 1 && remember && consent.current === serviceKey(preferred)) {
        start(preferred);
        return;
      }
      consent.current = null;
      setRemember(false);
      setPhase("disclosure");
    } catch (error) {
      if (lookup.current === controller) fail(error instanceof ApiError && error.status === 404 ? new ApiError(404, "speech_not_configured") : error);
    } finally {
      if (lookup.current === controller) lookup.current = null;
    }
  }

  function selectService(id: string) {
    if (phase !== "disclosure") return;
    const next = services.find(item => item.id === id);
    if (!next) return;
    setService(next);
    setRemember(false);
    consent.current = null;
  }

  const phaseLabel = {
    idle: "", loading: l("正在查找语音服务…", "Checking speech service…"),
    disclosure: l("确认语音识别服务", "Confirm speech service"),
    permission: l("正在请求麦克风权限…", "Requesting microphone access…"),
    recording: l("录音中", "Recording"),
    finishing: l("正在停止录音…", "Stopping recording…"),
    pending: l("已停止录音，等待你确认发送。", "Recording stopped. Confirm to send it."),
    sending: l("正在处理录音，可取消等待。", "Processing recording. You can cancel waiting."),
    preview: l("原文或语言已更改，选择如何使用识别结果。", "The draft or language changed. Choose how to insert the transcript."),
  }[phase];
  const expanded = phase !== "idle";
  return <div className="voice-input" onKeyDown={event => {
    if (event.key === "Escape" && expanded) {
      event.preventDefault();
      event.stopPropagation();
      finish("", true);
    }
  }}>
    <div className="text-tools"><button ref={mic} type="button" className="quiet voice-mic" aria-label={l("语音输入", "Voice input")}
      aria-expanded={expanded} aria-controls={heading} onClick={() => {
        if (!expanded) void open();
        else panel.current?.focus();
      }}><Mic size={19} aria-hidden="true" /></button>
      {props.children}
    </div>
    <div id={heading} ref={panel} className="voice-panel" tabIndex={-1} hidden={!expanded}>
      <p role="status">{phaseLabel}</p>
      {phase === "disclosure" && service && <>
        {services.length > 1 ? <label>{l("语音识别服务", "Speech recognition service")}
          <select value={service.id} onChange={event => selectService(event.target.value)}>
            {services.map(item => <option key={item.id} value={item.id}>{item.name} · {item.model}</option>)}
          </select></label> : <p><strong>{service.name}</strong> · {service.model} · <bdi>{service.origin}</bdi></p>}
        {services.length > 1 && <p><bdi>{service.origin}</bdi></p>}
        <p>{service.destination === "self_hosted" ? l("自建服务", "Self-hosted service")
          : service.destination === "gateway" ? l("转发网关", "Gateway") : l("云端服务", "Cloud service")}
          {" · "}{service.processor || (service.destination === "gateway" ? l("最终处理方未知", "Final processor unknown") : speechPresets[service.provider].name)}</p>
        <p>{l("只有停止录音并确认识别后才会发送音频。你可以先编辑识别文字。", "Audio is sent only when you stop and confirm transcription. You can edit the transcript before translating.")}</p>
        {service.destination !== "self_hosted" && <p>{l("录音可能由服务商按其政策保留。", "The provider may retain recordings under its policy.")}</p>}
        {props.sourceLanguage === "yue" && <p>{service.cantoneseHint
          ? l("此路线可发送粤语提示，识别效果请核对。", "This route can send a Cantonese hint. Check the transcript.")
          : l("此路线未配置粤语提示，请核对并手动修改识别文字。", "This route has no Cantonese hint. Check and edit the transcript as needed.")}</p>}
        {services.length === 1 && <label><input type="checkbox" checked={remember}
          onChange={event => setRemember(event.target.checked)} />
          {l("本页记住此服务", "Remember this service on this page")}</label>}
      </>}
      {phase === "recording" && <div className="voice-time" aria-hidden="true"><span />{elapsed}s / {speechMaxSeconds}s</div>}
      {phase === "preview" && <p dir="auto" className="voice-preview">{preview}</p>}
      <div className="voice-actions">
        {phase === "disclosure" && service && <button className="primary" type="button" onClick={() => start(service)}>{l("开始录音", "Start recording")}</button>}
        {phase === "recording" && <button className="primary" type="button" onClick={() => { if (current.current) stopCapture(current.current, true); }}>
          {l("停止并识别", "Stop and transcribe")}</button>}
        {phase === "pending" && <button className="primary" type="button" onClick={() => { if (current.current) void send(current.current); }}>
          {l("提交识别", "Send for transcription")}</button>}
        {phase === "preview" && <>
          <button type="button" onClick={() => {
            const { text } = callbacks.current.readDraft();
            const next = text ? text + "\n" + preview : preview;
            apply(next, next.length);
          }}>{l("追加到原文", "Append to source")}</button>
          <button type="button" onClick={() => apply(preview, preview.length)}>{l("替换原文", "Replace source")}</button>
        </>}
        {expanded && <button type="button" onClick={() => finish(phase === "sending"
          ? l("已停止等待，服务商可能已收到录音。", "Stopped waiting. The provider may already have received the recording.") : "", true)}>
          {l("取消", "Cancel")}</button>}
      </div>
    </div>
    {notice && <p className="voice-notice" role="status">{notice} {!inserted && !localEdition &&
      l("你仍可打字或使用系统键盘听写。", "You can still type or use your keyboard’s dictation.")}</p>}
  </div>;
}
