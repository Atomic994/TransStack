import {
  speechEndpointEditable, speechFormats, speechLanguage, speechPresets,
  type SpeechMime, type SpeechProvider, type SpeechResult,
} from "../../shared/speech.ts";
import { Fault, type Runtime, type UpstreamSocketMessage } from "./common.ts";
import { amazonPresignedUrl, decodeAwsEvent, encodeAudioEvent } from "./aws-transcribe.ts";
import { readSpeechBytes, type SpeechAudio } from "./speech-audio.ts";
import { UpstreamSocketError } from "./upstream-socket.ts";

const tencentLanguages = "zh en yue ja ko vi ms id fil th pt tr ar es hi fr de".split(" ");
const mistralLanguages = ("ar bn bg my ca zh cs da nl en et tl fi fr de el gu hi hu is id it ja kn km ko lv lt " +
  "lb mk ms ml mt mr no or fa pl pt pa ro ru sr sk sl es sv ta te th tr uk vi").split(" ");
const openAiLanguages = ("af ar hy az be bs bg ca zh hr cs da nl en et fi fr gl de el he hi hu is id it ja kn kk ko " +
  "lv lt mk ms mr mi ne no fa pl pt ro ru sr sk sl es sw sv tl ta th tr uk ur vi cy").split(" ");
const doubaoLanguages = ["zh", "yue", "en", "ja", "id", "es", "pt", "de", "fr", "ko", "fil", "ms", "th", "ar", "it", "bn", "el", "nl", "ru", "tr", "vi", "pl", "ro", "ne", "uk"];
const deepgramLanguages = ["zh", "yue", "en", "ja", "ko", "de", "fr", "es", "pt", "it", "ru", "ar", "hi"];
const alibabaLanguages = ["zh", "yue", "en", "ja", "de", "ko", "ru", "fr", "pt", "ar", "it", "es", "hi", "id", "th", "tr", "uk", "vi"];
const azureLanguages = ["zh", "yue", "en", "ja", "ko", "de", "fr", "es", "pt", "it", "ru", "ar", "hi"];
const iflytekLanguages = ["zh", "en"];
const googleLanguages = ["zh", "yue", "en", "ja", "ko", "de", "fr", "es", "pt", "it", "ru", "ar", "hi"];
const amazonLanguages = ["zh", "yue", "en", "ja", "ko", "de", "fr", "es", "pt", "it", "ru", "ar", "hi"];
const broadLanguages = ["zh", "yue", "en", "ja", "ko", "de", "fr", "es", "pt", "it", "ru", "ar", "hi"];

export function speechProviderCapabilities(provider: SpeechProvider) {
  const formats: SpeechMime[] = ["tencent", "mistral", "doubao", "deepgram", "alibaba", "baidu", "azure", "iflytek", "google", "amazon",
    "assemblyai", "speechmatics", "soniox", "revai"].includes(provider)
    ? ["audio/wav"] : [...speechFormats];
  const languages = { compatible: null, openai: openAiLanguages, mistral: mistralLanguages,
    elevenlabs: null, tencent: tencentLanguages, doubao: doubaoLanguages, deepgram: deepgramLanguages,
    alibaba: alibabaLanguages, baidu: null, azure: azureLanguages, iflytek: iflytekLanguages, google: googleLanguages,
    amazon: amazonLanguages, assemblyai: null, speechmatics: broadLanguages, soniox: null, revai: broadLanguages }[provider];
  return { formats, languages, auto: !["tencent", "iflytek", "google", "amazon", "speechmatics", "revai"].includes(provider) };
}

export type SpeechAdapter = {
  provider: SpeechProvider;
  endpoint: string;
  model: string;
  key: string | null;
  secondary: string | null;
  languageHints: boolean;
  cantoneseHint: boolean;
  disableVendorLogging: boolean;
  appId?: string;
  resourceId?: string;
};

export function compatibleEndpoint(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new Fault(400, "invalid_upstream"); }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash || url.search ||
      /%2f|%5c/i.test(url.pathname)) throw new Fault(400, "invalid_upstream");
  const path = url.pathname.replace(/\/+$/, "");
  if (path.endsWith("/v1/audio/transcriptions")) url.pathname = path;
  else if (path.endsWith("/v1")) url.pathname = path + "/audio/transcriptions";
  else throw new Fault(400, "invalid_upstream");
  return url;
}

export function speechNetworkUrl(value: string | URL) {
  const url = new URL(String(value));
  if (url.protocol === "wss:") {
    url.protocol = "https:";
    if (url.port === "8443") url.port = "";
  }
  else if (url.protocol === "ws:") url.protocol = "http:";
  return url;
}

function validateSpeechUpstream(runtime: Runtime, url: URL) {
  (runtime.validateSpeechUpstream ?? runtime.validateUpstream)(speechNetworkUrl(url));
}

export function speechProviderEndpoint(provider: SpeechProvider, value: string) {
  const preset = speechPresets[provider].endpoint;
  if (!speechEndpointEditable(provider)) return new URL(preset);
  let url: URL;
  try { url = new URL(value.trim() || preset); }
  catch { throw new Fault(400, "invalid_upstream"); }
  if (url.protocol !== (provider === "amazon" ? "wss:" : "https:") || url.username || url.password || url.hash) {
    throw new Fault(400, "invalid_upstream");
  }
  if (provider === "azure") {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cognitiveservices\.azure\.com$/i.test(url.hostname) ||
        url.pathname !== "/speechtotext/transcriptions:transcribe" || !url.searchParams.get("api-version")) {
      throw new Fault(400, "invalid_upstream");
    }
  } else if (provider === "alibaba") {
    const host = url.hostname.toLowerCase();
    if (!(host === "dashscope.aliyuncs.com" || host === "dashscope-intl.aliyuncs.com" ||
      /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:[a-z0-9-]+)\.maas\.aliyuncs\.com$/.test(host)) ||
        url.pathname !== "/compatible-mode/v1/chat/completions" || url.search) {
      throw new Fault(400, "invalid_upstream");
    }
  } else if (provider === "google") {
    if (url.search || !(url.hostname === "speech.googleapis.com" || /^[a-z0-9-]+-speech\.googleapis\.com$/.test(url.hostname)) ||
        !/^\/v2\/projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/locations\/[a-z0-9-]+\/recognizers\/_:recognize$/.test(url.pathname)) {
      throw new Fault(400, "invalid_upstream");
    }
  } else if (provider === "amazon") {
    if (!/^transcribestreaming\.[a-z0-9-]+\.amazonaws\.com$/.test(url.hostname) || url.port !== "8443" ||
        url.pathname !== "/stream-transcription-websocket" || url.search) {
      throw new Fault(400, "invalid_upstream");
    }
  } else if (provider === "speechmatics") {
    if (!/^(?:eu1|eu2|us1)\.asr\.api\.speechmatics\.com$/.test(url.hostname) || url.pathname !== "/v2/jobs" || url.search) {
      throw new Fault(400, "invalid_upstream");
    }
  }
  return url;
}

