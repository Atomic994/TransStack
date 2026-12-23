import {
  estimateTtsDurationMs, looksLikeAudio, normalizeTtsEndpoint, ttsFormatFromMime, ttsMaxAudioBytes,
  ttsMaxInputChars, ttsMime, ttsPresets, ttsProviders, ttsResponseFormats, unsupportedTtsFields,
  wavSampleRate, type TtsCapabilities, type TtsProviderId, type TtsResponseFormat,
} from "../../../shared/tts.ts";

const databaseName = "transstack-tts-provider";
const storeName = "providers";
const maxJsonBytes = 1_048_576;

export type WebTtsKind = "omlx" | "newapi" | "openai_compatible" | "cloud";
export type WebTtsProviderConfig = {
  name: string;
  provider: TtsProviderId;
  kind: WebTtsKind;
  baseUrl: string;
  modelId: string;
  voice: string;
  language: string;
  models: string[];
  voices: string[];
  languages: string[];
  responseFormat: TtsResponseFormat;
  speed: number;
  timeoutMs: number;
  capabilities: TtsCapabilities;
  allowVoiceClone: boolean;
  allowRemoteReferenceAudio: boolean;
  enabled: boolean;
};
export type WebTtsProviderPublic = WebTtsProviderConfig & { hasKey: boolean; updatedAt: number };
export type WebTtsProviderRecord = WebTtsProviderConfig & { apiKey: string; updatedAt: number };
export type WebTtsSpeechRequest = {
  input: string;
  model?: string;
  voice?: string;
  language?: string;
  responseFormat?: TtsResponseFormat;
  speed?: number;
  instructions?: string;
  refAudio?: string;
  refText?: string;
  stream?: boolean;
};
export type WebTtsAudioResult = {
  bytes: Uint8Array<ArrayBuffer>;
  format: TtsResponseFormat;
  mimeType: string;
  durationMs: number | null;
  sampleRate: number | null;
  statusCode: number;
  contentType: string;
  firstByteMs: number;
  totalMs: number;
  model: string;
  voice: string;
};

type EncryptedKey = { iv: number[]; ciphertext: number[] };
type StoredProvider = {
  key: string;
  config: WebTtsProviderConfig;
  encryptedKey?: EncryptedKey;
  wrappingKey?: CryptoKey;
  updatedAt: number;
};

let opening: Promise<IDBDatabase> | undefined;

function open() {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("tts_key_storage_unavailable"));
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(storeName)) database.createObjectStore(storeName, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function scopeKey(userId: string) {
  return `${globalThis.location?.origin ?? "local"}|${userId}`;
}

function unique(values: unknown[]) {
  return [...new Set(values.map(value => String(value ?? "").trim()).filter(Boolean))].slice(0, 200);
}

function coded(code: string, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(code), extra);
}

