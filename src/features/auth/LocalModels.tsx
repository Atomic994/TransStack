import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { isChineseUi, label } from "@/i18n/ui";
import { HelpHint } from "@/components/common/HelpHint";
import { ApiError, humanError } from "@/lib/api";
import { isMT, mtOrigins } from "../../../shared/mt.js";
import { localEndpoint, modelKeys, personalDb, type LocalModel } from "@/lib/localData";

export default function LocalModels({ onChange }: { onChange: () => void }) {
  const { i18n } = useTranslation();
  const zh = isChineseUi(i18n.language);
  const l = label;
  const [models, setModels] = useState<LocalModel[]>([]);
  const [editing, setEditing] = useState<LocalModel>();
  const [error, setError] = useState("");
  const [protocol, setProtocol] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void personalDb.models.toArray().then(rows => { if (active) setModels(rows); }).catch(() => {
      if (active) setError(humanError(new ApiError(503, "local_storage_failed"), zh));
    });
    return () => { active = false; };
  }, [zh]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const id = editing?.id ?? crypto.randomUUID();
    const mt = isMT(protocol) ? protocol : undefined;
    const region = mt === "azure_v3" ? String(data.get("region") ?? "").trim() : "";
    const endpoint = mt ? mtOrigins[mt] : String(data.get("endpoint")).trim();
    const displayName = String(data.get("name")).trim();
    const upstream = mt ? "translate" : String(data.get("model")).trim();
    const key = String(data.get("key")).trim();
    const vision = data.get("vision") !== null;
    setError("");
    let normalized: string;
    try { normalized = mt ? endpoint : localEndpoint(endpoint); }
    catch { setError(humanError(new ApiError(400, "local_endpoint"), zh)); return; }
    if (!displayName || !upstream || !/^[a-z0-9-]{0,50}$/.test(region)) { setError(humanError(new ApiError(400, "invalid_input"), zh)); return; }
    setSaving(true);
    try {
      await personalDb.models.put({ id, displayName, upstream, endpoint: normalized, vision, mt, region });
      if (key) modelKeys.set(id, key);
      else if (editing?.endpoint !== normalized) modelKeys.delete(id);
      form.reset();
      setModels(await personalDb.models.toArray());
      setEditing(undefined);
      setProtocol("");
      onChange();
    } catch { setError(humanError(new ApiError(503, "local_storage_failed"), zh)); }
    finally { setSaving(false); }
  }
  async function remove(id: string) {
    setError("");
    try {
      await personalDb.models.delete(id);
      modelKeys.delete(id);
      setModels(await personalDb.models.toArray());
      if (editing?.id === id) setEditing(undefined);
      onChange();
    } catch { setError(humanError(new ApiError(503, "local_storage_failed"), zh)); }
  }

  return <section className="surface settings-card form-stack">
    <div className="heading-with-help">
      <h3>{l("浏览器直连模型", "Browser-connected models")}</h3>
      <HelpHint
        label={l("查看直连模型说明", "About browser-connected models")}
        summary={l("填写允许浏览器跨域访问的 OpenAI 兼容接口。", "Use an OpenAI-compatible endpoint that allows cross-origin browser requests.")}>
        <p>{l("提交的文本会发送给该供应商。API Key 只保留在本次页面会话，刷新或关闭页面后清除。",
          "Submitted text is sent to that provider. API keys stay in memory for this page session and are cleared on reload or close.")}</p>
      </HelpHint>
    </div>
    {error && <p role="alert" className="notice error">{error}</p>}
    {models.map(model => <div className="control-row" key={model.id}>
      <strong>{model.displayName}</strong><span className="muted">{modelKeys.has(model.id)
        ? l("已填写本次会话密钥", "Session key entered") : l("本次会话尚无密钥", "No key for this session")}</span>
      <button type="button" disabled={saving} onClick={() => { setEditing(model); setProtocol(model.mt ?? ""); }}>{l("编辑", "Edit")}</button>
      <button type="button" disabled={saving} onClick={() => void remove(model.id)}>{l("删除", "Delete")}</button>
    </div>)}
    <form onSubmit={save} className="form-stack" key={editing?.id ?? "new"} autoComplete="off">
      <label>{l("模型显示名称", "Model display name")}<input name="name" required maxLength={100} defaultValue={editing?.displayName} /></label>
      <label>{l("翻译协议", "Translation protocol")}<select value={protocol} onChange={e => setProtocol(e.target.value)}>
        <option value="">OpenAI Chat Completions</option>
        <option value="google_v2">Google Cloud Translation Basic v2</option>
        <option value="azure_v3">Azure Translator v3</option>
        <option value="deepl_free">DeepL Free</option><option value="deepl_pro">DeepL Pro</option>
      </select></label>
      {isMT(protocol) ? <>
        <p className="muted">{mtOrigins[protocol]} · {l("仅文本翻译，可能产生费用。需服务支持浏览器跨域访问。", "Text translation only. Charges may apply. Browser access requires CORS.")}</p>
        {protocol === "azure_v3" && <label>{l("资源区域", "Resource region")}<input name="region" defaultValue={editing?.region} maxLength={50} /></label>}
      </> : <>
      <label>{l("Chat Completions 地址", "Chat Completions URL")}<input name="endpoint" type="url" required maxLength={1000}
        placeholder="https://api.example.com/v1/chat/completions" defaultValue={editing?.endpoint} /></label>
      <label>{l("上游模型 ID", "Upstream model ID")}<input name="model" required maxLength={160} defaultValue={editing?.upstream} /></label>
      <label className="check"><input name="vision" type="checkbox" defaultChecked={editing?.vision} />
        {l("此端点支持图像输入，可用于 PDF 的 AI 识别", "This endpoint accepts images for PDF AI recognition")}</label>
      </>}
      <label>{l("API Key（当前会话）", "API key (current session)")}<input key={protocol} name="key" type="password" maxLength={512} autoComplete="off" /></label>
      <div className="control-row">
        <button type="submit" className="primary" disabled={saving}>{l("保存模型", "Save model")}</button>
        {editing && <button type="button" disabled={saving} onClick={() => { setEditing(undefined); setProtocol(""); }}>{l("取消", "Cancel")}</button>}
      </div>
    </form>
  </section>;
}