function languageHint(adapter: SpeechAdapter, source: string) {
  const language = speechLanguage(source);
  const { languages } = speechProviderCapabilities(adapter.provider);
  if (adapter.provider === "tencent") {
    if (!languages?.includes(language)) throw new Fault(400, "speech_language_required");
    return language;
  }
  if (!adapter.languageHints || (language === "yue" && !adapter.cantoneseHint)) return undefined;
  return language && (!languages || languages.includes(language)) ? language : undefined;
}

const encoder = new TextEncoder();
const hex = (value: ArrayBuffer) => Array.from(new Uint8Array(value), byte => byte.toString(16).padStart(2, "0")).join("");
const sha256 = async (value: string) => hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
async function hmac(key: BufferSource, value: string) {
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(value));
}

function base64(bytes: Uint8Array) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

function abortableDelay(milliseconds: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, { once: true });
  });
}

async function tencentRequest(url: URL, adapter: SpeechAdapter, audio: SpeechAudio, hint: string, now: number) {
  if (audio.mime !== "audio/wav" || audio.channels !== 1 || audio.rate !== 16000) throw new Fault(400, "speech_format");
  if (Math.ceil(audio.bytes.byteLength / 3) * 4 > 3_000_000) throw new Fault(413, "speech_too_large");
  const data = JSON.stringify({
    ProjectId: 0, SubServiceType: 2, EngSerViceType: "16k_" + hint, SourceType: 1, VoiceFormat: "wav",
    Data: base64(audio.bytes), DataLen: audio.bytes.byteLength,
  });
  const contentType = "application/json; charset=utf-8";
  const timestamp = Math.floor(now / 1000);
  const date = new Date(now).toISOString().slice(0, 10);
  const scope = date + "/asr/tc3_request";
  const signedHeaders = "content-type;host";
  const canonicalHeaders = "content-type:" + contentType + "\nhost:" + url.host + "\n";
  const canonical = ["POST", "/", "", canonicalHeaders, signedHeaders, await sha256(data)].join("\n");
  const toSign = ["TC3-HMAC-SHA256", timestamp, scope, await sha256(canonical)].join("\n");
  const dateKey = await hmac(encoder.encode("TC3" + adapter.secondary), date);
  const serviceKey = await hmac(dateKey, "asr");
  const signingKey = await hmac(serviceKey, "tc3_request");
  const signature = hex(await hmac(signingKey, toSign));
  const authorization = "TC3-HMAC-SHA256 Credential=" + adapter.key + "/" + scope +
    ", SignedHeaders=" + signedHeaders + ", Signature=" + signature;
  return { headers: { "Content-Type": contentType, "X-TC-Action": "SentenceRecognition", "X-TC-Version": "2019-06-14",
    "X-TC-Timestamp": String(timestamp), Authorization: authorization }, body: data };
}

export async function prepareSpeechRequest(adapter: SpeechAdapter, audio: SpeechAudio, source: string, now = Date.now()) {
  const url = new URL(adapter.endpoint);
  const hint = languageHint(adapter, source);
  if (!speechProviderCapabilities(adapter.provider).formats.includes(audio.mime)) throw new Fault(400, "speech_format");
  if (adapter.provider !== "compatible" && (!adapter.key || (adapter.provider === "tencent" && !adapter.secondary))) {
    throw new Fault(503, "speech_key_missing");
  }
  if (adapter.provider === "tencent") {
    return { url, ...await tencentRequest(url, adapter, audio, hint!, now) };
  }
  const form = new FormData();
  const headers = new Headers({ Accept: "application/json" });
  form.set("file", new Blob([audio.bytes], { type: audio.mime }), audio.filename);
  if (adapter.provider === "elevenlabs") {
    if (adapter.disableVendorLogging) url.searchParams.set("enable_logging", "false");
    headers.set("xi-api-key", adapter.key!);
    form.set("model_id", adapter.model);
    if (hint) form.set("language_code", hint);
  } else {
    if (adapter.key) headers.set("Authorization", "Bearer " + adapter.key);
    form.set("model", adapter.model);
    if (hint) form.append(adapter.provider === "openai" ? "languages[]" : "language", hint);
  }
  return { url, headers, body: form };
}

function tencentError(code: string) {
  if (/^(AuthFailure|UnauthorizedOperation)|UserNotRegistered/.test(code)) return new Fault(502, "speech_upstream_auth");
  if (/Limit|UserHasNo|ServiceIsolate/.test(code)) return new Fault(429, "speech_upstream_limit");
  if (/Contentlength|FileSize/.test(code)) return new Fault(413, "speech_too_large");
  if (/VoiceFormat|AudioDecode/.test(code)) return new Fault(400, "speech_format");
  return new Fault(502, "speech_upstream_failed");
}

function doubaoLanguage(source: string) {
  const language = speechLanguage(source);
  if (!doubaoLanguages.includes(language)) return undefined;
  const exact: Record<string, string> = { zh: "zh-CN", yue: "yue-CN", en: "en-US", ja: "ja-JP", de: "de-DE", fr: "fr-FR" };
  return exact[language] ?? language;
}