export function normalizeWebTtsProvider(
  input: Record<string, unknown> = {},
  existing?: WebTtsProviderConfig,
  options: { allowMissingModel?: boolean } = {},
): WebTtsProviderConfig {
  const provider = ttsProviders.includes(input.provider as TtsProviderId)
    ? input.provider as TtsProviderId : existing?.provider ?? "compatible";
  const preset = ttsPresets[provider];
  const rawBaseUrl = String(input.baseUrl ?? existing?.baseUrl ?? preset.endpoint).trim();
  if (!rawBaseUrl) throw coded("tts_not_configured");
  let parsed: URL;
  try { parsed = new URL(rawBaseUrl); } catch { throw coded("tts_not_configured"); }
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw coded("tts_not_configured");
  }
  normalizeTtsEndpoint(rawBaseUrl, provider);
  const baseUrl = parsed.href.replace(/\/+$/, "");
  const kinds: WebTtsKind[] = ["omlx", "newapi", "openai_compatible", "cloud"];
  const kind = kinds.includes(input.kind as WebTtsKind) ? input.kind as WebTtsKind
    : existing?.kind ?? (provider === "compatible" ? "openai_compatible" : "cloud");
  const supplied = input.capabilities && typeof input.capabilities === "object"
    ? input.capabilities as Partial<TtsCapabilities> : existing?.capabilities ?? {};
  const capabilities: TtsCapabilities = { ...preset.capabilities, ...supplied };
  capabilities.formats = [...new Set((Array.isArray(capabilities.formats) ? capabilities.formats : preset.capabilities.formats)
    .filter(format => ttsResponseFormats.includes(format)))];
  if (!capabilities.formats.length) capabilities.formats = [...preset.capabilities.formats];
  capabilities.maxInputChars = Math.max(40, Math.min(ttsMaxInputChars, Number(capabilities.maxInputChars) || 4096));
  capabilities.remoteReferenceAudio = capabilities.remoteReferenceAudio === true;
  const models = unique(Array.isArray(input.models) ? input.models : existing?.models ?? preset.models);
  const voices = capabilities.voices
    ? unique(Array.isArray(input.voices) ? input.voices : existing?.voices ?? preset.voices)
    : [];
  const modelId = String(input.modelId ?? existing?.modelId ?? models[0] ?? preset.models[0] ?? "").trim();
  const voice = capabilities.voices
    ? String(input.voice ?? existing?.voice ?? voices[0] ?? preset.voices[0] ?? "").trim()
    : "";
  if (!modelId && options.allowMissingModel !== true) throw coded("tts_model_not_found");
  if (modelId && !models.includes(modelId)) models.unshift(modelId);
  if (voice && !voices.includes(voice)) voices.unshift(voice);
  const requestedFormat = input.responseFormat as TtsResponseFormat | undefined;
  const responseFormat = requestedFormat && capabilities.formats.includes(requestedFormat)
    ? requestedFormat : existing?.responseFormat && capabilities.formats.includes(existing.responseFormat)
      ? existing.responseFormat : capabilities.formats[0];
  return {
    name: String(input.name ?? existing?.name ?? preset.name).trim().slice(0, 80) || preset.name,
    provider,
    kind,
    baseUrl,
    modelId,
    voice,
    language: String(input.language ?? existing?.language ?? "").trim().slice(0, 20),
    models,
    voices,
    languages: unique(Array.isArray(input.languages) ? input.languages : existing?.languages ?? []),
    responseFormat,
    speed: Number.isFinite(Number(input.speed)) ? Math.max(0.5, Math.min(2, Number(input.speed)))
      : existing?.speed ?? 1,
    timeoutMs: Number.isFinite(Number(input.timeoutMs))
      ? Math.max(5000, Math.min(120_000, Number(input.timeoutMs))) : existing?.timeoutMs ?? 60_000,
    capabilities,
    allowVoiceClone: capabilities.voiceClone === true && input.allowVoiceClone === true,
    allowRemoteReferenceAudio: capabilities.remoteReferenceAudio === true && input.allowRemoteReferenceAudio === true,
    enabled: input.enabled !== false,
  };
}

async function encryptKey(value: string) {
  if (!globalThis.crypto?.subtle) throw coded("tts_key_storage_unavailable");
  const wrappingKey = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, wrappingKey, new TextEncoder().encode(value),
  );
  return {
    encryptedKey: { iv: [...iv], ciphertext: [...new Uint8Array(ciphertext)] },
    wrappingKey,
  };
}

async function decryptKey(record: StoredProvider) {
  if (!record.encryptedKey) return "";
  if (!record.wrappingKey || !globalThis.crypto?.subtle) throw coded("tts_key_unavailable");
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: Uint8Array.from(record.encryptedKey.iv) },
      record.wrappingKey, Uint8Array.from(record.encryptedKey.ciphertext),
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    throw coded("tts_key_unavailable");
  }
}

async function getStored(userId: string) {
  const database = await open();
  const transaction = database.transaction(storeName, "readonly");
  return (await result(transaction.objectStore(storeName).get(scopeKey(userId)))) as StoredProvider | undefined;
}

function publicRecord(record: StoredProvider): WebTtsProviderPublic {
  return { ...record.config, hasKey: Boolean(record.encryptedKey), updatedAt: record.updatedAt };
}

export async function getWebTtsProviderSummary(userId: string) {
  const record = await getStored(userId);
  return record ? publicRecord(record) : null;
}

