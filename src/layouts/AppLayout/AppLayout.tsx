import type { PinChange } from "../../../shared/pinnedModels";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { api, ApiError, humanError } from "@/lib/api";
import { palettes, saveAccountPalette, takeSignInPalette, type Palette } from "@/lib/appearance";
import { readCachedSite, writeCachedSite } from "@/lib/siteCache";
import { useThemeStore } from "@/stores/theme.store";
import AdminSetupForm from "@/features/auth/AdminSetupForm";
import AuthForm from "@/features/auth/AuthForm";
import AuthShell from "@/features/auth/AuthShell";
import WorkspaceSkeleton from "@/components/common/WorkspaceSkeleton";
import { WorkspaceHeader, WorkspaceSectionNav } from "./WorkspaceNavigation";
import type { Identity, Preferences } from "../../../shared/contracts";
import type { PublicSite } from "../../../shared/loginBackground";
import { brand, siteTitle } from "../../../shared/brand";
import { isChineseUi, label } from "@/i18n/ui";

interface Session { user: Identity; prefs: Preferences | null }
interface Owner { id: string; confirmedMode: Preferences["theme"]; themeExplicit?: boolean; themeVersion: number }

function preferenceBody(update: Partial<Preferences>, palette: Palette | undefined, explicit: boolean | undefined) {
  // Older servers reject unknown preference fields.
  return palette && explicit !== undefined ? { ...update, themeExplicit: palette !== "classic" } : update;
}