function uint32(value: number) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}

function int32(value: number) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setInt32(0, value);
  return bytes;
}

function concat(parts: Uint8Array[]) {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

export function doubaoRequestFrame(audio: SpeechAudio, source: string) {
  const payload = new TextEncoder().encode(JSON.stringify({
    user: { uid: "transstack" },
    audio: {
      format: audio.mime === "audio/wav" ? "wav" : "pcm", codec: "raw", rate: audio.rate, bits: 16, channel: audio.channels,
      ...(doubaoLanguage(source) ? { language: doubaoLanguage(source) } : {}),
    },
    request: { model_name: "bigmodel", enable_itn: true, enable_punc: true, show_utterances: true },
  }));
  return concat([Uint8Array.of(0x11, 0x10, 0x10, 0x00), uint32(payload.length), payload]);
}

export function doubaoAudioFrame(payload: Uint8Array, sequence: number, final: boolean) {
  return concat([
    Uint8Array.of(0x11, final ? 0x23 : 0x21, 0x00, 0x00), int32(final ? -sequence : sequence), uint32(payload.length), payload,
  ]);
}

function doubaoResponse(message: UpstreamSocketMessage) {
  if (typeof message === "string") throw new Fault(502, "speech_upstream_failed");
  if (message.length < 8) throw new Fault(502, "speech_upstream_failed");
  const view = new DataView(message.buffer, message.byteOffset, message.byteLength);
  const headerLength = (message[0] & 0x0f) * 4;
  const type = message[1] >> 4;
  const flags = message[1] & 0x0f;
  if (headerLength < 4 || message.length < headerLength + 4 || (message[2] & 0x0f) !== 0) {
    throw new Fault(502, "speech_upstream_failed");
  }
  let cursor = headerLength;
  let sequence = 0;
  if (flags === 1 || flags === 3) {
    if (message.length < cursor + 4) throw new Fault(502, "speech_upstream_failed");
    sequence = view.getInt32(cursor);
    cursor += 4;
  }
  let errorCode: number | undefined;
  if (type === 15) {
    if (message.length < cursor + 4) throw new Fault(502, "speech_upstream_failed");
    errorCode = view.getUint32(cursor);
    cursor += 4;
  }
  if (message.length < cursor + 4) throw new Fault(502, "speech_upstream_failed");
  const size = view.getUint32(cursor);
  cursor += 4;
  if (cursor + size > message.length) throw new Fault(502, "speech_upstream_failed");
  const text = new TextDecoder().decode(message.subarray(cursor, cursor + size));
  if (type === 15) {
    if (/auth|token|permission|401|403/i.test(text) || [401, 403].includes(errorCode ?? 0)) {
      throw new Fault(502, "speech_upstream_auth");
    }
    if (/limit|quota|rate|429/i.test(text) || errorCode === 429) throw new Fault(429, "speech_upstream_limit");
    if (/audio|format|decode|sample|wav/i.test(text)) throw new Fault(400, "speech_format");
    throw new Fault(502, "speech_upstream_failed");
  }
  if (type !== 9) return { text: "", final: false };
  let payload: { result?: unknown };
  try { payload = JSON.parse(text); }
  catch { throw new Fault(502, "speech_upstream_failed"); }
  const legacyResult = payload.result && !Array.isArray(payload.result) && typeof payload.result === "object"
    ? (payload.result as { text?: unknown }).text : undefined;
  const currentResult = Array.isArray(payload.result) && payload.result[0] && typeof payload.result[0] === "object"
    ? (payload.result[0] as { text?: unknown }).text : undefined;
  return {
    text: typeof currentResult === "string" ? currentResult : typeof legacyResult === "string" ? legacyResult : "",
    final: (flags & 2) !== 0 || sequence < 0,
  };
}

function socketStatusFault(error: UpstreamSocketError) {
  if ([401, 403].includes(error.status ?? 0)) return new Fault(502, "speech_upstream_auth");
  if ([402, 429].includes(error.status ?? 0)) return new Fault(429, "speech_upstream_limit");
  if ([400, 415, 422].includes(error.status ?? 0)) return new Fault(400, "speech_format");
  return new Fault(502, "speech_upstream_failed");
}

async function transcribeDoubao(runtime: Runtime, adapter: SpeechAdapter, audio: SpeechAudio, source: string, signal: AbortSignal) {
  if (audio.mime !== "audio/wav" || audio.rate !== 16000 || audio.channels !== 1) throw new Fault(400, "speech_format");
  if (!runtime.openSpeechSocket) throw new Fault(503, "speech_transport_unavailable");
  const url = new URL(adapter.endpoint);
  validateSpeechUpstream(runtime, url);
  const requestId = crypto.randomUUID();
  let socket;
  try {
    socket = await runtime.openSpeechSocket(url, {
      "X-Api-Key": adapter.key ?? "",
      "X-Api-Resource-Id": adapter.resourceId ?? "volc.seedasr.sauc.duration",
      "X-Api-Request-Id": requestId,
      "X-Api-Sequence": "-1",
    }, signal);
  } catch (error) {
    if (error instanceof Fault) throw error;
    if (error instanceof UpstreamSocketError) throw socketStatusFault(error);
    throw new Fault(502, "speech_upstream_failed");
  }
  try {
    socket.send(doubaoRequestFrame(audio, source));
    const chunkBytes = 6400;
    for (let offset = 0, sequence = 1; offset < audio.bytes.length; offset += chunkBytes, sequence++) {
      const final = offset + chunkBytes >= audio.bytes.length;
      socket.send(doubaoAudioFrame(audio.bytes.subarray(offset, Math.min(audio.bytes.length, offset + chunkBytes)), sequence, final));
      if (!final && runtime.speechFrameDelayMs) await abortableDelay(runtime.speechFrameDelayMs, signal);
    }
    let transcript = "";
    for (;;) {
      const response = doubaoResponse(await socket.next(signal));
      if (response.text) transcript = response.text;
      if (response.final) break;
    }
    if (!transcript.trim()) throw new Fault(400, "speech_empty");
    return { text: transcript.trim() };
  } finally {
    socket.close();
  }
}

function upstreamStatusFault(status: number) {
  if ([401, 403].includes(status)) return new Fault(502, "speech_upstream_auth");
  if ([402, 429].includes(status)) return new Fault(429, "speech_upstream_limit");
  if (status === 413) return new Fault(413, "speech_too_large");
  if ([415, 422].includes(status)) return new Fault(400, "speech_format");
  if ([408, 504].includes(status)) return new Fault(503, "speech_timeout");
  return new Fault(502, "speech_upstream_failed");
}

async function speechTextRequest(runtime: Runtime, url: URL, method: string, headers: Headers,
  body: BodyInit | undefined, signal: AbortSignal) {
  validateSpeechUpstream(runtime, url);
  signal.throwIfAborted();
  let payloadBody = body;
  const outgoing = new Headers(headers);
  if (body instanceof FormData) {
    const multipart = new Response(body);
    outgoing.set("Content-Type", multipart.headers.get("Content-Type")!);
    payloadBody = await multipart.arrayBuffer();
  }
  signal.throwIfAborted();
  const response = await runtime.upstream(url, { method, headers: outgoing, body: payloadBody, signal, redirect: "manual" });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw upstreamStatusFault(response.status);
  }
  const bytes = await readSpeechBytes(response.body, 512 * 1024, signal, new Fault(502, "speech_upstream_failed"));
  return new TextDecoder().decode(bytes);
}

