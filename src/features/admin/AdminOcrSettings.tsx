import OcrKeyField from "@/components/common/OcrKeyField";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { isChineseUi, label, labelFill } from "@/i18n/ui";
import { HelpHint } from "@/components/common/HelpHint";
import { api, humanError } from "@/lib/api";
import {
  dedicatedOcrProviders, ocrProviderInfo, ocrStrategies, providerDisplayName,
  type DedicatedOcrProvider, type OcrStrategy,
} from "../../../shared/dedicatedOcr";

interface AdminOcrProvider {
  id: DedicatedOcrProvider;
  enabled: boolean;
  active: boolean;
  hasKey: boolean;
  hasSecondaryKey: boolean;
  endpoint: string | null;
  model: string | null;
  strategy: OcrStrategy;
  userScope: "all" | "admin";
  batchPages: number;
  dailyPages: number;
  lastTestAt: number | null;
  lastTestOk: number | null;
}

interface AdminOcrConfig {
  activeId: DedicatedOcrProvider | null;
  ai: { batchPages: number; dailyPages: number };
  providers: AdminOcrProvider[];
}

interface AdminOcrPayload {
  enabled: boolean;
  makeDefault: boolean;
  userScope: string;
  batchPages: number;
  dailyPages: number;
  strategy: OcrStrategy;
  aiBatchPages: number;
  aiDailyPages: number;
  key?: string;
  secondaryKey?: string;
  clearKey: boolean;
  clearSecondaryKey: boolean;
  endpoint?: string;
  model?: string;
}

