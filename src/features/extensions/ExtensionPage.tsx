import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Check, Clock, Copy, Languages, Monitor, Puzzle, ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isChineseUi, label } from "@/i18n/ui";
import { HelpHint } from "@/components/common/HelpHint";
import { useSession } from "@/features/auth/session";
import { api, humanError } from "@/lib/api";
import { copyText } from "@/lib/copyText";

type Devices = { enabled: boolean; devices: { id: string; createdAt: number; expiresAt: number; vaultSync?: number; vaultLastSync?: number; configSync?: number; lastSync?: number }[] };
const endpoint = "/extension-devices";

function pairingId(hash: string) {
  return /^#pair=([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i.exec(hash)?.[1];
}

export default function ExtensionPage() {
  const { i18n, t } = useTranslation();
  const location = useLocation();
  const { hash } = location;
  const { user } = useSession();
  const chinese = isChineseUi(i18n.language);
  const l = label;
  const pair = pairingId(hash);
  const autoApprove = pair !== undefined &&
    (location.state as { extensionPair?: string } | null)?.extensionPair === pair;
  const [devices, setDevices] = useState<Devices>();
  const [approval, setApproval] = useState<{ id: string; expiresAt: number }>();
  const [approved, setApproved] = useState<string>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  const [originCopied, setOriginCopied] = useState(false);
  const copyTimer = useRef<number | undefined>(undefined);
  const autoAttempted = useRef<string | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const fail = (cause: unknown) => { if (!controller.signal.aborted) setError(humanError(cause, chinese)); };
    api<Devices>(endpoint, options).then(data => { if (!controller.signal.aborted) setDevices(data); }).catch(fail);
    if (pair && approved !== pair) {
      api<{ expiresAt: number }>(`${endpoint}/pairings/${pair}`, options)
        .then(data => { if (!controller.signal.aborted) setApproval({ ...data, id: pair }); }).catch(fail);
    }
    return () => controller.abort();
  }, [approved, attempt, chinese, pair]);
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  async function change(path: string, method: "POST" | "DELETE") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api(`${endpoint}/${path}`, { method });
      if (method === "POST" && path.startsWith("pairings/")) setApproved(pair);
      retry(value => value + 1);
    } catch (failure) { setError(humanError(failure, chinese)); }
    finally { setBusy(false); }
  }

  useEffect(() => {
    if (!pair || !autoApprove || approved === pair || !devices?.enabled || autoAttempted.current === pair) return;
    autoAttempted.current = pair;
    setBusy(true);
    setError("");
    api(`${endpoint}/pairings/${pair}`, { method: "POST" })
      .then(() => {
        setApproved(pair);
        retry(value => value + 1);
      })
      .catch(cause => setError(humanError(cause, chinese)))
      .finally(() => setBusy(false));
  }, [approved, autoApprove, chinese, devices?.enabled, pair]);

  async function copyOrigin() {
    try {
      await copyText(window.location.origin);
      setOriginCopied(true);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setOriginCopied(false), 1600);
    } catch {
      setError(l("无法复制站点地址，请手动选择。", "Couldn't copy the site address. Select it manually."));
    }
  }

  const date = (time: number) => new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(time);
  return <section className="page-stack extension-studio">
    <header className="extension-page-head">
      <div className="extension-hero-main">
        <span className="extension-hero-icon" aria-hidden="true"><Puzzle size={24} /></span>
        <div>
          <p className="extension-kicker">EXTENSION · PAIRING · PRIVACY</p>
          <div className="heading-with-help extension-title-row">
            <h1>{t("v3.workbench.extension")}</h1>
            <HelpHint
              label={l("查看浏览器扩展使用说明", "About the browser extension")}
              summary={l("本页不抓取网址或替你打开网页。请在要翻译的网页上使用扩展；纯文本请到首页的文本翻译。",
                "This page does not fetch URLs or open pages for you. Use the extension on the page you want to translate; use Text translation on the home page for plain text.")}>
              <p>{l("只有你在网页上主动触发翻译时，扩展才会发送所选文字；它不会自动开始翻译。",
                "The extension sends selected text only when you trigger a translation on the page; it never starts translating by itself.")}</p>
            </HelpHint>
          </div>
          <p className="extension-subtitle">{l("扩展配对和站点地址管理集中在这里；网页翻译仍由扩展在当前网页中按需完成。",
            "Pairing and site-address controls live here; page translation still runs on demand in the extension on the current page.")}</p>
        </div>
      </div>
    </header>

    {error && <p className="notice error" role="alert">{error}</p>}
    {pair && approved === pair && <p className="notice extension-pair-notice" role="status">
      {l("授权已完成，可以关闭此页面。扩展会自动连接。", "Authorization is complete. You can close this page; the extension will connect automatically.")}
    </p>}

    {pair && autoApprove && approved !== pair && devices?.enabled && <p className="notice extension-pair-notice" role="status">
      {l("已完成登录，正在为扩展授权…", "Signed in. Authorizing the extension now…")}
    </p>}

    {pair && !autoApprove && approved !== pair && approval?.id === pair && devices?.enabled && <div className="surface settings-card form-stack extension-approval-card">
      <h2><Puzzle size={17} aria-hidden="true" /> {l("确认授权", "Approve pairing")}</h2>
      <p>{l("确认这是你刚刚从浏览器扩展打开的授权页面。扩展将连接当前 TransStack 账号。",
        "Confirm this page was opened from the browser extension. The extension will connect to your current TransStack account.")}</p>
      <p><strong>{user.username}</strong> · {date(approval.expiresAt)}</p>
      <div className="control-row">
        <button type="button" className="primary" disabled={busy} onClick={() => void change(`pairings/${pair}`, "POST")}>
          {l("授权配对", "Approve extension")}
        </button>
        <Link to="/extensions">{l("取消", "Cancel")}</Link>
      </div>
    </div>}

    <section className="extension-pairing" aria-labelledby="extension-pairing-title">
      <div className="extension-pairing-head">
        <div className="extension-pairing-title">
          <span className="extension-pairing-icon" aria-hidden="true"><Languages size={18} /></span>
          <div>
            <p className="extension-kicker">PAGE TRANSLATION</p>
            <h2 id="extension-pairing-title">{l("扩展配对与网页翻译", "Pairing and page translation")}</h2>
          </div>
          <HelpHint
            label={l("查看扩展配对说明", "About extension pairing")}
            summary={l("安装扩展后填写本站地址并发起配对；仅主动翻译时发送文字。", "Install the extension, enter this site address and start pairing; text is sent only when you ask for a translation.")}>
            <p>{l("扩展会在当前网页显示所选文字或正文段落的译文。", "The extension displays translations of selected text or article paragraphs on the current page.")}</p>
            <p>{l("相关文字会发送到本站，再由本站交给所选模型；扩展翻译不写入云端历史。", "Relevant text is sent to this site and then passed to the selected model; extension translations are excluded from cloud history.")}</p>
          </HelpHint>
        </div>
      </div>

      {devices && !devices.enabled && <p className="notice" role="status">{l("本站已停用浏览器扩展。", "This site's browser extension is disabled.")}</p>}
      <div className="extension-pairing-grid">
        <article className="surface settings-card extension-guide-card">
          <h3>{l("扩展配对说明", "About extension pairing")}</h3>
          <ol className="extension-steps">
            <li>
              <span>01</span>
              <p>{l("安装扩展后填写本站地址并发起配对；仅主动翻译时发送文字。",
                "Install the extension, enter this site address and start pairing; text is sent only when you ask for a translation.")}</p>
            </li>
            <li>
              <span>02</span>
              <p>{l("打开网页后，从扩展弹窗按需触发划词、段落或正文翻译。",
                "Open a webpage and trigger selection, paragraph or article translation from the extension popup.")}</p>
            </li>
            <li>
              <span>03</span>
              <p>{l("扩展会在当前网页显示所选文字或正文段落的译文。",
                "The extension displays translations of selected text or article paragraphs on the current page.")}</p>
            </li>
          </ol>
          <div className="extension-origin-box">
            <span>{l("当前站点地址", "This site address")}</span>
            <div className="extension-origin-actions">
              <code>{window.location.origin}</code>
              <button type="button" className="quiet" onClick={() => void copyOrigin()}>
                {originCopied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                {originCopied ? l("已复制", "Copied") : l("复制", "Copy")}
              </button>
            </div>
          </div>
          <div className="extension-privacy-note">
            <ShieldCheck size={17} aria-hidden="true" />
            <p>{l("扩展不会自动开始翻译，也不会读取私信、密码、支付字段或隐藏内容。",
              "The extension never starts translation by itself and does not read direct messages, passwords, payment fields or hidden content.")}</p>
          </div>
        </article>

        <article className="surface settings-card form-stack extension-device-card">
          <div className="extension-device-head">
            <h3><Monitor size={17} aria-hidden="true" /> {l("已配对设备", "Paired devices")}</h3>
            <button type="button" className="quiet" disabled={busy} onClick={() => { setError(""); retry(value => value + 1); }}>
              {l("刷新设备", "Refresh devices")}
            </button>
          </div>
          {!devices && !error && <p className="muted" role="status">{l("正在读取设备…", "Loading devices…")}</p>}
          {devices?.devices.length === 0 && <div className="extension-empty">
            <span aria-hidden="true"><Monitor size={21} /></span>
            <p className="muted">{l("当前账号还没有配对设备。", "This account has no paired devices.")}</p>
          </div>}
          {devices?.devices.map(device => {
            const deviceLabel = device.id.slice(0, 8).toUpperCase();
            return <div className="extension-device-row" key={device.id}>
              <div className="extension-device-top">
                <div className="extension-device-identity">
                  <strong className="extension-device-id">{deviceLabel}</strong>
                  <span className="extension-device-state" data-enabled={Boolean(device.configSync)}>
                    {device.configSync ? l("配置同步已开启", "Config sync on") : l("配置同步未开启", "Config sync off")}
                  </span>
                </div>
                <span className="extension-device-expiry">
                  <Clock size={14} aria-hidden="true" />
                  {l("到期", "Expires")} · {date(device.expiresAt)}
                </span>
              </div>
              <p className="extension-device-description">
                {l("同步提示词、术语、语言、功能绑定与公开服务描述。", "Syncs prompts, terms, languages, bindings and public provider descriptions.")}
              </p>
              <div className="extension-device-meta">
                <span><strong>{l("最近同步", "Last sync")}</strong> · {device.lastSync ? date(device.lastSync) : l("尚未同步", "Never synced")}</span>
                <span><strong>{l("加密密钥库", "Encrypted vault")}</strong> · {device.vaultSync ? l("已授权", "Authorized") : l("未授权", "Not authorized")}
                  {device.vaultLastSync ? " · "+date(device.vaultLastSync) : ""}</span>
                <span>{l("冲突请在扩展的「账号与同步」中处理。撤销后会停止同步和服务器调用。",
                  "Resolve conflicts in Account & sync. Revoking stops sync and server requests.")}</span>
              </div>
              <div className="extension-device-actions">
                <button type="button" disabled={busy} onClick={() => void change(`${device.id}/vault`, device.vaultSync ? "DELETE" : "POST")}>
                  {device.vaultSync ? l("撤销密钥库授权", "Revoke vault access") : l("允许密钥库同步", "Allow vault sync")}
                </button>
                <button type="button" disabled={busy} onClick={() => void change(`${device.id}/config`, device.configSync ? "DELETE" : "POST")}>
                  {device.configSync ? l("关闭配置同步", "Disable config sync") : l("允许配置同步", "Allow config sync")}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={l(`延长设备 ${deviceLabel} 的有效期 30 天`, `Extend device ${deviceLabel} by 30 days`)}
                  onClick={() => void change(`${device.id}/extend`, "POST")}
                >
                  {l("延长 30 天", "Extend 30 days")}
                </button>
                <button type="button" className="danger extension-device-revoke" disabled={busy} onClick={() => void change(device.id, "DELETE")}>
                  {l("撤销", "Revoke")}
                </button>
              </div>
            </div>;
          })}
        </article>
      </div>
    </section>
  </section>;
}