async function speechJsonRequest(runtime: Runtime, url: URL, headers: Headers, body: BodyInit, signal: AbortSignal) {
  const text = await speechTextRequest(runtime, url, "POST", headers, body, signal);
  try { return JSON.parse(text); }
  catch { throw new Fault(502, "speech_upstream_failed"); }
}

async function speechJsonRead(runtime: Runtime, url: URL, headers: Headers, signal: AbortSignal) {
  const text = await speechTextRequest(runtime, url, "GET", headers, undefined, signal);
  try { return JSON.parse(text); }
  catch { throw new Fault(502, "speech_upstream_failed"); }
}

function mappedSpeechLanguage(source: string, values: Record<string, string>) {
  const language = speechLanguage(source);
  return language ? values[language] ?? language : undefined;
}

async function transcribeDeepgram(runtime: Runtime, adapter: SpeechAdapter, audio: SpeechAudio, source: string, signal: AbortSignal) {
  const url = new URL(adapter.endpoint);
  url.searchParams.set("model", adapter.model);
  url.searchParams.set("smart_format", "true");
  url.searchParams.set("punctuate", "true");
  url.searchParams.set("language", mappedSpeechLanguage(source, { zh: "zh-CN", yue: "zh-HK" }) ?? speechLanguage(source) ?? "multi");
  const headers = new Headers({ Authorization: "Token " + adapter.key, Accept: "application/json", "Content-Type": "audio/wav" });
  const payload = await speechJsonRequest(runtime, url, headers, new Blob([audio.bytes], { type: "audio/wav" }), signal);
  const text = payload?.results?.channels?.[0]?.alternatives?.[0]?.transcript;
  if (typeof text !== "string") throw new Fault(502, "speech_upstream_failed");
  return { text: text.trim() };
}

async function transcribeAlibaba(runtime: Runtime, adapter: SpeechAdapter, audio: SpeechAudio, source: string, signal: AbortSignal) {
  const language = mappedSpeechLanguage(source, {});
  const body = JSON.stringify({
    model: adapter.model,
    messages: [{ role: "user", content: [{
      type: "input_audio", input_audio: { data: "data:audio/wav;base64," + base64(audio.bytes) },
    }] }],
    stream: false,
    asr_options: { enable_itn: true, ...(language ? { language } : {}) },
  });
  const payload = await speechJsonRequest(runtime, new URL(adapter.endpoint),
    new Headers({ Authorization: "Bearer " + adapter.key, "Content-Type": "application/json", Accept: "application/json" }),
    body, signal);
  const text = payload?.choices?.[0]?.message?.content;
  if (typeof text !== "string") throw new Fault(502, "speech_upstream_failed");
  return { text: text.trim() };
}

async function transcribeBaidu(runtime: Runtime, adapter: SpeechAdapter, audio: SpeechAudio, signal: AbortSignal) {
  if (audio.mime !== "audio/wav" || audio.channels !== 1 || ![8000, 16000].includes(audio.rate)) {
    throw new Fault(400, "speech_format");
  }
  const body = JSON.stringify({
    format: "wav", rate: audio.rate, channel: audio.channels, cuid: "transstack", model: adapter.model,
    speech: base64(audio.bytes), len: audio.bytes.byteLength,
  });
  const payload = await speechJsonRequest(runtime, new URL(adapter.endpoint),
    new Headers({ Authorization: "Bearer " + adapter.key, "Content-Type": "application/json", Accept: "application/json" }),
    body, signal);
  if (payload?.err_no !== 0) {
    const message = typeof payload?.err_msg === "string" ? payload.err_msg : "";
    if (/auth|token|permission|api.?key|unauthor/i.test(message)) throw new Fault(502, "speech_upstream_auth");
    if (/limit|quota|frequency|exceed|余额|额度|频率/i.test(message)) throw new Fault(429, "speech_upstream_limit");
    if (/silence|empty|speech|audio|format|sample|rate|sound|静音|格式|音频/i.test(message)) {
      throw new Fault(400, /silence|empty|静音/i.test(message) ? "speech_empty" : "speech_format");
    }
    throw new Fault(502, "speech_upstream_failed");
  }
  const text = Array.isArray(payload?.result) && typeof payload.result[0] === "string" ? payload.result[0] : undefined;
  if (typeof text !== "string") throw new Fault(502, "speech_upstream_failed");
  return { text: text.trim() };
}

