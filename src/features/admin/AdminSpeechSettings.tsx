import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { HelpHint } from "@/components/common/HelpHint";
import { label as l } from "@/i18n/ui";
import { api, humanError } from "@/lib/api";
import {
  speechEndpointEditable, speechPresets, speechProviderGroup,
  type SpeechAdminProfile, type SpeechAdminState, type SpeechModelDiscovery, type SpeechProvider, type SpeechResult,
} from "../../../shared/speech";
import { speechProviderNotes } from "./speechProviderNotes";

const providers = Object.keys(speechPresets) as SpeechProvider[];
const providerGroups = [
  { id: "self_hosted", zh: "自建兼容接口", en: "Self-hosted compatible endpoint",
    providers: providers.filter(provider => speechProviderGroup(provider) === "self_hosted") },
  { id: "cloud", zh: "云端短句转写", en: "Cloud short-form transcription",
    providers: providers.filter(provider => speechProviderGroup(provider) === "cloud") },
  { id: "async", zh: "异步文件转写", en: "Asynchronous file transcription",
    providers: providers.filter(provider => speechProviderGroup(provider) === "async") },
] as const;
const noteLabels = [
  ["parameters", "参数要求", "Parameters"],
  ["prerequisites", "前置条件", "Prerequisites"],
  ["returns", "返回值", "Returns"],
  ["errors", "异常处理", "Errors"],
  ["cautions", "注意事项", "Cautions"],
] as const;
const prefix = "/admin/speech";
const englishSample = "/voice-test.wav";

