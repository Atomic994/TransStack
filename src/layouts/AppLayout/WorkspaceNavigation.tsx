import { BookOpen, ChevronDown, Download, FileText, History, Image, Languages, LogOut, Menu, Puzzle, Settings, SplitSquareHorizontal, Star, TextCursor, UserRound, X } from "lucide-react";
import BrandMark from "@/components/common/BrandMark";
import { label } from "@/i18n/ui";
import { requestPwaInstall, usePwaState } from "@/lib/pwa";
import { Dialog, DropdownMenu } from "radix-ui";
import { Link, NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { Identity } from "../../../shared/contracts";
import { defaultBrandParts } from "../../../shared/brand";

const modes = [
  { to: "/", label: "text", icon: TextCursor },
  { to: "/image", label: "image", icon: Image },
  { to: "/document", label: "document", icon: FileText },
  { to: "/extensions", label: "extension", icon: Puzzle },
  { to: "/compare", label: "compare", icon: SplitSquareHorizontal },
];
const library = [
  { to: "/history", label: "history", icon: History },
  { to: "/favorites", label: "favorites", icon: Star },
  { to: "/vocabulary", label: "learning", icon: BookOpen },
];
const learningRoutes = ["/vocabulary", "/glossary"];

function navigationSection(path: string) {
  if (modes.some(mode => mode.to === path)) return "translate";
  if (library.some(item => item.to === path) || learningRoutes.includes(path)) return "library";
}

export function WorkspaceHeader({ name, user, path, onLogout }: { name: string; user?: Identity; path: string; onLogout?: () => void }) {
  const { i18n, t } = useTranslation();
  const dir = i18n.dir() === "rtl" ? "rtl" : "ltr";
  const section = navigationSection(path);
  const brandParts = defaultBrandParts(name);
  const pwa = usePwaState();
  return <header className="app-header">
    <div className="shell workspace-header">
      <div className="workspace-heading">
        <Dialog.Root>
          <Dialog.Trigger className="workspace-sidebar-trigger" aria-label={t("v3.workbench.more")}>
            <Menu size={21} aria-hidden="true" />
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="tools-overlay" />
            <Dialog.Content className="tools-sidebar" aria-describedby={undefined}>
              <div className="tools-sidebar-header">
                <Dialog.Title>{t("v3.workbench.more")}</Dialog.Title>
                <Dialog.Close className="language-picker-close" aria-label={t("v3.workbench.closeTools")}><X size={20} aria-hidden="true" /></Dialog.Close>
              </div>
              <nav aria-label={t("v3.workbench.modes")}>
                {modes.filter(mode => user || mode.to !== "/extensions").map(({ to, label, icon: Icon }) => <Dialog.Close key={to} asChild>
                  <NavLink to={to} end><Icon size={18} aria-hidden="true" />{t(`v3.workbench.${label}`)}</NavLink>
                </Dialog.Close>)}
              </nav>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
        <Link to="/" className="wordmark" aria-label={name}>
          <BrandMark size={28} />
          <span className="workspace-brand-name">{brandParts ? <>
            <span>{brandParts.primary}</span>
            {brandParts.secondary && <>
              <span className="workspace-brand-separator"> · </span>
              <span className="workspace-brand-english" lang="en">{brandParts.secondary}</span>
            </>}
          </> : name}</span>
        </Link>
      </div>
      <nav className="workspace-primary-nav" aria-label={t("v3.navigation.site")}>
        <Link to="/" aria-current={section === "translate" ? "true" : undefined}>
          <Languages size={18} aria-hidden="true" /><span>{t("v3.workbench.translate")}</span>
        </Link>
        <Link to="/history" aria-current={section === "library" ? "true" : undefined}>
          <BookOpen size={18} aria-hidden="true" /><span>{t("v3.workbench.library")}</span>
        </Link>
      </nav>
      {user ? <DropdownMenu.Root dir={dir}>
        <DropdownMenu.Trigger className="account-trigger" aria-label={t("v3.workbench.accountMenu", { username: user.username })}>
          <span className="account-avatar"><UserRound size={17} aria-hidden="true" /></span>
          <span className="account-name">{user.username}</span>
          <ChevronDown size={15} aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="account-menu" align="end" sideOffset={7} collisionPadding={8}>
            <DropdownMenu.Label className="account-menu-label">
              <strong>{user.username}</strong>
              {user.role === "admin" && <span>{t("v3.workbench.administrator")}</span>}
            </DropdownMenu.Label>
            <DropdownMenu.Separator className="account-menu-divider" />
            <DropdownMenu.Item asChild className="account-menu-item">
              <Link to="/settings"><Settings size={17} aria-hidden="true" />{t("v3.navigation.settings")}</Link>
            </DropdownMenu.Item>
            {pwa.installAvailable && !pwa.installed && <DropdownMenu.Item className="account-menu-item"
              onSelect={() => { void requestPwaInstall(); }}>
              <Download size={17} aria-hidden="true" />{label("安装应用", "Install app")}
            </DropdownMenu.Item>}
            <DropdownMenu.Item className="account-menu-item" onSelect={onLogout}>
              <LogOut className="directional" size={17} aria-hidden="true" />{t("v3.navigation.signOut")}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root> : <Link className="account-trigger" to="/settings" aria-label={t("v3.navigation.settings")}>
        <Settings size={17} aria-hidden="true" /><span className="account-name">{t("v3.navigation.settings")}</span>
      </Link>}
    </div>
  </header>;
}

export function WorkspaceSectionNav({ path }: { path: string }) {
  const { t } = useTranslation();
  if (navigationSection(path) !== "library") return null;
  return <nav className="workspace-section-nav" aria-label={t("v3.workbench.library")}>
    {library.map(({ to, label, icon: Icon }) => <Link key={to} to={to}
      aria-current={path === to ? "page" : label === "learning" && learningRoutes.includes(path) ? "true" : undefined}>
      <Icon size={17} aria-hidden="true" />{t(`v3.navigation.${label}`)}
    </Link>)}
  </nav>;
}