async function transcribeAzure(runtime: Runtime, adapter: SpeechAdapter, audio: SpeechAudio, source: string, signal: AbortSignal) {
  const locale = mappedSpeechLanguage(source, {
    zh: "zh-CN", yue: "zh-HK", en: "en-US", ja: "ja-JP", ko: "ko-KR", de: "de-DE", fr: "fr-FR",
    es: "es-ES", pt: "pt-PT", it: "it-IT", ru: "ru-RU", ar: "ar-SA", hi: "hi-IN",
  });
  const form = new FormData();
  form.set("audio", new Blob([audio.bytes], { type: "audio/wav" }), "recording.wav");
  form.set("definition", JSON.stringify(locale ? { locales: [locale] } : {}));
  const payload = await speechJsonRequest(runtime, new URL(adapter.endpoint),
    new Headers({ "Ocp-Apim-Subscription-Key": adapter.key!, Accept: "application/json" }), form, signal);
  const phrases = Array.isArray(payload?.combinedPhrases) ? payload.combinedPhrases : [];
  const text = phrases.map((item: unknown) => {
    const value = item as { text?: unknown };
    return typeof value.text === "string" ? value.text.trim() : "";
  }).filter(Boolean).join(" ");
  if (!text) throw new Fault(502, "speech_upstream_failed");
  return { text };
}

function wavPcmBytes(audio: SpeechAudio) {
  if (audio.mime !== "audio/wav" || audio.rate !== 16000 || audio.channels !== 1) throw new Fault(400, "speech_format");
  const bytes = audio.bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const id = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + size > bytes.length) throw new Fault(400, "speech_format");
    if (id === "data") return bytes.subarray(start, start + size);
    offset = start + size + (size % 2);
  }
  throw new Fault(400, "speech_format");
}

export async function iflytekAuthorizedUrl(endpoint: string, apiKey: string, secret: string, now = Date.now()) {
  const url = new URL(endpoint);
  const date = new Date(now).toUTCString();
  const signatureOrigin = `host: ${url.host}\ndate: ${date}\nGET ${url.pathname} HTTP/1.1`;
  const signature = base64(new Uint8Array(await hmac(encoder.encode(secret), signatureOrigin)));
  const authorization = base64(encoder.encode(
    `api_key="${apiKey}", algorithm="hmac-sha256", headers="host date request-line", signature="${signature}"`,
  ));
  url.searchParams.set("authorization", authorization);
  url.searchParams.set("date", date);
  url.searchParams.set("host", url.host);
  return url;
}

function iflytekResponse(message: UpstreamSocketMessage) {
  let payload: { code?: number; message?: string; data?: { status?: number; result?: { ws?: { cw?: { w?: string }[] }[] } } };
  try {
    const value = typeof message === "string" ? message : new TextDecoder().decode(message);
    payload = JSON.parse(value);
  } catch { throw new Fault(502, "speech_upstream_failed"); }
  if (payload.code !== 0) {
    const messageText = payload.message ?? "";
    if (/auth|appid|api.?key|secret|permission|授权|鉴权|应用/i.test(messageText) || [10005, 10105, 10313, 11200].includes(payload.code ?? 0)) {
      throw new Fault(502, "speech_upstream_auth");
    }
    if (/limit|quota|exceed|frequency|并发|配额|次数/i.test(messageText) || [11201, 11202].includes(payload.code ?? 0)) {
      throw new Fault(429, "speech_upstream_limit");
    }
    if (/audio|format|sample|rate|静音|音频|格式/i.test(messageText)) throw new Fault(400, "speech_format");
    throw new Fault(502, "speech_upstream_failed");
  }
  const words = payload.data?.result?.ws?.flatMap(segment => segment.cw ?? []).map(word => word.w ?? "").join("") ?? "";
  return { text: words, final: payload.data?.status === 2 };
}

async function transcribeIflytek(runtime: Runtime, adapter: SpeechAdapter, audio: SpeechAudio, source: string, signal: AbortSignal) {
  if (!runtime.openSpeechSocket) throw new Fault(503, "speech_transport_unavailable");
  const language = mappedSpeechLanguage(source, { zh: "zh_cn", en: "en_us" });
  if (!language || !iflytekLanguages.includes(speechLanguage(source))) throw new Fault(400, "speech_language_required");
  if (!adapter.secondary || !adapter.appId) throw new Fault(503, "speech_key_missing");
  const pcm = wavPcmBytes(audio);
  const url = await iflytekAuthorizedUrl(adapter.endpoint, adapter.key!, adapter.secondary);
  validateSpeechUpstream(runtime, url);
  let socket;
  try {
    socket = await runtime.openSpeechSocket(url, {}, signal);
  } catch (error) {
    if (error instanceof UpstreamSocketError) throw socketStatusFault(error);
    throw new Fault(502, "speech_upstream_failed");
  }
  try {
    const chunkBytes = 1280;
    const count = Math.max(1, Math.ceil(pcm.length / chunkBytes));
    for (let index = 0; index < count; index++) {
      const start = index * chunkBytes;
      const status = index === count - 1 ? 2 : index === 0 ? 0 : 1;
      socket.send(JSON.stringify({
        common: { app_id: adapter.appId },
        business: { language, domain: "iat", ...(language === "zh_cn" ? { accent: "mandarin" } : {}), vad_eos: 5000 },
        data: { status, format: "audio/L16;rate=16000", encoding: "raw", audio: base64(pcm.subarray(start, start + chunkBytes)) },
      }));
      if (index < count - 1 && runtime.speechFrameDelayMs) await abortableDelay(runtime.speechFrameDelayMs, signal);
    }
    let transcript = "";
    for (;;) {
      const response = iflytekResponse(await socket.next(signal));
      transcript += response.text;
      if (response.final) break;
    }
    if (!transcript.trim()) throw new Fault(400, "speech_empty");
    return { text: transcript.trim() };
  } finally {
    socket.close();
  }
}

