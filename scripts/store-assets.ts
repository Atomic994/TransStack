import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { chromium, type Browser, type BrowserContext, type Page } from "@playwright/test";

const PREVIEW_ORIGIN = "https://transstack-store-preview.invalid";

export type StoreAssetsOptions = {
  extensionDir: string;
  outputDir: string;
  version: string;
};

export type GeneratedStoreAssets = {
  screenshots: string[];
  promo: string[];
};

type PreviewMockConfig = {
  kind: "popup" | "welcome" | "article" | "selection";
  snapshot?: Record<string, unknown>;
  quick?: Record<string, unknown>;
  tab?: Record<string, unknown>;
  guide?: Record<string, unknown>;
  commands?: Array<{ name: string; shortcut: string; description: string }>;
  translations?: Record<string, string>;
  fallbackTranslation?: string;
};

const MIME: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const ARTICLE_TITLE = "The quiet craft of reading slowly";
const ARTICLE_PARAGRAPHS = [
  "A good translation keeps the meaning, tone, and rhythm of the original.",
  "Slow reading begins with a simple choice: give each paragraph the time it needs.",
  "A resilient reading habit begins with curiosity. When a phrase feels unclear, pause, look it up, and return to the sentence with a clearer map.",
];
const ARTICLE_TRANSLATIONS: Record<string, string> = {
  [ARTICLE_TITLE]: "慢读的安静技艺",
  [ARTICLE_PARAGRAPHS[0]]: "好的翻译会保留原文的含义、语气与节奏。",
  [ARTICLE_PARAGRAPHS[1]]: "慢读始于一个简单的选择：给每一段足够的时间。",
  [ARTICLE_PARAGRAPHS[2]]: "有韧性的阅读习惯始于好奇。遇到不明白的词句时，停一停，查一查，再带着更清晰的地图回到句子中。",
};

