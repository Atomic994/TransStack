export const ttsProviders = ["compatible", "openai", "elevenlabs", "cartesia"] as const;
export type TtsProviderId = typeof ttsProviders[number];

export const ttsResponseFormats = ["wav", "mp3", "opus", "aac", "flac", "pcm"] as const;
export type TtsResponseFormat = typeof ttsResponseFormats[number];

export const ttsErrorCodes = [
  "tts_not_configured",
  "tts_model_not_found",
  "tts_voice_not_found",
  "tts_unsupported",
  "tts_upstream_auth_failed",
  "tts_upstream_not_found",
  "tts_upstream_rate_limited",
  "tts_upstream_timeout",
  "tts_upstream_unreachable",
  "tts_upstream_invalid_audio",
  "tts_upstream_response_too_large",
  "tts_memory_exceeded",
  "tts_cancelled",
  "tts_quota_exceeded",
  "tts_provider_disabled",
] as const;
export type TtsErrorCode = typeof ttsErrorCodes[number];

export type TtsCapabilities = {
  streaming: boolean;
  voices: boolean;
  voiceClone: boolean;
  voiceDesign: boolean;
  languages: boolean;
  instructions: boolean;
  refAudio: boolean;
  refText: boolean;
  formats: TtsResponseFormat[];
  maxInputChars: number;
  estimatedCostPerMillionChars?: number;
  remoteReferenceAudio?: boolean;
};

export interface TtsProviderProfile {
  id: string;
  name: string;
  provider: TtsProviderId;
  models: string[];
  voices: string[];
  languages: string[];
  capabilities: TtsCapabilities;
}

export type TtsModelDiscovery = { models: string[]; ttsModels: string[]; otherModels: string[] };

export interface TtsSpeechRequest {
  requestId: string;
  model?: string;
  input: string;
  language?: string;
  voice?: string;
  responseFormat?: TtsResponseFormat;
  speed?: number;
  instructions?: string;
  stream?: boolean;
  refAudio?: string;
  refText?: string;
  source?: "selection" | "paragraph" | "article" | "dictionary" | "translation" | "test";
  clientVersion?: string;
}

export interface TtsAudioResult {
  requestId: string;
  bytes: Uint8Array;
  mimeType: string;
  format: TtsResponseFormat;
  durationMs: number | null;
  sampleRate: number | null;
  voice: string;
  model: string;
  provider: TtsProviderId;
  usage: {
    characters: number;
    estimatedCost: number | null;
    estimated: boolean;
  };
  cacheHit: boolean;
  warnings: string[];
}

export const ttsPresets: Record<TtsProviderId, {
  name: string;
  endpoint: string;
  models: string[];
  voices: string[];
  capabilities: TtsCapabilities;
}> = {
  compatible: {
    name: "OpenAI-compatible",
    endpoint: "",
    models: [],
    voices: [],
    capabilities: {
      streaming: false, voices: true, voiceClone: false, voiceDesign: false, languages: false,
      instructions: false, refAudio: false, refText: false,
      formats: ["wav", "mp3"], maxInputChars: 4096,
    },
  },
  openai: {
    name: "OpenAI",
    endpoint: "https://api.openai.com/v1",
    models: ["gpt-4o-mini-tts", "tts-1", "tts-1-hd"],
    voices: ["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer"],
    capabilities: {
      streaming: true, voices: true, voiceClone: false, voiceDesign: false, languages: false,
      instructions: true, refAudio: false, refText: false,
      formats: ["mp3", "opus", "aac", "flac", "wav", "pcm"], maxInputChars: 4096,
    },
  },
  elevenlabs: {
    name: "ElevenLabs",
    endpoint: "https://api.elevenlabs.io",
    models: ["eleven_multilingual_v2", "eleven_turbo_v2_5"],
    voices: ["21m00Tcm4TlvDq8ikWAM", "EXAVITQu4vr4xnSDxMaL", "pNInz6obpgDQGcFmaJgB"],
    capabilities: {
      streaming: false, voices: true, voiceClone: false, voiceDesign: false, languages: true,
      instructions: false, refAudio: false, refText: false,
      formats: ["mp3"], maxInputChars: 5000,
    },
  },
  cartesia: {
    name: "Cartesia",
    endpoint: "https://api.cartesia.ai",
    models: ["sonic-2", "sonic-turbo"],
    voices: ["694f9389-aac1-45b6-b726-9d9369183238", "a0e99841-438c-4a64-b679-ae501e7d6091"],
    capabilities: {
      streaming: false, voices: true, voiceClone: false, voiceDesign: false, languages: true,
      instructions: false, refAudio: false, refText: false,
      formats: ["mp3"], maxInputChars: 5000,
    },
  },
};

export const ttsMaxInputChars = 6000;
export const ttsMaxAudioBytes = 8 * 1024 * 1024;

export function ttsMime(format: TtsResponseFormat) {
  switch (format) {
    case "wav": return "audio/wav";
    case "mp3": return "audio/mpeg";
    case "opus": return "audio/ogg";
    case "aac": return "audio/aac";
    case "flac": return "audio/flac";
    case "pcm": return "audio/L16";
  }
}

export function ttsFormatFromMime(value: string): TtsResponseFormat | null {
  const mime = value.split(";", 1)[0].trim().toLowerCase();
  if (["audio/wav", "audio/x-wav", "audio/wave"].includes(mime)) return "wav";
  if (["audio/mpeg", "audio/mp3"].includes(mime)) return "mp3";
  if (["audio/ogg", "audio/opus"].includes(mime)) return "opus";
  if (["audio/aac", "audio/mp4", "audio/m4a"].includes(mime)) return "aac";
  if (mime === "audio/flac") return "flac";
  if (["audio/l16", "audio/pcm", "audio/raw"].includes(mime)) return "pcm";
  return null;
}

