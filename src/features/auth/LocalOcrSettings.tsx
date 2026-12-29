import OcrKeyField from "@/components/common/OcrKeyField";
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { isChineseUi, label, labelFill } from "@/i18n/ui";
import { HelpHint } from "@/components/common/HelpHint";
import { ApiError, humanError } from "@/lib/api";
import { personalDb, type LocalOcrService } from "@/lib/localData";
import { localEndpointForProvider, testLocalDedicated } from "@/features/advanced/ocrClient";
import {
  dedicatedOcrProviders, ocrProviderInfo, providerDisplayName,
  type DedicatedOcrProvider, type OcrStrategy,
} from "../../../shared/dedicatedOcr";

type Status =
  | { kind: "saved"; enabled: boolean }
  | { kind: "test-ok"; characters: number }
  | { kind: "removed" }
  | { kind: "key-cleared" };

function testImage() {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 240;
  const context = canvas.getContext("2d");
  if (!context) throw new ApiError(500, "photo_prepare_failed");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#111";
  context.font = "bold 64px Arial, sans-serif";
  context.textBaseline = "middle";
  context.fillText("OCR TEST 2026", 48, 120);
  return canvas.toDataURL("image/png");
}

export default function LocalOcrSettings() {
  const { i18n } = useTranslation();
  const zh = isChineseUi(i18n.language);
  const l = label;
  const [rows, setRows] = useState<LocalOcrService[]>([]);
  const [provider, setProvider] = useState<DedicatedOcrProvider>("google");
  const [enabled, setEnabled] = useState(true);
  const [endpoint, setEndpoint] = useState("");
  const [model, setModel] = useState("");
  const [keyRevision, setKeyRevision] = useState(0);
  const [key, setKey] = useState("");
  const [secondaryKey, setSecondaryKey] = useState("");
  const [strategy, setStrategy] = useState<OcrStrategy>("fallback");
  const [error, setError] = useState<unknown>(null);
  const [status, setStatus] = useState<Status>();
  const [busy, setBusy] = useState<"save" | "test" | "delete" | "clear" | null>(null);
  const info = ocrProviderInfo[provider];
  const existing = rows.find(row => row.id === provider);
  const hasStoredKeys = Boolean(existing?.key || existing?.secondaryKey);

  useEffect(() => {
    let active = true;
    void personalDb.ocr.toArray().then(value => {
      if (!active) return;
      setRows(value);
      const initial = value.find(row => row.enabled);
      if (!initial) return;
      setProvider(initial.id);
      setEnabled(true);
      setEndpoint(initial.endpoint ?? "");
      setModel(initial.model ?? "");
      setStrategy(initial.strategy ?? "fallback");
    }).catch(() => {
      if (active) setError(new ApiError(503, "local_storage_failed"));
    });
    return () => { active = false; };
  }, []);

  function selectProvider(next: DedicatedOcrProvider) {
    const row = rows.find(item => item.id === next);
    setProvider(next);
    setEnabled(row ? row.enabled : true);
    setEndpoint(row?.endpoint ?? "");
    setModel(row?.model ?? "");
    setStrategy(row?.strategy ?? "fallback");
    setKey("");
    setSecondaryKey("");
    setError(null);
    setStatus(undefined);
  }

  async function refreshRows() {
    const next = await personalDb.ocr.toArray();
    setRows(next);
    return next;
  }

  async function persistCurrent(activate: boolean): Promise<LocalOcrService> {
    const rawEndpoint = endpoint.trim();
    let savedEndpoint: string | undefined;
    if (info.needsEndpoint) {
      if (rawEndpoint) {
        try { savedEndpoint = localEndpointForProvider(provider, rawEndpoint); }
        catch { throw new ApiError(400, "ocr_endpoint_invalid"); }
      }
      if (activate && !savedEndpoint) throw new ApiError(400, "ocr_endpoint_missing");
    }
    const savedModel = info.needsModel ? model.trim() : undefined;
    if (info.needsModel && activate && !savedModel) throw new ApiError(400, "ocr_model_missing");
    const enteredKey = key.trim();
    const enteredSecondaryKey = secondaryKey.trim();
    const effectiveKey = enteredKey || existing?.key?.trim() || "";
    const effectiveSecondaryKey = enteredSecondaryKey || existing?.secondaryKey?.trim() || "";
    if (info.needsKey && activate && !effectiveKey) throw new ApiError(400, "ocr_key_missing");
    if (info.needsSecondaryKey && activate && !effectiveSecondaryKey) throw new ApiError(400, "ocr_key_missing");
    const unchanged = Boolean(existing)
      && existing?.enabled === activate
      && (existing?.endpoint ?? "") === (savedEndpoint ?? "")
      && (existing?.model ?? "") === (savedModel ?? "")
      && (existing?.strategy ?? "fallback") === strategy
      && (!enteredKey || enteredKey === existing?.key)
      && (!enteredSecondaryKey || enteredSecondaryKey === existing?.secondaryKey);
    const record: LocalOcrService = {
      id: provider,
      enabled: activate,
      strategy,
      ...(savedEndpoint ? { endpoint: savedEndpoint } : {}),
      ...(savedModel ? { model: savedModel } : {}),
      ...(effectiveKey ? { key: effectiveKey } : {}),
      ...(effectiveSecondaryKey ? { secondaryKey: effectiveSecondaryKey } : {}),
      ...(unchanged && existing?.lastTestAt !== undefined ? { lastTestAt: existing.lastTestAt } : {}),
      ...(unchanged && existing?.lastTestOk !== undefined ? { lastTestOk: existing.lastTestOk } : {}),
    };
    await personalDb.transaction("rw", personalDb.ocr, async () => {
      if (activate) {
        const all = await personalDb.ocr.toArray();
        for (const row of all) {
          if (row.id !== provider && row.enabled) await personalDb.ocr.put({ ...row, enabled: false });
        }
      }
      await personalDb.ocr.put(record);
    });
    await refreshRows();
    setKeyRevision(value => value + 1);
    setKey("");
    setSecondaryKey("");
    return record;
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("save");
    setError(null);
    setStatus(undefined);
    try {
      await persistCurrent(enabled);
      setStatus({ kind: "saved", enabled });
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(null);
    }
  }

  async function testConnection() {
    setBusy("test");
    setError(null);
    setStatus(undefined);
    let saved: LocalOcrService | undefined;
    try {
      saved = await persistCurrent(enabled);
      const paragraphs = await testLocalDedicated(provider, { pageNumber: 1, dataUrl: testImage() }, AbortSignal.timeout(20_000));
      const characters = paragraphs.reduce((total, item) => total + [...item.text].length, 0);
      await personalDb.ocr.put({ ...saved, lastTestAt: Date.now(), lastTestOk: true });
      await refreshRows();
      setStatus({ kind: "test-ok", characters });
    } catch (failure) {
      if (saved) {
        await personalDb.ocr.put({ ...saved, lastTestAt: Date.now(), lastTestOk: false }).catch(() => {});
        await refreshRows().catch(() => {});
      }
      setError(failure);
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: DedicatedOcrProvider) {
    if (!window.confirm(l("删除此浏览器中保存的 OCR 服务配置？", "Delete this saved OCR service configuration from this browser?"))) return;
    setBusy("delete");
    setError(null);
    setStatus(undefined);
    try {
      await personalDb.ocr.delete(id);
      await refreshRows();
      if (provider === id) {
        setEnabled(true);
        setEndpoint("");
        setModel("");
        setKey("");
        setSecondaryKey("");
        setStrategy("fallback");
      }
      setStatus({ kind: "removed" });
    } catch (failure) {
      setError(failure instanceof ApiError ? failure : new ApiError(503, "local_storage_failed"));
    } finally {
      setBusy(null);
    }
  }

  async function clearKey() {
    const row = rows.find(item => item.id === provider);
    if (!row?.key && !row?.secondaryKey) return;
    if (!window.confirm(l("清除保存在此浏览器的 OCR 凭据？", "Clear the OCR credentials saved in this browser?"))) return;
    setBusy("clear");
    setError(null);
    setStatus(undefined);
    try {
      const next = { ...row };
      delete next.key;
      delete next.secondaryKey;
      await personalDb.ocr.put(next);
      await refreshRows();
      setKey("");
      setSecondaryKey("");
      setStatus({ kind: "key-cleared" });
    } catch (failure) {
      setError(failure instanceof ApiError ? failure : new ApiError(503, "local_storage_failed"));
    } finally {
      setBusy(null);
    }
  }

  const configuredRows = dedicatedOcrProviders.flatMap(id => {
    const row = rows.find(item => item.id === id);
    return row ? [{ row, info: ocrProviderInfo[id] }] : [];
  });

  return <section className="surface settings-card form-stack">
    <div className="heading-with-help">
      <h3>{l("全站 OCR 服务", "Site-wide OCR service")}</h3>
      <HelpHint
        label={l("查看全站 OCR 说明", "About site-wide OCR")}
        summary={l("全站只启用一个 OCR，图片与 PDF 等统一调用。", "One OCR service is active site-wide for images, PDFs and other OCR features.")}>
        <p>{l("未配置时会改用带视觉能力的 AI 模型；同一时间只有一个服务商处于启用状态。切换服务商会保留已保存的配置。",
          "When none is configured, TransStack uses an available vision-capable AI model instead. Only one provider is active at a time; switching keeps saved configurations.")}</p>
        <p>{l("静态版由当前浏览器直连服务商。配置不会上传到译桌服务器，也不进入个人资料导出。服务商必须允许当前页面跨域访问（CORS），自建 PaddleOCR 和自建 OpenAI 兼容服务可在本机或局域网 HTTP 地址上运行。",
          "Static edition connects directly from this browser. Settings are never uploaded to TransStack or included in personal data exports. Providers must allow CORS from this page; self-hosted PaddleOCR and OpenAI-compatible services may use HTTP on loopback or private-network addresses.")}</p>
      </HelpHint>
    </div>
    {configuredRows.length > 0 && <div className="form-stack">
      {configuredRows.map(({ row, info: rowInfo }) => <div className="control-row" key={row.id}>
        <strong>{providerDisplayName(row.id, zh)}</strong>
        <span className="muted">{row.enabled ? l("当前全站 OCR", "Current site-wide OCR") : l("已保存 · 未启用", "Saved · not active")} · {rowInfo.needsSecondaryKey ? (row.key || row.secondaryKey
          ? l("已保存凭据", "Credentials saved") : l("未保存凭据", "No credentials saved")) : row.key
          ? l("已保存 API Key", "API key saved") : l("未保存 API Key", "No API key saved")}
          {row.lastTestAt ? ` · ${l("最近测试", "Last test")} ${new Date(row.lastTestAt).toLocaleString()} · ${row.lastTestOk ? l("成功", "passed") : l("失败", "failed")}` : ""}</span>
        <button type="button" disabled={busy !== null} onClick={() => selectProvider(row.id)}>{l("编辑", "Edit")}</button>
        <button type="button" disabled={busy !== null} onClick={() => void remove(row.id)}>{l("删除", "Delete")}</button>
      </div>)}
    </div>}
    <form className="form-stack" onSubmit={save} autoComplete="off">
      <div className="field-block">
        <div className="field-head">
          <label htmlFor="local-ocr-provider">{l("OCR 服务商", "OCR provider")}</label>
          <HelpHint
            label={labelFill("查看 {name} 说明", "About {name}", { name: providerDisplayName(provider, zh) })}
            summary={label(info.zhSummary, info.enSummary)}>
            <p>{label(info.zhDescription, info.enDescription)}</p>
          </HelpHint>
        </div>
        <select id="local-ocr-provider" value={provider} disabled={busy !== null}
          onChange={event => selectProvider(event.target.value as DedicatedOcrProvider)}>
          {dedicatedOcrProviders.map(id => {
            const row = rows.find(item => item.id === id);
            return <option key={id} value={id}>{providerDisplayName(id, zh)}{row?.enabled ? l("（当前）", " (current)") : row ? l("（已保存）", " (saved)") : ""}</option>;
          })}
        </select>
      </div>
      <label className="check"><input type="checkbox" checked={enabled} disabled={busy !== null}
        onChange={event => setEnabled(event.target.checked)} />{l("启用并设为全站当前 OCR", "Enable and use as site-wide OCR")}</label>
      {info.needsEndpoint && <label>{label(info.endpointLabelZh ?? info.endpointLabelEn ?? "", info.endpointLabelEn ?? "")}
        <input type="url" maxLength={1000} value={endpoint} disabled={busy !== null}
          onChange={event => setEndpoint(event.target.value)} placeholder={info.endpointPlaceholder} /></label>}
      {info.needsModel && <label>{label(info.modelLabelZh ?? info.modelLabelEn ?? "", info.modelLabelEn ?? "")}
        <input type="text" maxLength={200} value={model} disabled={busy !== null}
          onChange={event => setModel(event.target.value)} placeholder={info.modelPlaceholder} /></label>}
      {(info.needsKey || info.optionalKey) && <OcrKeyField key={provider + keyRevision + "-key"} stored={existing?.key} title={label(info.keyLabelZh ?? info.keyLabelEn ?? "", info.keyLabelEn ?? "")}
        maxLength={4096} autoComplete="off" value={key} disabled={busy !== null}
          onChange={event => setKey(event.target.value)}
          placeholder={existing?.key ? l("已保存，留空保持不变", "Saved — leave blank to keep")
            : info.needsKey ? l("填写所需凭据", "Enter credential") : l("可选", "Optional")} />}
      {info.needsSecondaryKey && <OcrKeyField key={provider + keyRevision + "-secondaryKey"} stored={existing?.secondaryKey} title={label(info.secondaryKeyLabelZh ?? info.secondaryKeyLabelEn ?? "", info.secondaryKeyLabelEn ?? "")}
        maxLength={4096} autoComplete="off" value={secondaryKey} disabled={busy !== null}
          onChange={event => setSecondaryKey(event.target.value)}
          placeholder={existing?.secondaryKey ? l("已保存，留空保持不变", "Saved — leave blank to keep")
            : l("填写所需凭据", "Enter credential")} />}
      <div className="field-block">
        <div className="field-head">
          <label htmlFor="local-ocr-strategy">{l("识别策略", "OCR strategy")}</label>
          <HelpHint
            label={l("查看识别策略说明", "About OCR strategies")}
            summary={l("AI 兜底和复核使用翻译偏好中的视觉模型。", "AI fallback and verification use a vision model from Translation preferences.")}>
            <p>{l("没有可用的视觉模型时自动只调用 OCR API；OCR API 失败且未启用 AI 兜底时会直接报错，不会悄悄改用本机离线 OCR。",
              "Without an available vision model, only the OCR API runs. If it fails without AI fallback enabled, TransStack reports the error instead of silently switching to local offline OCR.")}</p>
          </HelpHint>
        </div>
        <select id="local-ocr-strategy" value={strategy} disabled={busy !== null}
          onChange={event => setStrategy(event.target.value as OcrStrategy)}>
          <option value="api_only">{l("仅 OCR API", "OCR API only")}</option>
          <option value="fallback">{l("OCR API 优先，AI 失败兜底", "OCR API first, AI fallback")}</option>
          <option value="collab">{l("OCR API + AI 双识别复核", "OCR API + AI two-pass check")}</option>
        </select>
      </div>
      {error != null && <p role="alert" className="notice error">{humanError(error, zh)}</p>}
      {status?.kind === "saved" && <p role="status" className="notice">{status.enabled
        ? l("配置已保存到当前浏览器，并设为全站 OCR。", "Saved in this browser and enabled for all OCR features.")
        : l("配置已保存到当前浏览器，但未启用。", "Saved in this browser, but not enabled.")}</p>}
      {status?.kind === "test-ok" && <p role="status" className="notice">{labelFill("连接成功，识别到 {count} 个字符；结果已保存在此浏览器。", "Connection succeeded with {count} recognized characters; the result is saved in this browser.", { count: status.characters })}</p>}
      {status?.kind === "removed" && <p role="status" className="notice">{l("配置已删除。", "Configuration deleted.")}</p>}
      {status?.kind === "key-cleared" && <p role="status" className="notice">{l("已清除保存的凭据。", "Saved credentials cleared.")}</p>}
      <div className="control-row">
        <button className="primary" type="submit" disabled={busy !== null}>{l(busy === "save" ? "保存中…" : "保存配置", busy === "save" ? "Saving…" : "Save configuration")}</button>
        <span className="control-with-help">
          <button type="button" disabled={busy !== null} onClick={() => void testConnection()}>{l(busy === "test" ? "测试中…" : "测试连接", busy === "test" ? "Testing…" : "Test connection")}</button>
          <HelpHint
            label={l("查看连接测试说明", "About connection testing")}
            summary={l("测试会先保存表单，再发送内置合成图。", "Testing saves the form first, then sends a built-in synthetic image.")}>
            <p>{l("测试图不包含用户文件，但可能消耗一次服务商调用额度。",
              "The test image contains no user file, but it may consume one provider call.")}</p>
          </HelpHint>
        </span>
        {hasStoredKeys && <button type="button" disabled={busy !== null} onClick={() => void clearKey()}>{l("清除已保存密钥", "Clear saved keys")}</button>}
      </div>
    </form>
  </section>;
}
