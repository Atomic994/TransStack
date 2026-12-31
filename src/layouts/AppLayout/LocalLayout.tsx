import type { PinChange } from "../../../shared/pinnedModels";
import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ApiError, humanError } from "@/lib/api";
import { saveAccountPalette, type Palette } from "@/lib/appearance";
import { localPreferences, saveLocalPreferences } from "@/lib/localData";
import { useThemeStore } from "@/stores/theme.store";
import { WorkspaceContentSkeleton } from "@/components/common/WorkspaceSkeleton";
import { defaultPreferences, type Preferences } from "../../../shared/contracts";
import { localAccount } from "../../../shared/personalData";
import { siteTitle } from "../../../shared/brand";
import { WorkspaceHeader, WorkspaceSectionNav } from "./WorkspaceNavigation";
import { isChineseUi, label } from "@/i18n/ui";

const profile = { id: `${localAccount}:${import.meta.env.BASE_URL}`, username: "", role: "user" as const };
const unavailable = new Set(["/admin", "/login", "/register", "/reset-password", "/extensions"]);

export default function LocalLayout() {
  const { pathname } = useLocation();
  const path = pathname.replace(/\/+$/, "") || "/";
  const { i18n, t } = useTranslation();
  const zh = isChineseUi(i18n.language);
  const [prefs, setPrefs] = useState<Preferences>();
  const [failure, setFailure] = useState(false);
  const [revision, setRevision] = useState(0);
  const channel = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const sync = new BroadcastChannel("translator-preferences:" + profile.id);
    channel.current = sync;
    sync.onmessage = event => {
      if (event.data.language) void i18n.changeLanguage(event.data.language);
      setRevision(n => n + 1);
    };
    return () => { sync.close(); channel.current = null; };
  }, [i18n]);
  const title = siteTitle(undefined, i18n.language);

  useEffect(() => {
    let active = true;
    function apply(value: Preferences) {
      if (!active) return;
      setPrefs(value);
      useThemeStore.getState().activate(profile.id, value.theme, undefined, value.themeExplicit ?? false);
      if (value.uiLanguage) void i18n.changeLanguage(value.uiLanguage);
    }
    void localPreferences().then(apply).catch(() => {
      if (active) { setFailure(true); apply(defaultPreferences); }
    });
    return () => { active = false; };
  }, [i18n, revision]);

  useEffect(() => {
    document.documentElement.lang = i18n.language;
    document.documentElement.dir = i18n.dir();
    document.title = title;
  }, [i18n, i18n.language, title]);

  async function save(update: Partial<Preferences>, palette?: Palette, pin?: PinChange) {
    try {
      const value = await saveLocalPreferences(update.theme ? { ...update, themeExplicit: palette !== "classic" } : update, pin);
      if (palette) saveAccountPalette(profile.id, palette);
      useThemeStore.getState().activate(profile.id, value.theme, undefined, value.themeExplicit ?? false);
      if (update.uiLanguage !== undefined) void i18n.changeLanguage(value.uiLanguage || navigator.language);
      setPrefs(value);
      setFailure(false);
      channel.current?.postMessage({ language: update.uiLanguage === undefined ? undefined : value.uiLanguage || navigator.language });
    } catch { throw new ApiError(503, "local_storage_failed"); }
  }
  const settings = path === "/settings";
  const workspace = ["/", "/image", "/document", "/compare"].includes(path);
  return <>
    {!settings && <WorkspaceHeader name={title} path={path} />}
    <main data-workbench={workspace || undefined} className={settings ? "main-content settings-route" : "shell main-content workspace-main"}>
      {!settings && <p className="muted personal-mode-note">{label("静态版 · 资料仅保存在此浏览器", "Static edition · Data stays in this browser")}</p>}
      {failure && <p role="alert" className="notice error">{humanError(new ApiError(503, "local_storage_failed"), zh)}</p>}
      <WorkspaceSectionNav path={path} />
      {unavailable.has(path) || path.startsWith("/admin/") ? <section className="surface settings-card">
        <h1>{label("静态版不支持此功能", "Unavailable in the static edition")}</h1>
        <p>{label("账号、邀请码、管理后台和浏览器扩展需要启用译桌后端。", "Accounts, invitations, administration and extension pairing require the TransStack server.")}</p>
        <Link to="/">{t("v3.navigation.workspace")}</Link>
      </section> : prefs ? <Outlet context={{ user: profile, prefs, save, end: () => {}, reloadSite: () => {},
        reloadPreferences: () => setRevision(value => value + 1) }} />
        : <WorkspaceContentSkeleton />}
    </main>
  </>;
}