function pngSize(buffer: Uint8Array): { width: number; height: number } {
  if (buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47) {
    throw new Error("Expected a PNG buffer");
  }
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function dataUri(buffer: Uint8Array): string {
  return `data:image/png;base64,${Buffer.from(buffer).toString("base64")}`;
}

async function installMock(page: Page, config: PreviewMockConfig): Promise<void> {
  await page.addInitScript((options: PreviewMockConfig) => {
    type Listener = (message: Record<string, unknown>, sender: { id: string }, reply: (value: unknown) => void) => unknown;
    const listeners: Listener[] = [];
    const ok = (value: unknown) => ({ ok: true, value });
    const clone = <T>(value: T): T => value === undefined ? value : JSON.parse(JSON.stringify(value)) as T;
    const reply = (value: unknown) => Promise.resolve(ok(clone(value)));
    const disconnected = { addListener() {} };
    const connected = { addListener() {} };

    function sendMessage(message: Record<string, unknown>): Promise<{ ok: boolean; value?: unknown }> {
      if (options.kind === "popup") {
        if (message.type === "snapshot") return reply(options.snapshot);
        if (message.type === "quickSnapshot") return reply(options.quick);
        if (message.type === "tabStatus") return reply(options.tab);
        return reply(undefined);
      }
      if (options.kind === "welcome") {
        if (message.type === "guideStatus") return reply(options.guide);
        if (message.type === "skipGuide" || message.type === "openGuideExample") return reply(true);
        return reply(undefined);
      }
      if (message.type === "articleBatch") {
        const segments = Array.isArray(message.segments)
          ? message.segments as Array<{ id: string; text: string }>
          : [];
        const translations = options.translations ?? {};
        return reply(segments.map(segment => ({
          id: segment.id,
          state: "done",
          text: translations[segment.text] ?? options.fallbackTranslation ?? "",
        })));
      }
      return reply(true);
    }

    const api = {
      runtime: {
        id: "transstack-store-preview",
        getURL: (path: string) => `${location.origin}/${path.replace(/^\/+/, "")}`,
        sendMessage,
        connect: (info?: { name?: string }) => ({
          name: info?.name ?? "",
          onDisconnect: disconnected,
          onMessage: connected,
          disconnect() {},
          postMessage() {},
        }),
        onMessage: { addListener(listener: Listener) { listeners.push(listener); } },
        onConnect: { addListener() {} },
      },
      tabs: {
        query: async () => [],
        create: async () => ({ id: 1 }),
        update: async () => ({}),
        sendMessage: async () => ({}),
      },
      permissions: {
        contains: async () => true,
        request: async () => true,
        remove: async () => true,
        getAll: async () => ({
          permissions: ["activeTab", "scripting", "contextMenus"],
          origins: ["https://translate.example/*"],
        }),
      },
      commands: {
        getAll: async () => options.commands ?? [],
        onCommand: { addListener() {} },
        openShortcutSettings: async () => {},
      },
      action: {
        setBadgeText: async () => {},
        setBadgeBackgroundColor: async () => {},
        setTitle: async () => {},
      },
      storage: {
        local: { get: async () => ({}), set: async () => {} },
        session: { get: async () => ({}), set: async () => {} },
      },
    };

    const scope = globalThis as unknown as {
      browser?: unknown;
      chrome?: unknown;
      __transstackStorePreview?: { dispatch: (message: Record<string, unknown>) => void };
    };
    scope.browser = api;
    scope.chrome = api;
    scope.__transstackStorePreview = {
      dispatch(message) {
        const sender = { id: "transstack-store-preview" };
        for (const listener of [...listeners]) listener(message, sender, () => {});
      },
    };
    void disconnected;
    void connected;
  }, config);
}

async function servePreview(context: BrowserContext, extensionDir: string, pages: Record<string, string> = {}): Promise<void> {
  const root = resolve(extensionDir);
  await context.route(`${PREVIEW_ORIGIN}/**`, async route => {
    const url = new URL(route.request().url());
    if (Object.hasOwn(pages, url.pathname)) {
      await route.fulfill({
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        body: pages[url.pathname],
      });
      return;
    }
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const file = resolve(root, relative);
    if (!file.startsWith(root + sep)) {
      await route.fulfill({ status: 404, body: "Not found" });
      return;
    }
    try {
      const body = await readFile(file);
      await route.fulfill({
        status: 200,
        headers: {
          "content-type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream",
          "cache-control": "no-store",
        },
        body,
      });
    } catch {
      await route.fulfill({ status: 404, body: "Not found" });
    }
  });
}

const popupSnapshot = {
  origin: "https://translate.example",
  paired: true,
  pair: null,
  account: { username: "reader" },
  deviceId: "8b4d12f0-demo-device",
  deviceExpiresAt: Date.UTC(2027, 5, 30),
  models: [{ id: "self-hosted", displayName: "Self-hosted model", maxInput: 10000 }],
  model: "self-hosted",
  language: "zh-CN",
  target: "zh-CN",
  targetModel: "self-hosted",
  maxInput: 10000,
  error: "",
  glossary: false,
  capabilities: {
    dictionary: true,
    dictionaryContext: true,
    saveVocabulary: true,
    glossary: true,
  },
  sitePreferences: {},
};

const popupQuick = {
  status: "done",
  requestKey: "store-preview",
  text: "A good translation keeps the meaning, tone, and rhythm of the original.",
  result: "好的翻译会保留原文的含义、语气与节奏。",
  error: "",
  running: false,
  sourceLanguage: "en",
  targetLanguage: "zh-CN",
  modelId: "self-hosted",
  secondTargetLanguage: "",
  secondStatus: null,
  secondResult: "",
  secondError: null,
};

const popupTab = {
  reachable: true,
  pageOrigin: "https://reading-room.example",
  selectionEnabled: false,
  article: null,
  sitePreference: { targetLanguage: "zh-CN", displayMode: "bilingual" },
  notice: "",
};

const popupCommands = [
  { name: "translate-selection", shortcut: "Alt+Shift+T", description: "" },
  { name: "toggle-article", shortcut: "Alt+Shift+A", description: "" },
  { name: "translate-paragraph", shortcut: "Alt+Shift+P", description: "" },
];

function syntheticArticleHtml(mode: "article" | "selection"): string {
  const paragraphThree = ARTICLE_PARAGRAPHS[2].replace(
    "A resilient reading habit",
    'A <span id="target-word">resilient</span> reading habit',
  );
  const scripts = mode === "article"
    ? '<script src="/article-content.js"></script>'
    : '<script src="/content.js"></script>';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Field Notes · Reading slowly</title>
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; width: 1280px; height: 800px; overflow: hidden; }
    body { background: linear-gradient(180deg, #fdfaf4 0%, #f3ecdf 100%); color: #1c2b2e; font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; }
    .synthetic-chrome { height: 46px; display: grid; grid-template-columns: 150px 1fr 150px; align-items: center; padding: 0 18px; background: #e8e1d5; border-bottom: 1px solid #d5ccbd; color: #626a65; font-size: 12.5px; }
    .window-dots { display: flex; gap: 7px; }
    .window-dots i { display: block; width: 11px; height: 11px; border-radius: 50%; background: #b7b0a2; }
    .address { justify-self: center; width: 620px; height: 28px; display: flex; align-items: center; justify-content: center; gap: 8px; border: 1px solid #d5ccbd; border-radius: 8px; background: #fffcf6; color: #626a65; font-size: 12.5px; }
    .address b { color: #2f6f63; font-weight: 600; }
    .site-header { display: flex; justify-content: space-between; padding: 26px 104px 0 105px; color: #3b7465; font-size: 11px; font-weight: 700; letter-spacing: .16em; text-transform: uppercase; }
    article.reader { width: 680px; margin: 22px 0 0 104px; font-family: Georgia, "Times New Roman", serif; }
    .kicker { margin: 0 0 10px; color: #2f6f63; font: 700 11px/1.2 "Segoe UI", sans-serif; letter-spacing: .15em; text-transform: uppercase; }
    article.reader h1 { margin: 0 0 12px; color: #1c2b2e; font-size: 46px; line-height: 1.08; letter-spacing: -.025em; font-weight: 700; }
    .deck { margin: 0 0 20px; color: #65706b; font-size: 19px; line-height: 1.5; }
    article.reader > p:not(.kicker):not(.deck) { margin: 0 0 10px; color: #25363a; font-size: 19px; line-height: 1.55; }
    article.reader .translation { color: #1b5b4e; background: #e4f3ec; border-inline-start: 2px solid #5ca58f; margin: 2px 0 11px; padding: 4px 10px; font: 17px/1.5 "Segoe UI", "Microsoft YaHei", sans-serif; }
    #target-word { border-radius: 2px; background: #cbe5f8; box-shadow: 0 0 0 1px #cbe5f8; }
    ::selection { background: #cbe5f8; color: #1c2b2e; }
  </style>
</head>
<body>
  <div class="synthetic-chrome">
    <div class="window-dots"><i></i><i></i><i></i></div>
    <div class="address"><b>reading-room.example</b> / field-notes / reading-slowly</div>
    <div></div>
  </div>
  <header class="site-header"><span>Field Notes</span><span>Issue 07 · Language &amp; attention</span></header>
  <article class="reader">
    <div class="kicker">Essay · 3 minute read</div>
    <h1>${ARTICLE_TITLE}</h1>
    <div class="deck">Notes on attention, language, and the space between two versions.</div>
    <p>${ARTICLE_PARAGRAPHS[0]}</p>
    <p>${ARTICLE_PARAGRAPHS[1]}</p>
    <p>${paragraphThree}</p>
  </article>
  ${scripts}
</body>
</html>`;
}

function browserFrame(inner: string, address: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; width: 1280px; height: 800px; overflow: hidden; }
    body { background: #f1eadf; color: #1c2b2e; font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; }
    .synthetic-chrome { height: 46px; display: grid; grid-template-columns: 150px 1fr 150px; align-items: center; padding: 0 18px; background: #e8e1d5; border-bottom: 1px solid #d5ccbd; color: #626a65; font-size: 12.5px; }
    .window-dots { display: flex; gap: 7px; }
    .window-dots i { display: block; width: 11px; height: 11px; border-radius: 50%; background: #b7b0a2; }
    .window-dots i:nth-child(1) { background: #d99a73; }
    .window-dots i:nth-child(2) { background: #e7bd65; }
    .window-dots i:nth-child(3) { background: #77b69d; }
    .address { justify-self: center; width: 620px; height: 28px; display: flex; align-items: center; justify-content: center; gap: 8px; border: 1px solid #d5ccbd; border-radius: 8px; background: #fffcf6; color: #626a65; font-size: 12.5px; }
    .address b { color: #2f6f63; font-weight: 600; }
    .page { position: relative; width: 1280px; height: 754px; overflow: hidden; background: linear-gradient(180deg, #fdfaf4 0%, #f3ecdf 100%); }
    ${inner}
  </style>
</head>
<body>
  <div class="synthetic-chrome">
    <div class="window-dots"><i></i><i></i><i></i></div>
    <div class="address">${address}</div>
    <div></div>
  </div>
  <div class="page"></div>
</body>
</html>`;
}

const noteCardCss = `
  .note-card { position:absolute; z-index:3; left:74px; bottom:48px; width:520px; display:flex; align-items:flex-start; gap:14px; padding:16px 18px; border:1px solid #d8cfc0; border-radius:14px; background:rgba(255,252,246,.96); box-shadow:0 12px 34px rgba(43,52,42,.13); color:#56635f; }
  .note-card .num { flex:0 0 auto; width:32px; height:32px; display:grid; place-items:center; border-radius:9px; background:#174c46; color:#fff8ec; font:700 12px/1 "Segoe UI",sans-serif; letter-spacing:.02em; }
  .note-card .num.pdf { background:#d98a4e; }
  .note-card strong { display:block; margin-bottom:4px; color:#1c2b2e; font-size:15px; }
  .note-card span { display:block; font-size:13px; line-height:1.45; }
`;

const inputCompositionCss = `
  ${noteCardCss}
  .site-header { display:flex; justify-content:space-between; padding:26px 104px 0 74px; color:#3b7465; font-size:11px; font-weight:700; letter-spacing:.16em; text-transform:uppercase; }
  .reader { position:absolute; left:74px; top:76px; width:650px; font-family:Georgia,"Times New Roman",serif; }
  .kicker { margin:0 0 12px; color:#2f6f63; font:700 11px/1.2 "Segoe UI",sans-serif; letter-spacing:.15em; text-transform:uppercase; }
  .reader h1 { margin:0 0 14px; color:#1c2b2e; font-size:50px; line-height:1.06; letter-spacing:-.028em; }
  .deck { margin:0 0 24px; color:#65706b; font-size:21px; line-height:1.5; }
  .reader p { margin:0 0 18px; font-size:20px; line-height:1.62; color:#2f4043; }
  .reader .source { margin-top:26px; display:inline-flex; align-items:center; gap:9px; padding:7px 11px; border-radius:999px; background:#e4f3ec; color:#2a6658; font:600 12px/1 "Segoe UI",sans-serif; letter-spacing:.01em; }
  .popup-card { position:absolute; z-index:2; right:28px; border-radius:16px; overflow:hidden; background:#ffffff; box-shadow:0 24px 58px rgba(23,55,53,.24), 0 0 0 1px rgba(66,133,244,.22); }
  .popup-card img { display:block; }
`;

async function openCapturePage(
  browser: Browser,
  extensionDir: string,
  config: PreviewMockConfig,
  viewport: { width: number; height: number },
  pages: Record<string, string> = {},
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    locale: "en-US",
    viewport,
    deviceScaleFactor: 1,
    colorScheme: "light",
  });
  await servePreview(context, extensionDir, pages);
  const page = await context.newPage();
  await installMock(page, config);
  return { context, page };
}

async function readStoreIcon(extensionDir: string, file: string): Promise<Uint8Array> {
  for (const relative of [file, join("icons", file)]) {
    try {
      return await readFile(join(extensionDir, relative));
    } catch {
      // Packaged candidates keep icons at the extension root; source trees use icons/.
    }
  }
  throw new Error(`Missing packaged icon: ${file}`);
}

async function captureRawAssets(browser: Browser, extensionDir: string, rawDir: string) {
  const popupContext = await openCapturePage(
    browser, extensionDir,
    {
      kind: "popup",
      snapshot: popupSnapshot,
      quick: popupQuick,
      tab: popupTab,
    },
    { width: 390, height: 840 },
  );
  const popupPage = await popupContext.page;
  await popupPage.goto(`${PREVIEW_ORIGIN}/popup.html`, { waitUntil: "networkidle" });
  await popupPage.waitForSelector("#quick-output-wrap:not([hidden])");
  await popupPage.waitForFunction(() => (document.querySelector("#quick-output")?.textContent ?? "").length > 0);
  await popupPage.evaluate(() => document.fonts.ready);
  const inputBuffer = await popupPage.screenshot({ fullPage: true, type: "png" });
  await writeFile(join(rawDir, "popup-input.png"), inputBuffer);

  await popupPage.click("#tab-page");
  await popupPage.setViewportSize({ width: 390, height: 716 });
  await popupPage.evaluate(() => {
    document.querySelector("#open-pdf")?.scrollIntoView({ block: "center" });
  });
  await popupPage.waitForTimeout(120);
  const pageBuffer = await popupPage.screenshot({ fullPage: false, type: "png" });
  await writeFile(join(rawDir, "popup-page.png"), pageBuffer);
  await popupContext.context.close();

  const welcomeContext = await openCapturePage(
    browser, extensionDir,
    {
      kind: "welcome",
      guide: {
        paired: true,
        username: "reader",
        origin: "https://translate.example",
        completed: false,
        error: "",
      },
      commands: popupCommands,
    },
    { width: 1280, height: 754 },
  );
  const welcomePage = await welcomeContext.page;
  await welcomePage.goto(`${PREVIEW_ORIGIN}/welcome.html`, { waitUntil: "networkidle" });
  await welcomePage.click("#show-demo");
  await welcomePage.click("#word");
  await welcomePage.waitForSelector("#definition:not([hidden])");
  await welcomePage.setViewportSize({ width: 1280, height: 754 });
  await welcomePage.evaluate(() => window.scrollTo(0, 0));
  await welcomePage.evaluate(() => document.fonts.ready);
  const welcomeBuffer = await welcomePage.screenshot({ fullPage: false, type: "png" });
  await writeFile(join(rawDir, "welcome.png"), welcomeBuffer);
  await welcomeContext.context.close();

  const articleContext = await openCapturePage(
    browser, extensionDir,
    { kind: "article", translations: ARTICLE_TRANSLATIONS, fallbackTranslation: "" },
    { width: 1280, height: 800 },
    { "/__scene/article.html": syntheticArticleHtml("article") },
  );
  const articlePage = await articleContext.page;
  await articlePage.goto(`${PREVIEW_ORIGIN}/__scene/article.html`, { waitUntil: "networkidle" });
  await articlePage.evaluate(() => {
    const scope = globalThis as unknown as { __transstackStorePreview: { dispatch: (message: Record<string, unknown>) => void } };
    scope.__transstackStorePreview.dispatch({
      from: "transstack",
      type: "article",
      id: "store-article",
      origin: "reading-room.example",
      language: "简体中文",
      model: "Self-hosted model",
      mode: "bilingual",
      maxInput: 2000,
    });
  });
  await articlePage.waitForFunction(() => {
    const host = document.querySelector('[data-transstack-overlay="article-toolbar"]');
    if (!host) return false;
    const counts = JSON.parse(host.getAttribute("data-counts") ?? "{}") as { done?: number; pending?: number };
    return (counts.done ?? 0) >= 4 && (counts.pending ?? 0) === 0;
  }, undefined, { timeout: 8000 });
  await articlePage.waitForTimeout(180);
  const articleBuffer = await articlePage.screenshot({ fullPage: false, type: "png" });
  await writeFile(join(rawDir, "article.png"), articleBuffer);
  await articleContext.context.close();

  const selectionContext = await openCapturePage(
    browser, extensionDir,
    { kind: "selection", translations: ARTICLE_TRANSLATIONS, fallbackTranslation: "" },
    { width: 1280, height: 800 },
    { "/__scene/selection.html": syntheticArticleHtml("selection") },
  );
  const selectionPage = await selectionContext.page;
  await selectionPage.goto(`${PREVIEW_ORIGIN}/__scene/selection.html`, { waitUntil: "networkidle" });
  await selectionPage.evaluate(() => {
    const target = document.querySelector("#target-word");
    if (!target) throw new Error("Lookup target is missing");
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    if (!selection) throw new Error("Selection API is unavailable");
    selection.removeAllRanges();
    selection.addRange(range);
    const scope = globalThis as unknown as { __transstackStorePreview: { dispatch: (message: Record<string, unknown>) => void } };
    scope.__transstackStorePreview.dispatch({
      from: "transstack",
      type: "selection",
      id: "store-lookup",
      actionId: "builtin-dictionary",
      presetText: "resilient",
      presetContext: "A resilient reading habit begins with curiosity.",
      origin: "reading-room.example",
    });
    scope.__transstackStorePreview.dispatch({
      from: "transstack",
      type: "selectionMeta",
      id: "store-lookup",
      model: "Self-hosted model",
      language: "English → 简体中文",
      allowSave: true,
      allowContext: true,
      languageCode: "en",
    });
    scope.__transstackStorePreview.dispatch({
      from: "transstack",
      type: "selectionResult",
      id: "store-lookup",
      text: "resilient\n/ rɪˈzɪliənt / · adjective\n\n有韧性的；能迅速从困难中恢复的。\nAble to recover quickly from difficulty.",
      context: "",
    });
  });
  await selectionPage.waitForFunction(() => {
    const host = document.querySelector('[data-transstack-overlay="selection"]');
    return host?.getAttribute("data-state") === "result";
  }, undefined, { timeout: 5000 });
  await selectionPage.waitForTimeout(160);
  const selectionBuffer = await selectionPage.screenshot({ fullPage: false, type: "png" });
  await writeFile(join(rawDir, "selection.png"), selectionBuffer);
  await selectionContext.context.close();

  return {
    popupInput: inputBuffer,
    popupPage: pageBuffer,
    welcome: welcomeBuffer,
    article: articleBuffer,
    selection: selectionBuffer,
  };
}

async function composePopupScreenshot(
  browser: Browser,
  outputPath: string,
  popupBuffer: Uint8Array,
  noteHtml: string,
): Promise<void> {
  const size = pngSize(popupBuffer);
  const scale = Math.min(1, 716 / size.height);
  const width = Math.round(size.width * scale);
  const height = Math.round(size.height * scale);
  const inner = `
    ${inputCompositionCss}
    .site-header { padding:26px 104px 0 74px; }
    .popup-card { top:18px; width:${width}px; height:${height}px; }
    .popup-card img { width:${width}px; height:${height}px; }
    .reader { top:72px; }
  `;
  const html = browserFrame(inner, "<b>reading-room.example</b> / field-notes / reading-slowly").replace(
    '<div class="page"></div>',
    `<div class="page">
      <header class="site-header"><span>Field Notes</span><span>Issue 07 · Language &amp; attention</span></header>
      <section class="reader">
        <div class="kicker">Essay · 3 minute read</div>
        <h1>${ARTICLE_TITLE}</h1>
        <div class="deck">Notes on attention, language, and the space between two versions.</div>
        <p>${ARTICLE_PARAGRAPHS[0]}</p>
        <p>${ARTICLE_PARAGRAPHS[1]}</p>
        <p>${ARTICLE_PARAGRAPHS[2]}</p>
        <span class="source">Synthetic article · reading-room.example</span>
      </section>
      ${noteHtml}
      <div class="popup-card"><img alt="" src="${dataUri(popupBuffer)}"></div>
    </div>`,
  );
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: outputPath, type: "png" });
  await context.close();
}

async function composeFeatureScreenshot(
  browser: Browser,
  outputPath: string,
  screenshotBuffer: Uint8Array,
  noteHtml: string,
): Promise<void> {
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 1280px; height: 800px; overflow: hidden; }
  body { position: relative; background: #f1eadf; }
  .shot { position: absolute; inset: 0; display: block; width: 1280px; height: 800px; }
  ${noteCardCss}
  .note-card { left: 52px; bottom: 38px; width: 480px; }
</style></head><body>
  <img class="shot" alt="" src="${dataUri(screenshotBuffer)}">
  ${noteHtml}
</body></html>`;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: outputPath, type: "png" });
  await context.close();
}

async function composeWelcomeScreenshot(
  browser: Browser,
  outputPath: string,
  welcomeBuffer: Uint8Array,
): Promise<void> {
  const size = pngSize(welcomeBuffer);
  const scale = Math.min(1, 728 / size.height);
  const width = Math.round(size.width * scale);
  const height = Math.round(size.height * scale);
  const inner = `
    .extension-page { width:1280px; height:754px; display:flex; align-items:center; justify-content:center; background:linear-gradient(180deg, #fbf8f1 0%, #f1eadd 100%); }
    .extension-page img { display:block; width:${width}px; height:${height}px; border-radius:10px; box-shadow:0 12px 34px rgba(43,52,42,.13); }
  `;
  const html = browserFrame(inner, "<b>TransStack</b> / Getting started").replace(
    '<div class="page"></div>',
    `<div class="page extension-page"><img alt="" src="${dataUri(welcomeBuffer)}"></div>`,
  );
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: outputPath, type: "png" });
  await context.close();
}

async function renderPromoTiles(
  browser: Browser,
  extensionDir: string,
  outputDir: string,
  raw: { popupInput: Uint8Array },
  images: { article: Uint8Array },
): Promise<string[]> {
  const icon = dataUri(await readStoreIcon(extensionDir, "icon-128.png"));
  const articleUri = dataUri(images.article);
  const popupUri = dataUri(raw.popupInput);
  const promoDir = join(outputDir, "promo");
  await mkdir(promoDir, { recursive: true });

  const small = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 440px; height: 280px; overflow: hidden; }
  body { position: relative; color: #fff8ec; font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; background: #0d292b; }
  .bg-a { position:absolute; inset:0; background:
    radial-gradient(circle at 88% 8%, rgba(66,133,244,.56) 0, rgba(66,133,244,0) 40%),
    radial-gradient(circle at 68% 100%, rgba(241,188,103,.36) 0, rgba(241,188,103,0) 44%),
    linear-gradient(138deg, #0c2527 0%, #12443f 52%, #1a343a 100%); }
  .bg-b { position:absolute; inset:0; opacity:.16; background-image: radial-gradient(rgba(255,248,236,.65) 0.7px, transparent 0.7px); background-size: 11px 11px; }
  .sheet { position:absolute; right:-22px; top:43px; width:152px; height:218px; padding:18px 16px; border:1px solid rgba(255,255,255,.45); border-radius:14px; background:rgba(255,248,236,.97); color:#1c4c45; transform:rotate(7deg); box-shadow:0 20px 46px rgba(3,14,16,.38); }
  .sheet.back { right:-2px; top:58px; transform:rotate(13deg); background:#dcebe3; opacity:.86; }
  .sheet-label { margin-bottom:8px; color:#2f6f63; font-size:7px; font-weight:800; letter-spacing:.13em; text-transform:uppercase; }
  .sheet-line { height:6px; margin-bottom:9px; border-radius:6px; background:#d9cfbd; }
  .sheet-line.short { width:62%; }
  .sheet-translation { margin-top:15px; padding:10px 9px; border-radius:9px; background:#e4f3ec; }
  .sheet-translation span { display:block; margin-bottom:8px; color:#2f6f63; font-size:9px; font-weight:700; }
  .sheet-translation .sheet-line { background:#8fbeae; }
  .brand-row { position:absolute; left:30px; top:25px; display:flex; align-items:center; gap:11px; z-index:2; }
  .brand-row img { width:40px; height:40px; border-radius:11px; display:block; }
  .brand-row strong { font-size:18px; letter-spacing:.01em; }
  .eyebrow { position:absolute; left:31px; top:89px; z-index:2; color:#f1bc67; font-size:9px; font-weight:800; letter-spacing:.15em; text-transform:uppercase; }
  h1 { position:absolute; left:29px; top:110px; z-index:2; width:270px; margin:0; color:#fff8ec; font-size:28px; line-height:1.08; letter-spacing:-.03em; font-weight:750; }
  h1 em { color:#9bc8ff; font-style:normal; }
  .sub { position:absolute; left:31px; top:190px; z-index:2; width:265px; margin:0; color:#d4e4de; font-size:13px; line-height:1.43; }
  .foot { position:absolute; left:31px; bottom:19px; z-index:2; display:flex; align-items:center; gap:7px; color:#f1d49e; font-size:10px; font-weight:700; letter-spacing:.02em; }
  .foot i { width:5px; height:5px; border-radius:50%; background:#f1bc67; }
</style></head><body>
  <div class="bg-a"></div><div class="bg-b"></div>
  <div class="sheet back"></div>
  <div class="sheet">
    <div class="sheet-label">Original</div>
    <div class="sheet-line"></div><div class="sheet-line"></div><div class="sheet-line short"></div>
    <div class="sheet-translation"><span>译文</span><div class="sheet-line"></div><div class="sheet-line short"></div></div>
  </div>
  <div class="brand-row"><img src="${icon}" alt=""><strong>TransStack</strong></div>
  <div class="eyebrow">Self-hosted translation</div>
  <h1>Read the page.<br><em>Keep the context.</em></h1>
  <p class="sub">Bilingual reading for articles,<br>selections, and captions.</p>
  <div class="foot"><i></i>Your server · Your rules</div>
</body></html>`;
  const smallOut = join(promoDir, "promo-small-440x280.png");
  await renderHtml(browser, small, { width: 440, height: 280 }, smallOut);

  const marquee = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 1400px; height: 560px; overflow: hidden; }
  body { position:relative; color:#fff8ec; font-family:"Segoe UI","Helvetica Neue",Arial,sans-serif; background:#0d292b; }
  .bg { position:absolute; inset:0; background:
    radial-gradient(circle at 8% 4%, rgba(66,133,244,.48) 0, rgba(66,133,244,0) 34%),
    radial-gradient(circle at 92% 24%, rgba(241,188,103,.3) 0, rgba(241,188,103,0) 38%),
    radial-gradient(circle at 64% 100%, rgba(47,111,99,.34) 0, rgba(47,111,99,0) 42%),
    linear-gradient(128deg, #0b2427 0%, #123f3c 52%, #18343a 100%); }
  .dots { position:absolute; inset:0; opacity:.16; background-image: radial-gradient(rgba(255,248,236,.65) 0.9px, transparent 0.9px); background-size: 14px 14px; }
  .halo { position:absolute; width:680px; height:680px; right:-170px; top:-100px; border:1px solid rgba(255,248,236,.18); border-radius:50%; }
  .halo.two { width:490px; height:490px; right:-72px; top:-8px; }
  .brand-row { position:absolute; left:76px; top:57px; display:flex; align-items:center; gap:15px; z-index:3; }
  .brand-row img { width:62px; height:62px; border-radius:15px; display:block; }
  .brand-row strong { font-size:27px; letter-spacing:.01em; }
  .eyebrow { position:absolute; left:79px; top:145px; z-index:3; color:#f1bc67; font-size:13px; font-weight:800; letter-spacing:.18em; text-transform:uppercase; }
  h1 { position:absolute; left:76px; top:171px; z-index:3; width:650px; margin:0; color:#fff8ec; font-size:64px; line-height:1.02; letter-spacing:-.045em; font-weight:750; }
  h1 em { color:#9bc8ff; font-style:normal; }
  .sub { position:absolute; left:79px; top:330px; z-index:3; width:620px; margin:0; color:#d4e4de; font-size:19px; line-height:1.45; }
  .chips { position:absolute; left:79px; top:432px; z-index:3; display:flex; gap:9px; }
  .chip { padding:8px 12px; border:1px solid rgba(255,248,236,.22); border-radius:999px; background:rgba(255,248,236,.08); color:#fff8ec; font-size:13px; font-weight:700; box-shadow:0 4px 14px rgba(3,14,16,.14); }
  .meta { position:absolute; left:79px; bottom:46px; z-index:3; color:rgba(212,228,222,.78); font-size:12px; font-weight:600; letter-spacing:.02em; }
  .window { position:absolute; right:64px; top:60px; width:590px; height:440px; z-index:2; overflow:hidden; border-radius:17px; border:1px solid rgba(255,248,236,.28); background:#fdfaf4; box-shadow:0 36px 84px rgba(3,14,16,.48); transform:rotate(-1.5deg); }
  .window-bar { height:35px; display:flex; align-items:center; padding:0 13px; gap:6px; background:#e8e1d5; border-bottom:1px solid #d5ccbd; }
  .window-bar i { width:9px; height:9px; border-radius:50%; background:#b7b0a2; }
  .window-bar i:nth-child(1) { background:#d99a73; }
  .window-bar i:nth-child(2) { background:#e7bd65; }
  .window-bar i:nth-child(3) { background:#77b69d; }
  .window img { display:block; width:590px; height:404px; object-fit:cover; object-position:left top; }
  .popup { position:absolute; right:20px; top:196px; z-index:4; width:290px; height:330px; overflow:hidden; border-radius:14px; background:#ffffff; box-shadow:0 24px 62px rgba(3,14,16,.42), 0 0 0 1px rgba(255,248,236,.32); transform:rotate(1deg); }
  .popup img { display:block; width:290px; height:auto; }
</style></head><body>
  <div class="bg"></div><div class="dots"></div><div class="halo"></div><div class="halo two"></div>
  <div class="brand-row"><img src="${icon}" alt=""><strong>TransStack</strong></div>
  <div class="eyebrow">Self-hosted web translation</div>
  <h1>Read the page.<br><em>Keep the context.</em></h1>
  <p class="sub">Select a phrase, translate a paragraph, or read the whole article in two languages — all through your own TransStack server.</p>
  <div class="chips"><span class="chip">Selection lookup</span><span class="chip">Bilingual articles</span><span class="chip">YouTube captions</span><span class="chip">Custom site rules</span></div>
  <div class="meta">Active by choice. Nothing runs in the background.</div>
  <div class="window"><div class="window-bar"><i></i><i></i><i></i></div><img src="${articleUri}" alt=""></div>
  <div class="popup"><img src="${popupUri}" alt=""></div>
</body></html>`;
  const marqueeOut = join(promoDir, "promo-large-1400x560.png");
  await renderHtml(browser, marquee, { width: 1400, height: 560 }, marqueeOut);
  return [smallOut, marqueeOut];
}

async function renderHtml(
  browser: Browser,
  html: string,
  viewport: { width: number; height: number },
  outputPath: string,
): Promise<void> {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, colorScheme: "light" });
  const page = await context.newPage();
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: outputPath, type: "png" });
  await context.close();
}

export async function generateStoreAssets(options: StoreAssetsOptions): Promise<GeneratedStoreAssets> {
  const outputDir = resolve(options.outputDir);
  const screenshotsDir = join(outputDir, "screenshots");
  await mkdir(screenshotsDir, { recursive: true });
  const rawDir = await mkdtemp(join(tmpdir(), "transstack-store-assets-"));
  const browser = await chromium.launch();
  try {
    const raw = await captureRawAssets(browser, resolve(options.extensionDir), rawDir);
    await composeFeatureScreenshot(
      browser,
      join(screenshotsDir, "02-selection-lookup.png"),
      raw.selection,
      `<div class="note-card"><div class="num">2</div><div><strong>Look up without leaving the page.</strong><span>Select a word, then open the dictionary panel. The sentence is included only when you opt in.</span></div></div>`,
    );
    await composeFeatureScreenshot(
      browser,
      join(screenshotsDir, "03-bilingual-article.png"),
      raw.article,
      `<div class="note-card"><div class="num">3</div><div><strong>Read both versions at your own pace.</strong><span>Switch between original, bilingual, and translated views, then restore the page anytime.</span></div></div>`,
    );
    await composePopupScreenshot(
      browser,
      join(screenshotsDir, "01-input-translation.png"),
      raw.popupInput,
      `<div class="note-card"><div class="num">1</div><div><strong>Translate on your terms.</strong><span>Type or paste text, then press Translate. Nothing is sent while you edit.</span></div></div>`,
    );
    await composePopupScreenshot(
      browser,
      join(screenshotsDir, "04-current-page-pdf-entry.png"),
      raw.popupPage,
      `<div class="note-card"><div class="num pdf">PDF</div><div><strong>Your PDFs stay in your workspace.</strong><span>The fixed PDF entry opens your paired server's document workbench. You choose the file there.</span></div></div>`,
    );
    await composeWelcomeScreenshot(
      browser,
      join(screenshotsDir, "05-first-run-guide.png"),
      raw.welcome,
    );
    const promo = await renderPromoTiles(
      browser,
      resolve(options.extensionDir),
      outputDir,
      raw,
      { article: raw.article },
    );
    return {
      screenshots: [
        "01-input-translation.png",
        "02-selection-lookup.png",
        "03-bilingual-article.png",
        "04-current-page-pdf-entry.png",
        "05-first-run-guide.png",
      ],
      promo: promo.map(file => file.replace(`${outputDir}${sep}`, "").replaceAll("\\", "/")),
    };
  } finally {
    await browser.close();
    await rm(rawDir, { recursive: true, force: true });
  }
}
