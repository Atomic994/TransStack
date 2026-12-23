import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { collectPrecachePaths, renderServiceWorker } from "../scripts/pwa-worker.ts";

function pngDimensions(path: string) {
  const bytes = readFileSync(path);
  assert.deepEqual(bytes.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)] as const;
}

test("Web App Manifest declares standalone installation with complete icons", () => {
  const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8")) as {
    name: string; short_name: string; start_url: string; scope: string; display: string;
    theme_color: string; background_color: string;
    icons: { src: string; sizes: string; type: string; purpose: string }[];
  };
  assert.equal(manifest.name, "译桌 · TransStack");
  assert.equal(manifest.short_name, "TransStack");
  assert.equal(manifest.start_url, "./");
  assert.equal(manifest.scope, "./");
  assert.equal(manifest.display, "standalone");
  assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/i);
  assert.match(manifest.background_color, /^#[0-9a-f]{6}$/i);
  const sizes = new Set<string>();
  for (const icon of manifest.icons) {
    assert.equal(icon.type, "image/png");
    assert.match(icon.sizes, /^\d+x\d+$/);
    const [width, height] = icon.sizes.split("x").map(Number);
    assert.deepEqual(pngDimensions(`public/${icon.src}`), [width, height]);
    sizes.add(`${icon.purpose}:${icon.sizes}`);
  }
  assert.ok(sizes.has("any:192x192"));
  assert.ok(sizes.has("any:512x512"));
  assert.ok(sizes.has("maskable:192x192"));
  assert.ok(sizes.has("maskable:512x512"));
});

test("index.html exposes manifest, theme, iOS, and install metadata", () => {
  const html = readFileSync("index.html", "utf8");
  assert.match(html, /<link rel="manifest" href="%BASE_URL%manifest\.webmanifest" \/>/);
  assert.match(html, /<meta name="theme-color" content="#0842a0" media="\(prefers-color-scheme: light\)" \/>/);
  assert.match(html, /<meta name="theme-color" content="#171513" media="\(prefers-color-scheme: dark\)" \/>/);
  assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes" \/>/);
  assert.match(html, /<meta name="apple-mobile-web-app-status-bar-style" content="default" \/>/);
  assert.match(html, /<meta name="apple-mobile-web-app-title" content="TransStack" \/>/);
  assert.match(html, /<link rel="apple-touch-icon" sizes="180x180" href="%BASE_URL%apple-touch-icon\.png" \/>/);
});

test("generated service worker precaches the app shell and bypasses private API traffic", () => {
  const html = `<script type="module" crossorigin src="/assets/index-abc123.js"></script>
    <link rel="modulepreload" crossorigin href="/assets/vendor-def456.js">
    <link rel="stylesheet" crossorigin href="/assets/index-ghi789.css">
    <link rel="manifest" href="/manifest.webmanifest">`;
  const paths = collectPrecachePaths(html, "/");
  assert.ok(paths.includes("assets/index-abc123.js"));
  assert.ok(paths.includes("assets/vendor-def456.js"));
  assert.ok(paths.includes("assets/index-ghi789.css"));
  assert.ok(paths.includes("manifest.webmanifest"));
  assert.ok(paths.includes("icons/icon-maskable-512.png"));
  assert.equal(new Set(paths).size, paths.length);

  const scoped = collectPrecachePaths(html.replaceAll('"/assets/', '"/TransStack/assets/')
    .replace('"/manifest.webmanifest"', '"/TransStack/manifest.webmanifest"'), "/TransStack/");
  assert.ok(scoped.includes("assets/index-abc123.js"));
  assert.ok(scoped.includes("manifest.webmanifest"));
  assert.ok(!scoped.some(path => path.startsWith("TransStack/")));

  const worker = renderServiceWorker("0.8.10", "abc1234567", paths);
  assert.match(worker, /"0\.8\.10-abc1234567"/);
  assert.match(worker, /"assets\/index-abc123\.js"/);
  assert.match(worker, /url\.pathname === "\/api"/);
  assert.match(worker, /request\.headers\.has\("range"\)/);
  assert.match(worker, /clients\.claim\(\)/);
});
