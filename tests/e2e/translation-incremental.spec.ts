import { expect, test, type Page } from "@playwright/test";
import { browserAdminSession } from "../unsplash-fixture.ts";

async function signIn(page: Page, baseURL?: string) {
  await page.context().addCookies([{
    name: "translator", value: browserAdminSession, url: baseURL ?? "http://localhost:5270",
  }]);
}

function translationStream(requestId: string, modelId: string, translation: string) {
  const lines = translation.split("\n").filter(Boolean).length;
  return [
    `event: meta\ndata: ${JSON.stringify({
      requestId, modelId, modelName: "Fixture Translator", detectedLanguage: "en", format: "text",
    })}\n\n`,
    `event: done\ndata: ${JSON.stringify({
      requestId, finishReason: "stop", historyId: null, ttftMs: 1, translation,
      lineStructure: { aligned: true, expectedLines: lines, actualLines: lines },
    })}\n\n`,
  ].join("");
}

test("format-only edits reflow without requests and content edits reuse unchanged lines", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  const modelId = (await (await page.request.get("/api/models")).json() as { defaultId: string }).defaultId;
  const submitted: string[] = [];
  let modelRequests = 0;
  page.on("request", request => { if (request.url().endsWith("/api/models")) modelRequests++; });
  await page.route("**/api/translate", async route => {
    const { requestId, text } = route.request().postDataJSON() as { requestId: string; text: string };
    submitted.push(text);
    const translation = text === "Third sentence changed."
      ? "第三句已更改。"
      : text === "First sentence. Second sentence.\nThird sentence."
        ? "第一句。第二句。\n第三句。"
        : "";
    await route.fulfill({
      status: 200, contentType: "text/event-stream",
      body: translation ? translationStream(requestId, modelId, translation) : translationStream(requestId, modelId, "意外请求"),
    });
  });

  await page.goto("/");
  const source = page.getByRole("textbox", { name: "Source text", exact: true });
  const output = page.getByRole("textbox", { name: "Translation", exact: true });
  await source.fill("First sentence. Second sentence.\nThird sentence.");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(output).toHaveValue("第一句。第二句。\n第三句。");
  expect(submitted).toEqual(["First sentence. Second sentence.\nThird sentence."]);

  await source.fill("First sentence.\nSecond sentence.\nThird sentence.");
  await expect(output).toHaveValue("第一句。\n第二句。\n第三句。");
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 1100)));
  expect(submitted).toHaveLength(1);

  const refresh = page.waitForResponse("**/api/models");
  await source.fill("First sentence.\nSecond sentence.\nThird sentence changed.");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(output).toHaveValue("第一句。\n第二句。\n第三句已更改。");
  expect(submitted).toEqual([
    "First sentence. Second sentence.\nThird sentence.",
    "Third sentence changed.",
  ]);

  await refresh;
  const beforeReuse = modelRequests;
  await source.fill("First sentence.\nThird sentence changed.");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(output).toHaveValue("第一句。\n第三句已更改。");
  expect(submitted).toHaveLength(2);
  expect(modelRequests).toBe(beforeReuse);
});

test("format edits during auto translation keep the request and apply the latest line layout", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  const modelId = (await (await page.request.get("/api/models")).json() as { defaultId: string }).defaultId;
  const original = await (await page.request.get("/api/me/preferences")).json() as { autoTranslate: boolean };
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started = () => {};
  const requestStarted = new Promise<void>(resolve => { started = resolve; });
  let count = 0;
  // readSSE cancels its reader after the terminal event. Chromium may report
  // that cleanup as requestfailed even when the translation completed.
  // Observe the application's cancellation signal independently of transport cleanup.
  type ObservedWindow = Window & { translationSignals?: AbortSignal[] };
  await page.addInitScript(() => {
    const signals: AbortSignal[] = [];
    (window as ObservedWindow).translationSignals = signals;
    const fetch = window.fetch;
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      if (new URL(url, location.href).pathname === "/api/translate" && signal) signals.push(signal);
      return fetch(input, init);
    };
  });
  const aborted = () => page.evaluate(() =>
    (window as ObservedWindow).translationSignals?.map(signal => signal.aborted));
  try {
    expect((await page.request.patch("/api/me/preferences", {
      headers: { Origin: baseURL! }, data: { autoTranslate: true },
    })).ok()).toBeTruthy();
    await page.route("**/api/translate", async route => {
      count += 1;
      started();
      await gate;
      const { requestId } = route.request().postDataJSON() as { requestId: string };
      await route.fulfill({
        status: 200, contentType: "text/event-stream",
        body: translationStream(requestId, modelId, "第一句。第二句。"),
      });
    });

    await page.goto("/");
    const source = page.getByRole("textbox", { name: "Source text", exact: true });
    const output = page.getByRole("textbox", { name: "Translation", exact: true });
    await source.fill("First sentence. Second sentence.");
    await requestStarted;
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();

    await source.fill("First sentence.\nSecond sentence.");
    await expect(source).toHaveValue("First sentence.\nSecond sentence.");
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 150)));
    expect(count).toBe(1);
    expect(await aborted()).toEqual([false]);

    release();
    await expect(output).toHaveValue("第一句。\n第二句。");
    await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 1200)));
    expect(count).toBe(1);
    expect(await aborted()).toEqual([false]);
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  } finally {
    release();
    await page.request.patch("/api/me/preferences", {
      headers: { Origin: baseURL! }, data: { autoTranslate: original.autoTranslate },
    }).catch(() => {});
    await page.unroute("**/api/translate");
  }
});

