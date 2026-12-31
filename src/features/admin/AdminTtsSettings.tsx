import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { label as l } from "@/i18n/ui";
import { ApiError, api, humanError } from "@/lib/api";
import {
  ttsPresets, ttsProviders, ttsResponseFormats, type TtsCapabilities, type TtsProviderId,
  type TtsModelDiscovery, type TtsProviderProfile,
} from "../../../shared/tts";

type AdminService = TtsProviderProfile & {
  revision: string;
  endpoint: string;
  model: string;
  voice: string;
  hasKey: boolean;
  enabled: boolean;
  testedAt: number | null;
};
type AdminState = {
  settings: { activeId: string | null; enabled: boolean; dailyRequestLimit: number; dailyCharLimit: number };
  services: AdminService[];
};

const defaults = (provider: TtsProviderId): TtsCapabilities => ({ ...ttsPresets[provider].capabilities });

function Editor({ service, save, cancel }: {
  service?: AdminService;
  save: (body: unknown) => Promise<void>;
  cancel: () => void;
}) {
  const [provider, setProvider] = useState<TtsProviderId>(service?.provider ?? "compatible");
  const preset = ttsPresets[provider];
  const [capabilities, setCapabilities] = useState<TtsCapabilities>(service?.capabilities ?? defaults("compatible"));
  const [formats, setFormats] = useState(service?.capabilities.formats ?? ["wav", "mp3"]);
  const [model, setModel] = useState(service?.model || preset.models[0] || "");
  const [modelsText, setModelsText] = useState((service?.models ?? preset.models).join("\n"));
  const [busy, setBusy] = useState(false);
  const [discovery, setDiscovery] = useState<TtsModelDiscovery>();
  const [selectedModel, setSelectedModel] = useState("");
  const [discoverBusy, setDiscoverBusy] = useState(false);
  const [discoverError, setDiscoverError] = useState("");
  const [importedModels, setImportedModels] = useState<string[]>([]);
  function importedCountText(count: number) {
    return l(`已导入 ${count} 个模型，保存后生效。`, `Imported ${count} model(s); save to apply.`);
  }
  function importModels(values: string[]) {
    if (!values.length) return;
    const existing = modelsText.split(/[\n,]+/).map(item => item.trim()).filter(Boolean);
    const next = [...new Set([...existing, ...values])];
    setModelsText(next.join("\n"));
    if (!model.trim()) setModel(values[0]);
    setImportedModels(values);
  }
  function changeProvider(next: TtsProviderId) {
    const nextPreset = ttsPresets[next];
    setProvider(next);
    setCapabilities(defaults(next));
    setFormats(nextPreset.capabilities.formats);
    setModel(nextPreset.models[0] || "");
    setModelsText(nextPreset.models.join("\n"));
    setDiscovery(undefined);
    setDiscoverError("");
    setImportedModels([]);
  }
  async function discover(event: MouseEvent<HTMLButtonElement>) {
    const form = event.currentTarget.form;
    if (!form || discoverBusy) return;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    setDiscoverBusy(true);
    setDiscoverError("");
    setImportedModels([]);
    try {
      const result = await api<TtsModelDiscovery>("/admin/tts/discover-models", {
        method: "POST",
        body: {
          ...(service ? { id: service.id } : {}),
          provider,
          endpoint: value("endpoint") || preset.endpoint,
          ...(value("key") ? { key: value("key") } : {}),
        },
      });
      setDiscovery(result);
      setSelectedModel(result.ttsModels[0] ?? result.models[0] ?? "");
    } catch (error) {
      setDiscovery(undefined);
      setDiscoverError(humanError(error));
    } finally {
      setDiscoverBusy(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();
    const lines = (key: string) => value(key).split(/[\n,]+/).map(item => item.trim()).filter(Boolean);
    setBusy(true);
    try {
      await save({
        revision: service?.revision, name: value("name"), provider,
        endpoint: value("endpoint"), model: value("model"), voice: value("voice"),
        models: lines("models"), voices: lines("voices"), languages: lines("languages"),
        capabilities: { ...capabilities, formats },
        enabled: form.has("enabled"),
        ...(value("key") ? { key: value("key") } : {}),
        ...(form.has("clearKey") ? { clearKey: true } : {}),
      });
    } finally {
      setBusy(false);
    }
  }
  return <form className="surface settings-card form-stack" onSubmit={submit} autoComplete="off">
    <h3>{service ? l("编辑 TTS Provider", "Edit TTS provider") : l("添加 TTS Provider", "Add TTS provider")}</h3>
    <label>{l("名称", "Name")}<input name="name" required maxLength={80} defaultValue={service?.name} /></label>
    <label>{l("Provider 类型", "Provider type")}<select value={provider} onChange={event => changeProvider(event.target.value as TtsProviderId)}>
      {ttsProviders.map(id => <option key={id} value={id}>{ttsPresets[id].name}</option>)}
    </select></label>
    <p className="muted">
      {provider === "compatible"
        ? l("用于 oMLX、mlx-audio、New API 或任意 /v1/audio/speech 兼容服务。New API 只负责转发，模型仍运行在 oMLX/FastAPI 等运行时。",
          "For oMLX, mlx-audio, New API or any /v1/audio/speech service. New API only forwards; the model still runs in oMLX/FastAPI or another runtime.")
        : l("原生云端适配器。请使用隔离测试 Key，并先执行测试。", "Native cloud adapter. Use an isolated test key and run the connection test first.")}
    </p>
    <label>{l("API 基址", "API base URL")}<input key={provider} name="endpoint" type="url" required={provider !== "compatible"}
      maxLength={600} defaultValue={service?.endpoint || preset.endpoint}
      placeholder={provider === "compatible" ? "https://tts.example.com/v1" : preset.endpoint} /></label>
    <div className="control-row">
      <label>{l("默认模型", "Default model")}<input name="model" required maxLength={160}
        value={model} onChange={event => setModel(event.target.value)} /></label>
      <button type="button" disabled={busy || discoverBusy} onClick={event => void discover(event)}>
        {discoverBusy ? l("正在发现…", "Discovering…") : l("发现模型", "Discover models")}</button>
    </div>
    {discoverError && <p role="alert" className="notice error">{discoverError}</p>}
    {discovery && <div className="surface settings-card page-stack">
      <p role="status">{l(
        `发现 ${discovery.models.length} 个模型，其中 ${discovery.ttsModels.length} 个 TTS 候选。模型名称仅作候选，保存后仍需执行语音测试。`,
        `Found ${discovery.models.length} model(s), including ${discovery.ttsModels.length} TTS candidate(s). Names are candidates only; test speech after saving.`,
      )}</p>
      {discovery.models.length > 0 && <>
        <label>{l("发现的上游模型", "Discovered upstream models")}
          <select value={selectedModel} onChange={event => { setSelectedModel(event.target.value); setImportedModels([]); }}>
            {discovery.ttsModels.length > 0 && <optgroup label={l("TTS 候选", "TTS candidates")}>
              {discovery.ttsModels.map(item => <option key={item} value={item}>{item}</option>)}
            </optgroup>}
            {discovery.otherModels.length > 0 && <optgroup label={l("其他模型", "Other models")}>
              {discovery.otherModels.map(item => <option key={item} value={item}>{item}</option>)}
            </optgroup>}
          </select></label>
        <div className="control-row">
          <button type="button" disabled={!selectedModel} onClick={() => importModels([selectedModel])}>
            {l("导入所选模型", "Import selected model")}</button>
          {discovery.ttsModels.length > 0 && <button type="button" onClick={() => importModels(discovery.ttsModels)}>
            {l("导入全部 TTS 候选", "Import all TTS candidates")}</button>}
          {importedModels.length > 0 && <small role="status">{importedCountText(importedModels.length)}</small>}
        </div>
      </>}
    </div>}
    {capabilities.voices && <label>{l("默认声音（仅声明支持 voice 时）", "Default voice (only when voice is supported)")}
      <input name="voice" maxLength={160}
        defaultValue={service?.voice || preset.voices[0] || ""} /></label>}
    <label>{l("模型列表（每行或逗号分隔）", "Models (one per line or comma-separated)")}
      <textarea name="models" rows={3} value={modelsText} onChange={event => setModelsText(event.target.value)} /></label>
    {capabilities.voices && <label>{l("声音列表（每行或逗号分隔）", "Voices (one per line or comma-separated)")}
      <textarea name="voices" rows={3}
        defaultValue={(service?.voices ?? preset.voices).join("\n")} /></label>}
    {capabilities.languages && <label>{l("语言列表（可选）", "Languages (optional)")}
      <textarea name="languages" rows={2} placeholder="zh-CN, en, ja, ko" defaultValue={(service?.languages ?? []).join(", ")} /></label>}
    <div>{l("输出格式", "Output formats")}
      <span className="check-row">{ttsResponseFormats.map(format => <label className="check" key={format}>
        <input type="checkbox" checked={formats.includes(format)} onChange={event => setFormats(current =>
          event.target.checked ? [...new Set([...current, format])] : current.filter(item => item !== format))} />{format}
      </label>)}</span>
    </div>
    <div className="check-row">
      <label className="check"><input type="checkbox" checked={capabilities.voices}
        onChange={event => setCapabilities(current => ({ ...current, voices: event.target.checked }))} />
        {l("接受 voice 字段", "Accepts voice")}</label>
      <label className="check"><input type="checkbox" checked={capabilities.languages}
        onChange={event => setCapabilities(current => ({ ...current, languages: event.target.checked }))} />
        {l("接受 language 字段", "Accepts language")}</label>
      <label className="check"><input type="checkbox" checked={capabilities.instructions}
        onChange={event => setCapabilities(current => ({ ...current, instructions: event.target.checked }))} />
        {l("接受 instructions 字段", "Accepts instructions")}</label>
      <label className="check"><input type="checkbox" checked={capabilities.refAudio}
        onChange={event => setCapabilities(current => ({ ...current, refAudio: event.target.checked }))} />
        {l("接受 ref_audio", "Accepts ref_audio")}</label>
      <label className="check"><input type="checkbox" checked={capabilities.refText}
        onChange={event => setCapabilities(current => ({ ...current, refText: event.target.checked }))} />
        {l("接受 ref_text", "Accepts ref_text")}</label>
      <label className="check"><input type="checkbox" checked={capabilities.streaming}
        onChange={event => setCapabilities(current => ({ ...current, streaming: event.target.checked }))} />
        {l("声明流式能力", "Declares streaming")}</label>
    </div>
    <label>{l("单次字符上限", "Max characters")}<input type="number" min={40} max={6000}
      value={capabilities.maxInputChars} onChange={event => setCapabilities(current => ({
        ...current, maxInputChars: Math.max(40, Math.min(6000, Number(event.target.value) || 40)),
      }))} /></label>
    <label>{l("估算费用（每百万字符，可选）", "Estimated cost per million characters (optional)")}
      <input type="number" min={0} step="0.01" value={capabilities.estimatedCostPerMillionChars ?? ""}
        onChange={event => setCapabilities(current => ({
          ...current, estimatedCostPerMillionChars: event.target.value === "" ? undefined : Number(event.target.value),
        }))} /></label>
    <label>{l("API Key（仅服务器加密保存）", "API key (encrypted on the server)")}
      <input name="key" type="password" maxLength={2048} autoComplete="new-password"
        placeholder={service?.hasKey ? l("已配置，留空保留", "Configured; leave blank to retain") : ""} /></label>
    {service?.hasKey && <label className="check"><input name="clearKey" type="checkbox" />
      {l("清除已保存的 Key", "Clear the stored key")}</label>}
    <label className="check"><input name="enabled" type="checkbox" defaultChecked={service?.enabled ?? true} />
      {l("启用此 Provider", "Enable this provider")}</label>
    <div className="control-row">
      <button className="primary" type="submit" disabled={busy}>{l("保存", "Save")}</button>
      <button type="button" onClick={cancel}>{l("取消", "Cancel")}</button>
    </div>
  </form>;
}

export default function AdminTtsSettings() {
  const [allowConnected, setAllowConnected] = useState(false);
  const [state, setState] = useState<AdminState>();
  const [editing, setEditing] = useState<AdminService | "new">();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function refresh() {
    const next = await api<AdminState>("/admin/tts");
    setState(next);
    setAllowConnected(next.settings.enabled);
  }
  useEffect(() => {
    void refresh().catch(failure => setError(humanError(failure)));
  }, []);
  async function work(action: () => Promise<void>, message: string) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try { await action(); await refresh(); setNotice(message); }
    catch (failure) { setError(humanError(failure)); }
    finally { setBusy(false); }
  }
  async function save(body: unknown) {
    const service = editing === "new" ? undefined : editing;
    await api(service ? `/admin/tts/services/${service.id}` : "/admin/tts/services", {
      method: service ? "PATCH" : "POST", body,
    });
    setEditing(undefined);
    await refresh();
    setNotice(l("TTS Provider 已保存。", "TTS provider saved."));
  }
  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await api("/admin/tts/settings", { method: "PATCH", body: {
      enabled: form.has("enabled"),
      dailyRequestLimit: allowConnected ? Number(form.get("dailyRequestLimit")) : state?.settings.dailyRequestLimit,
      dailyCharLimit: allowConnected ? Number(form.get("dailyCharLimit")) : state?.settings.dailyCharLimit,
    } });
    await refresh();
    setNotice(l("TTS 全站设置已保存。", "Site TTS settings saved."));
  }
  return <div className="page-stack">
    {notice && <p className="settings-status" role="status">{notice}</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
    <section className="surface settings-card form-stack">
      <h2>{l("统一 TTS / 朗读", "Unified TTS / read aloud")}</h2>
      <p className="muted">{l("TTS 与 ASR、文本翻译分开配置。Key 只在服务器加密保存，不返回网页或浏览器扩展。",
        "TTS is separate from ASR and text translation. Keys are encrypted on the server and never returned to the website or extension.")}</p>
      {state?.settings && <form className="form-stack" onSubmit={event => void work(() => saveSettings(event), l("已保存。", "Saved."))}>
        <label className="check"><input name="enabled" type="checkbox" checked={allowConnected} onChange={event => setAllowConnected(event.target.checked)} />
          {l("允许 Connected 模式使用 TTS", "Allow Connected mode to use TTS")}</label>
        {allowConnected && <>
          <label>{l("每用户每日请求上限", "Daily requests per user")}<input name="dailyRequestLimit" type="number" min={1}
            defaultValue={state.settings.dailyRequestLimit} /></label>
          <label>{l("每用户每日字符上限", "Daily characters per user")}<input name="dailyCharLimit" type="number" min={100}
            defaultValue={state.settings.dailyCharLimit} /></label>
        </>}
        <div className="control-row">
          <button className="primary" type="submit" disabled={busy}>{l("保存朗读设置", "Save speech settings")}</button>
          {allowConnected && <button type="button" disabled={busy} onClick={() => void work(() => api("/admin/tts/disable", { method: "POST", body: {} }),
            l("Connected TTS 已关闭。", "Connected TTS disabled."))}>{l("关闭 TTS", "Disable TTS")}</button>}
        </div>
      </form>}
    </section>
    {editing && <Editor key={editing === "new" ? "new" : editing.id} service={editing === "new" ? undefined : editing}
      save={save} cancel={() => setEditing(undefined)} />}
    <section className="surface settings-card form-stack">
      <div className="control-row">
        <h3>{l("TTS Provider", "TTS providers")}</h3>
        <button type="button" className="primary" onClick={() => setEditing("new")}>{l("添加 Provider", "Add provider")}</button>
      </div>
      {state?.services.map(service => <div className="surface settings-card" key={service.id}>
        <strong>{service.name}</strong>
        <p className="muted">{service.provider} · {service.model} · {service.voice} · {service.enabled ? l("已启用", "enabled") : l("已停用", "disabled")}</p>
        <p className="muted">{l("Key：", "Key: ")}{service.hasKey ? l("已加密保存", "stored encrypted") : l("未配置", "not configured")}
          {service.testedAt ? ` · ${l("上次测试", "last tested")} ${new Date(service.testedAt).toLocaleString()}` : ""}</p>
        <div className="control-row">
          <button type="button" disabled={busy || !service.enabled} onClick={() => void work(async () => {
            await api(`/admin/tts/services/${service.id}/activate`, { method: "POST", body: { revision: service.revision } });
          }, l("已设为当前 Connected TTS。", "Set as active Connected TTS."))}>{state.settings.activeId === service.id
            ? l("当前使用", "Active") : l("设为当前", "Activate")}</button>
          <button type="button" disabled={busy} onClick={() => void work(async () => {
            const result = await api<{ ok: boolean; code?: string; contentType?: string; elapsedMs?: number }>(
              `/admin/tts/services/${service.id}/test`, { method: "POST", body: { text: "Connection test." } });
            if (!result.ok) throw new ApiError(502, result.code ?? "tts_upstream_unreachable");
            setNotice(`${l("测试成功", "Test passed")} · ${result.contentType} · ${result.elapsedMs} ms`);
          }, l("测试成功。", "Test passed."))}>{l("测试语音", "Test speech")}</button>
          <button type="button" disabled={busy} onClick={() => setEditing(service)}>{l("编辑", "Edit")}</button>
        </div>
      </div>)}
      {!state?.services.length && <p className="muted">{l("尚未配置 TTS Provider。浏览器语音仍可正常使用。", "No TTS provider is configured. Browser speech still works.")}</p>}
    </section>
  </div>;
}