export default function AppLayout() {
  const { pathname: path, search, hash } = useLocation();
  const navigate = useNavigate();
  const { i18n, t } = useTranslation();
  const zh = isChineseUi(i18n.language);
  const [session, setSession] = useState<Session | null>();
  const [site, setSite] = useState<PublicSite | undefined>(() => readCachedSite());
  const [siteFailed, setSiteFailed] = useState(false);
  const [siteRetry, retrySite] = useState(0);
  const [error, setError] = useState<unknown>();
  const queue = useRef(Promise.resolve());
  const channel = useRef<BroadcastChannel>(null);
  const activeUser = useRef<Owner | null>(null);
  const signInTheme = useRef<{ id: string; palette: Palette } | null>(null);
  const generation = useRef(0);
  const [refresh, setRefresh] = useState(0);
  const [ending, setEnding] = useState(false);
  const [adminSetupDone, setAdminSetupDone] = useState(false);
  const title = siteTitle(site?.name, i18n.language);

  const end = useCallback(() => {
    generation.current += 1;
    activeUser.current = null;
    useThemeStore.getState().leave();
    setSession(null);
  }, []);
  const endEverywhere = useCallback(() => {
    channel.current?.postMessage("ended");
    end();
  }, [end]);

  useEffect(() => {
    const request = new AbortController();
    api<PublicSite>("/site", { signal: AbortSignal.any([request.signal, AbortSignal.timeout(4000)]) }).then(result => {
      if (!request.signal.aborted) { setSite(result); setSiteFailed(false); writeCachedSite(result); }
    }).catch(() => { if (!request.signal.aborted) setSiteFailed(true); });
    return () => request.abort();
  }, [siteRetry]);

  useEffect(() => {
    const request = new AbortController();
    const timeout = AbortSignal.timeout(10_000);
    const signal = AbortSignal.any([request.signal, timeout]);
    const current = generation.current;
    const options = { signal };
    const stopped = () => request.signal.aborted || generation.current !== current;
    const timedOut = () => timeout.aborted && !stopped();
    const accept = async (user: Identity) => {
      if (stopped()) return;
      if (timedOut()) { setError(new DOMException("The session request timed out", "TimeoutError")); return; }
      if (signInTheme.current?.id !== user.id) signInTheme.current = null;
      if (user.adminSetup) {
        setSession({ user, prefs: null });
        return;
      }
      const accountOptions = { ...options, headers: { "X-Translator-Account": user.id } };
      let prefs = await api<Preferences>("/me/preferences", accountOptions);
      if (stopped()) return;
      if (timedOut()) { setError(new DOMException("The session request timed out", "TimeoutError")); return; }
      const choice = signInTheme.current;
      if (choice?.id === user.id) {
        try {
          prefs = await api<Preferences>("/me/preferences", { ...accountOptions, method: "PATCH",
            body: preferenceBody({ theme: palettes[choice.palette].mode }, choice.palette, prefs.themeExplicit) });
          if (stopped()) return;
          if (timedOut()) { setError(new DOMException("The session request timed out", "TimeoutError")); return; }
          saveAccountPalette(user.id, choice.palette);
          channel.current?.postMessage("changed");
        } catch (failure) {
          if (stopped()) return;
          setError(failure);
          if (timedOut()) return;
        }
        signInTheme.current = null;
      }
      takeSignInPalette();
      activeUser.current = { id: user.id, confirmedMode: prefs.theme, themeExplicit: prefs.themeExplicit, themeVersion: 0 };
      useThemeStore.getState().activate(user.id, prefs.theme, undefined, prefs.themeExplicit);
      if (prefs.uiLanguage) void i18n.changeLanguage(prefs.uiLanguage);
      setSession({ user, prefs });
    };
    api<Identity>("/auth/me", options).then(accept).catch(failure => {
      if (stopped()) return;
      if (failure instanceof ApiError && failure.status === 401) end();
      else setError(failure);
    });
    return () => request.abort();
  }, [i18n, end, refresh]);

  useEffect(() => {
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("translator-session");
      channel.current.onmessage = event => {
        const owner = activeUser.current;
        if (owner && event.data?.type === "preferences" && event.data.account === owner.id) {
          const version = owner.themeVersion;
          queue.current = queue.current.then(async () => {
            if (activeUser.current !== owner) return;
            const prefs = await api<Preferences>("/me/preferences", { headers: { "X-Translator-Account": owner.id } });
            if (activeUser.current !== owner) return;
            setSession(value => value?.user.id === owner.id ? { ...value, prefs } : value);
            owner.confirmedMode = prefs.theme;
            owner.themeExplicit = prefs.themeExplicit;
            if (version === owner.themeVersion) useThemeStore.getState().activate(owner.id, prefs.theme, undefined, prefs.themeExplicit);
            if (event.data.language) void i18n.changeLanguage(prefs.uiLanguage || navigator.language);
          }).catch(() => {});
        }
        if (event.data === "ended") end();
        if (event.data === "changed") {
          end();
          setSession(undefined);
          setError(undefined);
          setRefresh(value => value + 1);
        }
      };
    }
    window.addEventListener("translator-session-ended", end);
    return () => {
      window.removeEventListener("translator-session-ended", end);
      channel.current?.close();
      channel.current = null;
    };
  }, [end, i18n]);
  useEffect(() => {
    document.documentElement.lang = i18n.language;
    document.documentElement.dir = i18n.dir();
    document.title = title;
    document.querySelector('meta[name="description"]')?.setAttribute("content", label(brand.chineseSubtitle, brand.englishSubtitle));
  }, [i18n, i18n.language, title, zh]);

  function save(update: Partial<Preferences>, palette?: Palette, pin?: PinChange) {
    const owner = activeUser.current;
    const theme = useThemeStore.getState();
    const mode = update.theme;
    const version = mode && owner ? ++owner.themeVersion : undefined;
    if (mode && owner) theme.activate(owner.id, mode, palette);
    const operation = queue.current.then(async () => {
      if (!owner || activeUser.current !== owner) return;
      try {
        const body = pin ? { pin } : preferenceBody(update, palette, owner.themeExplicit);
        const prefs = await api<Preferences>("/me/preferences", { method: "PATCH", body,
          headers: { "X-Translator-Account": owner.id } });
        if (activeUser.current !== owner) return;
        setSession(value => value?.user.id === owner.id ? { ...value, prefs } : value);
        owner.confirmedMode = prefs.theme;
        owner.themeExplicit = prefs.themeExplicit;
        if (mode) {
          if (palette) saveAccountPalette(owner.id, palette);
          if (version === owner.themeVersion) theme.activate(owner.id, prefs.theme, undefined, prefs.themeExplicit);
        }
        channel.current?.postMessage({ type: "preferences", account: owner.id, language: update.uiLanguage !== undefined });
        if (update.uiLanguage !== undefined) void i18n.changeLanguage(update.uiLanguage || navigator.language);
      } catch (failure) {
        if (mode && activeUser.current === owner && version === owner.themeVersion) theme.activate(owner.id, owner.confirmedMode, undefined, owner.themeExplicit);
        throw failure;
      }
    });
    queue.current = operation.catch(() => {});
    return operation;
  }
  async function logout() {
    setEnding(true);
    setError(undefined);
    try {
      await queue.current;
      await api("/auth/logout", { method: "POST" });
      signInTheme.current = null;
      endEverywhere();
    } catch (failure) { setError(failure); }
    finally { setEnding(false); }
  }
  const authPath = ["/login", "/register", "/reset-password"].includes(path);
  const extensionReturn = new URLSearchParams(search).get("extension") === "1" &&
    /^#pair=[\da-f-]{36}$/i.test(hash) ? `/extensions${hash}` : "/";
  const extensionPair = extensionReturn === "/" ? null : hash.slice("#pair=".length);
  const extensionReturnState = extensionPair ? { extensionPair } : undefined;
  const loginPath = (path === "/extensions" || extensionReturn !== "/") && /^#pair=[\da-f-]{36}$/i.test(hash)
    ? `/login?extension=1${hash}` : "/login";
  const adminPath = path === "/admin" || path.startsWith("/admin/");
  const adminDenied = adminPath && !!session && session.user.role !== "admin";
  const settingsRoute = path === "/settings" || (adminPath && !adminDenied);
  const workspace = ["/", "/image", "/document", "/extensions", "/compare"].includes(path);
  const displayError = error != null && <p role="alert" className="notice error">{!session
    ? label("服务器暂时不可用，请重试。", "The server is unavailable. Try again.")
    : humanError(error, zh)} <button onClick={() => {
    setError(undefined); setRefresh(value => value + 1);
  }}>{t("v3.navigation.retry")}</button></p>;
  const loading = displayError || <p role="status" className="muted">
    {t(`v3.navigation.${ending ? "signingOut" : "loading"}`)}
  </p>;
  if (session === undefined && workspace) return displayError
    ? <main className="shell main-content workspace-main" data-workbench>{displayError}</main>
    : <WorkspaceSkeleton />;
  if (session === undefined || ending) return <AuthShell site={site} siteFailed={siteFailed} loadImage={authPath || !!site || siteFailed}>{loading}</AuthShell>;
  if (!session) return authPath ? <AuthShell site={site} siteFailed={siteFailed} loadImage>
    <AuthForm key={path} mode={path} registration={site?.registration} siteFailed={siteFailed}
      adminSetupDone={adminSetupDone}
      retrySite={() => { setSiteFailed(false); retrySite(value => value + 1); }} onAuth={user => {
      const palette = takeSignInPalette();
      if (palette) signInTheme.current = { id: user.id, palette };
      else if (signInTheme.current?.id !== user.id) signInTheme.current = null;
      channel.current?.postMessage("changed");
      setSession(undefined);
      setError(undefined);
      setRefresh(value => value + 1);
      void navigate(extensionReturn, { replace: true, state: extensionReturnState });
    }} />
  </AuthShell> : <Navigate to={loginPath} replace />;
  if (!session.prefs) return <AuthShell site={site} siteFailed={siteFailed} loadImage>
    <AdminSetupForm key={session.user.id} user={session.user} onSignOut={() => void logout()} onComplete={signInAgain => {
      if (signInAgain) {
        setAdminSetupDone(true);
        endEverywhere();
        if (authPath && path !== "/login") void navigate(loginPath, { replace: true });
      } else {
        channel.current?.postMessage("changed");
        setSession(undefined);
        setRefresh(value => value + 1);
      }
    }} />
  </AuthShell>;
  if (authPath) return <Navigate to={extensionReturn} replace state={extensionReturnState} />;

  return <>
    {!settingsRoute && <WorkspaceHeader name={title} user={session.user} path={path} onLogout={() => void logout()} />}
    <main data-workbench={workspace || undefined} className={settingsRoute ? "main-content settings-route" : "shell main-content workspace-main"}>
      {displayError}
      <WorkspaceSectionNav path={path} />
      {adminDenied
        ? <div className="access-denied"><p role="alert" className="notice error">{t("v3.navigation.adminRequired")}</p>
          <Link to="/">{t("v3.navigation.workspace")}</Link></div>
        : <Outlet key={session.user.id} context={{ ...session, save, end: endEverywhere,
          reloadSite: () => retrySite(value => value + 1), reloadPreferences: () => setRefresh(value => value + 1) }} />}
    </main>
  </>;
}
