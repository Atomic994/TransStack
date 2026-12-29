import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { fixtureKey, localDemoOrigin as local, providerOrigin } from "./fixtures";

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
    context.fillText("LOCAL VISION SAMPLE", 45, 135);
    context.font = "52px Arial";
    context.fillText("ORDER 230 V", 45, 265);
    return canvas.toDataURL("image/jpeg", 0.96).split(",")[1];
  });
  return Buffer.from(encoded, "base64");
}

function mixedPdf(image: Buffer) {
  const descriptors = [
    { width: 500, height: 200, content: "BT /F1 24 Tf 40 100 Td (FIRST TEXT LAYER 230 V) Tj ET" },
    { width: 600, height: 180, content: "q 600 0 0 180 0 0 cm /Im0 Do Q", image: true },
  ];
  const objects: Buffer[] = [Buffer.alloc(0), Buffer.alloc(0), Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")];
  const pageIds: number[] = [];
  for (const item of descriptors) {
    const pageId = objects.length + 1;
    const contentId = pageId + 1;
    const imageId = item.image ? contentId + 1 : undefined;
    pageIds.push(pageId);
    objects.push(Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${item.width} ${item.height}] ` +
      `/Resources << /Font << /F1 3 0 R >>${imageId ? ` /XObject << /Im0 ${imageId} 0 R >>` : ""} >> ` +
      `/Contents ${contentId} 0 R >>`));
    objects.push(Buffer.from(`<< /Length ${Buffer.byteLength(item.content)} >>\nstream\n${item.content}\nendstream`));
    if (imageId) {
      objects.push(Buffer.concat([
        Buffer.from(`<< /Type /XObject /Subtype /Image /Width 1200 /Height 360 /ColorSpace /DeviceRGB ` +
          `/BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`),
        image,
        Buffer.from("\nendstream"),
      ]));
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

test("personal PDF uses a CORS vision endpoint directly when no OCR API is configured, translates and exports", async ({ page }) => {
  test.setTimeout(120_000);
  const providerRequests: { method: string; body: Record<string, unknown> }[] = [];
  const localApi: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.origin === local && url.pathname.startsWith("/api")) localApi.push(request.url());
    if (url.origin === providerOrigin && request.method() === "POST") {
      providerRequests.push({ method: request.method(), body: request.postDataJSON() });
    }
  });

  await page.goto(local + "/settings?section=translation");
  await page.getByLabel("Model display name").fill("Portable vision fixture");
  await page.getByLabel("Chat Completions URL").fill(providerOrigin + "/v1/chat/completions");
  await page.getByLabel("Upstream model ID").fill("fixture-vision");
  await page.getByLabel("This endpoint accepts images for PDF AI recognition").check();
  await page.getByLabel("API key (current session)").fill(fixtureKey);
  await page.getByRole("button", { name: "Save model" }).click();
  await expect(page.getByText("Session key entered")).toBeVisible();
  await page.getByRole("link", { name: "Close settings" }).click();
  await page.getByRole("button", { name: "More tools" }).click();
  await page.getByRole("link", { name: "Document", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Document translation" })).toBeVisible();

  const image = await scannedJpeg(page);
  await page.getByLabel("Choose file").setInputFiles({
    name: "local-vision.pdf", mimeType: "application/pdf", buffer: mixedPdf(image),
  });
  await expect(page.getByText("2 pages classified locally", { exact: true })).toBeVisible();
  await expect(page.getByRole("radio", { name: "OCR API", exact: true })).toBeDisabled();
  await expect(page.getByRole("radio", { name: "AI OCR", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Page 2: Needs OCR", exact: true }).click();
  await page.getByRole("button", { name: "Current page", exact: true }).click();
  await page.getByRole("radio", { name: /AI OCR/ }).check();
  await page.getByRole("button", { name: "Recognize selected pages", exact: true }).click();
  const confirmation = page.getByRole("dialog", { name: "Confirm page images to send" });
  await expect(confirmation).toBeVisible();
  await expect(confirmation.getByText("Portable vision fixture", { exact: true })).toBeVisible();
  await expect(confirmation.getByAltText("Page 2 to send")).toBeVisible();
  expect(providerRequests).toEqual([]);
  await confirmation.getByRole("button", { name: "Confirm and send images", exact: true }).click();

  const source = page.getByRole("textbox", { name: "Page 2 paragraph 1 source", exact: true });
  await expect(source).toHaveValue("LOCAL VISION OCR 230 V", { timeout: 30_000 });
  expect(providerRequests).toHaveLength(1);
  expect(providerRequests[0].body).toMatchObject({ model: "fixture-vision", stream: false });
  const recognition = JSON.stringify(providerRequests[0].body);
  expect(recognition).toContain("data:image/jpeg;base64,");
  expect(recognition).not.toContain("local-vision.pdf");
  expect(recognition).not.toContain("%PDF-");

  await page.getByRole("button", { name: "Proofread — adopt this page", exact: true }).click();
  await page.getByRole("button", { name: "All pages", exact: true }).click();
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Translation", exact: true }).first())
    .toHaveValue(/Lokale Übersetzung/, { timeout: 30_000 });
  await expect.poll(() => providerRequests.filter(item => item.body.stream === true).length).toBeGreaterThanOrEqual(2);
  const translation = JSON.stringify(providerRequests.filter(item => item.body.stream === true));
  expect(translation).toContain("FIRST TEXT LAYER 230 V");
  expect(translation).toContain("LOCAL VISION OCR 230 V");
  expect(translation).not.toContain("data:image");

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Preview bilingual Markdown", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Lokale Übersetzung");
  await page.getByRole("button", { name: "Confirm download" }).click();
  const markdown = await readFile((await (await download).path())!, "utf8");
  expect(markdown).toContain("FIRST TEXT LAYER 230 V");
  expect(markdown).toContain("LOCAL VISION OCR 230 V");
  expect(markdown).toContain("Lokale Übersetzung");
  await page.evaluate("window.print = () => { window.__printed = (window.__printed || 0) + 1; }");
  await page.getByRole("button", { name: "Bilingual print preview", exact: true }).click();
  await page.getByRole("button", { name: "Confirm print" }).click();
  expect(await page.evaluate("window.__printed")).toBe(1);
  expect(localApi).toEqual([]);
});

test("personal dedicated OCR persists in the browser and tests Google and Paddle connections", async ({ page }) => {
  test.setTimeout(75_000);
  const googleRequests: { key: string | null; body: { requests?: { image?: { content?: string } }[] } }[] = [];
  const paddleRequests: { body: { file?: unknown }; authorization: string | undefined }[] = [];
  const cors = {
    "Access-Control-Allow-Origin": local,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, authorization",
  };
  await page.route("https://vision.googleapis.com/**", async route => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const key = new URL(request.url()).searchParams.get("key");
    googleRequests.push({ key, body: request.postDataJSON() });
    if (key === "bad-key") {
      await route.fulfill({ status: 401, headers: { ...cors, "Content-Type": "application/json" },
        body: JSON.stringify({ error: { code: 401, message: "API key not valid" } }) });
      return;
    }
    const word = (text: string) => ({ symbols: [...text].map(char => ({ text: char })), confidence: 0.99 });
    await route.fulfill({ status: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({
      responses: [{ fullTextAnnotation: { pages: [{ blocks: [{ paragraphs: [{ words: [word("OCR"), word("TEST"), word("2026")] }] }] }] } }],
    }) });
  });
  await page.route("http://localhost:55749/ocr", async route => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    paddleRequests.push({ body: request.postDataJSON(), authorization: request.headers().authorization });
    await route.fulfill({ status: 200, headers: { ...cors, "Content-Type": "application/json" }, body: JSON.stringify({
      result: { ocrResults: [{ prunedResult: {
        rec_texts: ["PADDLE OCR 230 V"], rec_scores: [0.99], rec_boxes: [[0, 0, 200, 40]],
      } }] },
    }) });
  });
  page.on("dialog", dialog => void dialog.accept());
  await page.goto(local + "/settings?section=ocr");
  await expect(page.getByRole("heading", { name: "OCR services", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "OCR services", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("combobox", { name: "OCR provider", exact: true }).locator("option")).toHaveCount(11);

  await page.getByRole("combobox", { name: "OCR provider", exact: true }).selectOption("mathpix");
  await expect(page.getByLabel("app_id", { exact: true })).toBeVisible();
  await expect(page.getByLabel("app_key", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "OCR provider", exact: true }).selectOption("custom");
  await expect(page.getByLabel("Chat Completions URL", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Model ID", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "OCR provider", exact: true }).selectOption("google");

  await page.getByLabel("Google Cloud Vision API key", { exact: true }).fill("synthetic-google-key");
  await page.getByRole("button", { name: "Test connection", exact: true }).click();
  await expect(page.getByText("Connection succeeded with 13 recognized characters; the result is saved in this browser.", { exact: true })).toBeVisible();
  expect(googleRequests).toHaveLength(1);
  expect(googleRequests[0].key).toBe("synthetic-google-key");
  expect(googleRequests[0].body.requests?.[0]?.image?.content?.startsWith("iVBORw0KGgo")).toBe(true);

  await page.reload();
  await expect(page.getByText("API key saved", { exact: false })).toBeVisible();
  await expect(page.getByText(/Last test .* passed/)).toBeVisible();
  await page.getByRole("button", { name: "Test connection", exact: true }).click();
  await expect(page.getByText("Connection succeeded with 13 recognized characters; the result is saved in this browser.", { exact: true })).toBeVisible();
  expect(googleRequests).toHaveLength(2);
  expect(googleRequests[1].key).toBe("synthetic-google-key");

  await page.getByRole("combobox", { name: "OCR provider", exact: true }).selectOption("paddle");
  await page.getByLabel("PaddleOCR endpoint URL", { exact: true }).fill("http://localhost:55749/ocr");
  await page.getByRole("button", { name: "Test connection", exact: true }).click();
  await expect(page.getByText("Connection succeeded with 16 recognized characters; the result is saved in this browser.", { exact: true })).toBeVisible();
  expect(paddleRequests).toHaveLength(1);
  expect(paddleRequests[0].authorization).toBeUndefined();
  expect(typeof paddleRequests[0].body.file).toBe("string");

  await page.getByRole("combobox", { name: "OCR provider", exact: true }).selectOption("google");
  await page.getByLabel("Google Cloud Vision API key", { exact: true }).fill("bad-key");
  await page.getByRole("button", { name: "Test connection", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("OCR service authentication failed. Check the API key and access permissions.");
});