async function transcribeGoogle(runtime: Runtime, adapter: SpeechAdapter, audio: SpeechAudio, source: string, signal: AbortSignal) {
  const languageCode = mappedSpeechLanguage(source, {
    zh: "zh-CN", yue: "yue-Hant-HK", en: "en-US", ja: "ja-JP", ko: "ko-KR", de: "de-DE", fr: "fr-FR",
    es: "es-ES", pt: "pt-PT", it: "it-IT", ru: "ru-RU", ar: "ar-SA", hi: "hi-IN",
  });
  if (!languageCode) throw new Fault(400, "speech_language_required");
  const body = JSON.stringify({
    config: { autoDecodingConfig: {}, model: adapter.model, languageCodes: [languageCode] },
    content: base64(audio.bytes),
  });
  const payload = await speechJsonRequest(runtime, new URL(adapter.endpoint),
    new Headers({ Authorization: "Bearer " + adapter.key, "Content-Type": "application/json", Accept: "application/json" }),
    body, signal);
  const results = Array.isArray(payload?.results) ? payload.results : [];
  const text = results.map((result: { alternatives?: { transcript?: unknown }[] }) =>
    typeof result.alternatives?.[0]?.transcript === "string" ? result.alternatives[0].transcript.trim() : "").filter(Boolean).join(" ");
  if (!text) throw new Fault(502, "speech_upstream_failed");
  const language = upstreamLanguage(payload?.results?.[0]?.languageCode);
  return { text, ...(language ? { language } : {}) };
}

async function transcribeAmazon(runtime: Runtime, adapter: SpeechAdapter, audio: SpeechAudio, source: string, signal: AbortSignal) {
  if (!runtime.openSpeechSocket) throw new Fault(503, "speech_transport_unavailable");
  const languageCode = mappedSpeechLanguage(source, {
    zh: "zh-CN", yue: "zh-HK", en: "en-US", ja: "ja-JP", ko: "ko-KR", de: "de-DE", fr: "fr-FR",
    es: "es-ES", pt: "pt-PT", it: "it-IT", ru: "ru-RU", ar: "ar-SA", hi: "hi-IN",
  });
  if (!languageCode) throw new Fault(400, "speech_language_required");
  if (!adapter.secondary) throw new Fault(503, "speech_key_missing");
  const url = await amazonPresignedUrl(adapter.endpoint, adapter.key!, adapter.secondary, languageCode);
  validateSpeechUpstream(runtime, url);
  let socket;
  try {
    socket = await runtime.openSpeechSocket(url, { Origin: "https://localhost" }, signal);
  } catch (error) {
    if (error instanceof Fault) throw error;
    if (error instanceof UpstreamSocketError) throw socketStatusFault(error);
    throw new Fault(502, "speech_upstream_failed");
  }
  const pcm = wavPcmBytes(audio);
  try {
    const chunkBytes = 3200;
    for (let offset = 0; offset < pcm.length; offset += chunkBytes) {
      socket.send(encodeAudioEvent(pcm.subarray(offset, offset + chunkBytes)));
    }
    socket.send(encodeAudioEvent(new Uint8Array()));
    const finalResults = new Map<string, string>();
    let closed = false;
    for (;;) {
      let message: UpstreamSocketMessage;
      try { message = await socket.next(signal); }
      catch (error) {
        if (error instanceof UpstreamSocketError && /closed/i.test(error.message)) {
          closed = true;
          break;
        }
        throw error;
      }
      if (typeof message === "string") throw new Fault(502, "speech_upstream_failed");
      let event;
      try { event = decodeAwsEvent(message); }
      catch { throw new Fault(502, "speech_upstream_failed"); }
      if (event.headers[":message-type"] === "exception") {
        const detail = `${event.headers[":event-type"] ?? ""} ${new TextDecoder().decode(event.payload)}`;
        if (/auth|credential|signature|access.?key|security.?token|unauthor|not authorized/i.test(detail)) {
          throw new Fault(502, "speech_upstream_auth");
        }
        if (/limit|quota|throttl|too many|exceed/i.test(detail)) throw new Fault(429, "speech_upstream_limit");
        throw new Fault(400, "speech_format");
      }
      if (event.headers[":event-type"] !== "TranscriptEvent") continue;
      let payload: { Transcript?: { Results?: {
        ResultId?: string; IsPartial?: boolean; Alternatives?: { Transcript?: unknown }[];
      }[] } };
      try { payload = JSON.parse(new TextDecoder().decode(event.payload)); }
      catch { throw new Fault(502, "speech_upstream_failed"); }
      for (const [index, result] of (payload.Transcript?.Results ?? []).entries()) {
        const text = result.Alternatives?.[0]?.Transcript;
        if (result.IsPartial !== true && typeof text === "string") finalResults.set(result.ResultId ?? String(index), text);
      }
    }
    if (!closed) throw new Fault(502, "speech_upstream_failed");
    const transcript = Array.from(finalResults.values()).join(" ").trim();
    if (!transcript) throw new Fault(400, "speech_empty");
    return { text: transcript };
  } finally {
    socket.close();
  }
}

function pollDelay(runtime: Runtime, signal: AbortSignal) {
  const delay = Math.max(1, runtime.speechPollIntervalMs ?? 250);
  return abortableDelay(delay, signal);
}

async function cleanupSpeechResource(runtime: Runtime, url: URL, headers: Headers) {
  await speechTextRequest(runtime, url, "DELETE", headers, undefined, AbortSignal.timeout(3000)).catch(() => {});
}