export function looksLikeAudio(bytes: Uint8Array, format: TtsResponseFormat) {
  if (!bytes.length) return false;
  const ascii = (offset: number, value: string) =>
    offset + value.length <= bytes.length && [...value].every((char, index) => bytes[offset + index] === char.charCodeAt(0));
  switch (format) {
    case "wav":
      return bytes.length >= 12 && ascii(0, "RIFF") && ascii(8, "WAVE");
    case "mp3":
      return ascii(0, "ID3") || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    case "opus":
      return ascii(0, "OggS");
    case "flac":
      return ascii(0, "fLaC");
    case "aac":
      return (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) ||
        (bytes.length >= 8 && ascii(4, "ftyp"));
    case "pcm":
      return bytes.length >= 2;
  }
}

export function normalizeTtsProviderId(value: unknown): TtsProviderId {
  return ttsProviders.includes(value as TtsProviderId) ? value as TtsProviderId : "compatible";
}

export function normalizeTtsFormat(value: unknown): TtsResponseFormat {
  return ttsResponseFormats.includes(value as TtsResponseFormat) ? value as TtsResponseFormat : "wav";
}

export function normalizeTtsEndpoint(value: string, provider: TtsProviderId) {
  const preset = ttsPresets[provider];
  const raw = value.trim() || preset.endpoint;
  if (!raw) throw new Error("tts_not_configured");
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("tts_not_configured"); }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("tts_not_configured");
  }
  const path = url.pathname.replace(/\/+$/, "");
  if (provider === "elevenlabs" || provider === "cartesia") {
    url.pathname = path.startsWith("/v1") ? "/v1" : "/v1";
  } else if (path.endsWith("/audio/speech")) {
    url.pathname = path;
  } else if (path.endsWith("/v1")) {
    url.pathname = path + "/audio/speech";
  } else {
    url.pathname = (path || "") + "/v1/audio/speech";
  }
  return url.href;
}

export function ttsCacheKey(input: {
  scope: string;
  text: string;
  language: string;
  provider: string;
  model: string;
  voice: string;
  speed: number;
  style: string;
  format: string;
  version?: string;
}) {
  return JSON.stringify([
    input.scope, input.text.normalize("NFC"), input.language || "", input.provider, input.model,
    input.voice || "", input.speed, input.style || "", input.format, input.version || "v1",
  ]);
}

export function unsupportedTtsFields(
  request: Pick<TtsSpeechRequest, "voice" | "language" | "instructions" | "refAudio" | "refText" | "stream">,
  capabilities: Pick<TtsCapabilities, "voices" | "languages" | "instructions" | "refAudio" | "refText" | "streaming">,
) {
  const unsupported: string[] = [];
  if (request.voice && !capabilities.voices) unsupported.push("voice");
  if (request.language && !capabilities.languages) unsupported.push("language");
  if (request.instructions && !capabilities.instructions) unsupported.push("instructions");
  if (request.refAudio && !capabilities.refAudio) unsupported.push("ref_audio");
  if (request.refText && !capabilities.refText) unsupported.push("ref_text");
  if (request.stream && !capabilities.streaming) unsupported.push("stream");
  return unsupported;
}

export function splitTtsSegments(text: string, options: { maxChars?: number; lowMemory?: boolean } = {}) {
  const maxChars = Math.max(40, Math.min(options.lowMemory ? 120 : 360, options.maxChars ?? 360));
  const source = String(text ?? "").replace(/\r\n?/g, "\n").trim();
  if (!source) return [];
  const protectedTokens: string[] = [];
  const masked = source.replace(
    /(?:https?:\/\/[^\s]+|\b\d+(?:[.,:/-]\d+)*\s?(?:%|[A-Za-z°℃]+)?|[\p{L}\p{N}_-]+\/[A-Za-z0-9._-]+)/gu,
    match => `\uE000${protectedTokens.push(match) - 1}\uE001`,
  );
  const units = masked.split(/(?<=[.!?。！？；;])\s+|\n+/u).filter(Boolean);
  const segments: string[] = [];
  for (const unit of units) {
    const restored = unit.replace(/\uE000(\d+)\uE001/g, (_, index) => protectedTokens[Number(index)] ?? "");
    if ([...restored].length <= maxChars) {
      segments.push(restored.trim());
      continue;
    }
    let current = "";
    for (const part of restored.split(/(?<=[,，、:：])\s*/u)) {
      if ([...part].length > maxChars) {
        if (current.trim()) segments.push(current.trim());
        current = "";
        const chars = [...part];
        for (let index = 0; index < chars.length; index += maxChars) segments.push(chars.slice(index, index + maxChars).join("").trim());
      } else if ([...current + part].length > maxChars) {
        if (current.trim()) segments.push(current.trim());
        current = part;
      } else {
        current += part;
      }
    }
    if (current.trim()) segments.push(current.trim());
  }
  return segments.filter(Boolean);
}

export function estimateTtsDurationMs(bytes: Uint8Array, format: TtsResponseFormat) {
  if (format !== "wav" || bytes.length < 44) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const byteRate = view.getUint32(28, true);
  if (!byteRate) return null;
  return Math.max(0, Math.round(((bytes.length - 44) / byteRate) * 1000));
}

export function wavSampleRate(bytes: Uint8Array) {
  if (!looksLikeAudio(bytes, "wav") || bytes.length < 28) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(24, true) || null;
}
