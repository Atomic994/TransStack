import {
  ALIYUN_OCR_ENDPOINT,
  BAIDU_OCR_ENDPOINT,
  GOOGLE_VISION_ENDPOINT,
  MATHPIX_OCR_ENDPOINT,
  MISTRAL_OCR_ENDPOINT,
  OCR_SPACE_ENDPOINT,
  TENCENT_OCR_ENDPOINT,
  TEXTIN_OCR_ENDPOINT,
} from "./dedicatedOcr.ts";
import { speechPresets } from "./speech.ts";

export interface BuiltinUpstreamOrigin {
  origin: string;
  label: string;
  speechOnly?: boolean;
}

const builtinDefinitions: BuiltinUpstreamOrigin[] = [
  { origin: "https://api.openai.com", label: "OpenAI" },
  { origin: "https://api.anthropic.com", label: "Anthropic" },
  { origin: "https://generativelanguage.googleapis.com", label: "Google Gemini" },
  { origin: new URL(GOOGLE_VISION_ENDPOINT).origin, label: "Google Cloud Vision" },
  { origin: new URL(BAIDU_OCR_ENDPOINT).origin, label: "Baidu OCR" },
  { origin: new URL(TENCENT_OCR_ENDPOINT).origin, label: "Tencent Cloud OCR" },
  { origin: new URL(ALIYUN_OCR_ENDPOINT).origin, label: "Alibaba Cloud OCR" },
  { origin: new URL(TEXTIN_OCR_ENDPOINT).origin, label: "TextIn" },
  { origin: new URL(MATHPIX_OCR_ENDPOINT).origin, label: "Mathpix" },
  { origin: new URL(OCR_SPACE_ENDPOINT).origin, label: "OCR.Space" },
  { origin: new URL(MISTRAL_OCR_ENDPOINT).origin, label: "Mistral OCR" },
  { origin: new URL(speechPresets.elevenlabs.endpoint).origin, label: "ElevenLabs", speechOnly: true },
  { origin: "https://api.cartesia.ai", label: "Cartesia", speechOnly: true },
  { origin: new URL(speechPresets.tencent.endpoint).origin, label: "Tencent Cloud ASR", speechOnly: true },
  { origin: "https://openspeech.bytedance.com", label: "Doubao Voice", speechOnly: true },
  { origin: new URL(speechPresets.deepgram.endpoint).origin, label: "Deepgram", speechOnly: true },
  { origin: new URL(speechPresets.alibaba.endpoint).origin, label: "Alibaba Cloud Model Studio", speechOnly: true },
  { origin: new URL(speechPresets.baidu.endpoint).origin, label: "Baidu Cloud ASR", speechOnly: true },
  { origin: "https://iat-api.xfyun.cn", label: "iFlytek", speechOnly: true },
  { origin: "https://speech.googleapis.com", label: "Google Cloud Speech-to-Text", speechOnly: true },
  { origin: "https://transcribestreaming.us-east-1.amazonaws.com", label: "Amazon Transcribe", speechOnly: true },
  { origin: new URL(speechPresets.assemblyai.endpoint).origin, label: "AssemblyAI", speechOnly: true },
  { origin: new URL(speechPresets.speechmatics.endpoint).origin, label: "Speechmatics", speechOnly: true },
  { origin: new URL(speechPresets.soniox.endpoint).origin, label: "Soniox", speechOnly: true },
  { origin: new URL(speechPresets.revai.endpoint).origin, label: "Rev AI", speechOnly: true },
];

export const BUILTIN_UPSTREAM_ORIGINS: readonly BuiltinUpstreamOrigin[] = builtinDefinitions.filter(
  (item, index) => builtinDefinitions.findIndex(candidate => candidate.origin === item.origin) === index,
);
export const GENERIC_BUILTIN_UPSTREAM_ORIGINS = BUILTIN_UPSTREAM_ORIGINS.filter(item => !item.speechOnly);
export const BUILTIN_UPSTREAM_ORIGIN_SET = new Set(BUILTIN_UPSTREAM_ORIGINS.map(item => item.origin));

export function isBuiltinSpeechOrigin(url: URL) {
  const host = url.hostname.toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cognitiveservices\.azure\.com$/.test(host)
    || /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:[a-z0-9-]+)\.maas\.aliyuncs\.com$/.test(host)
    || /^transcribestreaming\.[a-z0-9-]+\.amazonaws\.com$/.test(host)
    || /^[a-z0-9-]+-speech\.googleapis\.com$/.test(host)
    || /^(?:eu1|eu2|us1)\.asr\.api\.speechmatics\.com$/.test(host);
}

export function isPublicHttpsOrigin(url: URL) {
  const host = url.hostname;
  return url.protocol === "https:" && !url.port && !url.username && !url.password && !url.search && !url.hash
    && host.includes(".") && !host.endsWith(".") && !host.includes("*") && !host.includes(":")
    && !/^[\d.]+$/.test(host) && !/[^a-z0-9.-]/i.test(host)
    && !/(?:^|\.)(localhost|local|internal|lan|home|arpa)$/.test(host);
}

export function normalizeOriginList(origins = "") {
  const normalized: string[] = [];
  for (const value of origins.split(",")) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    try {
      const url = new URL(trimmed);
      if (isPublicHttpsOrigin(url) && !normalized.includes(url.origin)) normalized.push(url.origin);
    } catch {
      // Ignore malformed deployment entries instead of breaking every request.
    }
  }
  return normalized;
}