async function transcribeAssemblyAi(runtime: Runtime, adapter: SpeechAdapter, audio: SpeechAudio, signal: AbortSignal) {
  const base = adapter.endpoint.replace(/\/+$/, "");
  const headers = new Headers({ Authorization: adapter.key!, "Content-Type": "application/octet-stream" });
  const upload = await speechJsonRequest(runtime, new URL(base + "/upload"), headers,
    new Blob([audio.bytes], { type: "audio/wav" }), signal);
  if (typeof upload?.upload_url !== "string" || !upload.upload_url) throw new Fault(502, "speech_upstream_failed");
  const jsonHeaders = new Headers({ Authorization: adapter.key!, "Content-Type": "application/json", Accept: "application/json" });
  const submitted = await speechJsonRequest(runtime, new URL(base + "/transcript"), jsonHeaders,
    JSON.stringify({ audio_url: upload.upload_url, speech_models: [adapter.model], language_detection: true }), signal);
  const id = submitted?.id;
  if (typeof id !== "string" || !id) throw new Fault(502, "speech_upstream_failed");
  const transcriptUrl = new URL(base + "/transcript/" + encodeURIComponent(id));
  try {
    for (;;) {
      const job = await speechJsonRead(runtime, transcriptUrl,
        new Headers({ Authorization: adapter.key!, Accept: "application/json" }), signal);
      if (job?.status === "completed") {
        if (typeof job.text !== "string") throw new Fault(502, "speech_upstream_failed");
        const language = upstreamLanguage(job.language_code);
        return { text: job.text.trim(), ...(language ? { language } : {}) };
      }
      if (job?.status === "error") {
        if (/auth|unauthor|credential/i.test(String(job.error))) throw new Fault(502, "speech_upstream_auth");
        if (/limit|quota|concurrent|429/i.test(String(job.error))) throw new Fault(429, "speech_upstream_limit");
        if (/audio|duration|format/i.test(String(job.error))) throw new Fault(400, "speech_format");
        throw new Fault(502, "speech_upstream_failed");
      }
      await pollDelay(runtime, signal);
    }
  } finally {
    await cleanupSpeechResource(runtime, transcriptUrl, new Headers({ Authorization: adapter.key! }));
  }
}

async function transcribeSpeechmatics(runtime: Runtime, adapter: SpeechAdapter, audio: SpeechAudio, source: string, signal: AbortSignal) {
  const language = mappedSpeechLanguage(source, { zh: "cmn", yue: "yue", en: "en" });
  if (!language) throw new Fault(400, "speech_language_required");
  const url = new URL(adapter.endpoint);
  url.searchParams.set("wait", "45");
  url.searchParams.set("format", "txt");
  const form = new FormData();
  form.set("config", JSON.stringify({
    type: "transcription", transcription_config: { language, model: adapter.model },
  }));
  form.set("data_file", new Blob([audio.bytes], { type: "audio/wav" }), "recording.wav");
  let jobId = "";
  try {
    const payload = await speechJsonRequest(runtime, url,
      new Headers({ Authorization: "Bearer " + adapter.key, Accept: "application/json" }), form, signal);
    jobId = typeof payload?.id === "string" ? payload.id : "";
    const raw = payload?.transcript;
    const text = typeof raw === "string" ? raw : typeof raw?.txt === "string" ? raw.txt : "";
    if (!text) {
      const detail = JSON.stringify(payload?.job ?? payload?.error ?? "");
      if (/auth|unauthor|key/i.test(detail)) throw new Fault(502, "speech_upstream_auth");
      if (/limit|quota|concurrent/i.test(detail)) throw new Fault(429, "speech_upstream_limit");
      if (/audio|format|duration/i.test(detail)) throw new Fault(400, "speech_format");
      throw new Fault(502, "speech_upstream_failed");
    }
    return { text: text.trim() };
  } finally {
    if (jobId) {
      await cleanupSpeechResource(runtime,
        new URL(adapter.endpoint.replace(/\/+$/, "") + "/" + encodeURIComponent(jobId)),
        new Headers({ Authorization: "Bearer " + adapter.key! }));
    }
  }
}

async function transcribeSoniox(runtime: Runtime, adapter: SpeechAdapter, audio: SpeechAudio, source: string, signal: AbortSignal) {
  const base = adapter.endpoint.replace(/\/+$/, "");
  const auth = new Headers({ Authorization: "Bearer " + adapter.key });
  const form = new FormData();
  form.set("file", new Blob([audio.bytes], { type: "audio/wav" }), "recording.wav");
  const uploaded = await speechJsonRequest(runtime, new URL(base + "/files"), auth, form, signal);
  const fileId = uploaded?.id;
  if (typeof fileId !== "string" || !fileId) throw new Fault(502, "speech_upstream_failed");
  let transcriptionId = "";
  try {
    const language = speechLanguage(source);
    const submitted = await speechJsonRequest(runtime, new URL(base + "/transcriptions"),
      new Headers({ Authorization: "Bearer " + adapter.key, "Content-Type": "application/json" }),
      JSON.stringify({
        model: adapter.model, file_id: fileId,
        ...(language ? { language_hints: [language] } : { enable_language_identification: true }),
      }), signal);
    transcriptionId = typeof submitted?.id === "string" ? submitted.id : "";
    if (!transcriptionId) throw new Fault(502, "speech_upstream_failed");
    const jobUrl = new URL(base + "/transcriptions/" + encodeURIComponent(transcriptionId));
    for (;;) {
      const job = await speechJsonRead(runtime, jobUrl,
        new Headers({ Authorization: "Bearer " + adapter.key, Accept: "application/json" }), signal);
      if (job?.status === "completed") {
        const transcript = await speechJsonRead(runtime, new URL(jobUrl.href + "/transcript"),
          new Headers({ Authorization: "Bearer " + adapter.key, Accept: "application/json" }), signal);
        if (typeof transcript?.text !== "string") throw new Fault(502, "speech_upstream_failed");
        return { text: transcript.text.trim() };
      }
      if (job?.status === "error" || job?.status === "failed") {
        const detail = String(job.error_message ?? job.error ?? "");
        if (/auth|unauthor|key/i.test(detail)) throw new Fault(502, "speech_upstream_auth");
        if (/limit|quota|429/i.test(detail)) throw new Fault(429, "speech_upstream_limit");
        if (/audio|format|duration/i.test(detail)) throw new Fault(400, "speech_format");
        throw new Fault(502, "speech_upstream_failed");
      }
      await pollDelay(runtime, signal);
    }
  } finally {
    if (transcriptionId) {
      await cleanupSpeechResource(runtime,
        new URL(base + "/transcriptions/" + encodeURIComponent(transcriptionId)), auth);
    }
    await cleanupSpeechResource(runtime, new URL(base + "/files/" + encodeURIComponent(fileId)), auth);
  }
}

