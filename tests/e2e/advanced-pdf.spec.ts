import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { mockText, password } from "../fixtures.ts";
import { browserAdminSession } from "../unsplash-fixture.ts";

test.beforeEach(async ({ page, playwright, baseURL }, info) => {
  if (!baseURL) throw new Error("Missing browser test origin");
  const admin = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL, Cookie: `translator=${browserAdminSession}` } });
  try {
    const [invite] = await (await admin.post("/api/admin/invites", { data: {} })).json();
    const username = `pdf-${info.project.name}-${crypto.randomUUID().slice(0, 8)}`;
    // The fixture server uses User-Agent as the client IP. Isolate registrations by suite and browser.
    const headers = { Origin: baseURL, "User-Agent": "TransStack-E2E/advanced-pdf/" + info.project.name };
    expect((await page.request.post("/api/auth/register", { headers, data: {
      username, password, confirmPassword: password, inviteCode: invite.code,
    } })).ok()).toBeTruthy();
  } finally {
    await admin.dispose();
  }
});

async function scannedJpeg(page: Page) {
  const encoded = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 360;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#111";
    context.font = "bold 70px Arial";
    context.fillText("LOCAL PDF SAMPLE", 55, 125);
    context.font = "52px Arial";
    context.fillText("Order 230 V", 55, 260);
    return canvas.toDataURL("image/jpeg", 0.94).split(",")[1];
  });
  return Buffer.from(encoded, "base64");
}

async function scannedLanguageJpeg(page: Page, heading: string, detail: string) {
  const encoded = await page.evaluate(([title, line]) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 360;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#111";
    context.font = "bold 76px Arial";
    context.fillText(title, 45, 125);
    context.font = "58px Arial";
    context.fillText(line, 45, 265);
    return canvas.toDataURL("image/jpeg", 0.96).split(",")[1];
  }, [heading, detail]);
  return Buffer.from(encoded, "base64");
}

function mixedPdf(jpeg: Buffer | Buffer[], scansOnly = false) {
  const images = Array.isArray(jpeg) ? jpeg : [jpeg];
  let imageIndex = 0;
  const pageNumber = "BT /F1 24 Tf 40 90 Td (FIRST TEXT LAYER) Tj ET";
  const manyLines = Array.from({ length: 10 }, (_, index) =>
    `BT /F1 22 Tf 40 ${800 - index * 70} Td (TEXT PAGE PARAGRAPH ${index + 1} 230 V) Tj ET`).join("\n");
  const descriptors: { width: number; height: number; content: string; image?: boolean; rotate?: number }[] = [
    { width: 500, height: 200, content: pageNumber },
    { width: 600, height: 180, content: "q 600 0 0 180 0 0 cm /Im0 Do Q", image: true },
    { width: 600, height: 900, content: manyLines },
    { width: 600, height: 180, content: "q 600 0 0 180 0 0 cm /Im0 Do Q", image: true },
    { width: 300, height: 400, content: "" },
  ];
  const objects: Buffer[] = [Buffer.alloc(0), Buffer.alloc(0), Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")];
  const pageIds: number[] = [];
  for (const item of descriptors.filter(item => !scansOnly || item.image)) {
    const pageId = objects.length + 1, contentId = pageId + 1, imageId = item.image ? contentId + 1 : undefined;
    pageIds.push(pageId);
    const imageResource = imageId ? ` /XObject << /Im0 ${imageId} 0 R >>` : "";
    objects.push(Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${item.width} ${item.height}] /Rotate ${item.rotate ?? 0} ` +
      `/Resources << /Font << /F1 3 0 R >>${imageResource} >> /Contents ${contentId} 0 R >>`));
    objects.push(Buffer.from(`<< /Length ${Buffer.byteLength(item.content)} >>\nstream\n${item.content}\nendstream`));
    if (imageId) {
      const image = images[imageIndex++] ?? images[0];
      const header = Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1200 /Height 360 /ColorSpace /DeviceRGB ` +
        `/BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`);
      objects.push(Buffer.concat([header, image, Buffer.from("\nendstream")]));
    }
  }
  objects[0] = Buffer.from("<< /Type /Catalog /Pages 2 0 R >>");
  objects[1] = Buffer.from(`<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "binary")];
  const offsets: number[] = [0];
  let length = chunks[0].length;
  objects.forEach((object, index) => {
    offsets.push(length);
    const pair = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), object, Buffer.from("\nendobj\n")]);
    chunks.push(pair);
    length += pair.length;
  });
  const xref = offsets.map((offset, index) => index === 0
    ? "0000000000 65535 f \n" : `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(chunks);
}

