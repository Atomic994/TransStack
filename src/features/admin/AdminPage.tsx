import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { Activity, AudioLines, ChevronRight, Cpu, Globe, KeyRound, Mic, Package, Pencil, Plus, RotateCcw, ScrollText, Settings, Shield, Users } from "lucide-react";
import { Navigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { isChineseUi, label, labelFill } from "@/i18n/ui";
import SettingsLayout from "@/components/common/SettingsLayout";
import { HelpHint } from "@/components/common/HelpHint";
import SettingsEditor from "@/components/common/SettingsEditor";
import LoginBackgroundSettingsPanel from "./LoginBackgroundSettings";
import TrustedOriginsPanel from "./TrustedOriginsPanel";
import AdminSpeechSettings from "./AdminSpeechSettings";
import AdminTtsSettings from "./AdminTtsSettings";
import { useSession } from "@/features/auth/session";
import { api, ApiError, humanError } from "@/lib/api";
import { LANGUAGES } from "@/constants/languages";
import { protocols, type ProviderTestResult } from "../../../shared/contracts";
import { siteTitle } from "../../../shared/brand";

type Row = Record<string, string | number | boolean | null>;
type Label = (zh: string, en: string) => string;
type Field = { key: string; label: string; kind: "text" | "number" | "check" | "password" | "area" | "select"; value?: Row[string]; options?: [string, string][] };
const tabs = ["usage", "users", "invites", "providers", "models", "trusted", "speech", "tts", "settings", "audit"] as const;
type Tab = typeof tabs[number];
const tabIcons = [Activity, Users, KeyRound, Package, Cpu, Globe, Mic, AudioLines, Settings, ScrollText];
const siteGroups = {
  site: ["name", "registration", "history", "autoTranslate", "extensionEnabled"],
  defaults: ["defaultModel", "sourceLanguage", "targetLanguage"],
  usage: ["requestLimit", "charLimit", "concurrentLimit", "taskRequestLimit", "taskCharLimit", "maxInput",
    "globalRequests", "globalChars", "globalConcurrent", "firstTimeout"],
  retention: ["retentionDays"],
  session: ["absoluteHours", "idleHours", "loginFailureLimit", "loginFailureWindowMinutes", "loginBlockMinutes"],
  background: [],
};
type SiteGroup = keyof typeof siteGroups;
const records = ["users", "invites", "providers", "models", "audit"];
const canCreate = ["invites", "providers", "models"];
const editable = ["users", "providers", "models"];
const time = (value: Row[string]) => typeof value === "number" ? new Date(value).toLocaleString() : "—";
const options = (rows: Row[], key: string): [string, string][] => rows.map(row => [String(row.id), String(row[key])]);

function fields(tab: Tab, row: Row, l: Label, providers: Row[], models: Row[]): Field[] {
  const f = (key: string, label: string, value?: Row[string], kind: Field["kind"] = "text", options?: Field["options"]): Field =>
    ({ key, label, value: value ?? row[key], kind, options });
  const n = (key: string, label: string, value?: Row[string]) => f(key, label, value, "number");
  const b = (key: string, label: string, value?: Row[string]) => f(key, label, value, "check");
  const s = (key: string, label: string, value: Row[string], items: [string, string][]) => f(key, label, value, "select", items);
  switch (tab) {
    case "users": return [
      s("role", l("角色", "Role"), row.role, [["user", l("普通用户", "User")], ["admin", l("管理员", "Administrator")]]),
      b("confirmRole", l("确认变更角色", "Confirm role change")), b("enabled", l("启用", "Enabled")),
      n("requestLimit", l("日次数（空白继承）", "Daily requests (blank inherits)"), row.request_limit),
      n("charLimit", l("日字符（空白继承）", "Daily characters (blank inherits)"), row.char_limit),
      n("concurrentLimit", l("并发（空白继承）", "Concurrency (blank inherits)"), row.concurrent_limit),
    ];
    case "invites": return [n("maxUses", l("每码次数", "Uses per code"), 1), n("days", l("有效天数", "Valid days"), 7),
      n("count", l("生成数量", "Quantity"), 1), f("note", l("备注", "Note"))];
    case "providers": return [
      f("name", l("名称", "Name")), s("protocol", l("协议", "Protocol"), row.protocol ?? protocols[0], protocols.map(item => [item, item])),
      f("baseUrl", l("API 基址", "API base URL"), row.base_url),
      f("key", row.has_key ? l("新密钥（留空保持）", "New key (blank keeps existing)") : l("密钥", "API key"), "", "password"),
      ...(row.id ? [b("clearKey", l("清除密钥", "Clear stored key"))] : []),
      n("timeoutMs", l("超时（毫秒）", "Timeout (ms)"), row.timeout_ms ?? 180_000), b("enabled", l("启用", "Enabled"), row.enabled ?? true),
    ];
    case "models": {
      const caps = JSON.parse(String(row.capabilities ?? "{}"));
      return [
        s("providerId", l("供应商", "Provider"), row.provider_id ?? providers[0]?.id, options(providers, "name")),
        f("upstreamModel", l("上游模型 ID", "Upstream model ID"), row.upstream_model),
        f("displayName", l("显示名称", "Display name"), row.display_name),
        n("order", l("排序", "Order"), row.sort_order ?? 0), n("maxInput", l("输入字符上限", "Max input characters"), row.max_input ?? 10_000),
        n("maxOutput", l("输出 token 上限", "Max output tokens"), row.max_output ?? 4096),
        b("enabled", l("启用", "Enabled"), row.enabled ?? true), b("public", l("向登录用户开放", "Public to signed-in users"), row.is_public ?? true),
        b("streaming", l("流式", "Streaming"), caps.streaming ?? true), b("systemInstruction", l("系统指令", "System instruction"), caps.systemInstruction ?? true),
        b("supportsUsage", l("返回用量", "Usage reporting"), caps.supportsUsage ?? true),
        b("vision", l("视觉能力", "Vision"), caps.vision ?? false), b("reasoningControl", l("推理控制", "Reasoning control"), caps.reasoningControl ?? false),
        s("completionTokenField", l("Chat Completions 输出上限字段", "Chat Completions output limit field"),
          caps.completionTokenField ?? "auto", [["auto", l("按网关默认", "Gateway default")], ["max_tokens", "max_tokens"], ["max_completion_tokens", "max_completion_tokens"]]),
      ];
    }
    case "settings": {
      const langs: [string, string][] = LANGUAGES.map(item => [item.code, item.nativeName]);
      return [
        f("name", l("站点名称", "Site name")), b("registration", l("允许邀请码注册", "Allow invited registration")),
        b("history", l("允许历史", "Allow history")), b("autoTranslate", l("允许输入后自动翻译", "Allow auto-translate after typing")),
        b("extensionEnabled", l("允许浏览器扩展连接和翻译", "Allow browser extension pairing and translation")),
        s("defaultModel", l("默认模型", "Default model"), row.defaultModel, [["", l("第一个可用模型", "First available model")], ...options(models, "display_name")]),
        s("sourceLanguage", l("默认源语言", "Default source"), row.sourceLanguage, [["auto", l("自动检测", "Detect language")], ...langs]),
        s("targetLanguage", l("默认目标语言", "Default target"), row.targetLanguage, langs),
        n("requestLimit", l("每人日次数", "Daily requests per user")), n("charLimit", l("每人日字符", "Daily characters per user")),
        n("concurrentLimit", l("每人并发", "Concurrency per user")),
        n("taskRequestLimit", l("每任务类型日次数", "Daily requests per task type")),
        n("taskCharLimit", l("每任务类型日字符", "Daily characters per task type")),
        n("maxInput", l("单次输入字符", "Max input characters")),
        n("globalRequests", l("全站日次数", "Site daily requests")), n("globalChars", l("全站日字符", "Site daily characters")),
        n("globalConcurrent", l("全站并发", "Site concurrency")),
        n("retentionDays", l("历史保留天数（非收藏）", "History retention days (non-favorites)")),
        n("firstTimeout", l("模型首字响应超时（毫秒）", "First-token timeout (ms)")),
        n("absoluteHours", l("最长登录时长（小时，到期重新登录）", "Maximum sign-in lifetime (hours before re-login)")),
        n("idleHours", l("无操作自动退出（小时）", "Sign out after inactivity (hours)")),
        n("loginFailureLimit", l("失败锁定阈值（次）", "Failed-sign-in threshold (attempts)")),
        n("loginFailureWindowMinutes", l("失败统计窗口（分钟）", "Failure window (minutes)")),
        n("loginBlockMinutes", l("临时封禁时长（分钟）", "Temporary lockout (minutes)")),
      ];
    }
    default: return [];
  }
}

function inputValue(kind: Field["kind"], value: FormDataEntryValue | null) {
  if (kind === "check") return value !== null;
  if (kind === "number") return value ? Number(value) : null;
  return String(value ?? "");
}
function readFields(config: Field[], form: HTMLFormElement) {
  const values = new FormData(form);
  return Object.fromEntries(config.map(({ key, kind }) => [key, inputValue(kind, values.get(key))]));
}
function SelectInput({ field }: { field: Field }) {
  const [value, setValue] = useState(String(field.value ?? ""));
  return <select name={field.key} value={value} onChange={event => setValue(event.target.value)}>
    {value && !field.options?.some(([id]) => id === value) && <option value={value}>{value}</option>}
    {field.options?.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
  </select>;
}
function Inputs({ config, fieldClassName }: { config: Field[]; fieldClassName?: (field: Field) => string | undefined }) {
  return <>{config.map(field => {
    const { key, label, kind, value } = field;
    if (kind === "check") return <label className="check" key={key}><input name={key} type="checkbox" defaultChecked={!!value} />{label}</label>;
    return <label key={key} className={fieldClassName?.(field)}>{label}{kind === "select" ? <SelectInput field={field} />
      : kind === "area" ? <textarea name={key} rows={3} defaultValue={String(value ?? "")} />
      : <input name={key} type={kind} defaultValue={String(value ?? "")} autoComplete={kind === "password" ? "new-password" : undefined} />}</label>;
  })}</>;
}
function providerTestMessage(result: ProviderTestResult, l: Label) {
  if (result.ok) {
    const count = result.modelCount ?? 0;
    if (count === 1) return l("上游连接成功，模型列表可用，共 1 个模型。", "Connection succeeded. The model list returned 1 model.");
    return count > 0
      ? labelFill("上游连接成功，模型列表可用，共 {count} 个模型。", "Connection succeeded. The model list returned {count} models.", { count })
      : l("上游连接成功，但模型列表为空，可手动填写模型 ID。", "Connection succeeded, but the model list is empty. Enter a model ID manually.");
  }
  return humanError(new ApiError(result.statusCode ?? 0, result.code));
}
function ProviderTestFeedback({ result, l }: { result: ProviderTestResult; l: Label }) {
  const total = result.modelCount ?? result.models?.length ?? 0;
  return <div className={result.ok ? "provider-test-result is-ok" : "provider-test-result is-error"} role={result.ok ? "status" : "alert"}>
    <div className="provider-test-result-head">
      <strong>{result.ok ? l("测试成功", "Test passed") : l("测试失败", "Test failed")}</strong>
      <span className="status-chip">{result.statusCode !== null ? `HTTP ${result.statusCode}` : l("无上游响应", "No upstream response")}</span>
    </div>
    <p>{providerTestMessage(result, l)}</p>
    {result.detail && <p className="provider-test-detail">{result.detail}</p>}
    {result.ok && result.models && result.models.length > 0 && <p className="provider-test-detail">
      {l("模型示例：", "Sample models: ")}{result.models.slice(0, 3).join(", ")}{total > 3 ? " …" : ""}
    </p>}
  </div>;
}
function Editor({ tab, row, config, save, cancel, busy, l, onTest }: {
  tab: Tab;
  row: Row;
  config: Field[];
  save: (values: Row) => void;
  cancel: () => void;
  busy: boolean;
  l: Label;
  onTest?: (values: Row) => Promise<ProviderTestResult>;
}) {
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ProviderTestResult>();
  const recordTitles: Partial<Record<Tab, { edit: [string, string]; create: [string, string] }>> = {
    users: { edit: ["编辑用户", "Edit user"], create: ["新建用户", "New user"] },
    invites: { edit: ["编辑邀请码", "Edit invitation"], create: ["新建邀请码", "New invitation"] },
    providers: { edit: ["编辑供应商", "Edit provider"], create: ["新建供应商", "New provider"] },
    models: { edit: ["编辑模型", "Edit model"], create: ["新建模型", "New model"] },
  };
  const titles = recordTitles[tab] ?? { edit: ["编辑记录", "Edit record"], create: ["新建记录", "New record"] };
  const editing = Boolean(row.id);
  const fieldClassName = (field: Field) => {
    if (tab === "providers" && ["baseUrl", "key"].includes(field.key)) return "settings-editor-wide";
    if (tab === "models" && field.key === "completionTokenField") return "settings-editor-wide";
    if (tab === "invites" && field.key === "note") return "settings-editor-wide";
    return undefined;
  };
  const regularFields = config.filter(field => field.kind !== "check");
  const checkFields = config.filter(field => field.kind === "check");
  async function runTest(form: HTMLFormElement) {
    if (!onTest) return;
    setTesting(true);
    setTestResult(undefined);
    try {
      setTestResult(await onTest(readFields(config, form)));
    } catch (error) {
      setTestResult({
        ok: false,
        statusCode: error instanceof ApiError ? error.status : null,
        code: error instanceof ApiError ? error.code : "network_error",
      });
    } finally {
      setTesting(false);
    }
  }
  return <SettingsEditor
    titleId={`admin-${tab}-editor-title`}
    title={editing ? l(...titles.edit) : l(...titles.create)}
    description={editing
      ? l("修改以下配置并保存，改动会立即生效。", "Update the configuration below and save your changes.")
      : l("填写以下信息以创建新的记录。", "Fill in the details below to create a new record.")}
    icon={editing ? Pencil : Plus}
    busy={busy}
    saveLabel={l("保存", "Save")}
    savingLabel={l("保存中…", "Saving…")}
    cancelLabel={l("取消", "Cancel")}
    onCancel={cancel}
    onSubmit={event => { event.preventDefault(); save(readFields(config, event.currentTarget)); }}
    onChange={() => { if (testResult) setTestResult(undefined); }}
    test={onTest ? { label: l("测试", "Test"), busyLabel: l("测试中…", "Testing…"), busy: testing,
      onTest: form => void runTest(form) } : undefined}
  >
    <div className={`settings-editor-grid${tab === "models" ? " settings-editor-grid-3" : ""}`}>
      <Inputs config={regularFields} fieldClassName={fieldClassName} />
    </div>
    {!!checkFields.length && <div className="settings-editor-check-grid">
      <Inputs config={checkFields} />
    </div>}
    {testResult && <ProviderTestFeedback result={testResult} l={l} />}
  </SettingsEditor>;
}

function SiteSettings({ config, section, onSelect, save, busy }: { config: Field[]; section?: SiteGroup; onSelect: (section: SiteGroup) => void;
  save: (values: Row) => Promise<boolean>; busy: boolean }) {
  const { i18n, t } = useTranslation();
  const l: Label = label;
  const [dirty, setDirty] = useState(false);
  const [revision, setRevision] = useState(0);
  const current = section ?? "site";
  const previousSection = useRef(section);
  const categories = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = previousSection.current;
    previousSection.current = section;
    if (!section && previous && window.matchMedia("(max-width: 767px)").matches) {
      const frame = requestAnimationFrame(() => categories.current?.querySelector<HTMLButtonElement>(`[value="${previous}"]`)?.focus());
      return () => cancelAnimationFrame(frame);
    }
  }, [section]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await save(readFields(config, event.currentTarget))) { setDirty(false); setRevision(value => value + 1); }
  }
  return <div className="site-settings" data-site-detail={!!section}>
    <nav className="site-settings-nav" aria-label={t("v3.admin.groups.settings")} ref={categories}>
      {(Object.keys(siteGroups) as SiteGroup[]).map(id => <button type="button" key={id} value={id} aria-current={current === id ? "page" : undefined}
        disabled={busy} onClick={() => onSelect(id)}>{t(`v3.admin.site.${id}`)}<ChevronRight className="category-arrow directional" size={16} /></button>)}
    </nav>
    <div className="site-settings-content">
      <form key={revision} hidden={current === "background"} className="form-stack" onChange={() => setDirty(true)} onSubmit={submit}>
        {(Object.keys(siteGroups) as SiteGroup[]).filter(id => id !== "background").map(id => {
          const title = t(`v3.admin.site.${id}`);
          const groupFields = config.filter(field => (siteGroups[id] as readonly string[]).includes(field.key));
          const regularFields = groupFields.filter(field => field.kind !== "check");
          const checkFields = groupFields.filter(field => field.kind === "check");
          const gridClass = id === "site" || id === "retention" ? "settings-editor-grid" : "settings-editor-grid settings-editor-grid-3";
          return <fieldset key={id} hidden={id !== current} className="surface settings-card settings-group-card" disabled={busy}>
            <legend className="sr-only">{title}</legend>
            <div className="heading-with-help settings-group-heading">
              <h3>{title}</h3>
              {id === "usage" && <HelpHint
                label={l("查看首字超时说明", "About the first-token timeout")}
                summary={l("首字超时只限制等待模型开始输出的时间。", "First-token timeout only limits waiting for the model to start.")}>
                <p>{l("超过该时间仍未收到首个输出字符，本次翻译会失败并计入已发送请求。它与登录会话时长无关。",
                  "If no output character arrives within this time, the translation fails and still counts as a sent request. It is unrelated to sign-in session duration.")}</p>
              </HelpHint>}
              {id === "retention" && <HelpHint
                label={l("查看历史保留说明", "About history retention")}
                summary={l("只自动清理未收藏的云端历史。", "Only non-favorite cloud history is removed automatically.")}>
                <p>{l("超过历史保留天数的非收藏历史会被定期清理；主动收藏不受此天数限制。它与登录状态、密码重新输入无关。",
                  "Non-favorite cloud history older than the retention period is removed by scheduled cleanup; favorites do not expire. It is unrelated to sign-in sessions or password re-entry.")}</p>
              </HelpHint>}
              {id === "session" && <HelpHint
                label={l("查看登录与会话安全说明", "About sign-in and session security")}
                summary={l("会话到期需重新登录；连续失败会临时封禁当前 IP 和账号。", "Expired sessions require sign-in; repeated failures temporarily lock the IP and account.")}>
                <p>{l("最长登录时长从登录时起算，无操作自动退出从最后一次操作起算，任一到期都需重新输入用户名和密码。修改密码、重置密码、停用账号或同浏览器重新登录会撤销旧会话。",
                  "Maximum lifetime is measured from sign-in and inactivity from the last request; either expiry requires signing in again. Password change or reset, disabling the account, or a new sign-in in the same browser revokes affected old sessions.")}</p>
                <p>{l("在失败统计窗口内，同一 IP 或账号达到失败阈值后会临时封禁到设定时长结束。成功和失败的登录尝试会记录用户名与来源 IP，保留 30 天，仅管理员可见，不保存密码。",
                  "Within the failure window, reaching the threshold for an IP or account temporarily blocks sign-in for the configured duration. Successful and failed attempts store the username and source IP for 30 days, visible only to administrators; passwords are never stored.")}</p>
              </HelpHint>}
            </div>
            {id === "site" ? <div className="site-settings-name-row">
              <div className="settings-editor-grid">
                <Inputs config={regularFields} fieldClassName={() => "settings-editor-wide"} />
              </div>
              <button type="button" onClick={event => {
                const name = event.currentTarget.form?.elements.namedItem("name");
                if (name instanceof HTMLInputElement) { name.value = siteTitle(undefined, i18n.language); setDirty(true); }
              }}><RotateCcw size={15} aria-hidden="true" />{t("v3.workbench.restoreSiteName")}</button>
            </div> : <div className={gridClass}>
              <Inputs config={regularFields} />
            </div>}
            {!!checkFields.length && <div className={id === "site" ? "settings-editor-check-grid site-settings-flags" : "settings-editor-check-grid"}>
              <Inputs config={checkFields} />
            </div>}
            <div className="settings-group-actions">
              {dirty && <p className="muted" role="status">{t("v3.admin.unsaved")}</p>}
              <button className="primary" type="submit" disabled={busy || !dirty}>{t(busy ? "v3.settings.saving" : "v3.admin.save")}</button>
            </div>
          </fieldset>;
        })}
      </form>
      {current === "background" && <LoginBackgroundSettingsPanel />}
    </div>
  </div>;
}

