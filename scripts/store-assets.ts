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
    body { background: linear-gradient(180deg, #f9fcff 0%, #f1f7ff 100%); color: #172942; font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; }
    .synthetic-chrome { height: 46px; display: grid; grid-template-columns: 150px 1fr 150px; align-items: center; padding: 0 18px; background: #e7f0fb; border-bottom: 1px solid #cbdcef; color: #52677f; font-size: 12.5px; }
    .window-dots { display: flex; gap: 7px; }
    .window-dots i { display: block; width: 11px; height: 11px; border-radius: 50%; background: #b3c8e1; }
    .address { justify-self: center; width: 620px; height: 28px; display: flex; align-items: center; justify-content: center; gap: 8px; border: 1px solid #cbdcef; border-radius: 8px; background: #f9fcff; color: #5a7089; font-size: 12.5px; }
    .address b { color: #2f6feb; font-weight: 600; }
    .site-header { display: flex; justify-content: space-between; padding: 26px 104px 0 105px; color: #3f6eae; font-size: 11px; font-weight: 700; letter-spacing: .16em; text-transform: uppercase; }
    article.reader { width: 680px; margin: 22px 0 0 104px; font-family: Georgia, "Times New Roman", serif; }
    .kicker { margin: 0 0 10px; color: #2f6feb; font: 700 11px/1.2 "Segoe UI", sans-serif; letter-spacing: .15em; text-transform: uppercase; }
    article.reader h1 { margin: 0 0 12px; color: #10233d; font-size: 46px; line-height: 1.08; letter-spacing: -.025em; font-weight: 700; }
    .deck { margin: 0 0 20px; color: #52677f; font-size: 19px; line-height: 1.5; }
    article.reader > p:not(.kicker):not(.deck) { margin: 0 0 10px; color: #172942; font-size: 19px; line-height: 1.55; }
    article.reader .translation { color: #174f9c; background: #e8f2ff; border-inline-start: 2px solid #5b93e8; margin: 2px 0 11px; padding: 4px 10px; font: 17px/1.5 "Segoe UI", "Microsoft YaHei", sans-serif; }
    #target-word { border-radius: 2px; background: #bcd5ff; box-shadow: 0 0 0 1px #bcd5ff; }
    ::selection { background: #bcd5ff; color: #10233d; }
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
    body { background: #f4f9ff; color: #172942; font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; }
    .synthetic-chrome { height: 46px; display: grid; grid-template-columns: 150px 1fr 150px; align-items: center; padding: 0 18px; background: #e7f0fb; border-bottom: 1px solid #cbdcef; color: #52677f; font-size: 12.5px; }
    .window-dots { display: flex; gap: 7px; }
    .window-dots i { display: block; width: 11px; height: 11px; border-radius: 50%; background: #b3c8e1; }
    .address { justify-self: center; width: 620px; height: 28px; display: flex; align-items: center; justify-content: center; gap: 8px; border: 1px solid #cbdcef; border-radius: 8px; background: #f9fcff; color: #5a7089; font-size: 12.5px; }
    .address b { color: #2f6feb; font-weight: 600; }
    .page { position: relative; width: 1280px; height: 754px; overflow: hidden; background: linear-gradient(180deg, #f9fcff 0%, #f1f7ff 100%); }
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

const inputCompositionCss = `
  .site-header { display:flex; justify-content:space-between; padding:26px 104px 0 74px; color:#3f6eae; font-size:11px; font-weight:700; letter-spacing:.16em; text-transform:uppercase; }
  .reader { position:absolute; left:74px; top:76px; width:650px; font-family:Georgia,"Times New Roman",serif; }
  .kicker { margin:0 0 12px; color:#2f6feb; font:700 11px/1.2 "Segoe UI",sans-serif; letter-spacing:.15em; text-transform:uppercase; }
  .reader h1 { margin:0 0 14px; color:#10233d; font-size:50px; line-height:1.06; letter-spacing:-.028em; }
  .deck { margin:0 0 24px; color:#52677f; font-size:21px; line-height:1.5; }
  .reader p { margin:0 0 18px; font-size:20px; line-height:1.62; color:#253a56; }
  .reader .source { margin-top:26px; display:inline-flex; align-items:center; gap:9px; padding:7px 11px; border-radius:999px; background:#e8f2ff; color:#285a9d; font:600 12px/1 "Segoe UI",sans-serif; letter-spacing:.01em; }
  .popup-card { position:absolute; z-index:2; right:28px; border-radius:15px; overflow:hidden; background:#ffffff; box-shadow:0 22px 56px rgba(38,80,140,.2), 0 0 0 1px rgba(66,133,244,.18); }
  .popup-card img { display:block; }
  .note-card { position:absolute; left:74px; bottom:48px; width:520px; display:flex; align-items:flex-start; gap:14px; padding:16px 18px; border:1px solid #c9dcf5; border-radius:13px; background:rgba(255,255,255,.92); box-shadow:0 10px 30px rgba(38,80,140,.12); color:#425a75; }
  .note-card .num { flex:0 0 auto; width:29px; height:29px; display:grid; place-items:center; border-radius:8px; background:#2f6feb; color:#ffffff; font:700 13px/1 "Segoe UI",sans-serif; }
  .note-card strong { display:block; margin-bottom:4px; color:#12243e; font-size:15px; }
  .note-card span { display:block; font-size:13px; line-height:1.45; }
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

async function composeWelcomeScreenshot(
  browser: Browser,
  outputPath: string,
  welcomeBuffer: Uint8Array,
): Promise<void> {
  const size = pngSize(welcomeBuffer);
  const scale = Math.min(1, 754 / size.height);
  const width = Math.round(size.width * scale);
  const height = Math.round(size.height * scale);
  const inner = `
    .extension-page { width:1280px; height:754px; display:flex; align-items:flex-start; justify-content:center; background:#f4f9ff; }
    .extension-page img { display:block; width:${width}px; height:${height}px; }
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
  body { position: relative; color: #10233e; font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; background: #f5faff; }
  .bg-a { position:absolute; inset:0; background:
    radial-gradient(circle at 88% 8%, rgba(66,133,244,.24) 0, rgba(66,133,244,0) 38%),
    radial-gradient(circle at 72% 100%, rgba(83,190,255,.22) 0, rgba(83,190,255,0) 42%),
    linear-gradient(135deg, #fbfdff 0%, #edf6ff 52%, #d9ebff 100%); }
  .bg-b { position:absolute; inset:0; opacity:.38; background-image: radial-gradient(rgba(66,133,244,.22) 0.7px, transparent 0.7px); background-size: 11px 11px; }
  .sheet { position:absolute; right:-22px; top:43px; width:152px; height:218px; padding:18px 16px; border:1px solid rgba(66,133,244,.18); border-radius:14px; background:rgba(255,255,255,.94); color:#36506f; transform:rotate(7deg); box-shadow:0 20px 46px rgba(45,96,170,.22); }
  .sheet.back { right:-2px; top:58px; transform:rotate(13deg); background:#dcecff; opacity:.82; }
  .sheet-label { margin-bottom:8px; color:#2f6feb; font-size:7px; font-weight:800; letter-spacing:.13em; text-transform:uppercase; }
  .sheet-line { height:6px; margin-bottom:9px; border-radius:6px; background:#d3e3f7; }
  .sheet-line.short { width:62%; }
  .sheet-translation { margin-top:15px; padding:10px 9px; border-radius:9px; background:#e8f2ff; }
  .sheet-translation span { display:block; margin-bottom:8px; color:#2f6feb; font-size:9px; font-weight:700; }
  .sheet-translation .sheet-line { background:#a9c8f5; }
  .brand-row { position:absolute; left:30px; top:25px; display:flex; align-items:center; gap:11px; z-index:2; }
  .brand-row img { width:40px; height:40px; border-radius:11px; display:block; }
  .brand-row strong { font-size:18px; letter-spacing:.01em; }
  .eyebrow { position:absolute; left:31px; top:89px; z-index:2; color:#2f6feb; font-size:9px; font-weight:800; letter-spacing:.15em; text-transform:uppercase; }
  h1 { position:absolute; left:29px; top:110px; z-index:2; width:250px; margin:0; color:#10233e; font-size:33px; line-height:1.04; letter-spacing:-.035em; font-weight:750; }
  .sub { position:absolute; left:31px; top:192px; z-index:2; width:270px; margin:0; color:#48617e; font-size:13px; line-height:1.43; }
  .foot { position:absolute; left:31px; bottom:19px; z-index:2; display:flex; align-items:center; gap:7px; color:#2f5f9f; font-size:10px; font-weight:700; letter-spacing:.02em; }
  .foot i { width:5px; height:5px; border-radius:50%; background:#4285f4; }
</style></head><body>
  <div class="bg-a"></div><div class="bg-b"></div>
  <div class="sheet back"></div>
  <div class="sheet">
    <div class="sheet-label">Original</div>
    <div class="sheet-line"></div><div class="sheet-line"></div><div class="sheet-line short"></div>
    <div class="sheet-translation"><span>译文</span><div class="sheet-line"></div><div class="sheet-line short"></div></div>
  </div>
  <div class="brand-row"><img src="${icon}" alt=""><strong>TransStack</strong></div>
  <div class="eyebrow">Bilingual web translation</div>
  <h1>Your page,<br>two voices.</h1>
  <p class="sub">Read articles side by side and translate only what you choose.</p>
  <div class="foot"><i></i>Selection · Articles · Captions</div>
</body></html>`;
  const smallOut = join(promoDir, "promo-small-440x280.png");
  await renderHtml(browser, small, { width: 440, height: 280 }, smallOut);

  const marquee = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 1400px; height: 560px; overflow: hidden; }
  body { position:relative; color:#10233e; font-family:"Segoe UI","Helvetica Neue",Arial,sans-serif; background:#f5faff; }
  .bg { position:absolute; inset:0; background:
    radial-gradient(circle at 8% 4%, rgba(66,133,244,.2) 0, rgba(66,133,244,0) 34%),
    radial-gradient(circle at 92% 24%, rgba(76,184,255,.26) 0, rgba(76,184,255,0) 38%),
    linear-gradient(128deg, #fbfdff 0%, #eef7ff 48%, #d8eaff 100%); }
  .dots { position:absolute; inset:0; opacity:.38; background-image: radial-gradient(rgba(66,133,244,.22) 0.9px, transparent 0.9px); background-size: 14px 14px; }
  .halo { position:absolute; width:680px; height:680px; right:-170px; top:-100px; border:1px solid rgba(66,133,244,.16); border-radius:50%; }
  .halo.two { width:490px; height:490px; right:-72px; top:-8px; }
  .brand-row { position:absolute; left:76px; top:57px; display:flex; align-items:center; gap:15px; z-index:3; }
  .brand-row img { width:62px; height:62px; border-radius:15px; display:block; }
  .brand-row strong { font-size:27px; letter-spacing:.01em; }
  .eyebrow { position:absolute; left:79px; top:145px; z-index:3; color:#2f6feb; font-size:13px; font-weight:800; letter-spacing:.18em; text-transform:uppercase; }
  h1 { position:absolute; left:76px; top:173px; z-index:3; width:650px; margin:0; color:#10233e; font-size:66px; line-height:1.02; letter-spacing:-.045em; font-weight:750; }
  .sub { position:absolute; left:79px; top:333px; z-index:3; width:580px; margin:0; color:#435b78; font-size:20px; line-height:1.48; }
  .chips { position:absolute; left:79px; top:438px; z-index:3; display:flex; gap:9px; }
  .chip { padding:8px 12px; border:1px solid rgba(66,133,244,.24); border-radius:999px; background:rgba(255,255,255,.68); color:#24538f; font-size:13px; font-weight:700; box-shadow:0 4px 14px rgba(50,106,180,.08); }
  .window { position:absolute; right:68px; top:67px; width:585px; height:430px; z-index:2; overflow:hidden; border-radius:17px; border:1px solid rgba(66,133,244,.2); background:#fff; box-shadow:0 36px 84px rgba(45,96,170,.24); transform:rotate(-1.5deg); }
  .window-bar { height:35px; display:flex; align-items:center; padding:0 13px; gap:6px; background:#e7f0fb; border-bottom:1px solid #cbdcef; }
  .window-bar i { width:9px; height:9px; border-radius:50%; background:#9bb7dc; }
  .window img { display:block; width:585px; height:394px; object-fit:cover; object-position:left top; }
  .popup { position:absolute; right:22px; top:211px; z-index:4; width:288px; height:326px; overflow:hidden; border-radius:14px; background:#ffffff; box-shadow:0 24px 62px rgba(36,80,145,.3), 0 0 0 1px rgba(66,133,244,.18); transform:rotate(1deg); }
  .popup img { display:block; width:288px; height:auto; }
</style></head><body>
  <div class="bg"></div><div class="dots"></div><div class="halo"></div><div class="halo two"></div>
  <div class="brand-row"><img src="${icon}" alt=""><strong>TransStack</strong></div>
  <div class="eyebrow">Bilingual web translation</div>
  <h1>Your page.<br>Two voices.</h1>
  <p class="sub">Translate a selection, read articles side by side, and follow displayed captions — through your own TransStack server.</p>
  <div class="chips"><span class="chip">Bilingual pages</span><span class="chip">Selection lookup</span><span class="chip">Displayed captions</span><span class="chip">Custom rules</span></div>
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
    await writeFile(join(screenshotsDir, "02-selection-lookup.png"), raw.selection);
    await writeFile(join(screenshotsDir, "03-bilingual-article.png"), raw.article);
    await composePopupScreenshot(
      browser,
      join(screenshotsDir, "01-input-translation.png"),
      raw.popupInput,
      `<div class="note-card"><div class="num">1</div><div><strong>Nothing leaves the page until you ask.</strong><span>Type or paste text, then press Translate or Ctrl/⌘ + Enter. Nothing is sent while you type.</span></div></div>`,
    );
    await composePopupScreenshot(
      browser,
      join(screenshotsDir, "04-current-page-pdf-entry.png"),
      raw.popupPage,
      `<div class="note-card"><div class="num">PDF</div><div><strong>PDFs stay on your server.</strong><span>The PDF entry opens your paired server's fixed /document workbench. You choose the file there.</span></div></div>`,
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