const providerLabels = {
  google: "Google Cloud Vision", baidu: "Baidu OCR", paddle: "PaddleOCR",
  tencent: "Tencent Cloud OCR", aliyun: "Alibaba Cloud OCR", textin: "TextIn", mathpix: "Mathpix",
  azure: "Azure AI Vision", ocrspace: "OCR.Space", mistral: "Mistral OCR", custom: "Self-hosted service",
} as const;
const providerIds = Object.keys(providerLabels) as (keyof typeof providerLabels)[];
const visionFixture = { id: "vision-fixture", displayName: "Fixture Vision", maxInput: 10000, maxOutput: 4096,
  capabilities: { streaming: true, systemInstruction: true, supportsUsage: false, vision: true, reasoningControl: false } };

async function unifiedCapabilities(page: Page, activeId: keyof typeof providerLabels, strategy: "api_only" | "fallback" | "collab") {
  const active = {
    id: activeId, provider: providerLabels[activeId], enabled: true, active: true, strategy,
    available: true, reason: null, batchPages: 2, dailyLimit: 20, used: 0, remaining: 19,
  };
  await page.route("**/api/ocr/capabilities", route => route.fulfill({ json: {
    active,
    strategy,
    providers: providerIds.map(id => id === activeId ? active : {
      id, provider: providerLabels[id], enabled: false, active: false, strategy: "fallback",
      available: false, reason: "ocr_disabled", batchPages: 2, dailyLimit: 20, used: 0, remaining: 20,
    }),
    ai: { available: true, reason: null, batchPages: 1, dailyLimit: 30, used: 0, remaining: 29, models: [visionFixture] },
  } }));
}

