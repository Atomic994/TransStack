import {
  estimateTtsDurationMs, looksLikeAudio, normalizeTtsEndpoint, ttsFormatFromMime, ttsMime, ttsMaxAudioBytes,
  unsupportedTtsFields, wavSampleRate, type TtsCapabilities, type TtsProviderId, type TtsResponseFormat,
  type TtsSpeechRequest,
} from "../../shared/tts.ts";
import { Fault, type Runtime } from "./common.ts";

export interface TtsServiceRow {
  id: string;
  revision: string;
  name: string;
  provider: TtsProviderId;
  endpoint: string;
  model: string;
  voice: string;
  models: string;
  voices: string;
  languages: string;
  capabilities: string;
  secret: string | null;
  enabled: number;
  tested_at: number | null;
}

export interface UpstreamTtsResult {
  bytes: Uint8Array<ArrayBuffer>;
  format: TtsResponseFormat;
  mimeType: string;
  durationMs: number | null;
  sampleRate: number | null;
}

function parseCapabilities(row: TtsServiceRow): TtsCapabilities {
  try {
    return JSON.parse(row.capabilities) as TtsCapabilities;
  } catch {
    throw new Fault(503, "tts_not_configured");
  }
}

function validateTtsUrl(rt: Runtime, url: URL) {
  (rt.validateSpeechUpstream ?? rt.validateUpstream)(url);
}

function statusFault(status: number) {
  if (status === 401 || status === 403) return new Fault(502, "tts_upstream_auth_failed");
  if (status === 404) return new Fault(502, "tts_upstream_not_found");
  if (status === 429) return new Fault(429, "tts_upstream_rate_limited");
  if (status === 413) return new Fault(413, "tts_upstream_response_too_large");
  if (status === 408 || status === 504) return new Fault(503, "tts_upstream_timeout");
  if (status >= 500) return new Fault(502, "tts_upstream_unreachable");
  return new Fault(502, "tts_unsupported");
}