test("a superseded translation cannot replace the new output or seed line memory", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  // Simulate a transport that still delivers the first response after cancellation.
  await page.addInitScript(() => {
    const fetch = window.fetch;
    window.fetch = (input, init) => fetch(input, input === "/api/translate" ? { ...init, signal: undefined } : init);
  });
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const texts: string[] = [];
  await page.route("**/api/translate", async route => {
    const { text, requestId, modelId } = route.request().postDataJSON();
    texts.push(text);
    const first = texts.length === 1;
    if (first) await gate;
    await route.fulfill({ contentType: "text/event-stream",
      body: translationStream(requestId, modelId, first ? "过期译文" : text === "New" ? "新译文" : "重新翻译") });
  });
  await page.goto("/");
  const source = page.getByRole("textbox", { name: "Source text", exact: true });
  const output = page.getByRole("textbox", { name: "Translation", exact: true });
  const submit = page.getByRole("button", { name: "Translate", exact: true });
  try {
    await source.fill("Old");
    await submit.click();
    await expect.poll(() => texts.length).toBe(1);
    await source.fill("New");
    await source.press("Control+Enter");
    await expect(output).toHaveValue("新译文");
    const late = page.waitForResponse("**/api/translate");
    release();
    await late;
    await expect(output).toHaveValue("新译文");
    await source.fill("New\nOld");
    await submit.click();
    await expect(output).toHaveValue("新译文\n重新翻译");
    expect(texts).toEqual(["Old", "New", "Old"]);
  } finally { release(); }
});

test("a late catalog response cannot overwrite a newer manual refresh", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  const catalog = await (await page.request.get("/api/models")).json();
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  await page.route("**/api/models", async route => {
    const call = ++calls;
    if (call === 2) await gate;
    await route.fulfill({ json: { ...catalog, models: catalog.models.map((model: { id: string }) =>
      ({ ...model, displayName: "Catalog " + call })) } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Translation options" }).click();
  const model = page.getByRole("combobox", { name: "Model", exact: true }).locator("option").first();
  const refresh = page.getByRole("button", { name: "Refresh models" });
  try {
    await expect(model).toContainText("Catalog 1");
    await refresh.click();
    await expect.poll(() => calls).toBe(2);
    await refresh.click();
    await expect(model).toContainText("Catalog 3");
    const late = page.waitForResponse("**/api/models");
    release();
    await (await late).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(model).toContainText("Catalog 3");
  } finally { release(); }
});

test("translation timeouts distinguish an empty stream from stalled partial text and never resend", async ({ page, baseURL }) => {
  await signIn(page, baseURL);
  await page.clock.install();
  await page.addInitScript(() => {
    const original = window.fetch;
    let calls = 0;
    window.fetch = async (input, init) => {
      if (input !== "/api/translate") return original(input, init);
      const { requestId } = JSON.parse(String(init?.body));
      document.documentElement.dataset.translations = String(++calls);
      const encoder = new TextEncoder();
      return new Response(new ReadableStream({
        start(controller) {
          function send(text: string) {
            controller.enqueue(encoder.encode("event: delta\ndata: " + JSON.stringify({ requestId, text }) + "\n\n"));
          }
          if (calls === 2) {
            send("Part");
            window.setTimeout(() => send(" two"), 40_000);
          }
          init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason), { once: true });
        },
      }), { headers: { "Content-Type": "text/event-stream" } });
    };
  });
  await page.goto("/");
  const submit = page.getByRole("button", { name: "Translate", exact: true });
  const output = page.getByRole("textbox", { name: "Translation", exact: true });
  await page.getByRole("textbox", { name: "Source text", exact: true }).fill("Test a silent stream");
  await submit.click();
  await expect(page.locator("html")).toHaveAttribute("data-translations", "1");
  await page.clock.fastForward(66_000);
  await expect(page.getByText(/Timed out waiting for the model/)).toBeVisible();
  await submit.click();
  await expect(output).toHaveValue("Part");
  await page.clock.fastForward(41_000);
  await expect(output).toHaveValue("Part two");
  await page.clock.fastForward(22_000);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  await page.clock.fastForward(40_000);
  await expect(page.getByText(/The translation timed out/)).toBeVisible();
  await expect(output).toHaveValue("Part two");
  await expect(submit).toBeEnabled();
  await expect(page.locator("html")).toHaveAttribute("data-translations", "2");
});
