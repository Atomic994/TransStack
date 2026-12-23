import { Link, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import LanguageSelector from "@/components/common/LanguageSelector";
import ThemeSelector from "@/components/common/ThemeSelector";
import BrandMark from "@/components/common/BrandMark";
import type { PublicSite } from "../../../shared/loginBackground";
import { brand, siteTitle } from "../../../shared/brand";
import LoginBackdrop from "./LoginBackdrop";
import { label } from "@/i18n/ui";
import PwaInstallButton from "@/components/common/PwaInstall";

export default function AuthShell({ site, loadImage, siteFailed, children }: { site?: PublicSite; loadImage?: boolean; siteFailed?: boolean; children?: ReactNode }) {
  const { i18n } = useTranslation();
  const { pathname } = useLocation();
  const photos = site ? (site.loginPhotos ?? (site.loginPhoto ? [site.loginPhoto] : [])) : siteFailed ? [] : undefined;
  return <main className="auth-shell main-content">
    <LoginBackdrop key={pathname} photos={photos} loadImage={loadImage} />
    <div className="auth-body">
      <div className="auth-options"><LanguageSelector /><ThemeSelector /></div>
      <div className="auth-content">
        <Link to="/" className="wordmark auth-brand">
          <span className="auth-brand-icon"><BrandMark size={26} /></span>
          <span>{siteTitle(site?.name, i18n.language)}</span>
        </Link>
        <p className="muted auth-subtitle">{label(brand.chineseSubtitle, brand.englishSubtitle)}</p>
        {children}
        <PwaInstallButton className="pwa-install-auth" />
      </div>
    </div>
  </main>;
}
