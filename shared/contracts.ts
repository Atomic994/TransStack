export const protocols = ["openai_completions", "openai_responses", "anthropic_messages", "google_gemini_content"] as const;
export type Protocol = typeof protocols[number];
export const translationTaskTypes = [
  "selection", "paragraph", "article", "social_post", "custom_region", "caption_batch",
] as const;
export type TranslationTaskType = typeof translationTaskTypes[number];
export type Role = "admin" | "user";
export interface Identity { id: string; username: string; role: Role; adminSetup?: "profile" | "password" }
export interface PublicModel {
  id: string;
  displayName: string;
  maxInput: number;
  maxOutput: number;
  capabilities: {
    streaming: boolean; systemInstruction: boolean; supportsUsage: boolean; vision: boolean; reasoningControl: boolean;
    completionTokenField?: "auto" | "max_tokens" | "max_completion_tokens";
  };
}
export interface ProviderTestResult {
  ok: boolean;
  statusCode: number | null;
  code: string;
  modelCount?: number;
  models?: string[];
  detail?: string;
}
export interface Domain { id: string; name: string }
export interface Preferences {
  sourceLanguage: string;
  targetLanguage: string;
  modelId: string;
  historyEnabled: boolean;
  autoTranslate: boolean;
  theme: "system" | "light" | "dark";
  themeExplicit?: boolean;
  uiLanguage: string;
  pinned: string[];
  recentSource: string[];
  recentTarget: string[];
  speechRate: number;
  speechVoice: string;
  ttsEnabled: boolean;
  ttsProvider: "browser" | "connected" | "standalone";
  ttsLanguage: string;
  ttsServiceId: string;
  ttsModel: string;
  ttsVoice: string;
  ttsFormat: "wav" | "mp3" | "opus" | "aac" | "flac" | "pcm";
  ttsAllowCloud: boolean;
  ttsFallbackBrowser: boolean;
  ttsCacheEnabled: boolean;
  ttsCacheLimitMb: number;
  ttsLowMemory: boolean;
  templateModels: Record<string, string | null>;
}
export const defaultPreferences: Preferences = {
  sourceLanguage: "auto", targetLanguage: "en", modelId: "", historyEnabled: false, autoTranslate: false,
  theme: "system", uiLanguage: "", pinned: [], recentSource: [], recentTarget: [], speechRate: 1, speechVoice: "",
  ttsEnabled: true, ttsProvider: "browser", ttsLanguage: "", ttsServiceId: "", ttsModel: "", ttsVoice: "",
  ttsFormat: "wav", ttsAllowCloud: false, ttsFallbackBrowser: true, ttsCacheEnabled: true, ttsCacheLimitMb: 64,
  ttsLowMemory: false,
  templateModels: {},
};
export interface TranslationRequest {
  requestId: string;
  text: string;
  sourceLanguage: string;
  targetLanguage: string;
  modelId?: string;
  actionId?: string;
  domainId?: string;
  saveHistory?: boolean;
  preserveLineBreaks?: boolean;
  contextText?: string;
}
export interface HistoryItem {
  id: string; request_id: string; source_text: string; output_text: string; source_language: string;
  detected_language: string | null; target_language: string; model_id: string; model_name: string;
  action_id: string; domain_id: string; favorite: number; created_at: number;
  action_name?: string | null;
  saved_automatically?: number;
  format: "text" | "markdown";
}

export interface HistoryFilterOptions {
  models: { id: string; name: string }[];
  actions: { id: string; name: string | null }[];
}