function SpeechProfileEditor({ profile, busy, save, cancel }: {
  profile: SpeechAdminProfile | undefined;
  busy: boolean;
  save: (body: unknown) => Promise<void>;
  cancel: () => void;
}) {
  const [provider, setProvider] = useState<SpeechProvider>(profile?.provider ?? "compatible");
  const [hints, setHints] = useState(profile?.languageHints ?? false);
  const [wavOnly, setWavOnly] = useState(profile?.formats.length === 1);
  const [selectable, setSelectable] = useState(profile?.selectable ?? false);
  const [keyShown, setKeyShown] = useState(false);
  const [model, setModel] = useState(profile?.provider === "compatible" ? profile.model : "");
  const [modelList, setModelList] = useState(profile?.provider === "compatible" ? profile.models?.join("\n") ?? profile.model : "");
  const modelIds = [...new Set(modelList.split(/\r?\n/).map(value => value.trim()).filter(Boolean))];
  function importModels(items: string[]) {
    const ids = [...new Set([model.trim(), ...modelIds, ...items].filter(Boolean))];
    setModelList(ids.join("\n"));
    if (!model.trim()) setModel(ids[0] ?? "");
    setImported(items.length === 1 ? items[0] : l(items.length + " 个候选", items.length + " candidates"));
  }
  const [discovery, setDiscovery] = useState<SpeechModelDiscovery>();
  const [selectedModel, setSelectedModel] = useState("");
  const [discoverBusy, setDiscoverBusy] = useState(false);
  const [discoverError, setDiscoverError] = useState("");
  const [imported, setImported] = useState("");
  const compatible = provider === "compatible";
  const endpointEditable = compatible || speechEndpointEditable(provider);
  const secondaryCredential = provider === "tencent" || provider === "iflytek" || provider === "amazon";
  async function discover(event: MouseEvent<HTMLButtonElement>) {
    const form = event.currentTarget.form;
    if (!form || discoverBusy) return;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    setDiscoverBusy(true);
    setDiscoverError("");
    setImported("");
    try {
      const result = await api<SpeechModelDiscovery>("/admin/speech/discover-models", {
        method: "POST",
        body: {
          ...(profile ? { id: profile.id } : {}),
          provider,
          endpoint: value("endpoint") || speechPresets[provider].endpoint,
          ...(value("key") ? { key: value("key") } : {}),
        },
      });
      setDiscovery(result);
      setSelectedModel(result.asrModels[0] ?? result.models[0] ?? "");
    } catch (error) {
      setDiscovery(undefined);
      setDiscoverError(humanError(error));
    } finally {
      setDiscoverBusy(false);
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();
    const key = value("key");
    const secondaryKey = value("secondaryKey");
    void save({
      revision: profile?.revision, name: value("name"), provider,
      ...(compatible ? { endpoint: value("endpoint"), model: value("model"), destination: value("destination"),
        models: modelIds,
        processor: value("processor"), languageHints: hints, cantoneseHint: form.has("cantoneseHint"), wavOnly } : {}),
      ...(!compatible && endpointEditable ? { endpoint: value("endpoint") } : {}),
      selectable,
      disableVendorLogging: form.has("disableVendorLogging"),
      ...(provider === "iflytek" ? { appId: value("appId") } : {}),
      ...(provider === "doubao" ? { resourceId: value("resourceId") } : {}),
      ...(key || form.has("clearKey") ? { key } : {}),
      ...(secondaryKey || form.has("clearKey") ? { secondaryKey } : {}),
    });
  }
  return <form className="surface settings-card page-stack" onSubmit={submit} autoComplete="off">
    <h2>{profile ? l("编辑语音配置", "Edit speech configuration") : l("添加语音配置", "Add speech configuration")}</h2>
    <label>{l("配置名称", "Configuration name")}<input name="name" required maxLength={80} defaultValue={profile?.name} /></label>
    <label>{l("语音服务", "Speech provider")}<select value={provider} aria-describedby={compatible ? "speech-provider-help" : undefined}
      onChange={event => {
        setProvider(event.target.value as SpeechProvider);
        setKeyShown(false);
        setModel("");
        setModelList("");
        setDiscovery(undefined);
        setDiscoverError("");
        setImported("");
      }}>
      {providerGroups.map(group => <optgroup key={group.id} label={l(group.zh, group.en)}>
        {group.providers.map(id => <option key={id} value={id}>{id === "compatible"
          ? l("自建 / OpenAI 兼容转写", "Self-hosted / OpenAI-compatible transcription")
          : speechPresets[id].name + " · " + speechPresets[id].model}</option>)}
      </optgroup>)}
    </select></label>
    <HelpHint summary={l("当前接口的调用限制与错误处理", "Calling constraints and error handling for this interface")}>
      {noteLabels.map(([key, zh, en]) => <p key={key}><strong>{l(zh, en)}</strong> · {l(...speechProviderNotes[provider][key])}</p>)}
    </HelpHint>
    {provider === "doubao" && <label>{l("资源 ID", "Resource ID")}<input name="resourceId" required maxLength={128}
      defaultValue={profile?.provider === "doubao" ? profile.resourceId ?? "volc.seedasr.sauc.duration" : "volc.seedasr.sauc.duration"} /></label>}
    {!compatible && endpointEditable && <label>{l("API 地址", "API address")}<input key={provider} name="endpoint" type="url" required maxLength={500}
      defaultValue={profile?.provider === provider ? profile.endpoint : speechPresets[provider].endpoint}
      aria-describedby="speech-provider-endpoint-help" /></label>}
    {!compatible && endpointEditable && <small id="speech-provider-endpoint-help">{l("填写账号所在区域提供的完整端点，并保留必需的查询参数。",
      "Enter the full endpoint for your account's region and keep its required query parameters.")}</small>}
    {compatible && <>
      <small id="speech-provider-help">{l("适用于 oMLX、Qwen3-ASR、Whisper、Speaches，或任何实现 /v1/audio/transcriptions（multipart）的兼容网关。",
        "For oMLX, Qwen3-ASR, Whisper, Speaches, or any compatible gateway that implements /v1/audio/transcriptions (multipart).")}</small>
      <label>{l("API 地址", "API address")}<input name="endpoint" type="url" required maxLength={500}
        defaultValue={profile?.provider === "compatible" ? profile.endpoint : ""}
        placeholder="https://asr.example.com/v1" aria-describedby="speech-endpoint-help" /></label>
      <small id="speech-endpoint-help">{l("可填以 /v1 结尾的基址或完整 /v1/audio/transcriptions 端点。",
        "Enter a base ending in /v1 or the full /v1/audio/transcriptions endpoint.")}</small>
      <div className="control-row">
        <label>{l("默认模型 ID", "Default model ID")}<input name="model" required maxLength={160} list="speech-model-ids"
          value={model} onChange={event => setModel(event.target.value)} /></label>
        <datalist id="speech-model-ids">{modelIds.map(item => <option key={item} value={item} />)}</datalist>
        <label>{l("可选模型 ID（每行一个，默认模型自动包含）", "Available models (one per line, default always included)")}
          <textarea rows={4} value={modelList} onChange={event => setModelList(event.target.value)} /></label>
        <button type="button" disabled={busy || discoverBusy} onClick={event => void discover(event)}>
          {discoverBusy ? l("正在发现…", "Discovering…") : l("发现模型", "Discover models")}</button>
      </div>
      {discoverError && <p role="alert" className="notice error">{discoverError}</p>}
      {discovery && <div className="surface settings-card page-stack">
        <p role="status">{l(
          `发现 ${discovery.models.length} 个模型，其中 ${discovery.asrModels.length} 个语音识别候选。名称仅作候选，保存后仍需测试合成音频。`,
          `Found ${discovery.models.length} model(s), including ${discovery.asrModels.length} speech recognition candidate(s). Names are candidates only; test synthetic audio after saving.`,
        )}</p>
        {discovery.models.length > 0 && <>
          <label>{l("发现的上游模型", "Discovered upstream models")}
            <select value={selectedModel} onChange={event => { setSelectedModel(event.target.value); setImported(""); }}>
              {discovery.asrModels.length > 0 && <optgroup label={l("语音识别候选", "Speech recognition candidates")}>
                {discovery.asrModels.map(item => <option key={item} value={item}>{item}</option>)}
              </optgroup>}
              {discovery.otherModels.length > 0 && <optgroup label={l("其他模型", "Other models")}>
                {discovery.otherModels.map(item => <option key={item} value={item}>{item}</option>)}
              </optgroup>}
            </select></label>
          <div className="control-row">
            <button type="button" disabled={!selectedModel} onClick={() => importModels([selectedModel])}>
              {l("导入模型", "Import model")}</button>
            <button type="button" disabled={!discovery.asrModels.length} onClick={() => importModels(discovery.asrModels)}>
              {l("导入全部 ASR 候选", "Import all ASR candidates")}</button>
            {imported && <small role="status">{l(`已导入 ${imported}，保存并测试后生效。`, `Imported ${imported}; save and test to activate it.`)}</small>}
          </div>
        </>}
      </div>}
      <label>{l("处理类型", "Processing route")}<select name="destination" defaultValue={profile?.destination ?? "self_hosted"}
        onChange={event => setWavOnly(event.target.value === "gateway")}>
        <option value="self_hosted">{l("自建服务器", "Self-hosted server")}</option>
        <option value="gateway">{l("转发网关", "Gateway")}</option>
        <option value="cloud">{l("托管服务", "Hosted service")}</option>
      </select></label>
      <label>{l("最终处理方（如已知）", "Final processor, if known")}<input name="processor" maxLength={120}
        defaultValue={profile?.provider === "compatible" ? profile.processor : ""} /></label>
      <label className="switch-line"><input name="wavOnly" type="checkbox" checked={wavOnly}
        onChange={event => setWavOnly(event.target.checked)} />{l("在浏览器内转换为 WAV（适合无法解析 WebM 的网关）",
        "Convert to WAV in the browser (for gateways that cannot read WebM)")}</label>
      <label className="switch-line"><input name="languageHints" type="checkbox" checked={hints}
        onChange={event => setHints(event.target.checked)} />{l("服务接受可选 language 字段", "Service accepts the optional language field")}</label>
      {hints && <label className="switch-line"><input name="cantoneseHint" type="checkbox" defaultChecked={profile?.cantoneseHint} />
        {l("路由接受粤语代码 yue，识别效果需实测", "Route accepts Cantonese code yue; recognition requires testing")}</label>}
    </>}
    {provider === "iflytek" && <label>AppID<input name="appId" required maxLength={128} defaultValue={profile?.appId} autoComplete="off" /></label>}
    <div className="field-block">
      <label htmlFor="speech-service-key">{provider === "tencent" ? "SecretId" : provider === "iflytek" ? "APIKey" : provider === "amazon" ? "Access Key ID"
        : l("服务密钥（自建可留空）", "Service key (optional for self-hosted)")}</label>
      <div className="password-field secret-field">
        <input id="speech-service-key" key={provider} type={keyShown ? "text" : "password"} name="key" autoComplete="new-password" maxLength={2048}
          placeholder={profile?.hasKey ? l("已配置，留空保留", "Configured. Leave blank to retain.") : ""} />
        <button type="button" className="quiet" aria-label={l(keyShown ? "隐藏服务密钥" : "显示服务密钥", keyShown ? "Hide service key" : "Show service key")}
          aria-pressed={keyShown} onClick={() => setKeyShown(value => !value)}>
          {l(keyShown ? "隐藏" : "显示", keyShown ? "Hide" : "Show")}
        </button>
      </div>
    </div>
    {secondaryCredential && <label>{provider === "tencent" ? "SecretKey" : provider === "iflytek" ? "APISecret" : "Secret Access Key"}
      <input type="password" name="secondaryKey" maxLength={2048} autoComplete="new-password"
      placeholder={profile?.hasSecondaryKey ? l("已配置，留空保留", "Configured. Leave blank to retain.") : ""} /></label>}
    {profile?.hasKey && <label className="switch-line"><input name="clearKey" type="checkbox" />
      {l("清除存储的密钥（填写新密钥时改为替换）", "Clear stored credentials unless a replacement is entered")}</label>}
    <label className="switch-line"><input type="checkbox" checked={selectable} onChange={event => setSelectable(event.target.checked)} />
      {l("允许用户在翻译页和插件中选择此服务", "Allow selection on the translate page and in extensions")}</label>
    {provider === "elevenlabs" && <label className="switch-line"><input name="disableVendorLogging" type="checkbox"
      defaultChecked={profile?.disableVendorLogging} />{l("请求 ElevenLabs 零留存模式（仅限有资格的 Enterprise 账户）",
      "Request ElevenLabs zero retention (eligible Enterprise accounts only)")}</label>}
    <div className="control-row"><button className="primary" type="submit" disabled={busy}>{l("保存配置", "Save configuration")}</button>
      <button type="button" disabled={busy} onClick={cancel}>{l("取消", "Cancel")}</button></div>
  </form>;
}

export default function AdminSpeechSettings() {
  const [state, setState] = useState<SpeechAdminState>();
  const [edit, setEdit] = useState<SpeechAdminProfile | "new">();
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  const [cloning, setCloning] = useState<{ source: SpeechAdminProfile; name: string; copyKey: boolean }>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [sample, setSample] = useState<SpeechResult & { elapsedMs: number; seconds: number; mime: string; name: string }>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api<SpeechAdminState>(prefix, { signal: controller.signal }).then(setState).catch(failure => {
      if (!controller.signal.aborted) setError(humanError(failure));
    });
    return () => controller.abort();
  }, [revision]);

  async function work(action: () => Promise<void>, message?: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      if (message) setNotice(message);
      setRevision(value => value + 1);
    } catch (failure) {
      setError(humanError(failure));
    } finally { setBusy(false); }
  }

  const active = state?.services.find(item => item.id === state.activeId);
  const actionsDisabled = busy || !!edit || !!cloning || !!renaming;
  const cloneName = (name: string) => {
    const suffix = " " + l("副本", "copy");
    return name.slice(0, Math.max(1, 80 - suffix.length)).trimEnd() + suffix;
  };
  return <div className="page-stack">
    <section className="surface settings-card page-stack">
      <div className="control-row"><h2>{l("语音识别", "Speech recognition")}</h2>
        <HelpHint summary={l("管理文字翻译页的录音转写。", "Manage transcription on the text translation page.")}>
          <p>{l("每次只启用一个服务。启用前请核对上游实际处理方、格式、额度及留存政策。", "One service can be active at a time. Check its actual processor, formats, quota and retention before enabling it.")}</p>
        </HelpHint></div>
      {state && <p role="status">{active ? l("当前服务", "Active service") + " · " + active.name : l("语音识别已关闭", "Speech recognition is off")}</p>}
      {!state && !error && <p role="status">{l("正在加载…", "Loading…")}</p>}
      <div className="control-row">{state && !actionsDisabled && <button className="primary" type="button" disabled={busy} onClick={() => setEdit("new")}>
        {l("添加配置", "Add configuration")}</button>}
        {active && <button type="button" disabled={busy} onClick={() => void work(async () => {
          await api(prefix + "/active", { method: "PUT", body: { serviceId: null } });
          setState(current => current ? { ...current, activeId: null } : current);
          setEdit(current => current && current !== "new" && current.id === active?.id ? undefined : current);
        })}>{l("关闭语音识别", "Turn off speech recognition")}</button>}
        {!state && error && <button type="button" onClick={() => setRevision(value => value + 1)}>{l("重试", "Retry")}</button>}</div>
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert" className="notice error">{error}</p>}
    </section>
    {edit && <SpeechProfileEditor key={edit === "new" ? "new" : edit.id} profile={edit === "new" ? undefined : edit} busy={busy}
      cancel={() => setEdit(undefined)} save={body => work(async () => {
        await api(prefix + (edit === "new" ? "" : "/" + edit.id), { method: edit === "new" ? "POST" : "PATCH", body });
        setEdit(undefined);
      }, l("配置已保存", "Configuration saved"))} />}
    {state?.services.map(item => <section className="surface settings-card page-stack" key={item.id}>
      <h3>{item.name}</h3>
      <p>{item.model} · <bdi>{item.origin}</bdi> · {item.processor || (item.destination === "gateway"
        ? l("转发网关，最终处理方未知", "Gateway, final processor unknown") : l("配置的上游", "Configured upstream"))}</p>
      <p>{item.auto ? l("可自动识别", "Automatic detection available") : l("需要显式选择原文语言", "Requires an explicit source language")}
        {" · "}{item.formats.join(", ")}{item.cantoneseHint && " · " + l("粤语提示可用，效果需实测", "Cantonese hint available, recognition requires testing")}</p>
      {item.testedAt && <small>{l("合成样例返回了文字", "Synthetic sample returned text")} · {new Date(item.testedAt).toLocaleString()}</small>}
      {item.selectable && <small>{l("允许用户在翻译页选择", "Available on the translate page")}</small>}
      {renaming?.id === item.id && <form className="control-row" onSubmit={event => {
        event.preventDefault();
        const name = renaming.name.trim();
        if (!name) return;
        void work(async () => {
          await api(prefix + "/" + item.id + "/name", { method: "PATCH", body: { name, revision: item.revision } });
          setRenaming(undefined);
        }, l("名称已更新", "Name updated"));
      }}>
        <label>{l("配置名称", "Configuration name")}<input value={renaming.name} maxLength={80} required
          onChange={event => setRenaming(current => current ? { ...current, name: event.target.value } : current)} /></label>
        <button className="primary" type="submit" disabled={busy}>{l("保存", "Save")}</button>
        <button type="button" disabled={busy} onClick={() => setRenaming(undefined)}>{l("取消", "Cancel")}</button>
      </form>}
      {cloning?.source.id === item.id && <form className="page-stack" onSubmit={event => {
        event.preventDefault();
        const name = cloning.name.trim();
        if (!name) return;
        void work(async () => {
          const clone = await api<SpeechAdminProfile>(prefix + "/" + item.id + "/clone", {
            method: "POST", body: { name, copyKey: cloning.copyKey },
          });
          setCloning(undefined);
          setEdit(clone);
        }, l("配置已克隆", "Configuration cloned"));
      }}>
        <label>{l("新配置名称", "New configuration name")}<input value={cloning.name} maxLength={80} required
          onChange={event => setCloning(current => current ? { ...current, name: event.target.value } : current)} /></label>
        <label className="switch-line"><input type="checkbox" checked={cloning.copyKey}
          onChange={event => setCloning(current => current ? { ...current, copyKey: event.target.checked } : current)} />
          {l("复用当前服务已保存的密钥（不会显示）", "Reuse the saved key from this service (never shown)")}</label>
        <small>{l("克隆会创建未启用配置，不影响当前服务。", "The clone is inactive and does not change the active service.")}</small>
        <div className="control-row">
          <button className="primary" type="submit" disabled={busy}>{l("创建克隆", "Create clone")}</button>
          <button type="button" disabled={busy} onClick={() => setCloning(undefined)}>{l("取消", "Cancel")}</button>
        </div>
      </form>}
      <div className="control-row">
        <button type="button" disabled={actionsDisabled || item.id === state.activeId} onClick={() => setEdit(item)}>{l("编辑", "Edit")}</button>
        <button type="button" disabled={actionsDisabled} onClick={() => setRenaming({ id: item.id, name: item.name })}>
          {l("重命名", "Rename")}</button>
        <button type="button" disabled={actionsDisabled} onClick={() => setCloning({ source: item, name: cloneName(item.name), copyKey: false })}>
          {l("克隆", "Clone")}</button>
        <button type="button" disabled={actionsDisabled} onClick={() => {
          if (!window.confirm(l("将发送合成英语样例到 " + item.origin + "，可能产生费用。是否继续？",
            "Send a synthetic English sample to " + item.origin + "? The provider may charge for it."))) return;
          setSample(undefined);
          void work(async () => {
            const file = await fetch(englishSample, { cache: "no-store" });
            if (!file.ok) throw new Error("sample_unavailable");
            const body = new Blob([await file.blob()], { type: "audio/wav" });
            const result = await api<SpeechResult & { elapsedMs: number; seconds: number; mime: string }>(prefix + "/" + item.id + "/test", {
              method: "POST", body, headers: { "X-Speech-Language": "en", "X-Speech-Revision": item.revision },
            });
            setSample({ ...result, name: item.name });
          });
        }}>{l("测试合成音频", "Test synthetic audio")}</button>
        <button type="button" disabled={actionsDisabled || item.id === state.activeId} onClick={() => {
          if (!window.confirm(l("允许此站点用户将录音发送至 " + item.origin + "？", "Allow site users to send recordings to " + item.origin + "?"))) return;
          void work(async () => {
            await api(prefix + "/active", { method: "PUT", body: { serviceId: item.id, revision: item.revision } });
            setState(current => current ? { ...current, activeId: item.id } : current);
          }, l("当前服务已切换", "Active service changed"));
        }}>{l("设为当前服务", "Make active")}</button>
      </div>
    </section>)}
    {sample && <section className="surface settings-card" role="status">
      <h3>{sample.name} · {l("样例结果", "Sample result")}</h3><p dir="auto">{sample.text}</p>
      <small>{sample.mime} · {sample.seconds.toFixed(2)} s · {sample.elapsedMs} ms</small>
    </section>}
  </div>;
}
