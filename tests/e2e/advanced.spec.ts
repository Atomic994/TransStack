import { readFile } from "node:fs/promises";
import { ZipReader, BlobReader, TextWriter, BlobWriter, TextReader, ZipWriter } from "@zip.js/zip.js";
import { expect, test } from "@playwright/test";
import { mockText, password } from "../fixtures.ts";
import { browserAdminSession } from "../unsplash-fixture.ts";

test.beforeEach(async ({ page, playwright, baseURL }, info) => {
  if (!baseURL) throw new Error("Missing browser test origin");
  const admin = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL, Cookie: `translator=${browserAdminSession}` } });
  try {
    const [invite] = await (await admin.post("/api/admin/invites", { data: {} })).json();
    const username = `p2-${info.project.name}-${info.repeatEachIndex}-${crypto.randomUUID().slice(0, 8)}`;
    // The fixture server uses User-Agent as the client IP. Isolate registrations by suite and browser.
    const headers = { Origin: baseURL, "User-Agent": "TransStack-E2E/advanced/" + info.project.name };
    expect((await page.request.post("/api/auth/register", { headers, data: {
      username, password, confirmPassword: password, inviteCode: invite.code,
    } })).ok()).toBeTruthy();
  } finally { await admin.dispose(); }
});

async function docx(macro = false) {
  const zip = new ZipWriter(new BlobWriter());
  await zip.add("[Content_Types].xml", new TextReader(
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  ));
  await zip.add("word/document.xml", new TextReader(
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    '<w:p><w:r><w:t>First paragraph</w:t></w:r></w:p><w:p><w:r><w:t>Second paragraph</w:t></w:r></w:p></w:body></w:document>',
  ));
  if (macro) await zip.add("word/vbaProject.bin", new TextReader("blocked fixture"));
  return Buffer.from(await (await zip.close()).arrayBuffer());
}

