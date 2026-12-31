export const speechMaxBytes = 5 * 1024 * 1024;
export const speechMaxSeconds = 30;
export const speechFormats = ["audio/mp4", "audio/webm", "audio/ogg", "audio/wav"] as const;
export type SpeechMime = typeof speechFormats[number];

export const speechPresets = {
  compatible: { name: "OpenAI-compatible", model: "", endpoint: "" },
  openai: { name: "OpenAI", model: "gpt-transcribe", endpoint: "https://api.openai.com/v1/audio/transcriptions" },
  mistral: { name: "Mistral", model: "voxtral-mini-transcribe-3-0", endpoint: "https://api.mistral.ai/v1/audio/transcriptions" },
  elevenlabs: { name: "ElevenLabs", model: "scribe_v3", endpoint: "https://api.elevenlabs.io/v1/speech-to-text" },
  tencent: { name: "Tencent Cloud", model: "SentenceRecognition", endpoint: "https://asr.tencentcloudapi.com/" },
  doubao: { name: "Doubao Voice", model: "bigmodel", endpoint: "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream" },
  deepgram: { name: "Deepgram", model: "nova-3", endpoint: "https://api.deepgram.com/v1/listen" },
  alibaba: { name: "Alibaba Cloud Model Studio", model: "qwen3-asr-flash",
    endpoint: "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions" },
  baidu: { name: "Baidu Cloud", model: "qianfan-asr-v1",
    endpoint: "https://aip.baidubce.com/rest/2.0/speech/publiccloudspeech/v1/voice/server_api" },
  azure: { name: "Azure AI Speech", model: "Fast Transcription",
    endpoint: "https://YourResourceName.cognitiveservices.azure.com/speechtotext/transcriptions:transcribe?api-version=2025-10-15" },
  iflytek: { name: "iFlytek", model: "iat", endpoint: "wss://iat-api.xfyun.cn/v2/iat" },
  google: { name: "Google Cloud Speech-to-Text", model: "chirp_3",
    endpoint: "https://speech.googleapis.com/v2/projects/YOUR_PROJECT/locations/global/recognizers/_:recognize" },
  amazon: { name: "Amazon Transcribe", model: "Streaming",
    endpoint: "wss://transcribestreaming.us-east-1.amazonaws.com:8443/stream-transcription-websocket" },
  assemblyai: { name: "AssemblyAI", model: "assemblyai-stt-3-7", endpoint: "https://api.assemblyai.com/v2" },
  speechmatics: { name: "Speechmatics", model: "standard", endpoint: "https://eu1.asr.api.speechmatics.com/v2/jobs" },
  soniox: { name: "Soniox", model: "stt-async-v6", endpoint: "https://api.soniox.com/v1" },
  revai: { name: "Rev AI", model: "machine", endpoint: "https://api.rev.ai/speechtotext/v1" },
} as const;

export type SpeechProvider = keyof typeof speechPresets;
export function speechEndpointEditable(provider: SpeechProvider) {
  return provider === "alibaba" || provider === "azure" || provider === "google" || provider === "amazon" ||
    provider === "speechmatics";
}
export function speechProviderGroup(provider: SpeechProvider): "self_hosted" | "cloud" | "async" {
  if (provider === "compatible") return "self_hosted";
  if (provider === "assemblyai" || provider === "speechmatics" || provider === "soniox" || provider === "revai") return "async";
  return "cloud";
}
export type SpeechDestination = "self_hosted" | "gateway" | "cloud";
export type SpeechProfile = {
  id: string;
  revision: string;
  name: string;
  provider: SpeechProvider;
  model: string;
  models?: string[];
  origin: string;
  destination: SpeechDestination;
  processor: string;
  languageHints: boolean;
  cantoneseHint: boolean;
  formats: SpeechMime[];
  auto: boolean;
  languages: string[] | null;
};
export type SpeechAdminProfile = SpeechProfile & {
  endpoint: string;
  hasKey: boolean;
  hasSecondaryKey: boolean;
  appId?: string;
  resourceId?: string;
  disableVendorLogging: boolean;
  testedAt: number | null;
  selectable: boolean;
};
export type SpeechAdminState = { activeId: string | null; services: SpeechAdminProfile[] };
export type SpeechOptions = { defaultServiceId: string | null; services: SpeechProfile[] };
export type SpeechResult = { text: string; language?: string };
export type SpeechModelDiscovery = { models: string[]; asrModels: string[]; otherModels: string[] };

export function speechLanguage(code: string) {
  if (code === "auto") return "";
  if (["zh", "zh-CN", "zh-TW"].includes(code)) return "zh";
  if (/^yue(?:-|$)/.test(code)) return "yue";
  return /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(code) ? code.split("-")[0] : "";
}

export function speechMime(header: string): SpeechMime | undefined {
  const mime = header.split(";")[0].trim().toLowerCase();
  if (mime === "audio/x-wav" || mime === "audio/wave") return "audio/wav";
  return speechFormats.find(value => value === mime);
}
