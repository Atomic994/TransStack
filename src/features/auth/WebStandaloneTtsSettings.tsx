import { useEffect, useRef, useState, type FormEvent } from "react";
import { label as l } from "@/i18n/ui";
import { ApiError, humanError } from "@/lib/api";
import {
  ttsPresets, ttsProviders, ttsResponseFormats, type TtsCapabilities, type TtsProviderId,
  type TtsResponseFormat,
} from "../../../shared/tts";
import type { Preferences } from "../../../shared/contracts";
import {
  clearWebTtsProviderKey, deleteWebTtsProvider, discoverWebTtsModels, getWebTtsProvider,
  getWebTtsProviderSummary, normalizeWebTtsProvider, saveWebTtsProvider, testWebTtsProvider,
  type WebTtsKind, type WebTtsProviderPublic, type WebTtsProviderRecord,
} from "@/features/tts/webTtsProvider";

type Draft = {
  name: string;
  provider: TtsProviderId;
  kind: WebTtsKind;
  baseUrl: string;
  apiKey: string;
  clearKey: boolean;
  modelId: string;
  voice: string;
  language: string;
  responseFormat: TtsResponseFormat;
  speed: number;
  timeoutMs: number;
  enabled: boolean;
  allowVoiceClone: boolean;
  allowRemoteReferenceAudio: boolean;
  capabilities: TtsCapabilities;
};

function emptyDraft(provider: TtsProviderId = "compatible"): Draft {
  const preset = ttsPresets[provider];
  return {
    name: preset.name,
    provider,
    kind: provider === "compatible" ? "openai_compatible" : "cloud",
    baseUrl: preset.endpoint,
    apiKey: "",
    clearKey: false,
    modelId: preset.models[0] ?? "",
    voice: preset.voices[0] ?? "",
    language: "",
    responseFormat: preset.capabilities.formats[0],
    speed: 1,
    timeoutMs: 60_000,
    enabled: true,
    allowVoiceClone: false,
    allowRemoteReferenceAudio: false,
    capabilities: { ...preset.capabilities, formats: [...preset.capabilities.formats] },
  };
}

function draftFromProvider(provider: WebTtsProviderPublic): Draft {
  return {
    name: provider.name, provider: provider.provider, kind: provider.kind, baseUrl: provider.baseUrl,
    apiKey: "", clearKey: false, modelId: provider.modelId, voice: provider.voice, language: provider.language,
    responseFormat: provider.responseFormat, speed: provider.speed, timeoutMs: provider.timeoutMs,
    enabled: provider.enabled, allowVoiceClone: provider.allowVoiceClone,
    allowRemoteReferenceAudio: provider.allowRemoteReferenceAudio,
    capabilities: { ...provider.capabilities, formats: [...provider.capabilities.formats] },
  };
}

function errorMessage(error: unknown) {
  const code = error instanceof Error ? error.message : "tts_upstream_unreachable";
  const status = (error as { httpStatus?: number })?.httpStatus;
  const contentType = (error as { contentType?: string })?.contentType;
  return [
    status ? `HTTP ${status}` : "",
    contentType || "",
    humanError(new ApiError(status ?? 400, code)),
  ].filter(Boolean).join(" · ");
}

function networkWarning(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:") return "";
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname)
      ? l("回环 HTTP 地址仅应用于本机受信服务（例如 oMLX 或本机 OpenAI 兼容服务）。",
        "Loopback HTTP is for trusted local services only (such as oMLX or a local OpenAI-compatible service).")
      : l("安全警告：这是局域网 HTTP 地址。密钥只会发送到这个地址；仅在你信任该网络和 Provider 时使用。",
        "Security warning: this is a LAN HTTP address. The key is sent only to this address; use it only when you trust the network and Provider.");
  } catch {
    return "";
  }
}