export async function hasWebTtsProvider(userId: string) {
  return Boolean(await getStored(userId));
}

export async function getWebTtsProvider(userId: string): Promise<WebTtsProviderRecord | null> {
  const record = await getStored(userId);
  if (!record) return null;
  return { ...record.config, apiKey: await decryptKey(record), updatedAt: record.updatedAt };
}

export async function saveWebTtsProvider(userId: string, input: Record<string, unknown>) {
  const existing = await getStored(userId);
  const config = normalizeWebTtsProvider(input, existing?.config);
  const rawKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  if (rawKey && !/^[!-~]{1,4096}$/.test(rawKey)) throw coded("invalid_key");
  const scopeChanged = Boolean(existing && (existing.config.baseUrl !== config.baseUrl || existing.config.provider !== config.provider));
  if (scopeChanged && existing?.encryptedKey && !rawKey && input.clearKey !== true) throw coded("tts_key_required");
  let encrypted = input.clearKey === true ? undefined : existing?.encryptedKey;
  let wrappingKey = input.clearKey === true ? undefined : existing?.wrappingKey;
  if (rawKey) ({ encryptedKey: encrypted, wrappingKey } = await encryptKey(rawKey));
  const record: StoredProvider = {
    key: scopeKey(userId),
    config,
    ...(encrypted ? { encryptedKey: encrypted, wrappingKey } : {}),
    updatedAt: Date.now(),
  };
  const database = await open();
  const transaction = database.transaction(storeName, "readwrite");
  transaction.objectStore(storeName).put(record);
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
  return publicRecord(record);
}

export async function clearWebTtsProviderKey(userId: string) {
  const existing = await getStored(userId);
  if (!existing) return getWebTtsProviderSummary(userId);
  const record: StoredProvider = { key: existing.key, config: existing.config, updatedAt: Date.now() };
  const database = await open();
  const transaction = database.transaction(storeName, "readwrite");
  transaction.objectStore(storeName).put(record);
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
  return publicRecord(record);
}