async function readLimited(response: Response, signal: AbortSignal, limit = ttsMaxAudioBytes) {
  const length = Number(response.headers.get("Content-Length") ?? 0);
  if (Number.isFinite(length) && length > limit) {
    void response.body?.cancel().catch(() => {});
    throw new Fault(413, "tts_upstream_response_too_large");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Fault(502, "tts_upstream_invalid_audio");
  const chunks: Uint8Array[] = [];
  let size = 0;
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  try {
    for (;;) {
      signal.throwIfAborted();
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        throw new Fault(413, "tts_upstream_response_too_large");
      }
      chunks.push(part.value);
    }
  } finally {
    signal.removeEventListener("abort", abort);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(new ArrayBuffer(size));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function decodeBase64Audio(value: string) {
  const normalized = value.replace(/\s+/g, "");
  if (!normalized) throw new Fault(502, "tts_upstream_invalid_audio");
  if (normalized.length > Math.ceil(ttsMaxAudioBytes * 4 / 3) + 4) {
    throw new Fault(413, "tts_upstream_response_too_large");
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) throw new Fault(502, "tts_upstream_invalid_audio");
  try {
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    if (bytes.byteLength > ttsMaxAudioBytes) throw new Fault(413, "tts_upstream_response_too_large");
    return bytes;
  } catch (error) {
    if (error instanceof Fault) throw error;
    throw new Fault(502, "tts_upstream_invalid_audio");
  }
}

function decodeSseAudio(raw: string, requestedFormat: TtsResponseFormat) {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (const frame of raw.replace(/\r\n?/g, "\n").split(/\n\n+/)) {
    const data = frame.split("\n").filter(line => line.startsWith("data:"))
      .map(line => line.slice(5).trimStart()).join("\n").trim();
    if (!data || data === "[DONE]") continue;
    let payload: unknown;
    try { payload = JSON.parse(data); } catch { payload = data; }
    const object = payload && typeof payload === "object" && !Array.isArray(payload)
      ? payload as Record<string, unknown> : null;
    if (object?.error) throw new Fault(502, "tts_upstream_invalid_audio");
    const nested = object?.data && typeof object.data === "object" && !Array.isArray(object.data)
      ? object.data as Record<string, unknown> : null;
    const encoded = typeof payload === "string" ? payload
      : typeof object?.audio === "string" ? object.audio
        : typeof object?.audio_base64 === "string" ? object.audio_base64
          : typeof object?.delta === "string" ? object.delta
            : typeof object?.chunk === "string" ? object.chunk
              : typeof nested?.audio === "string" ? nested.audio
                : typeof nested?.audio_base64 === "string" ? nested.audio_base64 : "";
    if (!encoded) throw new Fault(502, "tts_upstream_invalid_audio");
    const bytes = decodeBase64Audio(encoded);
    total += bytes.byteLength;
    if (total > ttsMaxAudioBytes) throw new Fault(413, "tts_upstream_response_too_large");
    chunks.push(bytes);
  }
  if (!chunks.length) throw new Fault(502, "tts_upstream_invalid_audio");
  const bytes = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  if (!looksLikeAudio(bytes, requestedFormat)) throw new Fault(502, "tts_upstream_invalid_audio");
  return { bytes, format: requestedFormat, mimeType: ttsMime(requestedFormat) };
}

async function parseAudioResponse(response: Response, signal: AbortSignal, requestedFormat: TtsResponseFormat) {
  const contentType = response.headers.get("Content-Type") ?? "";
  const lower = contentType.toLowerCase();
  const encodedLimit = Math.ceil(ttsMaxAudioBytes * 4 / 3) + 1024 * 1024;
  if (lower.includes("text/event-stream")) {
    const raw = new TextDecoder().decode(await readLimited(response, signal, encodedLimit));
    return decodeSseAudio(raw, requestedFormat);
  }
  if (lower.includes("application/json") || lower.includes("text/")) {
    const text = new TextDecoder().decode(await readLimited(response, signal, encodedLimit));
    let payload: { audio?: unknown; audio_base64?: unknown; error?: unknown };
    try { payload = JSON.parse(text); } catch { throw new Fault(502, "tts_upstream_invalid_audio"); }
    if (payload.error) throw new Fault(502, "tts_upstream_invalid_audio");
    const encoded = typeof payload.audio === "string" ? payload.audio
      : typeof payload.audio_base64 === "string" ? payload.audio_base64 : "";
    if (!encoded) throw new Fault(502, "tts_upstream_invalid_audio");
    const bytes = decodeBase64Audio(encoded);
    if (!looksLikeAudio(bytes, requestedFormat)) throw new Fault(502, "tts_upstream_invalid_audio");
    return { bytes, format: requestedFormat, mimeType: ttsMime(requestedFormat) };
  }
  const format = ttsFormatFromMime(contentType) ?? requestedFormat;
  const bytes = await readLimited(response, signal);
  if (!looksLikeAudio(bytes, format)) throw new Fault(502, "tts_upstream_invalid_audio");
  return { bytes, format, mimeType: ttsMime(format) };
}

function openAiPayload(row: TtsServiceRow, request: TtsSpeechRequest) {
  const capabilities = parseCapabilities(row);
  const unsupported = unsupportedTtsFields(request, capabilities);
  if (unsupported.length) throw new Fault(400, `tts_unsupported:${unsupported.join(",")}`);
  const format = request.responseFormat ?? "wav";
  if (!capabilities.formats.includes(format)) throw new Fault(400, "tts_unsupported:response_format");
  const voice = capabilities.voices ? request.voice || row.voice : "";
  const payload: Record<string, unknown> = {
    model: request.model || row.model,
    input: request.input,
    response_format: format,
    speed: request.speed ?? 1,
  };
  if (voice) payload.voice = voice;
  if (request.language) payload.language = request.language;
  if (request.instructions) payload.instructions = request.instructions;
  if (request.stream) {
    if (row.provider === "openai") payload.stream_format = "sse";
    else payload.stream = true;
  }
  if (request.refAudio) payload.ref_audio = request.refAudio;
  if (request.refText) payload.ref_text = request.refText;
  return payload;
}

async function callOpenAiCompatible(
  rt: Runtime, row: TtsServiceRow, key: string | null, request: TtsSpeechRequest, signal: AbortSignal,
) {
  const url = new URL(normalizeTtsEndpoint(row.endpoint, row.provider));
  validateTtsUrl(rt, url);
  const headers = new Headers({ "Content-Type": "application/json", Accept: "audio/*, application/json" });
  if (key) headers.set("Authorization", `Bearer ${key}`);
  const response = await rt.upstream(url, {
    method: "POST", headers, body: JSON.stringify(openAiPayload(row, request)), signal, redirect: "manual",
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw statusFault(response.status);
  }
  const audio = await parseAudioResponse(response, signal, request.responseFormat ?? "wav");
  return {
    ...audio,
    durationMs: estimateTtsDurationMs(audio.bytes, audio.format),
    sampleRate: wavSampleRate(audio.bytes),
  };
}

async function callElevenLabs(
  rt: Runtime, row: TtsServiceRow, key: string | null, request: TtsSpeechRequest, signal: AbortSignal,
) {
  if (!key) throw new Fault(503, "tts_not_configured");
  const capabilities = parseCapabilities(row);
  const unsupported = unsupportedTtsFields(request, capabilities);
  if (unsupported.length) throw new Fault(400, `tts_unsupported:${unsupported.join(",")}`);
  const nativeUnsupported = [
    request.instructions ? "instructions" : "",
    request.refAudio ? "ref_audio" : "",
    request.refText ? "ref_text" : "",
    request.stream ? "stream" : "",
  ].filter(Boolean);
  if (nativeUnsupported.length) throw new Fault(400, `tts_unsupported:${nativeUnsupported.join(",")}`);
  const format = request.responseFormat ?? "mp3";
  if (format !== "mp3") throw new Fault(400, "tts_unsupported:response_format");
  const base = new URL(row.endpoint || "https://api.elevenlabs.io");
  const voice = capabilities.voices ? request.voice || row.voice : "";
  if (!voice) throw new Fault(404, "tts_voice_not_found");
  const url = new URL(`/v1/text-to-speech/${encodeURIComponent(voice)}`, base);
  url.searchParams.set("output_format", "mp3_44100_128");
  validateTtsUrl(rt, url);
  const body: Record<string, unknown> = {
    text: request.input,
    model_id: request.model || row.model,
    voice_settings: { speed: Math.max(0.7, Math.min(1.2, request.speed ?? 1)) },
  };
  if (request.language) body.language_code = request.language;
  const response = await rt.upstream(url, {
    method: "POST", redirect: "manual", signal,
    headers: { "Content-Type": "application/json", Accept: "audio/mpeg", "xi-api-key": key },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw statusFault(response.status);
  }
  const bytes = await readLimited(response, signal);
  if (!looksLikeAudio(bytes, "mp3")) throw new Fault(502, "tts_upstream_invalid_audio");
  return { bytes, format: "mp3" as const, mimeType: "audio/mpeg", durationMs: null, sampleRate: null };
}

async function callCartesia(
  rt: Runtime, row: TtsServiceRow, key: string | null, request: TtsSpeechRequest, signal: AbortSignal,
) {
  if (!key) throw new Fault(503, "tts_not_configured");
  const capabilities = parseCapabilities(row);
  const unsupported = unsupportedTtsFields(request, capabilities);
  if (unsupported.length) throw new Fault(400, `tts_unsupported:${unsupported.join(",")}`);
  const nativeUnsupported = [
    request.instructions ? "instructions" : "",
    request.refAudio ? "ref_audio" : "",
    request.refText ? "ref_text" : "",
    request.stream ? "stream" : "",
  ].filter(Boolean);
  if (nativeUnsupported.length) throw new Fault(400, `tts_unsupported:${nativeUnsupported.join(",")}`);
  const format = request.responseFormat ?? "mp3";
  if (format !== "mp3") throw new Fault(400, "tts_unsupported:response_format");
  const base = new URL(row.endpoint || "https://api.cartesia.ai");
  const url = new URL("/tts/bytes", base);
  const voice = capabilities.voices ? request.voice || row.voice : "";
  if (!voice) throw new Fault(404, "tts_voice_not_found");
  validateTtsUrl(rt, url);
  const response = await rt.upstream(url, {
    method: "POST", redirect: "manual", signal,
    headers: {
      "Content-Type": "application/json", Accept: "audio/mpeg",
      "X-API-Key": key, "Cartesia-Version": "2025-04-16",
    },
    body: JSON.stringify({
      model_id: request.model || row.model,
      transcript: request.input,
      voice: { mode: "id", id: voice },
      ...(capabilities.languages ? { language: request.language || "en" } : {}),
      output_format: { container: "mp3", sample_rate: 44100, bit_rate: 128000 },
      generation_config: { speed: request.speed ?? 1 },
    }),
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw statusFault(response.status);
  }
  const bytes = await readLimited(response, signal);
  if (!looksLikeAudio(bytes, "mp3")) throw new Fault(502, "tts_upstream_invalid_audio");
  return { bytes, format: "mp3" as const, mimeType: "audio/mpeg", durationMs: null, sampleRate: null };
}

export async function synthesizeTtsUpstream(
  rt: Runtime, row: TtsServiceRow, key: string | null, request: TtsSpeechRequest, signal: AbortSignal,
): Promise<UpstreamTtsResult> {
  try {
    if (row.provider === "elevenlabs") return await callElevenLabs(rt, row, key, request, signal);
    if (row.provider === "cartesia") return await callCartesia(rt, row, key, request, signal);
    return await callOpenAiCompatible(rt, row, key, request, signal);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Fault) throw error;
    if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
      throw new Fault(503, "tts_upstream_timeout");
    }
    throw new Fault(502, "tts_upstream_unreachable");
  }
}
