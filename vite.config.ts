import path from "node:path";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { ocrAssets } from "./scripts/ocr-assets";
import { pwaServiceWorker } from "./scripts/pwa-worker";
import { brand } from "./shared/brand";

const packageMetadata = JSON.parse(readFileSync(path.resolve(__dirname, "package.json"), "utf8")) as { version: string };
const localPaths = ["image", "document", "compare", "history", "favorites", "settings", "vocabulary", "glossary",
  "actions", "login", "register", "reset-password", "admin", "extensions"];

export default defineConfig(({ mode }) => {
  const local = mode === "personal";
  const pagesBase = local ? process.env.TRANSSTACK_PAGES_BASE : undefined;
  const output = local ? process.env.TRANSSTACK_LOCAL_OUTPUT_DIR || "dist-local" : "dist";
  if (pagesBase && !/^\/(?:[A-Za-z0-9._-]+\/)?$/.test(pagesBase)) throw new Error("Invalid Pages base path");
  if (local && !/^dist-local(?:-[a-z0-9]+)*$/.test(output)) throw new Error("Local output must use a dist-local directory");
  const base = pagesBase || "/";
  return {
    base,
    define: {
      __TRANSSTACK_LOCAL__: JSON.stringify(local),
      __TRANSSTACK_PAGES__: JSON.stringify(!!pagesBase),
      __TRANSSTACK_VERSION__: JSON.stringify(packageMetadata.version),
    },
    plugins: [react(), tailwindcss(), ocrAssets(), {
      name: "site-brand",
      transformIndexHtml: {
        order: "post" as const,
        handler: (html: string) => ({
          html: html.replaceAll("%BRAND_TITLE%", brand.chinese)
            .replaceAll("%BRAND_DESCRIPTION%", `${brand.chineseSubtitle} · ${brand.englishSubtitle}`)
            .replaceAll("%BASE_URL%", base),
          tags: [{
            tag: "script",
            attrs: { src: `${base}theme-init.js` },
            injectTo: "head" as const,
          }],
        }),
      },
    }, pwaServiceWorker(), ...(local ? [{
      name: "personal-static-routes",
      apply: "build" as const,
      closeBundle() {
        const directory = path.resolve(output);
        if (!pagesBase) {
          for (const route of localPaths) copyFileSync(path.join(directory, "index.html"), path.join(directory, `${route}.html`));
        }
        writeFileSync(path.join(directory, "404.html"), "<!doctype html><html lang=\"en\"><title>Not found</title><p>404 · Not found</p></html>");
        writeFileSync(path.join(directory, "transstack-local.json"), JSON.stringify({ edition: "transstack-local" }) + "\n");
        const headersPath = path.join(directory, "_headers");
        const headers = readFileSync(headersPath, "utf8").replace("connect-src 'self';",
          "connect-src 'self' https: http:;").replace("data: https://images.unsplash.com", "data:");
        writeFileSync(headersPath, headers);
        const themeInit = readFileSync(path.join(directory, "theme-init.js"), "utf8");
        writeFileSync(path.join(directory, "theme-init.js"),
          `${themeInit}\ndocument.documentElement.dataset.palette = 'classic'; document.documentElement.classList.remove('dark');\n`);
      },
    }] : [])],
    resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
    build: { outDir: output, assetsInlineLimit: file => /\.(?:woff2?|ttf)$/i.test(file) ? false : undefined },
    server: local ? undefined : { proxy: { "/api": "http://127.0.0.1:8787" } },
  };
});