export async function deleteWebTtsProvider(userId: string) {
  const database = await open();
  const transaction = database.transaction(storeName, "readwrite");
  transaction.objectStore(storeName).delete(scopeKey(userId));
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export function classifyTtsModel(value: string) {
  const id = value.trim().toLowerCase();
  if (/(?:^|[-_/])(?:tts|speech|kokoro|cosyvoice|f5-tts|qwen3-tts|qwen-audio)(?:[-_/]|$)/.test(id)) return "tts";
  if (/(?:whisper|transcribe|speech-to-text|(?:^|[-_/])asr(?:[-_/]|$))/.test(id)) return "asr";
  if (/(?:^|[-_/])(?:vl|vision)(?:[-_/]|$)/.test(id)) return "vlm";
  if (/(?:instruct|chat|reason|think|llm|gpt|claude|gemini|qwen\d|llama|mistral)/.test(id)) return "llm";
  return "unknown";
}

function modelEndpoint(config: WebTtsProviderConfig) {
  const url = new URL(config.baseUrl);
  const path = url.pathname.replace(/\/+$/, "");
  if (config.provider === "elevenlabs") {
    url.pathname = "/v1/models";
  } else if (config.provider === "cartesia") {
    return "";
  } else {
    const base = path.endsWith("/audio/speech") ? path.replace(/\/audio\/speech$/, "")
      : path.endsWith("/v1") ? path : `${path}/v1`;
    url.pathname = `${base}/models`;
  }
  url.search = "";
  return url.href;
}

function authorizationHeaders(provider: TtsProviderId, key: string) {
  const headers = new Headers({ Accept: "application/json" });
  if (!key) return headers;
  if (provider === "elevenlabs") headers.set("xi-api-key", key);
  else if (provider === "cartesia") headers.set("X-API-Key", key);
  else headers.set("Authorization", `Bearer ${key}`);
  return headers;
}

async function readLimited(response: Response, limit: number) {
  const declared = Number(response.headers.get("Content-Length") ?? 0);
  if (Number.isFinite(declared) && declared > limit) throw coded("tts_upstream_response_too_large");
  if (!response.body) throw coded("tts_upstream_invalid_audio");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        throw coded("tts_upstream_response_too_large");
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function discoverWebTtsModels(
  record: WebTtsProviderRecord,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
) {
  if (record.provider === "cartesia") {
    return {
      models: [...ttsPresets.cartesia.models], ttsModels: [...ttsPresets.cartesia.models],
      otherModels: [], note: "Cartesia model IDs are presets; confirm the selected model with /tts/bytes.",
    };
  }
  const url = modelEndpoint(record);
  if (!url) throw coded("tts_not_configured");
  const response = await fetchImpl(url, { headers: authorizationHeaders(record.provider, record.apiKey), signal });
  if (!response.ok) {
    throw coded(mapHttpStatus(response.status), { httpStatus: response.status,
      contentType: response.headers.get("Content-Type") ?? "" });
  }
  const bytes = await readLimited(response, maxJsonBytes);
  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw coded("tts_upstream_invalid_audio"); }
  const rows = Array.isArray(payload) ? payload
    : payload && typeof payload === "object" && Array.isArray((payload as { data?: unknown }).data)
      ? (payload as { data: unknown[] }).data : [];
  const models = unique(rows.flatMap(row => {
    if (!row || typeof row !== "object") return [];
    const value = row as { id?: unknown; model_id?: unknown; name?: unknown };
    const id = value.id ?? value.model_id ?? value.name;
    return typeof id === "string" ? [id] : [];
  }));
  if (!models.length) throw coded("tts_upstream_invalid_audio");
  const ttsModels = models.filter(model => classifyTtsModel(model) === "tts");
  return {
    models, ttsModels,
    otherModels: models.filter(model => !ttsModels.includes(model)),
    note: "Model names are candidates only; test /v1/audio/speech before selecting one.",
  };
}

function primaryLanguage(value: string) {
  return value.trim().split("-", 1)[0].toLowerCase();
}

export function buildWebTtsRequest(record: WebTtsProviderRecord, input: WebTtsSpeechRequest) {
  const text = String(input.input ?? "").trim();
  if (!text || [...text].length > Math.min(ttsMaxInputChars, record.capabilities.maxInputChars)) {
    throw coded("input_too_large");
  }
  const unsupported = unsupportedTtsFields({
    voice: input.voice, language: input.language, instructions: input.instructions, refAudio: input.refAudio,
    refText: input.refText, stream: input.stream,
  }, record.capabilities);
  if (unsupported.length) throw coded(`tts_unsupported:${unsupported.join(",")}`);
  const format = input.responseFormat ?? record.responseFormat;
  if (!record.capabilities.formats.includes(format)) throw coded("tts_unsupported:response_format");
  const model = input.model ?? record.modelId;
  const voice = record.capabilities.voices ? input.voice ?? record.voice : "";
  if (!model || record.models.length && !record.models.includes(model)) throw coded("tts_model_not_found");
  if (record.capabilities.voices && record.voices.length && voice && !record.voices.includes(voice)) {
    throw coded("tts_voice_not_found");
  }
  const nativeUnsupported = ["elevenlabs", "cartesia"].includes(record.provider)
    ? [input.instructions ? "instructions" : "", input.refAudio ? "ref_audio" : "",
      input.refText ? "ref_text" : "", input.stream ? "stream" : ""].filter(Boolean) : [];
  if (nativeUnsupported.length) throw coded(`tts_unsupported:${nativeUnsupported.join(",")}`);
  if (["elevenlabs", "cartesia"].includes(record.provider) && !voice) throw coded("tts_voice_not_found");
  const headers = new Headers({
    "Content-Type": "application/json", Accept: "audio/*, application/json, text/event-stream",
  });
  if (record.apiKey) {
    if (record.provider === "elevenlabs") headers.set("xi-api-key", record.apiKey);
    else if (record.provider === "cartesia") {
      headers.set("X-API-Key", record.apiKey);
      headers.set("Cartesia-Version", "2025-04-16");
    } else headers.set("Authorization", `Bearer ${record.apiKey}`);
  }
  if (record.provider === "elevenlabs") {
    if (format !== "mp3") throw coded("tts_unsupported:response_format");
    const url = new URL(`/v1/text-to-speech/${encodeURIComponent(voice)}`, record.baseUrl);
    url.searchParams.set("output_format", "mp3_44100_128");
    return {
      url: url.href, headers,
      body: {
        text, model_id: model,
        ...(input.language ? { language_code: primaryLanguage(input.language) } : {}),
        voice_settings: { speed: Math.max(0.7, Math.min(1.2, input.speed ?? record.speed)) },
      },
    };
  }
  if (record.provider === "cartesia") {
    if (format !== "mp3") throw coded("tts_unsupported:response_format");
    return {
      url: new URL("/tts/bytes", record.baseUrl).href, headers,
      body: {
        model_id: model, transcript: text, voice: { mode: "id", id: voice },
        ...(record.capabilities.languages ? {
          language: input.language ? primaryLanguage(input.language) : record.language || "en",
        } : {}),
        output_format: { container: "mp3", sample_rate: 44100, bit_rate: 128000 },
        generation_config: { speed: input.speed ?? record.speed },
      },
    };
  }
  const body: Record<string, unknown> = {
    model, input: text, response_format: format, speed: input.speed ?? record.speed,
  };
  if (voice) body.voice = voice;
  if (input.language) body.language = input.language;
  if (input.instructions) body.instructions = input.instructions;
  if (input.refAudio) body.ref_audio = input.refAudio;
  if (input.refText) body.ref_text = input.refText;
  if (input.stream) {
    if (record.provider === "openai") body.stream_format = "sse";
    else body.stream = true;
  }
  return { url: normalizeTtsEndpoint(record.baseUrl, record.provider), headers, body };
}

function decodeBase64Audio(value: string) {
  const normalized = value.replace(/\s+/g, "");
  if (!normalized || !/^[A-Za-z0-9+/]+={0,2}$/.test(normalized) ||
      normalized.length > Math.ceil(ttsMaxAudioBytes * 4 / 3) + 4) {
    throw coded(normalized.length > Math.ceil(ttsMaxAudioBytes * 4 / 3) + 4
      ? "tts_upstream_response_too_large" : "tts_upstream_invalid_audio");
  }
  try {
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    throw coded("tts_upstream_invalid_audio");
  }
}

function mapHttpStatus(status: number) {
  if (status === 401 || status === 403) return "tts_upstream_auth_failed";
  if (status === 404) return "tts_upstream_not_found";
  if (status === 429) return "tts_upstream_rate_limited";
  if (status === 413) return "tts_upstream_response_too_large";
  if (status === 408 || status === 504) return "tts_upstream_timeout";
  if (status >= 500) return "tts_upstream_unreachable";
  return "tts_unsupported";
}

function concatenate(chunks: Uint8Array[], total: number) {
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function parseSseAudio(raw: string, requestedFormat: TtsResponseFormat) {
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
    if (object?.error) throw coded("tts_upstream_invalid_audio");
    const nested = object?.data && typeof object.data === "object" && !Array.isArray(object.data)
      ? object.data as Record<string, unknown> : null;
    const encoded = typeof payload === "string" ? payload
      : typeof object?.audio === "string" ? object.audio
        : typeof object?.audio_base64 === "string" ? object.audio_base64
          : typeof object?.delta === "string" ? object.delta
            : typeof object?.chunk === "string" ? object.chunk
              : typeof nested?.audio === "string" ? nested.audio
                : typeof nested?.audio_base64 === "string" ? nested.audio_base64 : "";
    if (!encoded) throw coded("tts_upstream_invalid_audio");
    const bytes = decodeBase64Audio(encoded);
    total += bytes.byteLength;
    if (total > ttsMaxAudioBytes) throw coded("tts_upstream_response_too_large");
    chunks.push(bytes);
  }
  if (!chunks.length) throw coded("tts_upstream_invalid_audio");
  const bytes = concatenate(chunks, total);
  if (!looksLikeAudio(bytes, requestedFormat)) throw coded("tts_upstream_invalid_audio");
  return { bytes, format: requestedFormat, mimeType: ttsMime(requestedFormat) };
}

async function parseAudioResponse(response: Response, requestedFormat: TtsResponseFormat) {
  const contentType = response.headers.get("Content-Type") ?? "";
  const lower = contentType.toLowerCase();
  const encodedLimit = Math.ceil(ttsMaxAudioBytes * 4 / 3) + maxJsonBytes;
  if (lower.includes("text/event-stream")) {
    const raw = new TextDecoder().decode(await readLimited(response, encodedLimit));
    return parseSseAudio(raw, requestedFormat);
  }
  if (lower.includes("application/json") || lower.startsWith("text/")) {
    const raw = new TextDecoder().decode(await readLimited(response, encodedLimit));
    let payload: { audio?: unknown; audio_base64?: unknown; error?: unknown };
    try { payload = JSON.parse(raw); } catch { throw coded("tts_upstream_invalid_audio"); }
    if (payload.error) throw coded("tts_upstream_invalid_audio");
    const encoded = typeof payload.audio === "string" ? payload.audio
      : typeof payload.audio_base64 === "string" ? payload.audio_base64 : "";
    if (!encoded) throw coded("tts_upstream_invalid_audio");
    const bytes = decodeBase64Audio(encoded);
    if (!looksLikeAudio(bytes, requestedFormat)) throw coded("tts_upstream_invalid_audio");
    return { bytes, format: requestedFormat, mimeType: ttsMime(requestedFormat) };
  }
  const format = ttsFormatFromMime(contentType) ?? requestedFormat;
  const bytes = await readLimited(response, ttsMaxAudioBytes);
  if (!looksLikeAudio(bytes, format)) throw coded("tts_upstream_invalid_audio");
  return { bytes, format, mimeType: ttsMime(format) };
}

export async function synthesizeWebTts(
  record: WebTtsProviderRecord,
  input: WebTtsSpeechRequest,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {},
) {
  const request = buildWebTtsRequest(record, input);
  const controller = new AbortController();
  let timedOut = false;
  const externalAbort = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) externalAbort();
  else options.signal?.addEventListener("abort", externalAbort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, record.timeoutMs);
  const started = performance.now();
  try {
    const response = await (options.fetchImpl ?? fetch)(request.url, {
      method: "POST", headers: request.headers, body: JSON.stringify(request.body),
      signal: controller.signal, redirect: "manual",
    });
    const firstByteMs = Math.max(0, Math.round(performance.now() - started));
    const contentType = response.headers.get("Content-Type") ?? "";
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw coded(mapHttpStatus(response.status), { httpStatus: response.status, contentType });
    }
    const audio = await parseAudioResponse(response, input.responseFormat ?? record.responseFormat);
    return {
      ...audio,
      durationMs: estimateTtsDurationMs(audio.bytes, audio.format),
      sampleRate: wavSampleRate(audio.bytes),
      statusCode: response.status,
      contentType,
      firstByteMs,
      totalMs: Math.max(0, Math.round(performance.now() - started)),
      model: input.model ?? record.modelId,
      voice: input.voice ?? record.voice,
    } satisfies WebTtsAudioResult;
  } catch (error) {
    if (timedOut) throw coded("tts_upstream_timeout");
    if (options.signal?.aborted || controller.signal.aborted) throw coded("tts_cancelled", { cancelled: true });
    if (error instanceof Error && ["tts_upstream_invalid_audio", "tts_upstream_response_too_large"].includes(error.message)) {
      throw error;
    }
    if (error instanceof Error && /memory|out of memory/i.test(error.message)) throw coded("tts_memory_exceeded");
    if (error instanceof Error && (error.message.startsWith("tts_") || error.message === "input_too_large")) throw error;
    throw coded("tts_upstream_unreachable");
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", externalAbort);
  }
}

export async function testWebTtsProvider(
  record: WebTtsProviderRecord,
  text = "This is a short TTS connection test.",
  fetchImpl: typeof fetch = fetch,
) {
  const result = await synthesizeWebTts(record, {
    input: text,
    language: record.capabilities.languages && record.language ? record.language : undefined,
    responseFormat: record.responseFormat,
    speed: record.speed,
  }, { fetchImpl });
  return { ...result, byteLength: result.bytes.byteLength };
}