async function transcribeRevAi(runtime: Runtime, adapter: SpeechAdapter, audio: SpeechAudio, source: string, signal: AbortSignal) {
  const language = speechLanguage(source);
  if (!language) throw new Fault(400, "speech_language_required");
  const base = adapter.endpoint.replace(/\/+$/, "");
  const form = new FormData();
  form.set("media", new Blob([audio.bytes], { type: "audio/wav" }), "recording.wav");
  form.set("options", JSON.stringify({ transcriber: adapter.model, language }));
  const submitted = await speechJsonRequest(runtime, new URL(base + "/jobs"),
    new Headers({ Authorization: "Bearer " + adapter.key, Accept: "application/json" }), form, signal);
  const id = submitted?.id;
  if (typeof id !== "string" || !id) throw new Fault(502, "speech_upstream_failed");
  const jobUrl = new URL(base + "/jobs/" + encodeURIComponent(id));
  try {
    for (;;) {
      const job = await speechJsonRead(runtime, jobUrl,
        new Headers({ Authorization: "Bearer " + adapter.key, Accept: "application/json" }), signal);
      if (job?.status === "transcribed") {
        const text = await speechTextRequest(runtime, new URL(jobUrl.href + "/transcript"), "GET",
          new Headers({ Authorization: "Bearer " + adapter.key, Accept: "text/plain" }), undefined, signal);
        return { text: text.trim() };
      }
      if (job?.status === "failed") {
        const detail = String(job.failure_detail ?? job.failure ?? "");
        if (/auth|unauthor|token/i.test(detail)) throw new Fault(502, "speech_upstream_auth");
        if (/limit|quota|429/i.test(detail)) throw new Fault(429, "speech_upstream_limit");
        if (/audio|format|duration/i.test(detail)) throw new Fault(400, "speech_format");
        throw new Fault(502, "speech_upstream_failed");
      }
      await pollDelay(runtime, signal);
    }
  } finally {
    await cleanupSpeechResource(runtime, jobUrl, new Headers({ Authorization: adapter.key! }));
  }
}

function upstreamLanguage(value: unknown) {
  return typeof value === "string" && /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(value) ? value : undefined;
}

export async function transcribeSpeech(runtime: Runtime, adapter: SpeechAdapter, audio: SpeechAudio,
  source: string, signal: AbortSignal): Promise<SpeechResult> {
  if (adapter.provider === "doubao") return transcribeDoubao(runtime, adapter, audio, source, signal);
  if (adapter.provider === "deepgram") return transcribeDeepgram(runtime, adapter, audio, source, signal);
  if (adapter.provider === "alibaba") return transcribeAlibaba(runtime, adapter, audio, source, signal);
  if (adapter.provider === "baidu") return transcribeBaidu(runtime, adapter, audio, signal);
  if (adapter.provider === "azure") return transcribeAzure(runtime, adapter, audio, source, signal);
  if (adapter.provider === "iflytek") return transcribeIflytek(runtime, adapter, audio, source, signal);
  if (adapter.provider === "google") return transcribeGoogle(runtime, adapter, audio, source, signal);
  if (adapter.provider === "amazon") return transcribeAmazon(runtime, adapter, audio, source, signal);
  if (adapter.provider === "assemblyai") return transcribeAssemblyAi(runtime, adapter, audio, signal);
  if (adapter.provider === "speechmatics") return transcribeSpeechmatics(runtime, adapter, audio, source, signal);
  if (adapter.provider === "soniox") return transcribeSoniox(runtime, adapter, audio, source, signal);
  if (adapter.provider === "revai") return transcribeRevAi(runtime, adapter, audio, source, signal);
  const { url, headers, body } = await prepareSpeechRequest(adapter, audio, source);
  validateSpeechUpstream(runtime, url);
  signal.throwIfAborted();
  // Serialize with the platform that created the FormData. Node's DNS-pinned
  // fetch uses a separate Undici instance with its own FormData implementation.
  const outgoing = new Headers(headers);
  let payloadBody: BodyInit = body;
  if (body instanceof FormData) {
    const multipart = new Response(body);
    outgoing.set("Content-Type", multipart.headers.get("Content-Type")!);
    payloadBody = await multipart.arrayBuffer();
  }
  signal.throwIfAborted();
  const response = await runtime.upstream(url, { method: "POST", headers: outgoing, body: payloadBody, signal, redirect: "manual" });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    if ([401, 403].includes(response.status)) throw new Fault(502, "speech_upstream_auth");
    if ([402, 429].includes(response.status)) throw new Fault(429, "speech_upstream_limit");
    if (response.status === 413) throw new Fault(413, "speech_too_large");
    if ([415, 422].includes(response.status)) throw new Fault(400, "speech_format");
    if ([408, 504].includes(response.status)) throw new Fault(503, "speech_timeout");
    throw new Fault(502, "speech_upstream_failed");
  }
  const bytes = await readSpeechBytes(response.body, 512 * 1024, signal, new Fault(502, "speech_upstream_failed"));
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new Fault(502, "speech_upstream_failed"); }
  let text: unknown;
  let language: string | undefined;
  if (adapter.provider === "tencent") {
    if (typeof payload?.Response?.Error?.Code === "string") throw tencentError(payload.Response.Error.Code);
    text = payload?.Response?.Result;
  } else {
    text = payload?.text;
    if (adapter.provider === "elevenlabs") {
      if (typeof payload?.language_probability !== "number" || payload.language_probability >= 0.5) {
        language = upstreamLanguage(payload?.language_code);
      }
    } else if (adapter.provider === "openai") {
      if (Array.isArray(payload?.languages) && payload.languages.length === 1) {
        language = upstreamLanguage(payload.languages[0]?.code);
      }
    } else {
      language = upstreamLanguage(payload?.language);
    }
  }
  if (typeof text !== "string") throw new Fault(502, "speech_upstream_failed");
  const transcript = text.trim();
  if (!transcript) throw new Fault(400, "speech_empty");
  if (transcript.length > 20_000) throw new Fault(502, "speech_upstream_failed");
  return { text: transcript, ...(language ? { language } : {}) };
}
