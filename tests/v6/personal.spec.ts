import { expect, test, type Browser, type Page } from "@playwright/test";
import { BlobReader, TextWriter, ZipReader } from "@zip.js/zip.js";
import { mkdir, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import type { PersonalBundle } from "../../shared/personalData.ts";
import { personalBundle, personalBundleSchema, personalMaxBytes } from "../../shared/personalData.ts";
import { browserAdminSession } from "../unsplash-fixture.ts";
import { password } from "../fixtures.ts";
import { fixtureKey, localDemoOrigin, pagesOrigin, pagesPath, providerOrigin } from "./fixtures.ts";

const local = process.env.TRANSLATOR_V6_LOCAL_ORIGIN ?? localDemoOrigin;
const server = "http://localhost:5270";
const repositoryPages = pagesOrigin + pagesPath;
const pagesDeployments = [
  { origin: repositoryPages, term: "Repository demo" },
  { origin: pagesOrigin, term: "Root demo" },
];
const section = "/settings?section=data";
const source = "A synthetic phrase for the migration check";
const translation = "Lokale Übersetzung";
const screenshotDir = "docs/screenshots/v6";

async function selectTarget(page: Page, code: string) {
  await page.getByRole("button", { name: /^Target language:/ }).click();
  const search = page.getByRole("searchbox", { name: "Search languages" });
  await search.fill(code);
  await search.press("Enter");
}

async function capture(page: Page, name: string) {
  await mkdir(screenshotDir, { recursive: true });
  for (const [screen, width, height] of [["desktop", 1440, 900], ["mobile", 390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: `${screenshotDir}/${name}-${screen}.png`, fullPage: true, animations: "disabled" });
  }
}

async function readBundle(page: Page, destination: string) {
  await page.goto(destination + section);
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export personal data JSON" }).click();
  return JSON.parse(await readFile((await (await saved).path())!, "utf8")) as PersonalBundle;
}

async function importBundle(page: Page, destination: string, data: PersonalBundle, expected: number) {
  await page.goto(destination + section);
  await page.locator('input[type="file"]').setInputFiles({
    name: "personal.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)),
  });
  await page.getByRole("button", { name: "Preview merge" }).click();
  await expect(page.getByText(`Added · ${expected}`, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Confirm import" }).click();
  await expect(page.getByText("Import complete", { exact: true })).toBeVisible();
}

async function openServerAccount(browser: Browser, username: string) {
  const context = await browser.newContext({ locale: "en-US" });
  const response = await context.request.post(server + "/api/admin/invites", {
    headers: { Origin: server, Cookie: `translator=${browserAdminSession}` }, data: { maxUses: 1 },
  });
  expect(response.status()).toBe(201);
  const [invite] = await response.json();
  const registered = await context.request.post(server + "/api/auth/register", {
    headers: { Origin: server }, data: { username, password, confirmPassword: password, inviteCode: invite.code },
  });
  expect(registered.status()).toBe(201);
  return context;
}

test("static edition stores real CORS translation and moves all supported data in four directions", async ({ browser }, info) => {
  const localSource = await browser.newContext({ locale: "en-US" });
  const localDestination = await browser.newContext({ locale: "en-US" });
  const firstServer = await openServerAccount(browser, `v6-in-${info.project.name}`);
  const nextServer = await openServerAccount(browser, `v6-out-${info.project.name}`);
  const page = await localSource.newPage();
  const screenshots = process.env.TRANSLATOR_V6_SCREENSHOTS === "1" && info.project.name === "chromium";
  const unexpected: string[] = [];
  page.on("request", request => { if (request.url().startsWith(`${local}/api`)) unexpected.push(request.url()); });
  page.on("dialog", dialog => void dialog.accept());
  try {
    await page.goto(local);
    await expect(page.getByRole("heading", { name: "Text translation" })).toBeVisible();
    await expect(page.getByText("Data stays in this browser", { exact: false })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-palette", "classic");
    await page.goto(local + "/settings?section=translation");
    await page.getByLabel("Model display name").fill("Portable fixture");
    await page.getByLabel("Chat Completions URL").fill(providerOrigin + "/v1/chat/completions");
    await page.getByLabel("Upstream model ID").fill("fixture");
    await page.getByLabel("API key (current session)").fill(fixtureKey);
    await page.getByRole("button", { name: "Save model" }).click();
    await expect(page.getByText("Session key entered")).toBeVisible();
    await page.getByRole("button", { name: "History and privacy" }).click();
    await page.getByRole("checkbox", { name: "Save local translation history" }).check();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    // Use an in-app link to keep the model key in the current document.
    await page.getByRole("link", { name: "Close settings" }).click();
    await selectTarget(page, "German");
    await page.getByRole("textbox", { name: "Source text" }).fill(source);
    await page.getByRole("button", { name: "Translate", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue(translation);
    await page.getByRole("button", { name: "Favorite translation" }).click();
    await expect(page.getByRole("button", { name: "Favorite translation" })).toHaveAttribute("aria-pressed", "true");
    if (screenshots) await capture(page, "local-workbench");
    await page.goto(local + "/favorites");
    await expect(page.getByText(source, { exact: true })).toBeVisible();
    if (info.project.name === "chromium" && process.env.TRANSLATOR_V6_RESTART_LOCAL === "1") {
      execFileSync("docker", ["compose", "-f", "docker-compose.local.yml", "-p", "transstack-v6-local-check", "restart"], { stdio: "pipe" });
      await expect.poll(async () => {
        try { return (await page.request.get(local + "/healthz")).status(); } catch { return 0; }
      }).toBe(200);
    }
    await page.reload();
    await expect(page.getByText(translation, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Restore" }).click();
    await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue(translation);
    await page.getByRole("textbox", { name: "Source text" }).fill("Try without the session key");
    await page.getByRole("button", { name: "Translate", exact: true }).click();
    await expect(page.getByText("This model needs an API key for this session.", { exact: false })).toBeVisible();
    await page.goto(local + "/settings?section=translation");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByLabel("API key (current session)").fill("wrong-fixture-key");
    await page.getByRole("button", { name: "Save model" }).click();
    await expect(page.getByText("Session key entered")).toBeVisible();
    await page.getByRole("link", { name: "Close settings" }).click();
    await page.getByRole("textbox", { name: "Source text" }).fill("Try with an invalid key");
    await page.getByRole("button", { name: "Translate", exact: true }).click();
    await expect(page.getByText("The provider rejected authentication.", { exact: false })).toBeVisible();
    await page.goto(local + "/vocabulary");
    await page.getByRole("button", { name: "New" }).click();
    await page.getByLabel("Word or phrase").fill("fixture");
    await page.getByLabel("Definition").fill("A synthetic definition");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("fixture", { exact: true })).toBeVisible();
    await page.goto(local + "/glossary");
    await page.getByRole("button", { name: "New" }).click();
    await page.getByLabel("Source term").fill("synthetic");
    await page.getByLabel("Preferred translation").fill("synthetisch");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("synthetic", { exact: true })).toBeVisible();
    const original = await readBundle(page, local);
    expect(original.history[0]).toMatchObject({ source_text: source, output_text: translation, favorite: 1, saved_automatically: 1 });
    expect(original.vocabulary).toHaveLength(1);
    expect(original.glossary).toHaveLength(1);
    expect(JSON.stringify(original)).not.toContain(fixtureKey);
    expect(JSON.stringify(original)).not.toContain(providerOrigin);
    expect(original.preferences).not.toHaveProperty("historyEnabled");
    expect(unexpected).toEqual([]);
    if (screenshots) await capture(page, "local-personal-data");

    const other = await localDestination.newPage();
    expect((await readBundle(other, local)).history).toHaveLength(0);
    await importBundle(other, local, original, 3);
    await importBundle(other, local, original, 0);
    const serverPage = await firstServer.newPage();
    if (screenshots) {
      await serverPage.goto(server);
      await expect(serverPage.getByRole("heading", { name: "Text translation" })).toBeVisible();
      await selectTarget(serverPage, "zh-CN");
      await serverPage.getByRole("textbox", { name: "Source text" }).fill(source);
      await serverPage.getByRole("button", { name: "Translate", exact: true }).click();
      await expect(serverPage.getByRole("textbox", { name: "Translation", exact: true })).not.toBeEmpty();
      await expect(serverPage.getByRole("button", { name: "Translate", exact: true })).toBeVisible();
      await capture(serverPage, "server-workbench");
    }
    await importBundle(serverPage, server, original, 3);
    if (screenshots) await capture(serverPage, "server-personal-data");
    const fromServer = await readBundle(serverPage, server);
    expect(fromServer.history).toEqual(original.history);
    const serverDestination = await nextServer.newPage();
    await importBundle(serverDestination, server, fromServer, 3);
    expect((await readBundle(serverDestination, server)).history).toEqual(original.history);
    const empty = await browser.newContext({ locale: "en-US" });
    try {
      const last = await empty.newPage();
      await importBundle(last, local, fromServer, 3);
      await last.goto(local + "/favorites");
      await expect(last.getByText(translation, { exact: true })).toBeVisible();
    } finally { await empty.close(); }
  } finally {
    await Promise.all([localSource.close(), localDestination.close(), firstServer.close(), nextServer.close()]);
  }
});

test("Pages root and repository paths reload and move personal data without an API", async ({ page, request }) => {
  const api = await request.get(local + "/api/auth/me");
  expect(api.status()).toBe(404);
  for (const route of ["/extensions", "/admin", "/login", "/register", "/reset-password"]) {
    await page.goto(local + route);
    await expect(page.getByRole("heading", { name: "Unavailable in the static edition" })).toBeVisible();
  }
  const resources: string[] = [];
  page.on("request", item => { if (item.url().startsWith(pagesOrigin + "/")) resources.push(item.url()); });
  for (const { origin: pages, term } of pagesDeployments) {
    resources.length = 0;
    expect((await request.get(pages + "/api/extension/v1/status")).status()).toBe(404);
    await page.goto(pages + "/#/history");
    await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
    expect((await readBundle(page, pages + "/#")).glossary).toHaveLength(0);
    const fixture = personalBundle({ history: [], vocabulary: [],
      glossary: [{ source_lang: "en", target_lang: "de", source_term: term, target_term: "Beispiel", case_sensitive: 0 }] });
    await importBundle(page, pages + "/#", fixture, 1);
    expect((await readBundle(page, pages + "/#")).glossary).toEqual(fixture.glossary);
    await page.goto(pages + "/#/glossary");
    await expect(page.getByText(term, { exact: true })).toBeVisible();
    expect(resources.filter(url => url.startsWith(pages + "/api/"))).toEqual([]);
  }
  expect((await readBundle(page, repositoryPages + "/#")).glossary.map(row => row.source_term)).toEqual(["Repository demo"]);
});

test("static edition explains denied browser storage", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", {
      configurable: true,
      value: { open() { throw new DOMException("Storage denied for this synthetic test", "SecurityError"); } },
    });
  });
  await page.goto(local);
  await expect(page.getByRole("alert")).toContainText("Could not read or save browser data");
});

test("a large personal backup downloads as importable JSON parts", async ({ page, browser }) => {
  const history = Array.from({ length: 30 }, (_, index): PersonalBundle["history"][number] => ({
    source_text: `Synthetic translation ${index}`, output_text: "合成资料".repeat(25_000), source_language: "en",
    detected_language: "en", target_language: "zh-CN", model_name: "Fixture", action_id: "builtin-translate",
    action_name: null, domain_id: "general", favorite: 1, saved_automatically: 1, created_at: index, format: "text",
  }));
  for (const rows of [history.slice(0, 15), history.slice(15)]) {
    await importBundle(page, local, personalBundle({ history: rows, vocabulary: [], glossary: [] }), rows.length);
  }

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export personal data JSON" }).click();
  const archive = await download;
  expect(archive.suggestedFilename()).toMatch(/\.zip$/);
  await expect(page.getByRole("status").filter({ hasText: "The ZIP contains 3 JSON files" })).toBeVisible();
  const zip = new ZipReader(new BlobReader(new Blob([await readFile((await archive.path())!)])), { useWebWorkers: false });
  const parts: PersonalBundle[] = [];
  try {
    for (const item of await zip.getEntries()) {
      if (item.directory) continue;
      expect(item.filename).toMatch(/-part-\d+\.json$/);
      expect(item.uncompressedSize).toBeLessThanOrEqual(personalMaxBytes);
      parts.push(personalBundleSchema.parse(JSON.parse(await item.getData(new TextWriter()))));
    }
  } finally { await zip.close(); }
  expect(parts.flatMap(part => part.history).sort((a, b) => a.created_at - b.created_at)).toEqual(history);

  const target = await browser.newContext({ locale: "en-US" });
  try {
    const destination = await target.newPage();
    for (const part of parts) await importBundle(destination, local, part, part.history.length);
    for (const part of parts) await importBundle(destination, local, part, 0);
  } finally { await target.close(); }
});

test("Pages recognizes an image under both root and repository paths", async ({ page }) => {
  const resources: string[] = [];
  page.on("request", request => {
    if (request.url().startsWith(pagesOrigin + "/")) resources.push(request.url());
  });
  const sample = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 220;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "black";
    context.font = "bold 55px Arial, sans-serif";
    context.fillText("LOCAL OCR SAMPLE", 34, 125);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  for (const { origin: pages } of pagesDeployments) {
    resources.length = 0;
    await page.goto(pages + "/#/image");
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Choose photo" }).click();
    await (await chooser).setFiles({ name: "pages-ocr.png", mimeType: "image/png", buffer: Buffer.from(sample, "base64") });
    await page.getByRole("button", { name: "Recognize text" }).click();
    await expect(page.getByRole("textbox", { name: "Editable source" })).toHaveValue(/LOCAL OCR SAMPLE/i, { timeout: 45_000 });
    expect(resources).toContain(pages + "/assets/ocr-v7/worker.min.js");
    expect(resources.every(url => url.startsWith(pages + "/") && !url.startsWith(pages + "/api/"))).toBeTruthy();
    if (pages === pagesOrigin) expect(resources.filter(url => url.startsWith(repositoryPages + "/"))).toEqual([]);
  }
});

test("server outages cannot switch an instance to browser storage", async ({ page }) => {
  await page.route("**/api/auth/me", route => route.fulfill({ status: 503, json: { error: { code: "service_unavailable" } } }));
  await page.goto(server);
  await expect(page.getByRole("alert")).toContainText("The server is unavailable");
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.getByText("Data stays in this browser", { exact: false })).toHaveCount(0);
  await page.unroute("**/api/auth/me");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("static MT sends only the selected text to Azure and omits a model ID", async ({ page }) => {
  const calls: string[] = [];
  await page.route("https://api.cognitive.microsofttranslator.com/**", async route => {
    const req = route.request();
    const headers = { "Access-Control-Allow-Origin": local, "Access-Control-Allow-Headers": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    calls.push(req.url());
    expect(req.headers()["ocp-apim-subscription-key"]).toBe(fixtureKey);
    expect(req.headers()["ocp-apim-subscription-region"]).toBe("eastasia");
    expect(req.postDataJSON()).toEqual([{ Text: "E27 light" }]);
    await route.fulfill({ headers, json: [{ translations: [{ text: "E27 Lampe" }] }] });
  });
  await page.goto(local + "/settings?section=translation");
  await page.getByLabel("Translation protocol").selectOption("azure_v3");
  await expect(page.getByLabel("Upstream model ID")).toHaveCount(0);
  await page.getByLabel("Model display name").fill("Azure fixture");
  await page.getByLabel("Resource region").fill("eastasia");
  await page.getByLabel("API key (current session)").fill(fixtureKey);
  await page.getByRole("button", { name: "Save model" }).click();
  await expect(page.getByText("Session key entered")).toBeVisible();
  await page.getByRole("link", { name: "Close settings" }).click();
  await selectTarget(page, "German");
  await page.getByRole("textbox", { name: "Source text" }).fill("E27 light");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue("E27 Lampe");
  expect(calls).toEqual(["https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=de"]);
});

const localMT = [
  { protocol: "google_v2", origin: "https://translation.googleapis.com", path: "/language/translate/v2",
    header: "x-goog-api-key", credentials: fixtureKey,
    body: { q: ["E27 light"], target: "de", format: "text" },
    reply: { data: { translations: [{ translatedText: "E27 Lampe" }] } } },
  ...["free", "pro"].map(plan => ({
    protocol: "deepl_" + plan, origin: plan === "free" ? "https://api-free.deepl.com" : "https://api.deepl.com",
    path: "/v2/translate", header: "authorization", credentials: "DeepL-Auth-Key " + fixtureKey,
    body: { text: ["E27 light"], target_lang: "DE" }, reply: { translations: [{ text: "E27 Lampe" }] },
  })),
];
const cors = { "Access-Control-Allow-Origin": local, "Access-Control-Allow-Headers": "authorization,content-type,x-goog-api-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS" };

async function setupInterceptedTranslation(page: Page, protocol: string, endpoint = "https://gateway.invalid/v1/chat/completions") {
  await page.goto(local + "/settings?section=translation");
  await page.getByLabel("Translation protocol").selectOption(protocol);
  await page.getByLabel("Model display name").fill("Intercepted fixture");
  if (!protocol) {
    await page.getByLabel("Chat Completions URL").fill(endpoint);
    await page.getByLabel("Upstream model ID").fill("demo");
  }
  await page.getByLabel("API key (current session)").fill(fixtureKey);
  await page.getByRole("button", { name: "Save model" }).click();
  await expect(page.getByText("Session key entered")).toBeVisible();
  await page.getByRole("link", { name: "Close settings" }).click();
  await selectTarget(page, "German");
  // Wait for the language picker to commit and restore focus before editing in WebKit.
  await expect(page.getByRole("button", { name: "Target language: German", exact: true })).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Search languages" })).toBeHidden();
  const source = page.getByRole("textbox", { name: "Source text" });
  await source.click();
  await source.fill("E27 light");
  await expect(source).toHaveValue("E27 light");
}

for (const mt of localMT) {
  test("intercept " + mt.protocol + " text only, credentials scoped to selected host", async ({ page }) => {
    const calls: string[] = [];
    await page.route("https://**/*", async route => {
      const request = route.request();
      const url = request.url();
      if (url !== mt.origin + mt.path) {
        calls.push("unexpected host");
        return route.abort();
      }
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      calls.push(url);
      const headers = await request.allHeaders();
      expect(request.method()).toBe("POST");
      expect(request.postDataJSON()).toEqual(mt.body);
      expect(headers[mt.header]).toBe(mt.credentials);
      expect(Object.keys(headers).filter(name => headers[name].includes(fixtureKey))).toEqual([mt.header]);
      expect(headers.cookie).toBeUndefined();
      expect(headers.referer).toBeUndefined();
      await route.fulfill({ headers: cors, json: mt.reply });
    });
    await setupInterceptedTranslation(page, mt.protocol);
    expect(calls).toEqual([]);
    await page.getByRole("button", { name: "Translate", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue("E27 Lampe");
    expect(calls).toEqual([mt.origin + mt.path]);
    await page.reload();
    await page.getByRole("textbox", { name: "Source text" }).fill("E27 light again");
    await page.getByRole("button", { name: "Translate", exact: true }).click();
    await expect(page.getByText(/needs an API key for this session/i).first()).toBeVisible();
    expect(calls).toHaveLength(1);
  });
}

for (const outcome of ["json", "sse", "abort", "redirect", "401", "403", "429", "503", "incomplete"]) {
  test("intercept gateway " + outcome + " with no duplicate requests or key forwarding", async ({ page }) => {
    const calls: string[] = [];
    // WebKit cannot synthesize 307 via route.fulfill. Exercise real Fetch redirect handling.
    const endpoint = outcome === "redirect" ? providerOrigin + "/redirect/v1/chat/completions"
      : "https://gateway.invalid/v1/chat/completions";
    page.on("request", request => {
      if (request.url() === localDemoOrigin + "/blocked") calls.push("redirect followed");
    });
    await page.route(url => url.protocol === "https:" || url.href === endpoint, async route => {
      const request = route.request();
      if (request.url() !== endpoint) {
        calls.push("unexpected host");
        return route.abort();
      }
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      calls.push(request.url());
      expect(request.method()).toBe("POST");
      expect(request.postDataJSON()).toMatchObject({ stream: true, model: "demo" });
      expect(request.postData()).not.toContain(fixtureKey);
      expect((await request.allHeaders()).authorization).toBe("Bearer " + fixtureKey);
      if (outcome === "abort") return route.abort("failed");
      if (outcome === "redirect") return route.continue();
      if (outcome === "json") return route.fulfill({ headers: cors,
        json: { choices: [{ message: { content: "E27 Lampe" }, finish_reason: "stop" }] } });
      if (outcome === "sse" || outcome === "incomplete") {
        const data = "data: " + JSON.stringify({ choices: [{ delta: { content: "E27 Lampe" } }] }) + "\n\n";
        return route.fulfill({ headers: cors, contentType: "text/event-stream",
          body: data + (outcome === "sse" ? "data: [DONE]\n\n" : "") });
      }
      return route.fulfill({ status: Number(outcome), headers: { ...cors, "Retry-After": "1" },
        json: { error: { message: "must-not-render-" + fixtureKey } } });
    });
    await setupInterceptedTranslation(page, "", endpoint);
    expect(calls).toEqual([]);
    await page.getByRole("button", { name: "Translate", exact: true }).click();
    if (["json", "sse"].includes(outcome)) {
      await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue("E27 Lampe");
    } else {
      const error = ["401", "403"].includes(outcome) ? /rejected authentication/i
        : ["429", "503"].includes(outcome) ? /model service rejected/i
        : outcome === "incomplete" ? /connection closed unexpectedly/i : /could not connect to the provider/i;
      await expect(page.getByText(error).first()).toBeVisible();
    }
    await expect(page.locator("body")).not.toContainText(fixtureKey);
    expect(calls).toEqual([endpoint]);
  });
}

test("vocabulary pages, last deletion and rapid searches keep the correct results", async ({ page }) => {
  const vocabulary = Array.from({ length: 31 }, (_, i) => ({
    word: "sample-" + i, definition: "entry-" + i, source_lang: "en", meaning_lang: "zh-CN",
    examples: "", context: "", phonetic: "", created_at: i + 1, updated_at: i + 1, review_count: 0,
  }));
  await importBundle(page, local, personalBundle({ history: [], vocabulary, glossary: [] }), 31);
  await page.goto(local + "/vocabulary");
  const next = page.getByRole("button", { name: "Next", exact: true });
  const rows = page.locator("article.admin-record");
  await expect(rows).toHaveCount(30);
  await next.click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("sample-0");
  page.once("dialog", dialog => void dialog.accept());
  await rows.getByRole("button", { name: "Delete" }).click();
  await expect(rows).toHaveCount(30);
  await expect(next).toBeDisabled();
  const search = page.getByRole("searchbox", { name: "Search vocabulary" });
  await search.fill("sample-1");
  await search.fill("ENTRY-30");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("sample-30");
  await search.clear();
  await expect(rows).toHaveCount(30);
  await page.getByRole("button", { name: "Random review" }).click();
  await expect(page.getByRole("button", { name: "Reveal definition" })).toBeVisible();
});

test("personal preference writes propagate between tabs", async ({ page }) => {
  const other = await page.context().newPage();
  const auto = (tab: Page) => tab.getByRole("checkbox", { name: "Auto-translate after typing" });
  for (const tab of [page, other]) {
    await tab.goto(local + "/settings?section=translation");
    await expect(auto(tab)).toBeVisible();
  }
  const before = await auto(page).isChecked();
  await auto(page).click();
  await expect(auto(other)).toBeChecked({ checked: !before });
  await auto(other).click();
  await expect(auto(page)).toBeChecked({ checked: before });
  await other.close();
});
