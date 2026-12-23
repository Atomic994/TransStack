import { useEffect, useRef, useState, type FormEvent } from "react";
import { Archive, AudioLines, Database, ExternalLink, Info, Languages, LockKeyhole, ScanText, Settings, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { isChineseUi, label } from "@/i18n/ui";
import SettingsLayout from "@/components/common/SettingsLayout";
import { HelpHint } from "@/components/common/HelpHint";
import { useSession } from "./session";
import AppearanceSettings from "./AppearanceSettings";
import SpeechPreview from "./SpeechPreview";
import { api, humanError } from "@/lib/api";
import { personalRequest } from "@/lib/personalRequest";
import { appVersion, localEdition } from "@/deployment";
import { palettes, type Palette } from "@/lib/appearance";
import { db } from "@/db";
import { brand, siteTitle } from "../../../shared/brand";
import type { Preferences, PublicModel } from "../../../shared/contracts";
import PersonalDataSettings from "./PersonalDataSettings";
import LocalModels from "./LocalModels";
import LocalOcrSettings from "./LocalOcrSettings";
import AdminOcrSettings from "@/features/admin/AdminOcrSettings";
import DomainTemplatesPanel from "@/features/admin/DomainTemplatesPanel";
import PromptTemplatesPanel from "@/features/learning/PromptTemplatesPanel";
import { PwaInstallPanel } from "@/components/common/PwaInstall";

const legacyStorage = ["poixe_translate_preferences", "poixe_translate_pinned_models"];
const uiLocales = ["", "ar", "de", "en", "es", "fr", "hi", "id", "it", "ja", "ko", "nl", "pt", "ru", "zh-CN", "zh-TW", "yue"];
const uiLocaleNames: Record<string, string> = { "zh-CN": "简体中文", "zh-TW": "繁體中文", yue: "粵語" };
const uiLocaleName = (code: string) => uiLocaleNames[code] ?? new Intl.DisplayNames([code], { type: "language" }).of(code);
const projectUrl = "https://github.com/Atomic994/TransStack";
const groups = { appearance: Languages, translation: SlidersHorizontal, ocr: ScanText, voice: AudioLines, privacy: ShieldCheck, data: Database, account: LockKeyhole, legacy: Archive, about: Info };
type Group = keyof typeof groups;
type PreferenceKey = keyof Preferences;

function legacyProviderUrl(value: string) {
  try { const url = new URL(value); return url.origin + url.pathname; } catch { return ""; }
}

export default function SettingsPage() {
  const { t, i18n } = useTranslation();
  const zh = isChineseUi(i18n.language);
  const { prefs, user, save, end } = useSession();
  const [query, setQuery] = useSearchParams();
  const [message, setMessage] = useState<{ text: string; failed?: boolean }>();
  const [pending, setPending] = useState<Partial<Preferences>>({});
  const revisions = useRef(new Map<PreferenceKey, number>());
  const saveVersion = useRef(0);
  const [catalog, setCatalog] = useState<{ models: PublicModel[]; defaultId: string | null }>();
  const [modelsFailed, setModelsFailed] = useState(false);
  const [modelAttempt, retryModels] = useState(0);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [legacy, setLegacy] = useState(false);
  const [legacyTarget, setLegacyTarget] = useState<string | undefined>();
  const [legacyPrompts, setLegacyPrompts] = useState<{ name: string; content: string }[]>([]);
  const [providers, setProviders] = useState<{ name: string; base_url: string; api_style: string; models: string }[]>([]);
  const [passwordPending, setPasswordPending] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const values = { ...prefs, ...pending };
  const models = catalog?.models;
  const automaticModel = models?.find(model => model.id === catalog?.defaultId) ?? models?.[0];
  const preferredModel = models?.find(model => model.id === values.modelId);
  const requested = query.get("section");
  const detail = !!requested && Object.hasOwn(groups, requested) && (requested !== "legacy" || legacy)
    && (!localEdition || requested !== "account");
  const section: Group = detail ? requested as Group : "appearance";
  const items = (Object.keys(groups) as Group[]).filter(id => (id !== "legacy" || legacy) && (!localEdition || id !== "account"))
    .map(id => ({ id, name: id === "data" ? label("资料管理", "Personal data") : t(`v3.settings.groups.${id}`), icon: groups[id] }));

  useEffect(() => {
    const request = new AbortController();
    personalRequest<{ models: PublicModel[]; defaultId: string | null }>("/models", { signal: request.signal }).then(data => {
      if (!request.signal.aborted) setCatalog(data);
    }).catch(() => { if (!request.signal.aborted) setModelsFailed(true); });
    return () => request.abort();
  }, [modelAttempt]);
  useEffect(() => {
    let active = true;
    const speech = window.speechSynthesis;
    const update = () => setVoices(speech?.getVoices() ?? []);
    const timer = window.setTimeout(update, 0);
    speech?.addEventListener("voiceschanged", update);
    const databases = Promise.resolve().then(() => indexedDB.databases?.()).catch(() => undefined);
    void databases.then(rows => {
      let local = false;
      try { local = legacyStorage.some(key => !!localStorage.getItem(key)); } catch { /* Storage is optional. */ }
      if (active) setLegacy(local || !!rows?.some(row => row.name === "poixe_translate_db"));
    });
    return () => { active = false; window.clearTimeout(timer); speech?.removeEventListener("voiceschanged", update); };
  }, []);

  function status(text: string, failed = false) { setMessage({ text, failed }); }
  async function update(change: Partial<Preferences>, palette?: Palette) {
    const version = ++saveVersion.current;
    const keys = Object.keys(change) as PreferenceKey[];
    for (const key of keys) revisions.current.set(key, version);
    setPending(current => ({ ...current, ...change }));
    status(t("v3.settings.saving"));
    try {
      await save(change, palette);
      if (version === saveVersion.current) status(t("v3.settings.saved"));
      return true;
    } catch (failure) {
      if (version === saveVersion.current) status(`${t("v3.settings.saveFailed")} ${humanError(failure, zh)}`, true);
      return false;
    } finally {
      const completed = keys.filter(key => revisions.current.get(key) === version);
      for (const key of completed) revisions.current.delete(key);
      setPending(current => {
        const next = { ...current };
        for (const key of completed) delete next[key];
        return next;
      });
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (passwordPending) return;
    setPasswordError("");
    const input = Object.fromEntries(new FormData(event.currentTarget));
    if (input.password !== input.confirmPassword) { setPasswordError(t("v3.errors.password_mismatch")); return; }
    setPasswordPending(true);
    try { await api("/auth/change-password", { method: "POST", body: input }); end(); }
    catch (failure) { setPasswordError(humanError(failure, zh)); }
    finally { setPasswordPending(false); }
  }
  async function preview() {
    try {
      const raw = localStorage.getItem(legacyStorage[0]);
      const target = raw ? JSON.parse(raw)?.state?.targetLanguage : undefined;
      setLegacyTarget(typeof target === "string" ? target : undefined);
      const existing = await indexedDB.databases?.();
      if (existing?.some(row => row.name === "poixe_translate_db")) {
        const prompts = await db.translation_prompts.toArray();
        setLegacyPrompts(prompts.map(row => ({ name: row.name, content: row.content })));
        if (user.role === "admin") {
          const rows = await db.model_providers.toArray();
          setProviders(rows.map(({ name, base_url, api_style, models }) => ({ name, base_url: legacyProviderUrl(base_url), api_style, models })));
        }
      }
    } catch (failure) { status(humanError(failure, zh), true); }
  }
  function downloadLegacy() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ prompts: legacyPrompts, providers }, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = "legacy-config.json"; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const a = (key: string) => t(`v3.settings.${key}`);
  const old = (key: string) => t(`v3.legacy.${key}`);
  return <SettingsLayout title={localEdition ? label("个人设置", "Personal settings") : a("title")} area="personal" icon={Settings} items={items} current={section} detail={detail}
    onSelect={id => setQuery({ section: id })} onBack={() => setQuery({})}>
    {message && <p className={message.failed ? "notice error" : "settings-status"} role={message.failed ? "alert" : "status"}>{message.text}</p>}
    {section === "appearance" && <>
      <AppearanceSettings choose={palette => void update({ theme: palettes[palette].mode }, palette)} reset={() => void update({ theme: "light" }, "classic")} />
      <div className="surface settings-card form-stack"><label>{a("language")}<select value={values.uiLanguage}
        onChange={event => void update({ uiLanguage: event.target.value })}>
        {uiLocales.map(code => <option key={code} value={code}>{code ? uiLocaleName(code) : a("browserDefault")}</option>)}
      </select></label></div>
    </>}
    {section === "translation" && <>
    {localEdition && <LocalModels onChange={() => retryModels(value => value + 1)} />}
    <section className="surface settings-card form-stack">
      {modelsFailed && <p className="notice error" role="alert">{a("modelsFailed")} <button onClick={() => { setModelsFailed(false); retryModels(value => value + 1); }}>{t("v3.navigation.retry")}</button></p>}
      {!models && !modelsFailed && <p role="status" className="muted">{t("v3.navigation.loading")}</p>}
      {models && !models.length && !localEdition && <p className="notice">{a("noModels")}</p>}
      {automaticModel && <label>{a("model")}<select value={preferredModel?.id ?? ""} onChange={event => void update({ modelId: event.target.value })}>
        <option value="">{t("v3.settings.automaticModel", { model: automaticModel.displayName })}</option>
        {models?.map(model => <option key={model.id} value={model.id}>{model.displayName}</option>)}
      </select></label>}
      {!!models?.length && <fieldset><legend>{a("pinned")}</legend>
        {models.map(model => <label className="check" key={model.id}><input type="checkbox" checked={values.pinned.includes(model.id)}
          onChange={event => void update({ pinned: event.target.checked ? [...values.pinned, model.id] : values.pinned.filter(id => id !== model.id) })} />{model.displayName}</label>)}
      </fieldset>}
      <div className="check-row">
        <label className="check"><input type="checkbox" checked={values.autoTranslate} onChange={event => void update({ autoTranslate: event.target.checked })} />{a("autoTranslate")}</label>
        <HelpHint
          label={a("usageHelp")}
          summary={label("停止输入约 1 秒后自动发起翻译，请求计入额度。", "Sends a translation about one second after typing stops, using quota.")}>
          <p>{label("仅作用于文本翻译工作台，使用当前语言、模型、领域和提示词模板；同一内容不会重复发送。", "Only applies to the text translation workspace, using the current languages, model, domain and prompt template; identical content is not sent twice.")}</p>
          <p>{!localEdition ? a("usage") : label("本地版不限制额度；关闭后可用按钮或 Ctrl+Enter 手动翻译。", "The personal edition has no quota limit. When off, translate manually with the button or Ctrl+Enter.")}</p>
          <p>{label("管理员关闭“允许输入后自动翻译”时，此选项不会触发自动请求。", "If an administrator disables automatic translation, this option will not trigger automatic requests.")}</p>
        </HelpHint>
      </div>
    </section>
    <PromptTemplatesPanel />
    {!localEdition && user.role === "admin" && <DomainTemplatesPanel />}
    </>}
    {section === "ocr" && (localEdition ? <LocalOcrSettings />
      : user.role === "admin" ? <AdminOcrSettings showHeading={false} />
        : <section className="surface settings-card form-stack">
          <div className="heading-with-help">
            <h3>{label("全站 OCR 服务", "Site-wide OCR service")}</h3>
            <HelpHint
              label={label("查看全站 OCR 说明", "About site-wide OCR")}
              summary={label("OCR 由管理员统一配置，密钥不会下发给普通用户。", "Administrators configure OCR centrally; API keys are never sent to regular users.")}>
              <p>{label("管理员在「设置 → OCR 服务」中启用一个服务商后，图片识别、PDF 扫描页和其他需要 OCR 的功能都会统一使用它；未配置时可以使用可用的 AI 视觉模型。", "Once an administrator enables one provider under Settings → OCR services, image OCR, scanned PDF pages and other OCR features all use it. When none is configured, an available vision AI model can be used.")}</p>
            </HelpHint>
          </div>
        </section>)}
    {section === "voice" && <section className="surface settings-card form-stack">
      <div className="field-block">
        <div className="field-head">
          <label htmlFor="speech-voice">{a("voice")}</label>
          <HelpHint
            label={label("查看语音隐私说明", "About speech privacy")}
            summary={label("浏览器朗读可能使用网络语音服务。", "Browser speech playback may use an online voice service.")}>
            <p>{a("speechPrivacy")} {label("文本会交给浏览器或系统选择的语音合成服务处理。", "Text is handled by the speech synthesis service selected by your browser or operating system.")}</p>
          </HelpHint>
        </div>
        <select id="speech-voice" value={values.speechVoice} onChange={event => void update({ speechVoice: event.target.value })}>
          <option value="">{a("autoVoice")}</option>
          {values.speechVoice && !voices.some(voice => voice.voiceURI === values.speechVoice) &&
            <option value={values.speechVoice}>{t("v3.speechPreview.savedVoiceUnavailable")}</option>}
          {voices.map(voice => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} · {voice.lang}</option>)}
        </select>
      </div>
      {!voices.length && <p className="muted">{a("noVoices")}</p>}
      <label>{a("speechRate")}<select value={values.speechRate} onChange={event => void update({ speechRate: Number(event.target.value) })}>
        {[0.5, 0.75, 1, 1.25, 1.5, 2].map(speed => <option key={speed}>{speed}</option>)}
      </select></label>
      <SpeechPreview key={user.id} voices={voices} voiceId={values.speechVoice} rate={values.speechRate} />
    </section>}
    {section === "privacy" && <section className="surface settings-card form-stack">
      <div className="check-row">
        <label className="check"><input type="checkbox" checked={values.historyEnabled} onChange={event => {
          if (!event.target.checked || window.confirm(localEdition
            ? label("将翻译原文和译文保存在此浏览器？", "Save source texts and translations in this browser?") : a("historyConfirm"))) {
            void update({ historyEnabled: event.target.checked });
          }
        }} />{localEdition ? label("保存本地翻译历史", "Save local translation history") : a("history")}</label>
        {localEdition ? <HelpHint
          label={label("查看本地历史说明", "About local history")}
          summary={label("历史和收藏只保存在此浏览器。", "History and favorites stay in this browser.")}>
          <p>{label("翻译时，提交给模型的文字会发送到你配置的供应商。", "Translation sends your submitted text to the provider you configured.")}</p>
        </HelpHint>
          : <HelpHint
            label={label("查看历史与隐私说明", "About history and privacy")}
            summary={label("开启后才保存云端历史；主动收藏仍会保存原文和译文。", "Cloud history is saved only when enabled; favorites still save source and translation.")}>
            <p>{a("historyHelp")}</p><p>{t("v3.translationPrivacy")}</p>
          </HelpHint>}
      </div>
    </section>}
    {section === "data" && <PersonalDataSettings key={user.id} />}
    {section === "account" && <>
      <div className="surface settings-card"><span className="muted">{t("v3.auth.username")}</span><p><strong>{user.username}</strong></p></div>
      <form className="surface settings-card form-stack" onSubmit={changePassword}>
        <h3>{a("changePassword")}</h3>
        <label>{a("currentPassword")}<input name="currentPassword" type="password" autoComplete="current-password" required maxLength={128} /></label>
        <label>{a("newPassword")}<input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
        <label>{a("confirmNewPassword")}<input name="confirmPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} /></label>
        {passwordError && <p className="notice error" role="alert">{passwordError}</p>}
        <button className="primary self-start" type="submit" disabled={passwordPending}>{a(passwordPending ? "saving" : "changeAndSignOut")}</button>
      </form>
    </>}
    {section === "legacy" && <section className="surface settings-card form-stack">
      <p>{old("notice")}</p><div className="control-row">
        <button onClick={() => void preview()}>{old("preview")}</button>
        {legacyTarget && <button onClick={() => {
          if (window.confirm(old("targetConfirm") + " " + user.username + "?")) void update({ targetLanguage: legacyTarget });
        }}>{old("applyTarget")} · {legacyTarget}</button>}
        {(legacyPrompts.length > 0 || providers.length > 0) && <button onClick={downloadLegacy}>{old("download")}</button>}
      </div>
      {legacyPrompts.map((item, index) => <details key={index}>
        <summary>{item.name}</summary><p className="legacy-prompt">{item.content}</p>
        <button onClick={() => {
          if (!window.confirm(old("promptConfirm"))) return;
          void personalRequest("/actions", { method: "POST", body: { name: item.name.slice(0, 100), instruction: item.content.slice(0, 4000),
            format: "text", modelId: null, order: 0, pinned: false } }).then(() => status(old("imported"))).catch(failure => status(humanError(failure, zh), true));
        }}>{old("importPrompt")}</button>
      </details>)}
      {providers.map((item, index) => <details key={index}>
        <summary>{item.name}</summary><p>{item.api_style} · {item.base_url}</p><p>{item.models}</p>
        <button onClick={() => {
          if (!window.confirm(old("providerConfirm"))) return;
          void api("/admin/providers", { method: "POST", body: { name: item.name, protocol: item.api_style, baseUrl: item.base_url,
            enabled: false, timeoutMs: 180_000 } }).then(() => status(old("imported"))).catch(failure => status(humanError(failure, zh), true));
        }}>{old("importProvider")}</button>
      </details>)}
      <div className="surface settings-card legacy-danger"><strong>{old("danger")}</strong><p>{old("clearScope")}</p>
        <button type="button" onClick={() => {
          if (!window.confirm(old("clearScope")) || !window.confirm(old("clearConfirm"))) return;
          db.delete().then(() => { legacyStorage.forEach(key => localStorage.removeItem(key)); setLegacy(false); setQuery({}); })
            .catch(failure => status(humanError(failure, zh), true));
        }}>{old("clear")}</button>
      </div>
    </section>}
    {section === "about" && <section className="surface settings-card about-card">
      <div className="about-project">
        <span className="about-project-icon" aria-hidden="true"><Languages size={24} /></span>
        <div><h3>{siteTitle(undefined, i18n.language)}</h3><p className="muted">{label(brand.chineseSubtitle, brand.englishSubtitle)}</p></div>
      </div>
      <p>{a("aboutDescription")}</p>
      <dl className="about-details">
        <div><dt>{a("aboutVersion")}</dt><dd><span className="status-chip">v{appVersion}</span></dd></div>
        <div><dt>{a("aboutSource")}</dt><dd><a href={projectUrl} target="_blank" rel="noreferrer">github.com/Atomic994/TransStack
          <ExternalLink className="directional" size={15} aria-hidden="true" /></a></dd></div>
        <div><dt>{a("aboutLicense")}</dt><dd><a href={`${projectUrl}/blob/main/LICENSE`} target="_blank" rel="noreferrer">MIT License
          <ExternalLink className="directional" size={15} aria-hidden="true" /></a></dd></div>
      </dl>
      <p className="muted">{a("aboutLicenseNote")}</p>
      <PwaInstallPanel />
    </section>}
  </SettingsLayout>;
}
