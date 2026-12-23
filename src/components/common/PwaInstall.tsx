import { Download } from "lucide-react";
import { label } from "@/i18n/ui";
import { requestPwaInstall, usePwaState } from "@/lib/pwa";

export default function PwaInstallButton({ className = "" }: { className?: string }) {
  const pwa = usePwaState();
  if (!pwa.installAvailable || pwa.installed) return null;
  return <button type="button" className={`pwa-install-button ${className}`.trim()}
    onClick={() => { void requestPwaInstall(); }}>
    <Download size={17} aria-hidden="true" />
    <span>{label("安装应用", "Install app")}</span>
  </button>;
}

export function PwaInstallPanel() {
  const pwa = usePwaState();
  return <div className="pwa-install-panel">
    <h3>{label("安装应用", "Install app")}</h3>
    {pwa.installed
      ? <p className="muted pwa-install-hint">{label("当前正在以已安装应用方式运行。", "TransStack is running as an installed app.")}</p>
      : pwa.installAvailable
        ? <PwaInstallButton />
        : pwa.manualInstall === "ios"
          ? <p className="muted pwa-install-hint">{label("在 iPhone 或 iPad 上，打开共享菜单并选择“添加到主屏幕”。", "On iPhone or iPad, open the Share menu and choose “Add to Home Screen”.")}</p>
          : <p className="muted pwa-install-hint">{label("可通过浏览器菜单将 TransStack 安装为应用；需要 HTTPS。", "Install TransStack from your browser menu. HTTPS is required.")}</p>}
  </div>;
}