test("classifies text, scanned, mixed and blank pages, runs local OCR without upload, adopts text, translates and prints", async ({ page, baseURL }, info) => {
  test.setTimeout(110_000);
  await page.goto("/document");
  const jpeg = await scannedJpeg(page);
  const posts: { path: string; body: unknown }[] = [];
  const outside: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (!request.url().startsWith(baseURL!)) outside.push(request.url());
    if (request.method() === "POST" && ["/api/ocr/recognize", "/api/ocr/ai", "/api/translate"].includes(url.pathname)) {
      posts.push({ path: url.pathname, body: request.postDataJSON() });
    }
  });
  await page.getByLabel("Choose file").setInputFiles({ name: "mixed-scan.pdf", mimeType: "application/pdf", buffer: mixedPdf(jpeg) });
  await expect(page.getByText("5 pages classified locally", { exact: true })).toBeVisible();
  for (const name of ["Page 1: Text layer", "Page 2: Needs OCR", "Page 3: Text layer", "Page 4: Needs OCR", "Page 5: Blank (skipped)"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  }
  expect(posts).toEqual([]);
  expect(outside).toEqual([]);

  await page.getByRole("button", { name: "Page 2: Needs OCR", exact: true }).click();
  await page.getByRole("button", { name: "Current page", exact: true }).click();
  await expect(page.getByRole("button", { name: "Translate", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Recognize selected pages", exact: true }).click();
  const source = page.getByRole("textbox", { name: "Page 2 paragraph 1 source", exact: true });
  await expect(source).toHaveValue(/LOCAL PDF SAMPLE/i, { timeout: 55_000 });
  await expect(source).toHaveValue(/230\s*V/i);
  expect(posts).toEqual([]);
  expect(outside).toEqual([]);
  await expect(page.getByRole("button", { name: "Translate", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Proofread — adopt this page", exact: true }).click();
  await expect(page.getByText("Adopted and ready to translate", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Translate", exact: true }).click();
  const translated = page.getByRole("textbox", { name: "Translation", exact: true });
  await expect(translated).toHaveValue(/你好，世界/);
  await expect(page.getByRole("button", { name: "Resume translation", exact: true })).toBeVisible();
  await expect(translated).toHaveValue(/^你好，世界\s*$/);
  const translatePosts = posts.filter(item => item.path === "/api/translate");
  expect(translatePosts).toHaveLength(1);
  expect(JSON.stringify(translatePosts[0].body)).toContain("LOCAL PDF SAMPLE");
  expect(JSON.stringify(translatePosts[0].body)).not.toContain("data:image");
  const countAfterTranslation = posts.length;
  await page.getByRole("button", { name: "Original", exact: true }).click();
  await page.getByRole("button", { name: "Translation", exact: true }).click();
  await page.getByRole("button", { name: "Bilingual", exact: true }).click();
  expect(posts).toHaveLength(countAfterTranslation);

  await page.evaluate(() => { window.print = () => { document.body.dataset.printed = "yes"; }; });
  await page.getByRole("button", { name: "Bilingual print preview" }).click();
  await expect(page.getByRole("dialog").locator(".pdf-print-document")).toBeVisible();
  await expect(page.locator("body")).not.toHaveAttribute("data-printed", "yes");
  await page.getByRole("button", { name: "Confirm print" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-printed", "yes");

  const markdownDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Preview bilingual Markdown", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("LOCAL PDF SAMPLE");
  await page.getByRole("button", { name: "Confirm download" }).click();
  const markdown = await markdownDownload;
  const markdownText = await readFile(await markdown.path(), "utf8");
  expect(markdown.suggestedFilename()).toBe("mixed-scan-bilingual.md");
  expect(markdownText).toContain("LOCAL PDF SAMPLE");
  expect(markdownText).toContain("你好，世界");
  expect(markdownText).toContain("not translated");

  if (info.project.name === "chromium") {
    const printed = await page.pdf({ format: "A4", printBackground: true });
    expect(printed.length).toBeGreaterThan(10_000);
    const printPath = info.outputPath("mixed-scan-bilingual.pdf");
    await import("node:fs/promises").then(fs => fs.writeFile(printPath, printed));
    const reopened = await page.context().newPage();
    await reopened.goto("/document");
    await reopened.getByLabel("Choose file").setInputFiles({ name: "printed-bilingual.pdf", mimeType: "application/pdf", buffer: printed });
    await expect(reopened.getByText(/pages classified locally/)).toBeVisible();
    const printedPageCount = await reopened.locator(".pdf-page-chip").count();
    expect(printedPageCount).toBeGreaterThanOrEqual(2);
    let printedText = "";
    for (let index = 0; index < printedPageCount; index++) {
      await reopened.locator(".pdf-page-chip").nth(index).click();
      printedText += "\n" + await reopened.locator(".pdf-page-editor textarea").evaluateAll(
        elements => elements.map(element => (element as HTMLTextAreaElement).value).join("\n"),
      );
    }
    expect(printedText).toContain("LOCAL PDF SAMPLE");
    expect(printedText).toContain("你好，世界");
    await reopened.close();
  } else {
    await page.emulateMedia({ media: "print" });
    const printRoot = page.locator(".pdf-print-document");
    await expect(printRoot).toBeVisible();
    await expect(printRoot).toContainText("LOCAL PDF SAMPLE");
    await expect(printRoot).toContainText("你好，世界");
    await expect(page.locator("#root")).toBeHidden();
    expect(await printRoot.locator(".pdf-print-page").count()).toBeGreaterThanOrEqual(2);
    await page.emulateMedia({ media: "screen" });
  }
});

test("current OCR API and AI show only selected page images and require explicit confirmation", async ({ page }) => {
  test.setTimeout(75_000);
  await unifiedCapabilities(page, "baidu", "api_only");
  const sent: {
    method: string; body: { providerId?: string; modelId?: string; images: { pageNumber: number; dataUrl: string }[] };
  }[] = [];
  await page.route("**/api/ocr/recognize", async route => {
    const body = route.request().postDataJSON();
    sent.push({ method: "api", body });
    await route.fulfill({ json: { providerId: "baidu", provider: "Baidu OCR", status: "done", results: [{ pageNumber: body.images[0].pageNumber,
      paragraphs: [{ text: "BAIDU SCANNED 230 V", uncertain: false, confidence: 0.94, bbox: { x: 10, y: 20, width: 300, height: 30 } }] }], errors: [] } });
  });
  await page.route("**/api/ocr/ai", async route => {
    const body = route.request().postDataJSON();
    sent.push({ method: "ai", body });
    await route.fulfill({ json: { status: "done", results: [{ pageNumber: body.images[0].pageNumber,
      paragraphs: [{ text: "VISION SCANNED [unclear]", uncertain: true, confidence: null, bbox: null }] }], errors: [] } });
  });
  await page.goto("/document");
  const jpeg = await scannedJpeg(page);
  await page.getByLabel("Choose file").setInputFiles({ name: "cloud-scan.pdf", mimeType: "application/pdf", buffer: mixedPdf(jpeg) });
  await expect(page.getByText("5 pages classified locally", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Page 2: Needs OCR", exact: true }).click();
  await page.getByRole("button", { name: "Current page", exact: true }).click();
  await expect(page.getByRole("radio", { name: "OCR API", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Recognize selected pages", exact: true }).click();
  const apiDialog = page.getByRole("dialog");
  await expect(apiDialog).toContainText("Baidu OCR");
  await expect(apiDialog).toContainText("current OCR service Baidu OCR");
  await expect(apiDialog).toContainText("1 selected page images");
  await expect(apiDialog.getByAltText("Page 2 to send", { exact: true })).toBeVisible();
  expect(sent).toEqual([]);
  await apiDialog.getByRole("button", { name: "Cancel without sending", exact: true }).click();
  expect(sent).toEqual([]);

  await page.getByRole("button", { name: "Recognize selected pages", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm and send images", exact: true }).click();
  const source = page.getByRole("textbox", { name: "Page 2 paragraph 1 source", exact: true });
  await expect(source).toHaveValue("BAIDU SCANNED 230 V");
  expect(sent).toHaveLength(1);
  expect(sent[0].method).toBe("api");
  expect(sent[0].body.providerId).toBe("baidu");
  expect(sent[0].body.images.map(image => image.pageNumber)).toEqual([2]);
  expect(sent[0].body.images[0].dataUrl).toMatch(/^data:image\/jpeg;base64,/);
  expect(page.getByRole("button", { name: "Translate", exact: true })).toBeDisabled();

  await page.getByRole("button", { name: "Page 4: Needs OCR", exact: true }).click();
  await page.getByRole("button", { name: "Current page", exact: true }).click();
  await page.getByRole("radio", { name: /AI OCR/ }).check();
  await page.getByRole("button", { name: "Recognize selected pages", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Fixture Vision");
  await page.getByRole("dialog").getByRole("button", { name: "Confirm and send images", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Page 4 paragraph 1 source", exact: true })).toHaveValue("VISION SCANNED [unclear]");
  expect(sent.map(item => item.method)).toEqual(["api", "ai"]);
  expect(sent[1].body.modelId).toBe("vision-fixture");
  expect(sent[1].body.images.map(image => image.pageNumber)).toEqual([4]);
  await expect(page.getByRole("checkbox", { name: "Uncertain" })).toBeChecked();
});

async function uploadMixedPdf(page: Page, name = "private-customer-document.pdf") {
  await page.goto("/document");
  const jpeg = await scannedJpeg(page);
  await page.getByLabel("Choose file").setInputFiles({ name, mimeType: "application/pdf", buffer: mixedPdf(jpeg) });
  await expect(page.getByText("5 pages classified locally", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Page 2: Needs OCR", exact: true }).click();
  await page.getByRole("button", { name: "Current page", exact: true }).click();
}

test("auto-translates a document and starts the first PDF translation before the next scan finishes", async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  expect((await page.request.patch("/api/me/preferences", {
    headers: { Origin: baseURL! }, data: { autoTranslate: true },
  })).ok()).toBeTruthy();
  await unifiedCapabilities(page, "google", "api_only");
  const sent: string[] = [];
  const scans: number[] = [];
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  page.on("request", request => {
    if (new URL(request.url()).pathname === "/api/translate") sent.push(request.postDataJSON().text);
  });
  await page.route("**/api/ocr/recognize", async route => {
    const { images } = route.request().postDataJSON();
    const number = images[0].pageNumber;
    scans.push(number);
    if (number === 2) await gate;
    await route.fulfill({ json: { status: "done", errors: [], results: [{
      pageNumber: number, paragraphs: [{ text: "Scan " + number, uncertain: false, confidence: 0.95, bbox: null }],
    }] } });
  });
  await page.goto("/document");
  const picker = page.getByLabel("Choose file", { exact: true });
  await picker.setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("Document text") });
  await expect(page.getByRole("button", { name: "Preview UTF-8" })).toBeEnabled();
  expect(sent).toEqual(["Document text"]);
  const jpeg = await scannedJpeg(page);
  await picker.setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: mixedPdf(jpeg, true) });
  await expect(page.getByRole("radio", { name: "OCR API", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Recognize selected pages" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  expect(scans).toEqual([]);
  await dialog.getByRole("button", { name: "Confirm and send images" }).click();
  const output = page.getByRole("textbox", { name: "Translation", exact: true });
  try {
    await expect.poll(() => scans).toEqual([1, 2]);
    await expect(output).toHaveValue(mockText);
  } finally { release(); }
  await expect(output).toHaveValue(mockText + "\n\n" + mockText);
  expect(sent).toEqual(["Document text", "Scan 1", "Scan 2"]);
});

test("OCR API only sends only confirmed selected page images and never calls AI", async ({ page }) => {
  test.setTimeout(75_000);
  await unifiedCapabilities(page, "google", "api_only");
  const dedicatedRequests: { providerId: string; images: { pageNumber: number; dataUrl: string }[] }[] = [];
  let aiCalls = 0;
  await page.route("**/api/ocr/recognize", async route => {
    const body = route.request().postDataJSON();
    dedicatedRequests.push(body);
    await route.fulfill({ json: {
      providerId: "google", provider: "Google Cloud Vision",
      status: "done",
      results: [{ pageNumber: body.images[0].pageNumber, paragraphs: [{
        text: "DEDICATED SCAN 230 V", uncertain: false, confidence: 0.95,
        bbox: { x: 10, y: 20, width: 300, height: 30 },
      }] }],
      errors: [],
    } });
  });
  await page.route("**/api/ocr/ai", async route => {
    aiCalls++;
    await route.fulfill({ json: { status: "done", results: [], errors: [] } });
  });

  await uploadMixedPdf(page);
  await expect(page.getByRole("radio", { name: "OCR API", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Recognize selected pages", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Send 1 selected page images to the current OCR service Google Cloud Vision, possibly consuming 1 OCR calls.");
  await expect(dialog).toContainText("Only the page images below are sent: not the original PDF, filename, path or other pages.");
  await expect(dialog.getByAltText("Page 2 to send", { exact: true })).toBeVisible();
  expect(dedicatedRequests).toEqual([]);
  await dialog.getByRole("button", { name: "Cancel without sending", exact: true }).click();
  expect(dedicatedRequests).toEqual([]);

  await page.getByRole("button", { name: "Recognize selected pages", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm and send images", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Page 2 paragraph 1 source", exact: true }))
    .toHaveValue("DEDICATED SCAN 230 V");
  expect(dedicatedRequests).toHaveLength(1);
  expect(aiCalls).toBe(0);
  expect(dedicatedRequests[0].providerId).toBe("google");
  expect(dedicatedRequests[0].images.map(image => image.pageNumber)).toEqual([2]);
  expect(dedicatedRequests[0].images[0].dataUrl).toMatch(/^data:image\/jpeg;base64,/);
  expect(JSON.stringify(dedicatedRequests)).not.toContain("private-customer-document");
  expect(JSON.stringify(dedicatedRequests)).not.toContain("%PDF");
});

test("OCR API falls back to AI only after a failed page and never sends the PDF", async ({ page }) => {
  test.setTimeout(75_000);
  await unifiedCapabilities(page, "google", "fallback");
  const dedicatedRequests: { providerId: string; images: { pageNumber: number; dataUrl: string }[] }[] = [];
  const aiRequests: { modelId: string; images: { pageNumber: number; dataUrl: string }[] }[] = [];
  await page.route("**/api/ocr/recognize", async route => {
    const body = route.request().postDataJSON();
    dedicatedRequests.push(body);
    await route.fulfill({ json: {
      status: "partial",
      results: [],
      errors: [{ pageNumber: body.images[0].pageNumber, code: "ocr_upstream_error" }],
    } });
  });
  await page.route("**/api/ocr/ai", async route => {
    const body = route.request().postDataJSON();
    aiRequests.push(body);
    await route.fulfill({ json: {
      status: "done",
      results: [{ pageNumber: body.images[0].pageNumber, paragraphs: [{
        text: "AI FALLBACK SCAN 230 V", uncertain: false, confidence: null, bbox: null,
      }] }],
      errors: [],
    } });
  });

  await uploadMixedPdf(page, "fallback-private.pdf");
  await expect(page.getByRole("radio", { name: "OCR API", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Recognize selected pages", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Send 1 selected page images to the current OCR service Google Cloud Vision first; pages that fail or return no text will then be sent to Fixture Vision once as AI fallback.");
  await expect(dialog).toContainText("Google Cloud Vision + Fixture Vision");
  await dialog.getByRole("button", { name: "Confirm and send images", exact: true }).click();

  await expect(page.getByRole("textbox", { name: "Page 2 paragraph 1 source", exact: true }))
    .toHaveValue("AI FALLBACK SCAN 230 V");
  expect(dedicatedRequests).toHaveLength(1);
  expect(aiRequests).toHaveLength(1);
  expect(dedicatedRequests[0].providerId).toBe("google");
  expect(dedicatedRequests[0].images.map(image => image.pageNumber)).toEqual([2]);
  expect(aiRequests[0].modelId).toBe("vision-fixture");
  expect(aiRequests[0].images.map(image => image.pageNumber)).toEqual([2]);
  expect(JSON.stringify([...dedicatedRequests, ...aiRequests])).not.toContain("fallback-private");
  expect(JSON.stringify([...dedicatedRequests, ...aiRequests])).not.toContain("%PDF");
  await expect(page.getByText(/1 page\(s\) used AI fallback\./)).toBeVisible();
});

test("two-pass OCR API and AI marks differences, preserves both results and lets the user adopt AI", async ({ page }) => {
  test.setTimeout(75_000);
  await unifiedCapabilities(page, "google", "collab");
  const sent: { provider: "google" | "ai"; images: { pageNumber: number }[] }[] = [];
  await page.route("**/api/ocr/recognize", async route => {
    const body = route.request().postDataJSON();
    sent.push({ provider: "google", images: body.images });
    await route.fulfill({ json: {
      providerId: "google", provider: "Google Cloud Vision",
      status: "done",
      results: [{ pageNumber: body.images[0].pageNumber, paragraphs: [{
        text: "DEDICATED SCAN 230 V", uncertain: false, confidence: 0.95, bbox: null,
      }] }],
      errors: [],
    } });
  });
  await page.route("**/api/ocr/ai", async route => {
    const body = route.request().postDataJSON();
    sent.push({ provider: "ai", images: body.images });
    await route.fulfill({ json: {
      status: "done",
      results: [{ pageNumber: body.images[0].pageNumber, paragraphs: [{
        text: "DEDICATED SCAN 320 V", uncertain: false, confidence: null, bbox: null,
      }] }],
      errors: [],
    } });
  });

  await uploadMixedPdf(page, "collaboration-private.pdf");
  await expect(page.getByRole("radio", { name: "OCR API", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Recognize selected pages", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Send 1 selected page images to both the current OCR service Google Cloud Vision and Fixture Vision for two-pass recognition and difference checks.");
  await expect(dialog).toContainText("OCR API + AI two-pass check");
  await dialog.getByRole("button", { name: "Confirm and send images", exact: true }).click();

  const source = page.getByRole("textbox", { name: "Page 2 paragraph 1 source", exact: true });
  await expect(source).toHaveValue("DEDICATED SCAN 230 V");
  await expect(page.getByRole("checkbox", { name: "Uncertain" })).toBeChecked();
  await expect(page.getByText("Fixture Vision verification differs", { exact: true })).toBeVisible();
  await page.getByText("View Fixture Vision result (1 paragraphs)", { exact: true }).click();
  await expect(page.locator(".pdf-ocr-alternative li")).toHaveText("DEDICATED SCAN 320 V");
  await page.getByRole("button", { name: "Adopt Fixture Vision result", exact: true }).click();
  await expect(source).toHaveValue("DEDICATED SCAN 320 V");
  await expect(page.getByText("Fixture Vision verification differs", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Uncertain" })).not.toBeChecked();
  expect(sent.map(item => item.provider)).toEqual(["google", "ai"]);
  expect(sent.map(item => item.images.map(image => image.pageNumber))).toEqual([[2], [2]]);
  expect(JSON.stringify(sent)).not.toContain("collaboration-private");
  expect(JSON.stringify(sent)).not.toContain("%PDF");
});

test("administrator saves OCR limits without receiving or echoing the stored key", async ({ page, context, baseURL }) => {
  test.setTimeout(75_000);
  if (!baseURL) throw new Error("Missing browser test origin");
  await context.addCookies([{ name: "translator", value: browserAdminSession, url: baseURL }]);
  let config = {
    activeId: null as string | null,
    ai: { batchPages: 2, dailyPages: 30 },
    providers: providerIds.map(id => ({
      id, enabled: false, active: false, hasKey: id === "google",
      hasSecondaryKey: false,
      endpoint: id === "azure" ? "https://demo.cognitiveservices.azure.com"
        : id === "paddle" ? "https://paddle.example.test/ocr" : null,
      model: null,
      strategy: "fallback" as "api_only" | "fallback" | "collab",
      userScope: "admin" as "admin" | "all", batchPages: 2, dailyPages: 20,
      lastTestAt: null as number | null, lastTestOk: null as boolean | null,
    })),
  };
  const patches: Record<string, unknown>[] = [];
  const tests: Record<string, unknown>[] = [];
  await page.route("**/api/admin/ocr/config", route => route.fulfill({ json: config }));
  await page.route("**/api/admin/ocr/google/test", async route => {
    tests.push(route.request().postDataJSON() ?? {});
    config = { ...config, providers: config.providers.map(item => item.id === "google"
      ? { ...item, lastTestAt: Date.now(), lastTestOk: true } : item) };
    await route.fulfill({ json: { ok: true, characters: 12 } });
  });
  await page.route("**/api/admin/ocr/google", async route => {
    if (route.request().method() !== "PATCH") {
      await route.fulfill({ json: config.providers.find(item => item.id === "google") });
      return;
    }
    const body = route.request().postDataJSON();
    patches.push(body);
    config = {
      ...config,
      activeId: body.enabled ? "google" : null,
      ai: { batchPages: body.aiBatchPages, dailyPages: body.aiDailyPages },
      providers: config.providers.map(item => item.id === "google" ? {
        ...item, enabled: body.enabled, active: body.enabled, hasKey: item.hasKey || Boolean(body.key),
        userScope: body.userScope, batchPages: body.batchPages, dailyPages: body.dailyPages, strategy: body.strategy,
      } : body.enabled ? { ...item, enabled: false, active: false } : item),
    };
    await route.fulfill({ json: { ok: true } });
  });
  page.on("dialog", dialog => void dialog.accept());
  await page.goto("/admin?tab=settings&section=ocr");
  await expect(page).toHaveURL(/\/settings\?section=ocr$/);
  await expect(page.getByRole("button", { name: "OCR services", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "OCR services", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Test connection", exact: true })).toBeEnabled();
  await expect(page.getByRole("combobox", { name: "OCR provider", exact: true }).locator("option")).toHaveCount(11);
  await page.getByRole("button", { name: "About site-wide OCR", exact: true }).click();
  const helpPopover = page.locator(".help-hint-content");
  await expect(helpPopover).toContainText("When enabled, image OCR, scanned PDF pages and every other OCR feature use it.");
  await page.keyboard.press("Escape");
  await expect(helpPopover).toHaveCount(0);
  await page.goto("/admin?tab=settings");
  await expect(page.getByRole("button", { name: "Site and registration", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Site settings", exact: true }).getByRole("button", { name: "OCR services", exact: true })).toHaveCount(0);
  await page.goto("/settings?section=ocr");
  await expect(page.getByRole("button", { name: "OCR services", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("form", { name: "Google Cloud Vision", exact: true })).toBeVisible();
  await page.goto("/settings?section=ocr");
  const form = page.getByRole("form", { name: "Google Cloud Vision", exact: true });
  const replacement = "synthetic-owner-key-for-ui-only";
  const credential = form.getByLabel("Replace key (leave blank to keep)");
  await expect(credential).toHaveAttribute("placeholder", "********");
  await credential.fill(replacement);
  await expect(credential).toHaveAttribute("type", "password");
  await form.getByRole("button", { name: "Show new key" }).click();
  await expect(credential).toHaveAttribute("type", "text");
  await expect(credential).toHaveValue(replacement);
  await form.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(credential).toHaveAttribute("type", "password");
  await form.getByLabel("Available to").selectOption("all");
  await form.getByLabel("OCR pages per batch", { exact: true }).fill("3");
  await form.getByLabel("OCR daily pages / user", { exact: true }).fill("25");
  await page.getByRole("button", { name: "Save OCR settings", exact: true }).click();
  await expect(page.getByText("Google Cloud Vision was saved but is not enabled.", { exact: true })).toBeVisible();
  expect(patches).toHaveLength(1);
  expect(patches[0]).toMatchObject({
    enabled: false, userScope: "all", batchPages: 3, dailyPages: 25, strategy: "fallback",
    aiBatchPages: 2, aiDailyPages: 30, key: replacement, clearKey: false,
  });
  await expect(form.getByLabel("Replace key (leave blank to keep)")).toHaveValue("");
  await expect(page.locator("body")).not.toContainText(replacement);
  await page.getByRole("button", { name: "Test connection", exact: true }).click();
  await expect(page.getByText("Test passed with 12 recognized characters.", { exact: true })).toBeVisible();
  expect(tests).toHaveLength(1);
  expect(patches).toHaveLength(2);
});

test("German and French scans load their local language packs and translate only adopted text", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const assets: string[] = [];
  const sent: unknown[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/assets/ocr-v7/")) assets.push(url.pathname);
    if (request.method() === "POST" && url.pathname === "/api/translate") sent.push(request.postDataJSON());
  });
  await page.goto("/document");
  const german = await scannedLanguageJpeg(page, "DEUTSCHE ANLEITUNG", "GRÖSSE 3000 K E27");
  const french = await scannedLanguageJpeg(page, "MODE D'EMPLOI", "TENSION 230 V");
  await page.getByLabel("Choose file").setInputFiles({
    name: "languages.pdf", mimeType: "application/pdf", buffer: mixedPdf([german, french]),
  });
  await expect(page.getByText("5 pages classified locally", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Page 2: Needs OCR", exact: true }).click();
  await page.getByRole("button", { name: "Current page", exact: true }).click();
  await page.getByLabel("OCR language").selectOption("deu");
  await page.getByRole("button", { name: "Recognize selected pages", exact: true }).click();
  const germanSource = page.getByRole("textbox", { name: "Page 2 paragraph 1 source", exact: true });
  await expect(germanSource).toHaveValue(/DEUTSCHE\s+ANLEITUNG/i, { timeout: 55_000 });
  await expect(germanSource).toHaveValue(/3000\s*K/i);
  await page.getByRole("button", { name: "Proofread — adopt this page", exact: true }).click();

  await page.getByRole("button", { name: "Page 4: Needs OCR", exact: true }).click();
  await page.getByRole("button", { name: "Current page", exact: true }).click();
  await page.getByLabel("OCR language").selectOption("fra");
  await page.getByRole("button", { name: "Recognize selected pages", exact: true }).click();
  const frenchSource = page.getByRole("textbox", { name: "Page 4 paragraph 1 source", exact: true });
  await expect(frenchSource).toHaveValue(/MODE\s+D['’]EMPLOI/i, { timeout: 55_000 });
  await expect(frenchSource).toHaveValue(/230\s*V/i);
  await page.getByRole("button", { name: "Proofread — adopt this page", exact: true }).click();

  expect(assets.some(path => path.endsWith("/deu.traineddata.gz"))).toBe(true);
  expect(assets.some(path => path.endsWith("/fra.traineddata.gz"))).toBe(true);
  expect(sent).toEqual([]);
  await page.getByRole("button", { name: "All pages", exact: true }).click();
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue(/你好，世界/, { timeout: 30_000 });
  await expect.poll(() => JSON.stringify(sent), { timeout: 30_000 }).toContain("DEUTSCHE ANLEITUNG");
  await expect.poll(() => JSON.stringify(sent), { timeout: 30_000 }).toContain("MODE D");
  expect(sent.length).toBeGreaterThanOrEqual(2);
  expect(JSON.stringify(sent)).not.toContain("data:image");
  expect(page.url()).toBe(baseURL + "/document");
});

test("PDF resumes only outstanding chunks and invalidates translations on configuration changes", async ({ page }) => {
  const catalog = await (await page.request.get("/api/models")).json();
  const model = { ...catalog.models[0], maxInput: 5 };
  const sent: string[] = [];
  let limited = false;
  await page.route("**/api/models", route => route.fulfill({ json: {
    ...catalog, defaultId: model.id, models: [model, { ...model, id: "other", displayName: "Other" }],
    quota: limited ? { ...catalog.quota, requests: 1, chars: 5 } : catalog.quota,
  } }));
  await page.route("**/api/translate", async route => {
    const { text, requestId } = route.request().postDataJSON();
    sent.push(text);
    if (sent.length === 2) {
      limited = true;
      return route.fulfill({ status: 502, json: { code: "network_error" } });
    }
    limited = false;
    return route.fulfill({ contentType: "text/event-stream",
      body: "event: done\ndata: " + JSON.stringify({ requestId, translation: text.toUpperCase() }) + "\n\n" });
  });
  await uploadMixedPdf(page);
  await page.getByRole("button", { name: "Page 1: Text layer", exact: true }).click();
  await page.getByRole("button", { name: "Current page", exact: true }).click();
  const source = page.getByRole("textbox", { name: "Editable source", exact: true });
  const output = page.getByRole("textbox", { name: "Translation", exact: true });
  const start = page.getByRole("button", { name: "Translate", exact: true });
  await source.fill("first last!");
  const refreshed = page.waitForResponse("**/api/models");
  await start.click();
  await refreshed;
  await expect(page.getByText(/1 paragraphs pending · 1 requests/)).toBeVisible();
  await page.getByRole("button", { name: "Resume translation" }).click();
  await expect(output).toHaveValue("FIRST LAST!");
  expect(sent).toEqual(["first", "last!", "last!"]);
  const target = page.getByRole("combobox", { name: "Target language" });
  await target.selectOption((await target.inputValue()) === "ja" ? "de" : "ja");
  await expect(output).toHaveValue("");
  await expect(source).toHaveValue("first last!");
  await expect(start).toBeEnabled();
  await start.click();
  await expect(output).toHaveValue("FIRST LAST!");
  await page.getByLabel("PDF translation model").selectOption("other");
  await expect(output).toHaveValue("");
  await expect(source).toHaveValue("first last!");
  await expect(start).toBeEnabled();
  expect(sent).toHaveLength(5);
});

test("PDF translates two paragraphs out of order but presents the original order", async ({ page }) => {
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/translate", async route => {
    const { text, requestId } = route.request().postDataJSON();
    if (text === "first") await gate;
    await route.fulfill({ contentType: "text/event-stream", body: "event: done\ndata: " +
      JSON.stringify({ requestId, translation: text.toUpperCase() }) + "\n\n" });
  });
  await uploadMixedPdf(page);
  await page.getByRole("button", { name: "Page 1: Text layer", exact: true }).click();
  await page.getByRole("button", { name: "Current page", exact: true }).click();
  await page.getByRole("textbox", { name: "Editable source", exact: true }).fill("first\n\nsecond");
  const output = page.getByRole("textbox", { name: "Translation", exact: true });
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  try {
    await expect(output).toHaveValue("\n\nSECOND");
  } finally { release(); }
  await expect(output).toHaveValue("FIRST\n\nSECOND");
});

test("PDF releases failed and cancelled preview canvases and destroys workers on replacement", async ({ page }) => {
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.addPage().drawText("Preview cleanup sample");
  const buffer = Buffer.from(await pdf.save());
  await page.addInitScript(() => {
    const data = () => document.documentElement.dataset;
    const original = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function(callback, type, quality) {
      if (type !== "image/jpeg") return original.call(this, callback, type, quality);
      const count = Number(data().attempts ?? 0) + 1;
      data().attempts = String(count);
      const timer = setInterval(() => {
        if (!this.width && !this.height) {
          data().released = String(count);
          clearInterval(timer);
        }
      }, 20);
      if (count === 1) throw new Error("Simulated encoding exception");
      if (count === 2) return;
      original.call(this, callback, type, quality);
    };
  });
  await page.goto("/document");
  const choose = page.getByLabel("Choose file", { exact: true });
  const workers = () => page.workers().filter(worker => worker.url().includes("pdf.worker")).length;
  const load = async () => choose.setInputFiles({ name: "preview.pdf", mimeType: "application/pdf", buffer });
  const replace = async () => choose.setInputFiles({ name: "reset.txt", mimeType: "text/plain", buffer: Buffer.from("Reset") });
  const html = page.locator("html");
  await load();
  await expect(html).toHaveAttribute("data-released", "1");
  await expect.poll(workers).toBe(1);
  await replace();
  await expect.poll(workers).toBe(0);
  await load();
  await expect(html).toHaveAttribute("data-attempts", "2");
  await replace();
  await expect(html).toHaveAttribute("data-released", "2");
  await expect.poll(workers).toBe(0);
  await load();
  await expect(page.locator(".pdf-preview img")).toBeVisible();
  await page.getByRole("textbox", { name: "Editable source", exact: true }).fill("Updated sample");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue(mockText);
  await expect(html).toHaveAttribute("data-attempts", "3");
  await replace();
  for (let i = 1; i < 41; i++) pdf.addPage();
  await choose.setInputFiles({ name: "too-many.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await expect(page.getByRole("heading", { name: "Could not open the PDF" })).toBeVisible();
  await expect.poll(workers).toBe(0);
});