export default function WebStandaloneTtsSettings({
  userId, values, update,
}: {
  userId: string;
  values: Preferences;
  update: (change: Partial<Preferences>) => Promise<boolean>;
}) {
  const [summary, setSummary] = useState<WebTtsProviderPublic | null>();
  const [draft, setDraft] = useState<Draft>(() => emptyDraft());
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [discovered, setDiscovered] = useState<string[]>([]);
  const [discoveredOther, setDiscoveredOther] = useState(0);
  const [selectedModel, setSelectedModel] = useState("");
  const [testText, setTestText] = useState("This is a short TTS connection test.");
  const [testUrl, setTestUrl] = useState("");
  const testAudio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let active = true;
    void getWebTtsProviderSummary(userId).then(record => {
      if (!active) return;
      setSummary(record);
      if (record) setDraft(draftFromProvider(record));
    }).catch(failure => { if (active) setError(errorMessage(failure)); });
    return () => { active = false; };
  }, [userId]);

  useEffect(() => () => {
    if (testUrl) URL.revokeObjectURL(testUrl);
  }, [testUrl]);

  function changeProvider(next: TtsProviderId) {
    const preset = ttsPresets[next];
    setDraft(current => ({
      ...current,
      provider: next,
      kind: next === "compatible" ? current.kind : "cloud",
      name: current.name === ttsPresets[current.provider].name ? preset.name : current.name,
      baseUrl: preset.endpoint || current.baseUrl,
      modelId: preset.models[0] ?? current.modelId,
      voice: preset.voices[0] ?? current.voice,
      responseFormat: preset.capabilities.formats[0],
      capabilities: { ...preset.capabilities, formats: [...preset.capabilities.formats] },
    }));
  }

  function changeCapability(key: keyof TtsCapabilities, value: boolean) {
    setDraft(current => ({
      ...current,
      capabilities: { ...current.capabilities, [key]: value },
    }));
  }

  async function networkRecord(allowMissingModel = false): Promise<WebTtsProviderRecord> {
    const saved = await getWebTtsProvider(userId);
    const config = normalizeWebTtsProvider(draft, saved ?? undefined, { allowMissingModel });
    const entered = draft.apiKey.trim();
    const sameScope = Boolean(saved && saved.baseUrl === config.baseUrl && saved.provider === config.provider);
    return { ...config, apiKey: entered || (sameScope ? saved?.apiKey ?? "" : ""), updatedAt: Date.now() };
  }

  async function discover() {
    if (busy) return;
    setBusy(true); setError(""); setStatus(l("正在请求 /v1/models…", "Requesting /v1/models…"));
    try {
      const result = await discoverWebTtsModels(await networkRecord(true));
      setDiscovered(result.ttsModels);
      setDiscoveredOther(result.otherModels.length);
      setSelectedModel(result.ttsModels[0] ?? "");
      setStatus(l(`发现 ${result.models.length} 个模型，其中 ${result.ttsModels.length} 个 TTS 候选。模型名称仅作候选，仍需实际语音测试。`,
        `Found ${result.models.length} model(s), including ${result.ttsModels.length} TTS candidate(s). Names are candidates only; test speech is still required.`));
    } catch (failure) {
      setError(errorMessage(failure));
      setStatus("");
    } finally { setBusy(false); }
  }

  async function test() {
    if (busy) return;
    setBusy(true); setError(""); setStatus(l("正在请求 /v1/audio/speech…", "Requesting /v1/audio/speech…"));
    if (testUrl) URL.revokeObjectURL(testUrl);
    setTestUrl("");
    try {
      const result = await testWebTtsProvider(await networkRecord(), testText.trim() || "Connection test.");
      const blob = new Blob([result.bytes], { type: result.mimeType });
      const url = URL.createObjectURL(blob);
      setTestUrl(url);
      setStatus([
        `HTTP ${result.statusCode}`, result.contentType,
        `${l("首包", "first byte")} ${result.firstByteMs} ms`, `${l("总时长", "total")} ${result.totalMs} ms`,
        `${result.byteLength} B`, result.model, result.voice,
      ].filter(Boolean).join(" · "));
    } catch (failure) {
      setError(errorMessage(failure));
      setStatus("");
    } finally { setBusy(false); }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(""); setStatus("");
    try {
      const saved = await saveWebTtsProvider(userId, {
        ...draft,
        voice: draft.capabilities.voices ? draft.voice : "",
        language: draft.capabilities.languages ? draft.language : "",
        allowVoiceClone: draft.capabilities.voiceClone && draft.allowVoiceClone,
        ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
        clearKey: draft.clearKey,
        allowRemoteReferenceAudio: draft.capabilities.refAudio && draft.allowRemoteReferenceAudio && draft.capabilities.remoteReferenceAudio === true,
      });
      setSummary(saved);
      setDraft(draftFromProvider(saved));
      await update({
        ttsEnabled: true, ttsProvider: "standalone", ttsServiceId: `${saved.provider}:${saved.baseUrl}`,
        ttsModel: saved.modelId, ttsVoice: saved.voice, ttsLanguage: saved.language, ttsFormat: saved.responseFormat,
      });
      setStatus(l("Standalone TTS 已保存。密钥只以加密形式保存在当前浏览器，不进入偏好、导出或 DOM。",
        "Standalone TTS saved. The key is stored encrypted in this browser only and never enters preferences, exports or the DOM."));
    } catch (failure) {
      setError(errorMessage(failure));
    } finally { setBusy(false); }
  }

  async function clearKey() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const saved = await clearWebTtsProviderKey(userId);
      setSummary(saved);
      setDraft(current => ({ ...current, apiKey: "", clearKey: false }));
      setStatus(l("已清除当前浏览器保存的 TTS API Key。", "The TTS API key saved in this browser was cleared."));
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await deleteWebTtsProvider(userId);
      setSummary(null);
      setDraft(emptyDraft());
      if (values.ttsProvider === "standalone") await update({ ttsProvider: "browser", ttsServiceId: "" });
      setStatus(l("已删除此浏览器中的 Standalone TTS 配置和密钥。", "The Standalone TTS configuration and key were removed from this browser."));
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  const caps = draft.capabilities;
  const warning = networkWarning(draft.baseUrl);
  return <section className="surface settings-card form-stack">
    <h4>{l("网页 Standalone TTS（本机直连）", "Web Standalone TTS (direct)" )}</h4>
    <p className="muted">
      {l("适用于 oMLX、mlx-audio、OpenAI-compatible 与云端原生接口。Provider 必须允许当前页面 CORS。",
        "For oMLX, mlx-audio, OpenAI-compatible and native cloud endpoints. The Provider must allow CORS from this page.")}
      {" "}
      {l("语言字段未声明支持时不发送，由模型自动识别；其他未声明扩展字段会直接拒绝，不会静默丢弃。",
        "Unsupported defaults are omitted, while explicit voice, language, instructions, ref_audio and ref_text requests are rejected instead of silently dropped.")}
    </p>
    {summary && <div className="surface settings-card">
      <strong>{summary.name}</strong>
      <p className="muted">{summary.kind} · {summary.provider} · {summary.baseUrl} · {summary.modelId} · {summary.voice}</p>
      <p className="muted">{summary.hasKey ? l("API Key 已加密保存在当前浏览器", "API key stored encrypted in this browser")
        : l("未保存 API Key", "No API key stored")}</p>
      <div className="control-row">
        <button type="button" disabled={busy} onClick={() => void clearKey()}>{l("清除本地 Key", "Clear local key")}</button>
        <button type="button" disabled={busy} onClick={() => void remove()}>{l("删除 Standalone 配置", "Delete Standalone config")}</button>
      </div>
    </div>}
    <form className="form-stack" onSubmit={save} autoComplete="off">
      <label>{l("名称", "Name")}<input value={draft.name} maxLength={80}
        onChange={event => setDraft(current => ({ ...current, name: event.target.value }))} /></label>
      <label>{l("协议", "Protocol")}<select value={draft.provider} onChange={event => changeProvider(event.target.value as TtsProviderId)}>
        {ttsProviders.map(provider => <option key={provider} value={provider}>{ttsPresets[provider].name}</option>)}
      </select></label>
      <label>{l("角色（oMLX 运行模型；兼容网关仅转发）", "Role (oMLX runs models; gateways only forward)")}
        <select value={draft.kind} onChange={event => setDraft(current => ({ ...current, kind: event.target.value as WebTtsKind }))}>
          <option value="omlx">oMLX / mlx-audio</option>
          <option value="newapi">OpenAI-compatible gateway</option>
          <option value="openai_compatible">OpenAI-compatible</option>
          <option value="cloud">Cloud / native</option>
        </select></label>
      <label>{l("Base URL", "Base URL")}<input value={draft.baseUrl} type="url" required maxLength={600}
        placeholder="https://tts.example.com/v1 or http://192.168.1.10:8080/v1"
        onChange={event => setDraft(current => ({ ...current, baseUrl: event.target.value }))} /></label>
      {warning && <p className="notice">{warning}</p>}
      <label>{l("API Key（不回显；仅本地加密保存）", "API key (never echoed; encrypted locally)")}
        <input value={draft.apiKey} type="password" maxLength={2048} autoComplete="new-password"
          placeholder={summary?.hasKey ? l("已保存；留空保留", "Saved; leave blank to retain") : l("输入隔离测试 Key", "Enter isolated test key")}
          onChange={event => setDraft(current => ({ ...current, apiKey: event.target.value }))} /></label>
      <label>{l("模型 ID", "Model ID")}<input value={draft.modelId} required maxLength={160}
        placeholder="Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit / Kokoro-82M / gpt-4o-mini-tts"
        onChange={event => setDraft(current => ({ ...current, modelId: event.target.value }))} /></label>
      {caps.voices && <label>{l("声音（仅在声明支持 voice 时发送）", "Voice (sent only when voice is declared)")}
        <input value={draft.voice} maxLength={160}
        onChange={event => setDraft(current => ({ ...current, voice: event.target.value }))} /></label>}
      {caps.languages && <label>{l("默认语言（仅当协议声明支持 language 时发送）", "Default language (sent only when language is declared)")}
        <input value={draft.language} maxLength={20} placeholder="zh-CN / en / ja / ko"
          onChange={event => setDraft(current => ({ ...current, language: event.target.value }))} /></label>}

      <label>{l("输出格式", "Output format")}<select value={draft.responseFormat}
        onChange={event => setDraft(current => ({ ...current, responseFormat: event.target.value as TtsResponseFormat }))}>
        {ttsResponseFormats.filter(format => caps.formats.includes(format)).map(format =>
          <option key={format} value={format}>{format.toUpperCase()}</option>)}
      </select></label>
      <label>{l("语速", "Speed")}<input type="number" min={0.5} max={2} step={0.05} value={draft.speed}
        onChange={event => setDraft(current => ({ ...current, speed: Number(event.target.value) || 1 }))} /></label>
      <label>{l("超时（毫秒）", "Timeout (ms)")}<input type="number" min={5000} max={120000} step={1000} value={draft.timeoutMs}
        onChange={event => setDraft(current => ({ ...current, timeoutMs: Number(event.target.value) || 60000 }))} /></label>
      <fieldset><legend>{l("能力协商", "Capability negotiation")}</legend>
        <label className="check"><input type="checkbox" checked={caps.voices}
          onChange={event => changeCapability("voices", event.target.checked)} />{l("接受 voice 字段", "Accepts voice field")}</label>
        <label className="check"><input type="checkbox" checked={caps.streaming}
          onChange={event => changeCapability("streaming", event.target.checked)} />{l("接受 stream / stream_format", "Accepts stream / stream_format")}</label>
        <label className="check"><input type="checkbox" checked={caps.languages}
          onChange={event => changeCapability("languages", event.target.checked)} />{l("接受 language 字段", "Accepts language")}</label>
        <label className="check"><input type="checkbox" checked={caps.instructions}
          onChange={event => changeCapability("instructions", event.target.checked)} />{l("接受 instructions 字段", "Accepts instructions")}</label>
        <label className="check"><input type="checkbox" checked={caps.refAudio}
          onChange={event => changeCapability("refAudio", event.target.checked)} />{l("接受 ref_audio", "Accepts ref_audio")}</label>
        <label className="check"><input type="checkbox" checked={caps.refText}
          onChange={event => changeCapability("refText", event.target.checked)} />{l("接受 ref_text", "Accepts ref_text")}</label>
        <label className="check"><input type="checkbox" checked={caps.voiceClone}
          onChange={event => changeCapability("voiceClone", event.target.checked)} />{l("声明支持声音克隆", "Declares voice clone support")}</label>
        <label className="check"><input type="checkbox" checked={caps.voiceDesign}
          onChange={event => changeCapability("voiceDesign", event.target.checked)} />{l("声明支持 VoiceDesign", "Declares VoiceDesign support")}</label>
        {caps.refAudio && <label className="check"><input type="checkbox" checked={caps.remoteReferenceAudio === true}
          onChange={event => changeCapability("remoteReferenceAudio", event.target.checked)} />{l("声明支持远程参考音频", "Declares remote reference audio")}</label>}
      </fieldset>
      {caps.voiceClone && <label className="check"><input type="checkbox" checked={draft.allowVoiceClone}
        onChange={event => setDraft(current => ({ ...current, allowVoiceClone: event.target.checked }))} />
        {l("允许声音克隆（确认拥有声音授权，不保存参考音频）", "Allow voice cloning (confirm rights; reference audio is not stored)")}</label>}
      {caps.refAudio && caps.remoteReferenceAudio && <label className="check"><input type="checkbox" checked={draft.allowRemoteReferenceAudio}
        onChange={event => setDraft(current => ({ ...current, allowRemoteReferenceAudio: event.target.checked }))} />
        {l("允许远程引用音频（显式授权）", "Allow remote reference audio (explicit opt-in)")}</label>}
      <label className="check"><input type="checkbox" checked={draft.enabled}
        onChange={event => {
          if (!event.target.checked) setTestUrl("");
          setDraft(current => ({ ...current, enabled: event.target.checked }));
        }} />
        {l("启用此 Standalone TTS Provider", "Enable this Standalone TTS Provider")}</label>
      <label className="check"><input type="checkbox" checked={draft.clearKey}
        onChange={event => setDraft(current => ({ ...current, clearKey: event.target.checked }))} />
        {l("保存时清除当前 Key", "Clear the saved key when saving")}</label>
      <div className="control-row">
        {draft.enabled && <button type="button" disabled={busy} onClick={() => void discover()}>{l("发现模型", "Discover models")}</button>}
        {draft.enabled && <button type="button" disabled={busy} onClick={() => void test()}>{l("测试 /audio/speech", "Test /audio/speech")}</button>}
        <button type="submit" className="primary" disabled={busy}>{l("保存 Standalone TTS", "Save Standalone TTS")}</button>
      </div>
    </form>
    {draft.enabled && discovered.length > 0 && <div className="form-stack">
      <label>{l(`发现的 TTS 模型（另有 ${discoveredOther} 个非 TTS 模型已排除）`,
        `Discovered TTS models (${discoveredOther} non-TTS model(s) excluded)`)}
        <select value={selectedModel} onChange={event => setSelectedModel(event.target.value)}>
          {discovered.map(model => <option key={model} value={model}>{model}</option>)}
        </select></label>
      <button type="button" onClick={() => { if (selectedModel) setDraft(current => ({ ...current, modelId: selectedModel })); }}>
        {l("使用所选模型", "Use selected model")}
      </button>
    </div>}
    {draft.enabled && <label>{l("测试文本（仅点击测试时发送）", "Test text (sent only when you click Test)")}
      <input value={testText} maxLength={500} onChange={event => setTestText(event.target.value)} /></label>}
    {draft.enabled && testUrl && <audio ref={testAudio} controls src={testUrl} autoPlay />}
    {status && <p className="settings-status" role="status">{status}</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
  </section>;
}