function pdf() {
  const stream = "BT /F1 24 Tf 60 200 Td (PDF TEXT SAMPLE) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let file = "%PDF-1.4\n";
  const entries = objects.map((value, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${value}\nendobj\n`;
    return String(offset).padStart(10, "0") + " 00000 n \n";
  });
  const offset = file.length;
  return Buffer.from(file + `xref\n0 6\n0000000000 65535 f \n${entries.join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`);
}

test("extracts DOCX and PDF, rejects macros and translates editable Markdown sections in order", async ({ page }) => {
  await page.goto("/document");
  await expect(page.getByRole("button", { name: "Choose file", exact: true })).toBeVisible();
  await expect(page.getByText("No file selected", { exact: true })).toBeVisible();
  await expect(page.locator('input[type="file"]:not([hidden])')).toHaveCount(0);
  const file = page.getByLabel("Choose file");
  const source = page.getByRole("textbox", { name: "Editable source" });
  const output = page.getByRole("textbox", { name: "Translation", exact: true });
  const sent: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/translate") sent.push(request.postDataJSON().text);
  });
  await file.setInputFiles({ name: "sample.docx", mimeType: "application/zip", buffer: await docx() });
  await expect(source).toHaveValue("First paragraph\n\nSecond paragraph");
  await expect(page.getByText("sample.docx", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Replace file", exact: true })).toBeVisible();
  await file.setInputFiles({ name: "macro.docx", mimeType: "application/zip", buffer: await docx(true) });
  await expect(page.getByRole("status").filter({ hasText: "restricted content" })).toBeVisible();
  await file.setInputFiles({ name: "sample.pdf", mimeType: "application/pdf", buffer: pdf() });
  await expect(source).toHaveValue("PDF TEXT SAMPLE");
  await file.setInputFiles({ name: "sample.md", mimeType: "text/markdown", buffer: Buffer.from("# One\n\nTwo") });
  await expect(source).toHaveValue("# One\n\nTwo");
  expect(sent).toEqual([]);
  await source.fill("# Edited one\n\nEdited two");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(output).toHaveValue(mockText + "\n\n" + mockText);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Preview UTF-8" }).click();
  await expect(page.getByRole("dialog")).toContainText(mockText);
  await page.getByRole("button", { name: "Confirm download" }).click();
  const exported = await download;
  expect(exported.suggestedFilename()).toBe("sample-translated.md");
  expect(await readFile(await exported.path(), "utf8")).toBe(mockText + "\n\n" + mockText);
  expect(sent).toEqual(["# Edited one", "Edited two"]);

  await source.fill("Fast part\n\nSlow fixture");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(page.getByText("1 / 2 sections")).toBeVisible();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Resume from this section" })).toBeVisible();
  await page.getByRole("button", { name: "Resume translation" }).click();
  await expect(page.getByRole("button", { name: "Preview UTF-8" })).toBeVisible();
  await expect(output).toHaveValue(mockText + "\n\n" + mockText);
  expect(sent.slice(2)).toEqual(["Fast part", "Slow fixture", "Slow fixture"]);
});

test("exports themed Word paragraphs and a translated PDF", async ({ page }) => {
  await page.goto("/document");
  const file = page.locator('input[type=file]');
  await file.setInputFiles({ name: "sample.docx", mimeType: "application/zip", buffer: await docx() });
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await page.getByLabel("Download content").selectOption("both");
  await page.evaluate(() => document.documentElement.style.setProperty("--primary", "#0842a0"));
  const word = page.waitForEvent("download");
  await page.getByRole("button", { name: "Preview DOCX" }).click();
  await expect(page.getByRole("dialog")).toContainText(mockText);
  await page.getByRole("button", { name: "Confirm download" }).click();
  const zip = new ZipReader(new BlobReader(new Blob([new Uint8Array(await readFile(await (await word).path()))])));
  const entry = (await zip.getEntries()).find(e => e.filename === "word/document.xml");
  if (!entry || entry.directory) throw Error("Missing document");
  const xml = await entry.getData(new TextWriter());
  expect(xml).toContain("First paragraph");
  expect(xml).toContain("0842A0");
  expect(xml.split(mockText)).toHaveLength(3);
  await zip.close();
  await file.setInputFiles({ name: "sample.pdf", mimeType: "application/pdf", buffer: pdf() });
  await expect(page.getByRole("textbox", { name: "Editable source" })).toHaveValue("PDF TEXT SAMPLE");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await page.getByLabel("Download content").selectOption("both");
  const result = page.waitForEvent("download");
  await page.getByRole("button", { name: "Preview PDF" }).click();
  await expect(page.getByRole("dialog").locator("canvas")).toBeVisible();
  await page.getByRole("button", { name: "Confirm download" }).click();
  const buffer = await readFile(await (await result).path());
  const { PDFDocument } = await import("pdf-lib");
  expect((await PDFDocument.load(buffer)).getPageCount()).toBe(1);
  await file.setInputFiles({ name: "roundtrip.pdf", mimeType: "application/pdf", buffer });
  await expect(page.getByRole("textbox", { name: "Editable source" })).toHaveValue(/PDF TEXT SAMPLE\s+你好，世界/);
  await file.setInputFiles({ name: "color.txt", mimeType: "text/plain", buffer: Buffer.from("Hello {test}") });
  await expect(page.getByRole("textbox", { name: "Editable source" })).toHaveValue("Hello {test}");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await page.getByLabel("Download content").selectOption("both");
  const downloads: string[] = [];
  page.on("download", item => downloads.push(item.suggestedFilename()));
  await page.getByRole("button", { name: "Preview TXT" }).click();
  await expect(page.getByRole("dialog").locator("pre")).toContainText("Hello {test}");
  await page.getByRole("dialog").getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(downloads).toEqual([]);
  const rich = page.waitForEvent("download");
  await page.getByRole("button", { name: "Preview colored text (RTF)" }).click();
  await expect(page.getByRole("dialog")).toContainText(mockText);
  await page.getByRole("button", { name: "Confirm download" }).click();
  const rtf = await readFile(await (await rich).path(), "ascii");
  expect(rtf).toContain("\\red8\\green66\\blue160");
  expect(rtf).toContain("Hello \\{test\\}");
  expect(rtf).toContain("\\u20320?\\u22909?");
});

test("previews multiple PDF pages before download", async ({ page }) => {
  const { PDFDocument } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  for (const label of ["First page sample", "Second page sample"]) doc.addPage().drawText(label);
  await page.goto("/document");
  await page.getByLabel("Choose file").setInputFiles({
    name: "pages.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()),
  });
  await expect(page.getByText("2 pages classified locally", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await page.getByRole("button", { name: "Preview PDF", exact: true }).click();
  const preview = page.getByRole("dialog");
  await expect(preview).toContainText("1 / 2");
  const confirm = preview.getByRole("button", { name: "Confirm download" });
  await expect(confirm).toBeEnabled();
  const downloads: string[] = [];
  page.on("download", item => downloads.push(item.suggestedFilename()));
  // Fail the second page twice, then recover in the same dialog.
  await page.evaluate(() => {
    const original = window.createImageBitmap;
    let remaining = 2;
    window.createImageBitmap = () => {
      if (--remaining === 0) window.createImageBitmap = original;
      throw new Error("Simulated decode failure");
    };
  });
  await preview.getByRole("button", { name: "Next" }).click();
  await expect(preview.getByRole("alert")).toContainText("Preview failed");
  await expect(confirm).toBeDisabled();
  await confirm.evaluate(button => (button as HTMLButtonElement).click());
  await confirm.press("Enter");
  await expect(preview.getByRole("alert")).toBeVisible();
  const retry = preview.getByRole("button", { name: "Regenerate preview" });
  await retry.click();
  await expect(preview.getByRole("alert")).toBeVisible();
  await expect(confirm).toBeDisabled();
  await retry.click();
  await expect(confirm).toBeEnabled();
  await expect(preview).toContainText("2 / 2");
  await expect(preview.locator("canvas")).toBeVisible();
  await expect(retry).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Preview PDF", exact: true }).click();
  await expect(confirm).toBeEnabled();
  expect(downloads).toEqual([]);
  await preview.getByRole("button", { name: "Next" }).click();
  await expect(preview).toContainText("2 / 2");
  await expect(preview.locator("canvas")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
});

test("runs same-origin image OCR before sending any text", async ({ page, baseURL }) => {
  test.setTimeout(75_000);
  await page.setViewportSize({ width: 360, height: 820 });
  const outside: string[] = [];
  const posts: string[] = [];
  page.on("request", request => {
    if (request.url().startsWith("http") && new URL(request.url()).origin !== baseURL) outside.push(request.url());
    if (request.method() === "POST") posts.push(request.url());
  });
  await page.goto("/image");
  await expect(page.getByRole("heading", { name: "Image translation", exact: true })).toBeVisible();
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 140;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 800, 140);
    ctx.fillStyle = "#000";
    ctx.font = "56px Arial";
    ctx.fillText("LOCAL OCR SAMPLE", 30, 90);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.locator('input[type=file]:not([capture])').setInputFiles({ name: "ocr.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await page.getByRole("button", { name: "Recognize text" }).click();
  await expect(page.getByRole("textbox", { name: "Editable source" })).toHaveValue(/LOCAL OCR SAMPLE/i, { timeout: 50_000 });
  expect(posts).toEqual([]);
  expect(outside).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue(/^你好，世界\s*$/);
  for (const mode of ["translation", "both"]) {
    await page.getByLabel("Download content").selectOption(mode);
    const result = page.waitForEvent("download");
    await page.getByRole("button", { name: "Preview PNG" }).click();
    await expect(page.getByRole("dialog").locator("canvas")).toBeVisible();
    await page.getByRole("button", { name: "Confirm download" }).click();
    const bytes = await readFile(await (await result).path());
    expect(bytes.readUInt32BE(16)).toBe(800);
    expect(bytes.readUInt32BE(20)).toBeGreaterThanOrEqual(mode === "both" ? 141 : 140);
  }
});

for (const failSecond of [false, true]) test(failSecond
  ? "partial image OCR cannot be downloaded as a completed translation"
  : "starts translation during image OCR and expands both editors", async ({ page, baseURL }) => {
  expect((await page.request.patch("/api/me/preferences", {
    headers: { Origin: baseURL! }, data: { autoTranslate: true },
  })).ok()).toBeTruthy();
  await page.route("**/api/ocr/capabilities", route => route.fulfill({ json: {
    active: { id: "google", strategy: "api_only", available: true, remaining: 10 },
    ai: { models: [] },
  } }));
  const paragraphs = Array.from({ length: 4 }, (_, i) => "Paragraph " + i + " long sentence".repeat(16));
  const sent: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/translate") sent.push(request.postDataJSON().text);
  });
  let calls = 0;
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/ocr/recognize", async route => {
    const start = calls++ * 2;
    if (start) await gate;
    if (start && failSecond) return route.fulfill({ status: 502, json: { code: "network_error" } });
    await route.fulfill({ json: {
      results: [{ pageNumber: 1, paragraphs: paragraphs.slice(start, start + 2).map(text => ({ text })) }], errors: [],
    } });
  });
  await page.goto("/image");
  await expect(page.getByRole("heading", { name: "Image translation", exact: true })).toBeVisible();
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 800;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 800, 800);
    ctx.fillStyle = "black";
    ctx.font = "30px Arial";
    for (const y of [100, 150, 600, 650]) ctx.fillText("Some sample text", 40, y);
    return canvas.toDataURL().split(",")[1];
  });
  await page.locator("input[type=file]:not([capture])").setInputFiles({
    name: "long.png", mimeType: "image/png", buffer: Buffer.from(png, "base64"),
  });
  const source = page.getByRole("textbox", { name: "Editable source" });
  const output = page.getByRole("textbox", { name: "Translation", exact: true });
  await page.getByRole("button", { name: "Recognize text" }).click();
  try {
    await expect(output).toHaveValue(new RegExp(mockText));
    expect(calls).toBe(2);
    if (failSecond) await expect(output).toHaveValue([mockText, mockText].join("\n\n"));
  } finally { release(); }
  if (failSecond) {
    await expect(page.getByText(/Only part of the image was recognized/)).toBeVisible();
    await expect(source).toHaveValue(paragraphs.slice(0, 2).join("\n\n"));
    await expect(page.getByLabel("Download content")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Resume translation" })).toBeDisabled();
    return;
  }
  await expect(source).toHaveValue(paragraphs.join("\n\n"));
  await expect(output).toHaveValue(paragraphs.map(() => mockText).join("\n\n"));
  expect(sent).toEqual(paragraphs);
  for (const field of [source, output]) {
    expect(await field.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  }
  await source.press("Control+End");
  await source.pressSequentially("!");
  await expect.poll(() => sent).toEqual([...paragraphs, paragraphs[3] + "!"]);
});

test("uses the configured site-wide OCR API for image recognition before local OCR", async ({ page }) => {
  test.setTimeout(75_000);
  const ocrRequests: { images: { pageNumber: number; dataUrl: string }[] }[] = [];
  const localAssets: string[] = [];
  let aiCalls = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname.startsWith("/assets/ocr-v7/")) localAssets.push(request.url());
  });
  await page.route("**/api/ocr/capabilities", route => route.fulfill({ json: {
    active: {
      id: "google", provider: "Google Cloud Vision", enabled: true, active: true, strategy: "api_only",
      available: true, reason: null, batchPages: 1, dailyLimit: 20, used: 0, remaining: 20,
    },
    providers: [],
    strategy: "api_only",
    ai: { available: false, reason: "vision_model_unavailable", batchPages: 2, dailyLimit: 100, used: 0, remaining: 100, models: [] },
  } }));
  await page.route("**/api/ocr/recognize", async route => {
    ocrRequests.push(route.request().postDataJSON());
    await route.fulfill({ json: {
      status: "done", providerId: "google", provider: "Google Cloud Vision",
      results: [{ pageNumber: 1, paragraphs: [{
        text: "UNIFIED OCR SAMPLE 2026", uncertain: false, confidence: 0.99, bbox: null,
      }] }],
      errors: [],
    } });
  });
  await page.route("**/api/ocr/ai", route => {
    aiCalls++;
    return route.abort();
  });
  await page.goto("/image");
  await expect(page.getByRole("heading", { name: "Image translation", exact: true })).toBeVisible();
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 800;
    canvas.height = 140;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 800, 140);
    ctx.fillStyle = "#000";
    ctx.font = "56px Arial";
    ctx.fillText("UNIFIED OCR SAMPLE 2026", 30, 90);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.locator("input[type=file]:not([capture])").setInputFiles({
    name: "unified-ocr.png", mimeType: "image/png", buffer: Buffer.from(png, "base64"),
  });
  await page.getByRole("button", { name: "Recognize text" }).click();
  await expect(page.getByRole("textbox", { name: "Editable source" })).toHaveValue("UNIFIED OCR SAMPLE 2026");
  expect(ocrRequests).toHaveLength(1);
  expect(ocrRequests[0].images).toHaveLength(1);
  expect(ocrRequests[0].images[0].pageNumber).toBe(1);
  expect(ocrRequests[0].images[0].dataUrl).toMatch(/^data:image\/jpeg;base64,/);
  expect(aiCalls).toBe(0);
  expect(localAssets).toEqual([]);
});

test("compares public models, generates a vocabulary story on demand and renders LaTeX", async ({ page, baseURL }, info) => {
  if (!baseURL) throw new Error("Missing browser test origin");
  await page.goto("/compare");
  await page.getByRole("checkbox", { name: "Fixture Translator", exact: true }).check();
  await page.getByRole("checkbox", { name: "Fixture Translator B", exact: true }).check();
  await page.getByRole("textbox", { name: "Source text" }).fill("Compare the same source.");
  await page.getByRole("button", { name: "Compare translations" }).click();
  await expect(page.getByRole("textbox", { name: "Fixture Translator translation", exact: true })).toHaveValue(mockText);
  await expect(page.getByRole("textbox", { name: "Fixture Translator B translation", exact: true })).toHaveValue("您好，世界！");
  for (const name of ["Fixture Translator translation", "Fixture Translator B translation"]) {
    const output = page.getByRole("textbox", { name, exact: true });
    const expected = await output.inputValue();
    await page.locator("article").filter({ has: output }).getByRole("button", { name: "Preview TXT" }).click();
    await expect(page.getByRole("dialog").locator("pre")).toHaveText(expected);
    await page.keyboard.press("Escape");
  }
  expect(await (await page.request.get("/api/history")).json()).toEqual([]);
  if (info.project.name === "chromium") {
    await page.screenshot({ path: info.outputPath("model-comparison.png"), fullPage: true });
  }
  const { defaultId } = await (await page.request.get("/api/models")).json();
  const release = Promise.withResolvers<void>();
  await page.route("**/api/translate", async route => {
    if (route.request().postDataJSON().modelId !== defaultId) return route.fallback();
    await release.promise;
    await route.abort().catch(() => {});
  });
  try {
    await page.getByRole("textbox", { name: "Source text" }).fill("Compare cancellation.");
    await page.getByRole("button", { name: "Compare translations" }).click();
    const alternate = page.getByRole("textbox", { name: "Fixture Translator B translation", exact: true });
    await expect(alternate).toHaveValue("您好，世界！");
    const first = page.locator("article").filter({ has: page.getByRole("heading", { name: "Fixture Translator", exact: true }) });
    await first.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(first.getByRole("status")).toContainText("Stopped");
    await expect(alternate).toHaveValue("您好，世界！");
  } finally {
    release.resolve();
    await page.unrouteAll({ behavior: "wait" });
  }
  const retries: string[] = [];
  await page.route("**/api/translate", route => {
    retries.push(route.request().postDataJSON().modelId);
    return route.fallback();
  });
  try {
    await page.getByRole("button", { name: "Retry this model", exact: true }).click();
    await expect(page.getByRole("textbox", { name: "Fixture Translator translation", exact: true })).toHaveValue(mockText);
    await expect(page.getByRole("textbox", { name: "Fixture Translator B translation", exact: true })).toHaveValue("您好，世界！");
    expect(retries).toEqual([defaultId]);
  } finally {
    await page.unroute("**/api/translate");
  }

  expect((await page.request.post("/api/vocabulary", { headers: { Origin: baseURL }, data: {
    word: "notebook", sourceLanguage: "en", meaningLanguage: "en", definition: "A book for writing.",
  } })).ok()).toBeTruthy();
  await page.goto("/vocabulary");
  await page.getByRole("checkbox", { name: "Use in story" }).check();
  await expect(page.getByRole("heading", { name: "Sample practice story" })).toHaveCount(0);
  await page.getByRole("button", { name: "Generate story" }).click();
  await expect(page.getByRole("heading", { name: "Sample practice story" })).toBeVisible();
  await expect(page.getByText("AI-generated", { exact: true })).toBeVisible();

  await page.goto("/");
  await page.getByRole("textbox", { name: "Source text" }).fill("LaTeX rendering fixture");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await page.getByRole("button", { name: "Markdown", exact: true }).click();
  await expect(page.locator(".safe-markdown .katex")).toHaveCount(1);
});

test("comparison frees a slot when a selected model disappears on refresh", async ({ page }) => {
  const catalog = await (await page.request.get("/api/models")).json();
  const [first, second] = catalog.models;
  let refresh = false;
  await page.route("**/api/models", route => route.fulfill({ json: {
    ...catalog, quota: { ...catalog.quota, concurrency: 2 },
    models: refresh ? [first, { ...second, id: "replacement", displayName: "Replacement" }] : [first, second],
  } }));
  await page.goto("/compare");
  for (const model of [first, second]) {
    await page.getByRole("checkbox", { name: model.displayName, exact: true }).check();
  }
  await page.getByRole("textbox", { name: "Source text" }).fill("Test");
  refresh = true;
  await page.getByRole("button", { name: "Compare translations" }).click();
  await page.getByRole("checkbox", { name: "Replacement" }).check();
  await expect(page.getByRole("button", { name: "Compare translations" })).toBeEnabled();
});

test("a changed document input limit invalidates partial progress before retry", async ({ page }) => {
  const catalog = await (await page.request.get("/api/models")).json();
  const sent: string[] = [];
  await page.route("**/api/models", route => route.fulfill({ json: {
    ...catalog, site: { ...catalog.site, autoTranslate: false, maxInput: sent.length > 2 ? 2 : sent.length ? 3 : 5 },
  } }));
  await page.route("**/api/translate", route => {
    const { requestId, text } = route.request().postDataJSON();
    sent.push(text);
    if (sent.length === 2) return route.fulfill({ status: 502, json: { code: "network_error" } });
    return route.fulfill({ contentType: "text/event-stream", body: "event: done\ndata: " +
      JSON.stringify({ requestId, translation: text.toUpperCase() }) + "\n\n" });
  });
  await page.goto("/document");
  await page.getByRole("textbox", { name: "Editable source" }).fill("abcdefghij");
  const start = page.getByRole("button", { name: "Translate", exact: true });
  const refresh = page.waitForResponse("**/api/models");
  await start.click();
  await refresh;
  await expect(start).toBeEnabled();
  const completed = page.waitForResponse("**/api/models");
  await start.click();
  await completed;
  await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue("ABCDEFGHIJ");
  await expect(page.getByLabel("Download content")).toBeVisible();
  expect(sent).toEqual(["abcde", "fghij", "abc", "def", "ghi", "j"]);
});

test("parallel sections pause on quota errors and resume only missing indices", async ({ page }) => {
  const catalog = await (await page.request.get("/api/models")).json();
  const sent: string[] = [];
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/models", route => route.fulfill({ json: {
    ...catalog, site: { ...catalog.site, autoTranslate: false },
    quota: { ...catalog.quota, concurrency: 2, requests: sent.length ? 2 : 3, chars: sent.length ? 2 : 3 },
  } }));
  await page.route("**/api/translate", async route => {
    const { requestId, text } = route.request().postDataJSON();
    sent.push(text);
    if (sent.length === 1) return route.fulfill({ status: 429, json: { error: { code: "quota_exceeded" } } });
    if (text === "b") await gate;
    return route.fulfill({ contentType: "text/event-stream", body: "event: done\ndata: " +
      JSON.stringify({ requestId, translation: text.toUpperCase() }) + "\n\n" });
  });
  await page.goto("/document");
  await page.getByRole("textbox", { name: "Editable source" }).fill("a\n\nb\n\nc");
  const failed = page.waitForResponse(r => r.status() === 429);
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  try {
    await failed;
    await expect.poll(() => sent).toEqual(["a", "b"]);
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  } finally { release(); }
  const resume = page.getByRole("button", { name: "Resume translation" });
  await expect(resume).toBeEnabled();
  expect(sent).toEqual(["a", "b"]);
  await resume.click();
  await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue("A\n\nB\n\nC");
  expect(sent).toEqual(["a", "b", "a", "c"]);
});

test("document stop aborts both active requests, and a one-slot model runs serially", async ({ page }) => {
  const catalog = await (await page.request.get("/api/models")).json();
  let concurrency = 2;
  await page.route("**/api/models", route => route.fulfill({ json: {
    ...catalog, site: { ...catalog.site, autoTranslate: false }, quota: { ...catalog.quota, concurrency },
  } }));
  await page.addInitScript(() => {
    const original = window.fetch;
    let active = 0, peak = 0, stopped = 0;
    window.fetch = async (input, init) => {
      if (input !== "/api/translate") return original(input, init);
      const data = document.documentElement.dataset;
      peak = Math.max(peak, ++active);
      data.peak = String(peak);
      if (!stopped) return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => {
          data.stopped = String(++stopped);
          active--;
          peak = 0;
          reject(init.signal?.reason);
        }, { once: true });
      });
      const { requestId, text } = JSON.parse(String(init?.body));
      await new Promise(resolve => setTimeout(resolve, 50));
      active--;
      return new Response("event: done\ndata: " + JSON.stringify({ requestId, translation: text }) + "\n\n",
        { headers: { "Content-Type": "text/event-stream" } });
    };
  });
  await page.goto("/document");
  const text = "one\n\ntwo\n\nthree";
  await page.getByRole("textbox", { name: "Editable source" }).fill(text);
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-peak", "2");
  concurrency = 1;
  const refreshed = page.waitForResponse("**/api/models");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await (await refreshed).finished();
  await expect(page.locator("html")).toHaveAttribute("data-stopped", "2");
  await page.getByRole("button", { name: "Resume translation" }).click();
  await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue(text);
  await expect(page.locator("html")).toHaveAttribute("data-peak", "1");
});
