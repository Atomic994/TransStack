import { expect, test, type Locator, type Page } from "@playwright/test";
import { browserAdminSession } from "../unsplash-fixture.ts";

async function signInAdmin(page: Page, baseURL?: string) {
  await page.context().addCookies([{
    name: "translator", value: browserAdminSession, url: baseURL ?? "http://localhost:5270",
  }]);
}

function textareaMetrics(locator: Locator) {
  return locator.evaluate((element: HTMLTextAreaElement) => ({
    width: element.getBoundingClientRect().width,
    height: element.getBoundingClientRect().height,
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    overflowY: getComputedStyle(element).overflowY,
    fontSize: getComputedStyle(element).fontSize,
  }));
}

test("source and translation textareas grow with content without inner scrollbars", async ({ page, baseURL }) => {
  await signInAdmin(page, baseURL);
  await page.setViewportSize({ width: 1440, height: 900 });
  let longOutput = "";
  await page.route("**/api/translate", async route => {
    const { requestId } = route.request().postDataJSON() as { requestId: string };
    longOutput = Array.from({ length: 24 }, (_, index) =>
      `译文第 ${index + 1} 行：${"这是一段用于验证自动增高的翻译结果。".repeat(3)}`).join("\n");
    const body = [
      `event: meta\ndata: ${JSON.stringify({ requestId, modelId: "fixture", modelName: "Fixture Translator", detectedLanguage: "en", format: "text" })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ requestId, text: longOutput })}\n\n`,
      `event: done\ndata: ${JSON.stringify({ requestId, finishReason: "stop", historyId: null, ttftMs: 1 })}\n\n`,
    ].join("");
    await route.fulfill({ status: 200, contentType: "text/event-stream", body });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Text translation", exact: true })).toBeVisible();
  const source = page.getByRole("textbox", { name: "Source text", exact: true });
  const output = page.getByRole("textbox", { name: "Translation", exact: true });
  const initialSource = await textareaMetrics(source);
  expect(initialSource.height).toBeGreaterThanOrEqual(190);

  const paragraphs = Array.from({ length: 16 }, (_, index) =>
    `Line ${index + 1}: ${"lorem ipsum dolor sit amet ".repeat(8)}`).join("\n");
  await source.fill(paragraphs);
  const grownSource = await textareaMetrics(source);
  expect(grownSource.height).toBeGreaterThan(initialSource.height + 200);
  expect(grownSource.scrollHeight).toBeLessThanOrEqual(grownSource.clientHeight + 1);
  expect(grownSource.overflowY).toBe("hidden");

  await page.setViewportSize({ width: 1100, height: 900 });
  await expect.poll(async () => (await textareaMetrics(source)).height).toBeGreaterThan(grownSource.height + 20);
  const narrowed = await textareaMetrics(source);
  expect(narrowed.width).toBeLessThan(grownSource.width - 40);
  expect(narrowed.fontSize).toBe(grownSource.fontSize);
  expect(narrowed.height).toBeGreaterThan(grownSource.height + 20);
  expect(narrowed.scrollHeight).toBeLessThanOrEqual(narrowed.clientHeight + 1);

  await source.fill("Grow the translation output.");
  await expect.poll(async () => (await textareaMetrics(source)).height).toBeLessThan(narrowed.height);
  const initialOutput = await textareaMetrics(output);
  expect(initialOutput.height).toBeLessThan(narrowed.height);
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(output).toHaveValue(longOutput);
  await expect.poll(async () => (await textareaMetrics(output)).height).toBeGreaterThan(initialOutput.height + 150);
  const grownOutput = await textareaMetrics(output);
  expect(grownOutput.scrollHeight).toBeLessThanOrEqual(grownOutput.clientHeight + 1);

  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  await expect(page.locator(".safe-markdown")).toBeVisible();
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  await expect.poll(async () => (await textareaMetrics(output)).height).toBeGreaterThan(initialOutput.height + 150);
});

test("completed translations restore the source line layout", async ({ page, baseURL }) => {
  await signInAdmin(page, baseURL);
  let submittedText = "";
  await page.route("**/api/translate", async route => {
    const { requestId, text } = route.request().postDataJSON() as { requestId: string; text: string };
    submittedText = text;
    const body = [
      `event: meta\ndata: ${JSON.stringify({ requestId, modelId: "fixture", modelName: "Fixture Translator", detectedLanguage: "en", format: "text" })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ requestId, text: "第一行第二行" })}\n\n`,
      `event: done\ndata: ${JSON.stringify({
        requestId, finishReason: "stop", historyId: null, ttftMs: 1, translation: "第一行\n\n第二行",
        lineStructure: { aligned: true, expectedLines: 2, actualLines: 2 },
      })}\n\n`,
    ].join("");
    await route.fulfill({ status: 200, contentType: "text/event-stream", body });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Text translation", exact: true })).toBeVisible();
  const source = page.getByRole("textbox", { name: "Source text", exact: true });
  const output = page.getByRole("textbox", { name: "Translation", exact: true });
  await source.fill("Line one\n\nLine two");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(output).toHaveValue("第一行\n\n第二行");
  expect(submittedText).toBe("Line one\n\nLine two");
  await expect(page.getByRole("status")).not.toContainText("line count");
});

test("mismatched translation lines show a non-blocking warning", async ({ page, baseURL }) => {
  await signInAdmin(page, baseURL);
  await page.route("**/api/translate", async route => {
    const { requestId } = route.request().postDataJSON() as { requestId: string };
    const body = [
      `event: meta\ndata: ${JSON.stringify({ requestId, modelId: "fixture", modelName: "Fixture Translator", detectedLanguage: "en", format: "text" })}\n\n`,
      `event: done\ndata: ${JSON.stringify({
        requestId, finishReason: "stop", historyId: null, ttftMs: 1, translation: "第一行第二行",
        lineStructure: { aligned: false, expectedLines: 2, actualLines: 1 },
      })}\n\n`,
    ].join("");
    await route.fulfill({ status: 200, contentType: "text/event-stream", body });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Text translation", exact: true })).toBeVisible();
  await page.getByRole("textbox", { name: "Source text", exact: true }).fill("Line one\nLine two");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue("第一行第二行");
  await expect(page.getByRole("status")).toContainText("The translation may not match the source line count");
});

test("over-limit text shows a fixed bar that selects overflow and can be dismissed", async ({ page, baseURL }) => {
  await signInAdmin(page, baseURL);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Text translation", exact: true })).toBeVisible();
  const source = page.getByRole("textbox", { name: "Source text", exact: true });
  const translate = page.getByRole("button", { name: "Translate", exact: true });
  const over = "a".repeat(10_000) + "😀";
  await source.fill(over);
  const counter = page.locator(".text-tools .over-limit");
  await expect(counter).toHaveText("10,001 / 10,000");
  const bar = page.getByRole("region", { name: "Character limit notice" });
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("1 character over the limit");
  await expect(bar).toContainText("Only the first 10,000 can be translated.");
  expect(await bar.evaluate(element => getComputedStyle(element).position)).toBe("fixed");
  await expect(translate).toBeDisabled();

  await bar.getByRole("button", { name: "Show over-limit text" }).click();
  expect(await source.evaluate((element: HTMLTextAreaElement) => ({
    start: element.selectionStart, end: element.selectionEnd, focused: document.activeElement === element,
  }))).toEqual({ start: 10_000, end: 10_002, focused: true });

  await bar.getByRole("button", { name: "Done" }).click();
  await expect(bar).toHaveCount(0);
  await expect(counter).toHaveText("10,001 / 10,000");
  await expect(translate).toBeDisabled();

  await source.fill(over + "😀");
  await expect(bar).toBeVisible();
  await expect(counter).toHaveText("10,002 / 10,000");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("index.html ships a static splash that is removed after the app mounts", async ({ page, baseURL }) => {
  const html = await (await page.request.get("/")).text();
  expect(html).toContain('id="app-splash"');
  expect(html).toContain("app-splash-card");
  await page.route("**/assets/*.js", route => route.abort());
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const splash = page.locator("#app-splash");
  await expect(splash).toBeVisible();
  await expect(splash.locator(".app-splash-card")).toBeVisible();
  await expect(splash).toHaveAttribute("role", "status");
  const background = await splash.evaluate(element => getComputedStyle(element).backgroundColor);
  expect(background).not.toBe("rgba(0, 0, 0, 0)");

  await page.unroute("**/assets/*.js");
  await signInAdmin(page, baseURL);
  await page.goto("/");
  await expect(page.locator("#app-splash")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Text translation", exact: true })).toBeVisible();
});

test("pending session shows the workspace skeleton and a failed session can retry", async ({ page, baseURL }) => {
  await signInAdmin(page, baseURL);
  let releaseGate = () => {};
  const gate = new Promise<void>(resolve => { releaseGate = resolve; });
  let held = false;
  await page.route("**/api/auth/me", async route => {
    if (!held) {
      held = true;
      await gate;
    }
    await route.continue();
  });
  try {
    await page.goto("/");
    await expect(page.locator(".workspace-skeleton")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Text translation", exact: true })).toHaveCount(0);
    releaseGate();
    await expect(page.getByRole("heading", { name: "Text translation", exact: true })).toBeVisible();
    await expect(page.locator(".workspace-skeleton")).toHaveCount(0);
  } finally {
    releaseGate();
    await page.unroute("**/api/auth/me");
  }

  let attempts = 0;
  await page.route("**/api/auth/me", async route => {
    attempts += 1;
    if (attempts === 1) {
      await route.fulfill({ status: 503, contentType: "application/json",
        body: JSON.stringify({ error: { code: "service_unavailable" } }) });
    } else {
      await route.continue();
    }
  });
  try {
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("The server is unavailable");
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("heading", { name: "Text translation", exact: true })).toBeVisible();
  } finally {
    await page.unroute("**/api/auth/me");
  }
});

test("a stalled session times out and recovers with Retry", async ({ page, baseURL }) => {
  await signInAdmin(page, baseURL);
  await page.addInitScript(() => {
    const nativeTimeout = AbortSignal.timeout;
    (window as unknown as { __nativeTimeout?: typeof AbortSignal.timeout }).__nativeTimeout = nativeTimeout;
    AbortSignal.timeout = delay => nativeTimeout.call(AbortSignal, delay === 10_000 ? 900 : delay);
  });
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  await page.route("**/api/auth/me", async route => {
    calls += 1;
    if (calls === 1) {
      await gate;
      await route.continue().catch(() => {});
      return;
    }
    await route.continue();
  });
  try {
    await page.goto("/");
    await expect(page.locator(".workspace-skeleton")).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("The server is unavailable", { timeout: 5000 });
    await page.evaluate(() => {
      const native = (window as unknown as { __nativeTimeout?: typeof AbortSignal.timeout }).__nativeTimeout;
      if (native) AbortSignal.timeout = native;
    });
    release();
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByRole("heading", { name: "Text translation", exact: true })).toBeVisible();
    expect(calls).toBeGreaterThanOrEqual(2);
  } finally {
    release();
    await page.unroute("**/api/auth/me");
  }
});

test("public site config is cached briefly and revalidated in the background", async ({ page, baseURL }) => {
  await signInAdmin(page, baseURL);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Text translation", exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("translator.public-site.v1")))
    .toContain('"registration"');
  const cached = await page.evaluate(() => JSON.parse(sessionStorage.getItem("translator.public-site.v1") ?? "null"));
  expect(cached?.site?.name).toBeTruthy();
  expect(Object.keys(cached.site).every(key => ["name", "registration", "loginPhoto", "loginPhotos"].includes(key))).toBe(true);

  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  let seen = 0;
  await page.route("**/api/site", async route => {
    seen += 1;
    await gate;
    await route.continue();
  });
  try {
    await page.evaluate(() => {
      const raw = JSON.parse(sessionStorage.getItem("translator.public-site.v1")!);
      raw.site.name = "Cache Fixture Site";
      raw.savedAt = Date.now();
      sessionStorage.setItem("translator.public-site.v1", JSON.stringify(raw));
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect.poll(() => seen).toBe(1);
    await expect.poll(() => page.title()).toContain("Cache Fixture Site");
    release();
    await expect.poll(() => page.title()).not.toContain("Cache Fixture Site");
  } finally {
    release();
    await page.unroute("**/api/site");
  }
});

test("lazy settings route shows a content skeleton while its bundle loads", async ({ page, baseURL }) => {
  await signInAdmin(page, baseURL);
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  let held = false;
  await page.route("**/assets/SettingsPage-*.js", async route => {
    if (!held) {
      held = true;
      await gate;
    }
    await route.continue();
  });
  try {
    await page.goto("/settings?section=appearance");
    await expect(page.locator(".workspace-skeleton-content")).toBeVisible();
    release();
    await expect(page.getByRole("heading", { name: "Account settings" })).toBeVisible();
    await expect(page.locator(".workspace-skeleton-content")).toHaveCount(0);
  } finally {
    release();
    await page.unroute("**/assets/SettingsPage-*.js");
  }
});

test("manual textarea sizing expands, reflows and shrinks without field-sizing", async ({ page, baseURL }) => {
  await signInAdmin(page, baseURL);
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS);
    CSS.supports = (name: string, value?: string) => name === "field-sizing" ? false
      : value === undefined ? supports(name) : supports(name, value);
  });
  await page.goto("/");
  const source = page.getByRole("textbox", { name: "Source text", exact: true });
  const initial = await textareaMetrics(source);
  await source.fill("Sample words ".repeat(160));
  const large = await textareaMetrics(source);
  expect(large.height).toBeGreaterThan(initial.height);
  expect(await source.evaluate(e => e.style.height)).toMatch(/px$/);
  await page.setViewportSize({ width: 360, height: 760 });
  await expect.poll(async () => (await textareaMetrics(source)).height).toBeGreaterThan(large.height);
  await source.fill("Short");
  await expect.poll(async () => (await textareaMetrics(source)).height).toBeLessThan(large.height);
});