export default function AdminOcrSettings({ showHeading = true }: { showHeading?: boolean }) {
  const { i18n } = useTranslation();
  const zh = isChineseUi(i18n.language);
  const l = label;
  const [config, setConfig] = useState<AdminOcrConfig>();
  const [provider, setProvider] = useState<DedicatedOcrProvider>("google");
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const loaded = useRef(false);

  useEffect(() => {
    const request = new AbortController();
    api<AdminOcrConfig>("/admin/ocr/config", { signal: request.signal }).then(value => {
      if (request.signal.aborted) return;
      setConfig(value);
      if (!loaded.current) {
        loaded.current = true;
        setProvider(value.activeId ?? "google");
      }
      setRevision(current => current + 1);
    }).catch(error => {
      if (!request.signal.aborted) {
        setFailed(true);
        setNote(humanError(error, zh));
      }
    });
    return () => request.abort();
  }, [zh]);

  const selected = config?.providers.find(item => item.id === provider);
  const info = ocrProviderInfo[provider];

  function selectProvider(next: DedicatedOcrProvider) {
    setProvider(next);
    setRevision(current => current + 1);
    setNote("");
    setFailed(false);
  }

  function payloadFrom(form: HTMLFormElement): AdminOcrPayload | null {
    const data = new FormData(form);
    const key = String(data.get("key") ?? "").trim();
    const secondaryKey = String(data.get("secondaryKey") ?? "").trim();
    const clearKey = data.get("clearKey") !== null;
    if ((key || secondaryKey) && clearKey) {
      setFailed(true);
      setNote(l("不能同时更换和清除密钥。", "Do not replace and clear keys at the same time."));
      return null;
    }
    const endpoint = String(data.get("endpoint") ?? "").trim();
    const model = String(data.get("model") ?? "").trim();
    const enabled = data.get("enabled") !== null;
    if (info.needsEndpoint && enabled && !endpoint) {
      setFailed(true);
      setNote(l("启用 OCR 服务前必须填写服务地址或资源终结点。", "Enter an endpoint before enabling this OCR service."));
      return null;
    }
    if (info.needsModel && enabled && !model) {
      setFailed(true);
      setNote(l("启用自建 OCR 前必须填写模型 ID。", "Enter a model ID before enabling the self-hosted OCR service."));
      return null;
    }
    return {
      enabled,
      makeDefault: enabled && data.has("makeDefault"),
      userScope: String(data.get("userScope")),
      batchPages: Number(data.get("batchPages")),
      dailyPages: Number(data.get("dailyPages")),
      strategy: String(data.get("strategy")) as OcrStrategy,
      aiBatchPages: Number(data.get("aiBatchPages")),
      aiDailyPages: Number(data.get("aiDailyPages")),
      ...(key ? { key } : {}),
      ...(secondaryKey ? { secondaryKey } : {}),
      clearKey,
      clearSecondaryKey: clearKey,
      ...(info.needsEndpoint ? { endpoint } : {}),
      ...(info.needsModel ? { model } : {}),
    };
  }

  async function refreshConfig() {
    const next = await api<AdminOcrConfig>("/admin/ocr/config");
    setConfig(next);
    setRevision(current => current + 1);
    return next;
  }

  async function persistForm(silent: boolean) {
    if (!formRef.current) return false;
    const payload = payloadFrom(formRef.current);
    if (!payload) return false;
    setBusy(true);
    setNote("");
    setFailed(false);
    try {
      await api(`/admin/ocr/${provider}`, { method: "PATCH", body: payload });
      await refreshConfig();
      if (!silent) {
        setNote(payload.enabled
          ? !payload.makeDefault ? l("已启用，可在插件中选择。", "Enabled for extension selection.")
          : labelFill("{name} 已启用并设为全站 OCR；密钥不会回显。", "{name} is enabled as the site-wide OCR service; the key is never returned.", { name: providerDisplayName(provider, zh) })
          : labelFill("{name} 配置已保存，但未启用。", "{name} was saved but is not enabled.", { name: providerDisplayName(provider, zh) }));
      }
      return true;
    } catch (error) {
      setFailed(true);
      setNote(humanError(error, zh));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void persistForm(false);
  }

  async function testConnection() {
    const name = providerDisplayName(provider, zh);
    if (!window.confirm(labelFill("测试会先保存当前表单，再向 {name} 发送内置合成测试图，并可能计入 OCR 用量。继续？", "Testing first saves this form, then sends a built-in synthetic image to {name} and may consume OCR usage. Continue?", { name }))) return;
    if (!await persistForm(true)) return;
    setBusy(true);
    setNote("");
    setFailed(false);
    try {
      const result = await api<{ ok: boolean; characters: number }>(`/admin/ocr/${provider}/test`, { method: "POST" });
      await refreshConfig();
      setNote(labelFill("测试成功，识别到 {count} 个字符。", "Test passed with {count} recognized characters.", { count: result.characters }));
    } catch (error) {
      setFailed(true);
      setNote(humanError(error, zh));
      await refreshConfig().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  if (!config) return <section className="surface settings-card form-stack pdf-ocr-admin">
    {showHeading && <h2>{l("OCR 服务", "OCR services")}</h2>}
    {note ? <p role="alert" className="notice error">{note}</p> : <p role="status">{l("正在读取 OCR 设置…", "Loading OCR settings…")}</p>}
  </section>;

  const activeName = config.activeId ? providerDisplayName(config.activeId, zh) : null;

  return <section className="surface settings-card form-stack pdf-ocr-admin">
    <div className="heading-with-help">
      {showHeading ? <h2>{l("OCR 服务", "OCR services")}</h2> : <h3>{l("全站 OCR 服务", "Site-wide OCR service")}</h3>}
      <HelpHint
        label={l("查看全站 OCR 说明", "About site-wide OCR")}
        summary={l("可启用多个 OCR 服务，最多指定一个全站默认服务。", "Enable multiple services with one site-wide default.")}>
        <p>{l(
          "插件可单独选择已启用的服务。未指定服务时沿用全站默认策略。",
          "Extensions can select enabled services individually. Unspecified requests use the site-wide strategy.",
        )}</p>
        <p>{labelFill("当前全站 OCR：{name}。密钥加密保存，不回显到浏览器、导出或日志。切换服务商不会删除已保存的配置。", "Current site-wide OCR: {name}. Keys are encrypted and never returned to the browser, exports or logs. Switching providers keeps saved configurations.", { name: activeName ?? label("未启用", "not enabled") })}</p>
      </HelpHint>
    </div>
    <div className="field-block">
      <div className="field-head">
        <label htmlFor="admin-ocr-provider">{l("OCR 服务商", "OCR provider")}</label>
        <HelpHint
          label={labelFill("查看 {name} 说明", "About {name}", { name: providerDisplayName(provider, zh) })}
          summary={label(info.zhSummary, info.enSummary)}>
          <p>{label(info.zhDescription, info.enDescription)}</p>
        </HelpHint>
      </div>
      <select id="admin-ocr-provider" value={provider} disabled={busy}
        onChange={event => selectProvider(event.target.value as DedicatedOcrProvider)}>
        {dedicatedOcrProviders.map(id => {
          const item = config.providers.find(entry => entry.id === id);
          const saved = Boolean(item?.hasKey || item?.hasSecondaryKey || item?.endpoint || item?.model);
          return <option key={id} value={id}>{providerDisplayName(id, zh)}{item?.active ? l("（当前全站）", " (site-wide)")
            : item?.enabled ? l("（已启用）", " (enabled)") : saved ? l("（已保存）", " (saved)") : ""}</option>;
        })}
      </select>
    </div>
    {selected && <p className="muted">{selected.lastTestAt
      ? labelFill("最近测试：{time} · {result}", "Last test: {time} · {result}", { time: new Date(selected.lastTestAt).toLocaleString(i18n.language), result: selected.lastTestOk ? label("成功", "passed") : label("失败", "failed") })
      : l("尚未测试连接。", "Connection not tested yet.")}</p>}
    <form ref={formRef} key={`${provider}-${revision}`} className="form-stack" aria-label={providerDisplayName(provider, zh)} onSubmit={save} autoComplete="off">
      <label className="check"><input name="enabled" type="checkbox" defaultChecked={selected?.enabled ?? false} />
        {l("启用 OCR 服务", "Enable OCR service")}</label>
      <label className="check"><input name="makeDefault" type="checkbox" defaultChecked={selected?.active || !config.activeId} />
        {l("启用时设为全站默认 OCR", "Use as site-wide default when enabled")}</label>
      {info.needsEndpoint && <label>{label(info.endpointLabelZh ?? info.endpointLabelEn ?? "", info.endpointLabelEn ?? "")}
        <input name="endpoint" type="url" maxLength={1000} defaultValue={selected?.endpoint ?? ""}
          placeholder={info.endpointPlaceholder} /></label>}
      {info.needsModel && <label>{label(info.modelLabelZh ?? info.modelLabelEn ?? "", info.modelLabelEn ?? "")}
        <input name="model" type="text" maxLength={200} defaultValue={selected?.model ?? ""}
          placeholder={info.modelPlaceholder} /></label>}
      {(info.needsKey || info.optionalKey) && <OcrKeyField key={provider + "-key"} configured={selected?.hasKey} title={selected?.hasKey
        ? l("更换密钥（留空保持）", "Replace key (leave blank to keep)")
        : label(info.keyLabelZh ?? info.keyLabelEn ?? "", info.keyLabelEn ?? "")}
        name="key" maxLength={4096} autoComplete="new-password" />}
      {info.needsSecondaryKey && <OcrKeyField key={provider + "-secondaryKey"} configured={selected?.hasSecondaryKey} title={selected?.hasSecondaryKey
        ? labelFill("{label}（留空保持）", "{label} (leave blank to keep)", { label: label(info.secondaryKeyLabelZh ?? info.secondaryKeyLabelEn ?? "", info.secondaryKeyLabelEn ?? "") })
        : label(info.secondaryKeyLabelZh ?? info.secondaryKeyLabelEn ?? "", info.secondaryKeyLabelEn ?? "")}
        name="secondaryKey" maxLength={4096} autoComplete="new-password" />}
      {(selected?.hasKey || selected?.hasSecondaryKey) && <label className="check"><input name="clearKey" type="checkbox" />{l("清除已保存密钥", "Clear stored keys")}</label>}
      <div className="field-block">
        <div className="field-head">
          <label htmlFor="admin-ocr-strategy">{l("识别策略", "OCR strategy")}</label>
          <HelpHint
            label={l("查看识别策略说明", "About OCR strategies")}
            summary={l("AI 仅用于兜底或双识别复核。", "AI is used only for fallback or two-pass verification.")}>
            <p>{l(
              "AI 兜底和复核只使用已启用、公开且声明支持图像的模型；没有可用视觉模型时自动只调用 OCR API。OCR API 失败且未启用 AI 兜底时会直接报错，不会悄悄改用本机离线 OCR。Azure 自定义资源域名及自建服务地址需在 Server 的 UPSTREAM_ORIGINS 或私网白名单中放行。",
              "AI fallback and cross-check use enabled public models that declare vision support; without one, only the OCR API runs. If the OCR API fails without AI fallback, TransStack reports the error instead of silently switching to local offline OCR. Azure custom hosts and self-hosted endpoints must be allowed in UPSTREAM_ORIGINS or the private upstream allowlist on Server deployments.",
            )}</p>
          </HelpHint>
        </div>
        <select id="admin-ocr-strategy" name="strategy" defaultValue={selected?.strategy ?? "fallback"}>
          {ocrStrategies.map(value => <option key={value} value={value}>
            {value === "api_only" ? l("仅 OCR API", "OCR API only")
              : value === "fallback" ? l("OCR API 优先，AI 失败兜底", "OCR API first, AI fallback")
                : l("OCR API + AI 双识别复核", "OCR API + AI two-pass check")}
          </option>)}
        </select>
      </div>
      <label>{l("用户可用范围", "Available to")}<select name="userScope" defaultValue={selected?.userScope ?? "all"}>
        <option value="all">{l("所有登录用户", "All signed-in users")}</option>
        <option value="admin">{l("仅管理员", "Administrators only")}</option>
      </select></label>
      <div className="pdf-admin-limits">
        <label>{l("OCR 每批页数", "OCR pages per batch")}<input name="batchPages" type="number" min={1} max={4} required defaultValue={selected?.batchPages ?? 2} /></label>
        <label>{l("OCR 每日页数 / 用户", "OCR daily pages / user")}<input name="dailyPages" type="number" min={1} max={1000} required defaultValue={selected?.dailyPages ?? 20} /></label>
        <label>{l("AI OCR 每批页数", "AI OCR pages per batch")}<input name="aiBatchPages" type="number" min={1} max={4} required defaultValue={config.ai.batchPages} /></label>
        <label>{l("AI OCR 每日页数 / 用户", "AI OCR daily pages / user")}<input name="aiDailyPages" type="number" min={1} max={1000} required defaultValue={config.ai.dailyPages} /></label>
      </div>
      {note && <p role={failed ? "alert" : "status"} className={failed ? "notice error" : "notice"}>{note}</p>}
      <div className="control-row">
        <button className="primary" type="submit" disabled={busy}>{l("保存 OCR 设置", "Save OCR settings")}</button>
        <span className="control-with-help">
          <button type="button" disabled={busy} onClick={() => void testConnection()}>{l("测试连接", "Test connection")}</button>
          <HelpHint
            label={l("查看连接测试说明", "About connection testing")}
            summary={l("测试会保存表单并发送内置合成图。", "Testing saves the form and sends a built-in synthetic image.")}>
            <p>{l("测试图不含用户文件，但可能消耗一次第三方 OCR 调用额度。",
              "The test image contains no user file, but it may consume one third-party OCR call.")}</p>
          </HelpHint>
        </span>
      </div>
    </form>
  </section>;
}