export default function AdminPage() {
  const [params] = useSearchParams();
  const requested = params.get("tab");
  if (requested === "domains") return <Navigate to="/settings?section=translation" replace />;
  if (requested === "ocr" || (requested === "settings" && params.get("section") === "ocr")) {
    return <Navigate to="/settings?section=ocr" replace />;
  }
  return <AdminPageContent />;
}

function AdminPageContent() {
  const { i18n, t } = useTranslation();
  const { reloadSite } = useSession();
  const chinese = isChineseUi(i18n.language);
  const l: Label = label;
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab") as Tab | null;
  const detail = requested !== null && tabs.includes(requested);
  const tab = detail ? requested : "usage";
  const sectionParam = params.get("section");
  const section = sectionParam && Object.hasOwn(siteGroups, sectionParam) ? sectionParam as SiteGroup : undefined;
  const navigation = tabs.map((id, index) => ({
    id, name: id === "speech" ? l("语音识别", "Speech recognition") : id === "tts" ? l("语音朗读", "Text to speech")
      : t(`v3.admin.groups.${id}`), icon: tabIcons[index],
  }));
  const [rows, setRows] = useState<Row[]>([]);
  const [summary, setSummary] = useState<Record<string, Row>>({});
  const [settings, setSettings] = useState<Row>();
  const [vendors, setVendors] = useState<Row[]>([]);
  const [models, setModels] = useState<Row[]>([]);
  const [editing, setEditing] = useState<{ tab: Tab; row: Row }>();
  const edit = editing?.tab === tab ? editing.row : undefined;
  function setEdit(row?: Row, target = tab) { setEditing(row ? { tab: target, row } : undefined); }
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState<string[]>([]);
  const [discovery, setDiscovery] = useState<{ provider: string; models: string[] }>();
  const [providerTests, setProviderTests] = useState<Record<string, ProviderTestResult>>({});
  const [redeemed, setRedeemed] = useState<Row[]>([]);
  const [loginAttempts, setLoginAttempts] = useState<Row[]>([]);
  useEffect(() => {
    const request = new AbortController();
    const opts = { signal: request.signal };
    const fail = (error: unknown) => { if (!request.signal.aborted) { setFailed(true); setNote(humanError(error, chinese)); } };
    if (tab !== "trusted" && tab !== "speech" && tab !== "tts") {
      const path = "/admin/" + tab + "?" + new URLSearchParams({ q: query, status: query, offset: String(offset) });
      if (tab === "usage") api<Record<string, Row>>(path, opts).then(setSummary).catch(fail);
      else if (tab === "settings") api<Row>(path, opts).then(setSettings).catch(fail);
      else api<Row[]>(path, opts).then(setRows).catch(fail);
      if (tab === "settings") api<Row[]>("/admin/models", opts).then(setModels).catch(fail);
      if (tab === "models") api<Row[]>("/admin/providers", opts).then(setVendors).catch(fail);
      if (tab === "audit") api<Row[]>("/admin/login-attempts?limit=30&offset=0", opts).then(setLoginAttempts).catch(fail);
    }
    return () => request.abort();
  }, [tab, offset, query, revision, chinese]);

  function select(value?: Tab, group?: SiteGroup) {
    setParams(value ? { tab: value, ...(group ? { section: group } : {}) } : {});
    setEdit(undefined); setRows([]); setOffset(0); setQuery(""); setCodes([]); setDiscovery(undefined);
    setProviderTests({}); setRedeemed([]); setLoginAttempts([]); setNote("");
  }
  async function saveSite(values: Row) {
    setBusy(true); setNote(""); setFailed(false);
    try {
      const saved = await api<Row>("/admin/settings", { method: "PATCH", body: values });
      setSettings(saved); setNote(t("v3.settings.saved"));
      reloadSite();
      return true;
    } catch (error) { setFailed(true); setNote(humanError(error, chinese)); return false; }
    finally { setBusy(false); }
  }
  async function work(action: () => Promise<unknown>, reload = true) {
    setBusy(true); setNote(""); setFailed(false);
    try { await action(); setNote(l("操作完成", "Done")); if (reload) setRevision(value => value + 1); }
    catch (error) { setFailed(true); setNote(humanError(error, chinese)); }
    finally { setBusy(false); }
  }
  function save(values: Row) {
    const id = edit?.id;
    const path = "/admin/" + tab + (id ? "/" + id : "");
    let body: unknown = values;
    if (tab === "models") {
      const { streaming, systemInstruction, supportsUsage, vision, reasoningControl, completionTokenField, ...model } = values;
      body = { ...model, capabilities: { streaming, systemInstruction, supportsUsage, vision, reasoningControl, completionTokenField } };
    }
    void work(async () => {
      if (tab === "invites") setCodes((await api<{ code: string }[]>(path, { method: "POST", body })).map(item => item.code));
      else await api(path, { method: id || tab === "settings" ? "PATCH" : "POST", body });
      if (tab === "providers") setProviderTests({});
      setEdit(undefined);
    });
  }
  async function testProviderDraft(values: Row) {
    return api<ProviderTestResult>("/admin/providers/test", {
      method: "POST", body: { ...values, ...(edit?.id ? { id: String(edit.id) } : {}) },
    });
  }
  async function testProviderSaved(id: string, path: string) {
    setBusy(true); setNote(""); setFailed(false);
    try {
      const result = await api<ProviderTestResult>(path + "/test", { method: "POST" });
      setProviderTests(previous => ({ ...previous, [id]: result }));
      setRevision(value => value + 1);
    } catch (error) {
      setProviderTests(previous => ({ ...previous, [id]: {
        ok: false,
        statusCode: error instanceof ApiError ? error.status : null,
        code: error instanceof ApiError ? error.code : "network_error",
      } }));
    } finally { setBusy(false); }
  }
  function confirmed(question: string, action: () => Promise<unknown>) {
    if (window.confirm(question)) void work(action);
  }
  function rowDetails(row: Row) {
    switch (tab) {
      case "users": return [row.role, row.enabled ? l("启用", "Enabled") : l("停用", "Disabled"),
        l("创建", "Created") + " " + time(row.created_at), l("最近登录", "Last sign-in") + " " + time(row.last_login_at),
        row.last_login_ip ? l("最近登录 IP", "Last sign-in IP") + " " + row.last_login_ip : "",
        l("今日用量", "Today") + " " + row.today_requests + " / " + row.today_chars];
      case "invites": return [row.status, row.used_count + "/" + row.max_uses, row.creator, time(row.created_at), time(row.expires_at), row.note];
      case "providers": return [row.protocol, row.base_url, row.has_key ? l("密钥已配置", "Key configured") : l("无密钥", "No key"),
        row.last_test_at ? time(row.last_test_at) + (row.last_test_ok ? " ✓" : " ✕") : ""];
      case "models": return [row.upstream_model, row.enabled && row.is_public ? l("公共", "Public") : l("不可用", "Unavailable")];
      case "audit": return [row.username, row.target, time(row.created_at)];
      default: return [];
    }
  }
  const metric: Record<string, string> = {
    users:l("总用户","Users"), enabled:l("启用","Enabled"), active:l("近 30 日活跃","Active in 30 days"),
    requests:l("请求","Requests"), characters:l("输入字符","Input characters"), inputTokens:l("输入 token","Input tokens"),
    outputTokens:l("输出 token","Output tokens"), knownInputRequests:l("已知输入用量","Reported input usage"),
    knownOutputRequests:l("已知输出用量","Reported output usage"), failureRate:l("失败率","Failure rate"), meanTtftMs:l("首字符平均毫秒","Mean TTFT (ms)"),
  };
  const newRecordOpen = edit ? !edit.id : false;
  return <SettingsLayout title={t("v3.admin.title")} area="admin" icon={Shield} items={navigation} current={tab} detail={detail} busy={busy}
    onSelect={value => select(value)} onBack={() => select(tab === "settings" && section ? "settings" : undefined)}>
    <section className="page-stack admin-page">
    {note && <p role={failed ? "alert" : "status"} className={failed ? "notice error" : "notice"}>{note}</p>}
    {codes.length > 0 && <div className="surface settings-card page-stack"><h2>{l("仅此处显示，复制后妥善保管", "Shown once. Copy and keep securely.")}</h2>
      {codes.map(code => <div key={code} className="secret"><code>{code}</code> <button onClick={() => void navigator.clipboard.writeText(code).catch(() => {})}>{l("复制", "Copy")}</button></div>)}
      <button onClick={() => setCodes([])}>{l("关闭", "Dismiss")}</button></div>}
    {tab === "usage" && <div className="overview-grid">{Object.entries(summary).map(([scope, data]) => <div className="surface settings-card" key={scope}>
      <h2>{scope === "counts" ? l("账号", "Accounts") : scope === "today" ? l("今日 UTC", "Today UTC") : l("本月 UTC", "This month UTC")}</h2>
      <dl>{Object.entries(data).map(([key, value]) => <div key={key}><dt>{metric[key]}</dt><dd>{typeof value === "number" ?
        key === "failureRate" ? (value * 100).toFixed(1) + "%" : Math.round(value).toLocaleString() : l("未知", "Unknown")}</dd></div>)}</dl>
    </div>)}</div>}
    {tab === "settings" && (settings ? <SiteSettings config={fields(tab, settings, l, vendors, models)} section={section}
      onSelect={value => setParams({ tab: "settings", section: value })} save={saveSite} busy={busy} />
      : !failed && <p role="status">{t("v3.navigation.loading")}</p>)}
    {tab === "trusted" && <TrustedOriginsPanel />}
    {tab === "speech" && <AdminSpeechSettings />}
    {tab === "tts" && <AdminTtsSettings />}
    {tab === "users" && <input type="search" aria-label={l("搜索用户名", "Search username")} placeholder={l("搜索用户名", "Search username")} value={query}
      onChange={event => { setQuery(event.target.value); setOffset(0); }} />}
    {tab === "invites" && <select aria-label={l("邀请码状态", "Invitation status")} value={query} onChange={event => { setQuery(event.target.value); setOffset(0); }}>
      <option value="">{l("所有状态", "All statuses")}</option>{["active", "exhausted", "expired", "revoked"].map(value => <option key={value}>{value}</option>)}</select>}
    {canCreate.includes(tab) && !newRecordOpen && <button className="primary self-start" disabled={busy} onClick={() => { setEdit({}); setCodes([]); }}>{l("新建", "New")}</button>}
    {newRecordOpen && edit && <Editor key={tab + "new" + vendors.length} tab={tab} row={edit} config={fields(tab, edit, l, vendors, models)}
      save={save} cancel={() => setEdit(undefined)} busy={busy} l={l}
      onTest={tab === "providers" ? testProviderDraft : undefined} />}
    {discovery && <div className="surface settings-card page-stack"><h2>{l("上游模型", "Upstream models")}</h2>
      <div className="control-row">{discovery.models.map(model => <button key={model} onClick={() => {
        select("models"); setEdit({ provider_id: discovery.provider, upstream_model: model, display_name: model }, "models");
      }}>{model}</button>)}</div></div>}
    {redeemed.length > 0 && <div className="surface settings-card"><h2>{l("兑换记录", "Redemptions")}</h2>
      {redeemed.map(item => <p key={String(item.username)}>{item.username} · {time(item.redeemed_at)}</p>)}</div>}
    {tab === "audit" && <section className="surface settings-card form-stack" aria-labelledby="login-attempts-heading">
      <div className="heading-with-help">
        <h2 id="login-attempts-heading">{l("登录记录", "Sign-in activity")}</h2>
        <HelpHint
          label={l("查看登录记录说明", "About sign-in activity")}
          summary={l("显示最近 30 条成功与失败尝试。", "Shows the latest 30 successful and failed attempts.")}>
          <p>{l("每条记录包含用户名、来源 IP、结果与时间，保留 30 天后自动清理；不记录密码。",
            "Each entry contains the username, source IP, result and time, and is removed after 30 days. Passwords are never recorded.")}</p>
        </HelpHint>
      </div>
      {loginAttempts.length === 0 ? <p className="muted">{l("暂无登录记录。", "No sign-in activity yet.")}</p>
        : loginAttempts.map(row => <div className="admin-record" key={String(row.id)}>
          <div><strong dir="auto">{String(row.username)}</strong>
            <p className="muted">{Number(row.success) ? l("登录成功", "Signed in") : l("登录失败", "Failed")} · {String(row.ip)} · {time(row.created_at)}</p></div>
        </div>)}
    </section>}
    {records.includes(tab) && rows.map(row => {
      const id = String(row.id);
      const path = "/admin/" + tab + "/" + id;
      const selected = Boolean(edit?.id) && String(edit?.id) === id;
      return <Fragment key={id}>
        <article className={selected ? "surface admin-record is-editing" : "surface admin-record"}>
          <div><strong>{row.username ?? row.name ?? row.display_name ?? row.prefix ?? row.event}</strong><p className="muted">{rowDetails(row).filter(Boolean).join(" · ")}</p></div>
          <div className="control-row record-actions">
            {editable.includes(tab) && <button disabled={busy} aria-expanded={selected} onClick={() => setEdit(selected ? undefined : row)}>{l("编辑", "Edit")}</button>}
            {tab === "users" && <button disabled={busy} onClick={() => confirmed(l("签发重置令牌并撤销当前会话？", "Issue a reset token and revoke sessions?"), async () => {
              setCodes([(await api<{ token: string }>(path + "/reset-password", { method: "POST" })).token]);
            })}>{l("重置密码", "Reset password")}</button>}
            {tab === "providers" && <>
              <button disabled={busy} onClick={() => void testProviderSaved(id, path)}>{l("测试连接", "Test connection")}</button>
              <button disabled={busy} onClick={() => void work(async () => setDiscovery({ provider: id, models:
                (await api<{ models: string[] }>(path + "/refresh-models", { method: "POST" })).models }))}>{l("拉取模型", "Discover models")}</button>
            </>}
            {tab === "invites" && <>
              <button className="danger" disabled={busy || !!row.revoked_at} onClick={() => confirmed(l("撤销此码？", "Revoke this invitation?"), () => api(path + "/revoke", { method: "POST" }))}>{l("撤销", "Revoke")}</button>
              <button disabled={busy || !row.used_count} onClick={() => void work(async () => setRedeemed(await api<Row[]>(path + "/redemptions")), false)}>{l("兑换记录", "Redemptions")}</button>
            </>}
            {["providers", "models"].includes(tab) && <button className="danger" disabled={busy} onClick={() => confirmed(
              l("删除记录？删除供应商会移除其模型。", "Delete this record? Removing a provider also removes its models."), () => api(path, { method: "DELETE" }))}>{l("删除", "Delete")}</button>}
          </div>
        </article>
        {tab === "providers" && providerTests[id] && <ProviderTestFeedback result={providerTests[id]} l={l} />}
        {selected && edit && <Editor key={tab + id + vendors.length} tab={tab} row={edit} config={fields(tab, edit, l, vendors, models)}
          save={save} cancel={() => setEdit(undefined)} busy={busy} l={l}
          onTest={tab === "providers" ? testProviderDraft : undefined} />}
      </Fragment>;
    })}
    {["users", "invites", "audit"].includes(tab) && <div className="control-row">
      <button disabled={!offset} onClick={() => setOffset(value => Math.max(0, value - 30))}>{l("上一页", "Previous")}</button>
      <button disabled={rows.length !== 30} onClick={() => setOffset(value => value + 30)}>{l("下一页", "Next")}</button>
    </div>}
    </section>
  </SettingsLayout>;
}
