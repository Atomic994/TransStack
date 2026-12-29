import { expect, test, type Page } from "@playwright/test";
import { mockText, password } from "../fixtures.ts";
import { browserAdminSession } from "../unsplash-fixture.ts";

async function labelImage(page: Page, text: string) {
  return Buffer.from(await page.evaluate(value => {
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 220;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, 960, 220);
    context.fillStyle = "black";
    context.font = "bold 55px Arial, Microsoft YaHei, Yu Gothic, sans-serif";
    const lines = value.split("\n");
    lines.forEach((line, index) => context.fillText(line, 34, lines.length === 1 ? 125 : 80 + index * 105));
    return canvas.toDataURL("image/png").split(",")[1];
  }, text), "base64");
}

test("applies the new default brand and preserves explicitly saved names", async ({ page, baseURL }) => {
  await page.goto("/login");
  await expect(page).toHaveTitle("TransStack");
  await expect(page.getByRole("link", { name: "TransStack", exact: true })).toBeVisible();
  await expect(page.getByText("Multi-model AI Translation Workspace")).toBeVisible();
  await expect(page.locator(".auth-brand svg")).toHaveAttribute("viewBox", "0 0 128 128");
  for (const [selector, type, size] of [
    ['link[rel="icon"][type="image/svg+xml"]', "image/svg+xml", 0],
    ['link[rel="icon"][type="image/png"]', "image/png", 32],
    ['link[rel="apple-touch-icon"]', "image/png", 180],
  ] as const) {
    const path = await page.locator(selector).getAttribute("href");
    const response = await page.request.get(path!);
    expect(response.ok()).toBeTruthy();
    expect(response.headers()["content-type"]).toContain(type);
    if (size) {
      const bytes = await response.body();
      expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([size, size]);
    }
  }
  const appleIconColor = await page.evaluate(async () => {
    const image = new Image();
    image.src = "/apple-touch-icon.png";
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(90, 20, 1, 1).data);
  });
  expect(appleIconColor).toEqual([8, 66, 160, 255]);
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.goto("/");
  await expect(page.locator(".workspace-header .wordmark svg")).toHaveAttribute("viewBox", "0 0 128 128");
  await page.goto("/admin?tab=settings&section=site");
  const siteName = page.getByLabel("Site name");
  const previous = await siteName.inputValue();
  try {
    for (const name of ["AI Web Translator", "Fixture custom site"]) {
      await siteName.fill(name);
      await page.getByRole("button", { name: "Save settings" }).click();
      await expect(page).toHaveTitle(name);
      await page.reload();
      await expect(siteName).toHaveValue(name);
    }
    await page.getByRole("button", { name: "Use default site name" }).click();
    await page.getByRole("button", { name: "Save settings" }).click();
    await expect(page).toHaveTitle("TransStack");
  } finally {
    const current = await (await page.request.get("/api/admin/settings")).json();
    await page.request.patch("/api/admin/settings", { headers: { Origin: baseURL! }, data: { ...current, name: previous } });
  }
});

test("keeps workspace navigation and photo controls inside landscape safe areas", async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "chromium", "Safe-area injection requires Chromium DevTools");
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.setViewportSize({ width: 852, height: 393 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", {
    insets: { top: 40, left: 56, right: 56, bottom: 24 },
  });
  await page.goto("/image");
  const wordmark = page.getByRole("link", { name: "TransStack", exact: true });
  const account = page.getByRole("button", { name: /Account menu/ });
  const takePhoto = page.getByRole("button", { name: "Take photo" });
  await expect(takePhoto).toBeVisible();
  const brandBounds = (await wordmark.boundingBox())!;
  const tools = page.getByRole("button", { name: "More tools" });
  const toolsBounds = (await tools.boundingBox())!;
  const accountBounds = (await account.boundingBox())!;
  expect(brandBounds.y).toBeGreaterThanOrEqual(40);
  expect(toolsBounds.x).toBeGreaterThanOrEqual(56);
  expect(toolsBounds.y).toBeGreaterThanOrEqual(40);
  expect(accountBounds.x + accountBounds.width).toBeLessThanOrEqual(852 - 56);
  expect((await takePhoto.boundingBox())!.x).toBeGreaterThanOrEqual(56);
  await tools.click();
  const heading = page.getByRole("heading", { name: "More tools" });
  await expect(heading).toBeVisible();
  expect((await heading.boundingBox())!.x).toBeGreaterThanOrEqual(56);
});

test("the bilingual workspace header keeps the same layout when switching to the library", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.addInitScript(() => localStorage.setItem("i18nextLng", "zh-CN"));
  await page.route("**/api/auth/me", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), username: "admin" } });
  });
  await page.goto("/");
  const header = page.getByRole("banner");
  const brand = header.getByRole("link", { name: "译桌 · TransStack", exact: true });
  const chinese = brand.getByText("译桌", { exact: true });
  const english = brand.getByText("TransStack", { exact: true });
  const translate = header.getByRole("link", { name: "翻译", exact: true });
  const library = header.getByRole("link", { name: "记录与学习", exact: true });
  const account = header.getByRole("button", { name: "admin 的账户菜单" });
  const accountName = account.getByText("admin", { exact: true });
  const layout = () => Promise.all([header.boundingBox(), brand.boundingBox(), translate.boundingBox(), library.boundingBox(), account.boundingBox()]);

  await expect(brand).toBeVisible();
  for (const width of [320, 390, 430, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    const homeLayout = await layout();
    const chineseBox = (await chinese.boundingBox())!;
    const englishBox = (await english.boundingBox())!;
    if (width <= 690) {
      expect(englishBox.x).toBe(chineseBox.x);
      expect(englishBox.y).toBeGreaterThan(chineseBox.y);
      expect(await english.evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(Math.ceil(englishBox.width));
    } else {
      expect(englishBox.x).toBeGreaterThan(chineseBox.x);
    }
    expect(await accountName.evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);
    await library.click();
    await expect(library).toHaveAttribute("aria-current", "true");
    await expect(page.getByRole("heading", { name: "历史记录" })).toBeVisible();
    expect(await layout()).toEqual(homeLayout);
    await page.getByRole("link", { name: "收藏", exact: true }).click();
    await expect(page).toHaveURL(/\/favorites$/);
    expect(await layout()).toEqual(homeLayout);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await translate.click();
    await expect(translate).toHaveAttribute("aria-current", "true");
  }
});

test("menus open without activating a field and the account menu stays anchored to its trigger", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.setViewportSize({ width: 390, height: 790 });
  await page.goto("/");
  const options = page.getByRole("button", { name: "Translation options" });
  await options.click();
  const panel = page.getByRole("dialog", { name: "Translation options" });
  const action = panel.getByLabel("Prompt template", { exact: true });
  await expect(panel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(action).toBeFocused();
  await action.selectOption("builtin-polish");
  await expect(action).toHaveValue("builtin-polish");
  await page.keyboard.press("Escape");
  await expect(options).toBeFocused();

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 790 });
    const account = page.getByRole("button", { name: /Account menu/ });
    await account.click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Settings" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
    const trigger = (await page.locator(".account-trigger").boundingBox())!;
    const dropdown = (await menu.boundingBox())!;
    const menuRight = dropdown.x + dropdown.width;
    expect(Math.abs((trigger.x + trigger.width) - menuRight)).toBeLessThan(1);
    expect(dropdown.width).toBeGreaterThanOrEqual(trigger.width - 1);
    expect(dropdown.width).toBeLessThanOrEqual(Math.min(320, width - 20) + 1);
    expect(dropdown.x).toBeGreaterThanOrEqual(0);
    expect(menuRight).toBeLessThanOrEqual(width);
    await page.keyboard.press("Escape");
  }
});

test("mobile image navigation, crop, OCR and editable translation stay within the browser until submit", async ({ page, baseURL }, info) => {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.setViewportSize({ width: 390, height: 790 });
  const posts: string[] = [];
  const leakage: string[] = [];
  const assets: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/api/translate")) posts.push(request.postData() ?? "");
    if (!request.url().startsWith(baseURL! + "/")) leakage.push(request.url());
    if (request.url().includes("/ocr-v7/")) assets.push(request.url());
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Text translation" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Take photo" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Choose photo" })).toBeHidden();
  expect(assets).toEqual([]);
  await page.getByRole("banner").getByRole("button", { name: "More tools" }).click();
  await page.getByRole("dialog", { name: "More tools" }).getByRole("link", { name: "Image", exact: true }).click();
  await expect(page).toHaveURL(/\/image$/);
  await expect(page.getByRole("button", { name: "Take photo" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Choose photo" })).toBeVisible();
  await expect(page.locator("input[capture]")).toHaveAttribute("capture", "environment");
  await expect(page.locator("input[capture]")).toHaveAttribute("accept", "image/*");
  expect(assets).toEqual([]);
  const photo = await labelImage(page, "LOCAL OCR SAMPLE");
  const choice = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Take photo" }).click();
  await (await choice).setFiles({ name: "private-fixture-name.png", mimeType: "image/png", buffer: photo });
  await expect(page).toHaveURL(/\/image$/);
  const preview = page.getByRole("img", { name: "Photo preview" });
  await expect(preview).toBeVisible();
  expect(assets).toEqual([]);
  const dimensions = () => preview.evaluate((node: HTMLCanvasElement) => [node.width, node.height]);
  await expect.poll(dimensions).toEqual([960, 220]);
  const rotate = page.getByRole("button", { name: "Rotate 90°" });
  await rotate.click();
  await expect.poll(dimensions).toEqual([220, 960]);
  for (let turn = 0; turn < 3; turn++) await rotate.click();
  await expect.poll(dimensions).toEqual([960, 220]);
  await page.getByRole("button", { name: "Crop", exact: true }).click();
  const left = page.getByRole("slider", { name: "Left" });
  await left.press("ArrowRight");
  await expect(left).toHaveValue("1");
  const start = Date.now();
  await page.getByRole("button", { name: "Recognize text" }).click();
  const source = page.getByRole("textbox", { name: "Editable source" });
  await expect(source).toHaveValue(/LOCAL OCR SAMPLE/i, { timeout: 45_000 });
  console.log(`${info.project.name} EN first recognition ${Date.now() - start} ms`);
  expect(posts).toEqual([]);
  expect(leakage).toEqual([]);
  await source.fill("Corrected OCR text");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Translation", exact: true })).not.toBeEmpty();
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0])).toMatchObject({ text: "Corrected OCR text", saveHistory: false });
  expect(posts[0]).not.toContain("private-fixture-name");
  await expect(page.getByRole("button", { name: "Copy translation", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test("recognizes Chinese, Japanese, German and French using on-demand language data", async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "chromium", "Repeat multilingual resource check in the reference browser");
  test.setTimeout(120_000);
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.goto("/image");
  for (const [code, text, match] of [
    ["chi_sim+eng", "简体中文 25 cm", /简\s*体\s*中\s*文\s*25\s*cm/],
    ["chi_tra+eng", "繁體中文 25 cm", /繁\s*體\s*中\s*文\s*25\s*cm/],
    ["jpn+eng", "日本語 25 cm", /日\s*本\s*語\s*25\s*cm/],
    ["deu+eng", "Käse Größe 25 cm", /Käse.*Größe.*25 cm/i],
    ["fra+eng", "Crème brûlée 25 cm", /Crème.*brûlée.*25 cm/i],
  ] as const) {
    const buffer = await labelImage(page, text);
    await page.locator('input[type=file]:not([capture])').setInputFiles({ name: "sample.png", mimeType: "image/png", buffer });
    await page.getByLabel("OCR language").selectOption(code);
    const pack = page.waitForResponse(response => response.url().endsWith(`${code.split("+")[0]}.traineddata.gz`));
    const start = Date.now();
    await page.getByRole("button", { name: "Recognize text" }).click();
    expect((await pack).ok()).toBeTruthy();
    await expect(page.getByRole("textbox", { name: "Editable source" })).toHaveValue(match, { timeout: 45_000 });
    console.log(`${code} first recognition ${Date.now() - start} ms`);
    const again = Date.now();
    const checked = page.getByRole("textbox", { name: "Editable source" });
    await checked.clear();
    await page.getByRole("button", { name: "Recognize text" }).click();
    await expect(checked).toHaveValue(match, { timeout: 45_000 });
    console.log(`${code} repeat recognition ${Date.now() - again} ms`);
  }
});

test("replacing a photo during OCR prevents late results and keeps manual entry available", async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "chromium", "Worker request interception checked in Chromium");
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.goto("/image");
  const first = await labelImage(page, "FIRST PHOTO");
  const second = await labelImage(page, "SECOND PHOTO");
  const album = page.locator('input[type=file]:not([capture])');
  await album.setInputFiles({ name: "first.png", mimeType: "image/png", buffer: first });
  const packRequested = page.waitForRequest("**/eng.traineddata.gz");
  const release = Promise.withResolvers<void>();
  await page.route("**/eng.traineddata.gz", async route => {
    await release.promise;
    await route.continue().catch(() => {});
  });
  try {
    await page.getByRole("button", { name: "Recognize text" }).click();
    await packRequested;
    await page.getByRole("button", { name: "Stop recognition" }).click();
    await expect(page.getByText("Text recognition stopped.")).toBeVisible();
    await album.setInputFiles({ name: "second.png", mimeType: "image/png", buffer: second });
  } finally { release.resolve(); }
  const source = page.getByRole("textbox", { name: "Editable source" });
  await expect(source).toBeEmpty();
  await page.getByRole("button", { name: "Recognize text" }).click();
  await expect(source).toHaveValue(/SECOND PHOTO/i, { timeout: 45_000 });
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), Buffer.alloc(12)]);
  await album.setInputFiles({ name: "fixture.heic", mimeType: "image/heic", buffer: heic });
  await expect(page.getByRole("alert")).toContainText("HEIC or HEIF could not be opened");
  await source.fill("Manual text still works");
  await expect(page.getByRole("button", { name: "Translate", exact: true })).toBeEnabled();
});

test("rejects invalid photos and recognizes only the selected region of a pasted photo", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.goto("/image");
  const album = page.locator('input[type=file]:not([capture])');
  // WebKit can cancel the initial preferences GET. Recover once via the session UI
  // before generating the photo. Never retry an upload or OCR operation.
  const retrySession = page.getByRole("alert").filter({ hasText: "The server is unavailable" })
    .getByRole("button", { name: "Retry", exact: true });
  await expect(album.or(retrySession).first()).toBeAttached({ timeout: 20_000 });
  if (await retrySession.isVisible()) await retrySession.click();
  await expect(album).toBeAttached({ timeout: 15_000 });
  const photo = await labelImage(page, "READ THIS LINE\nSKIP THIS LINE");
  await album.setInputFiles({ name: "bad.png", mimeType: "image/png", buffer: Buffer.from("not an image") });
  await expect(page.getByRole("alert")).toContainText("Could not open this image");

  const oversized = Buffer.from(photo);
  oversized.writeUInt32BE(6001, 16);
  await album.setInputFiles({ name: "oversized.png", mimeType: "image/png", buffer: oversized });
  await expect(page.getByRole("alert")).toContainText("6000 pixels");
  await expect(page.getByRole("button", { name: "Recognize text" })).toHaveCount(0);

  const source = page.getByRole("textbox", { name: "Editable source" });
  await source.evaluate((input, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(bytes), character => character.charCodeAt(0))], "pasted.png", { type: "image/png" }));
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    // Supply the fixture explicitly because Firefox drops files from the synthetic event constructor.
    Object.defineProperty(event, "clipboardData", { value: data });
    input.dispatchEvent(event);
  }, photo.toString("base64"));
  const preview = page.getByRole("img", { name: "Photo preview" });
  await expect(preview).toBeVisible();
  await page.getByRole("button", { name: "Crop", exact: true }).click();
  const bounds = (await preview.boundingBox())!;
  await page.mouse.move(bounds.x + 4, bounds.y + 4);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width - 4, bounds.y + bounds.height * 0.48, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole("slider", { name: "Bottom" })).toHaveValue("52");
  await page.getByRole("button", { name: "Recognize text" }).click();
  await expect(source).toHaveValue(/^READ THIS LINE\s*$/i, { timeout: 45_000 });
});

test("distinguishes a blank image from an unavailable OCR language and allows retry", async ({ page, baseURL }, info) => {
  test.skip(info.project.name !== "chromium", "Worker request interception checked in Chromium");
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  const headers = { Origin: baseURL! };
  const current = await (await page.request.get("/api/me/preferences")).json();
  expect((await page.request.patch("/api/me/preferences", { headers, data: { autoTranslate: true } })).ok()).toBeTruthy();
  try {
    await page.goto("/image");
    const posts: string[] = [];
    page.on("request", request => {
      if (request.method() === "POST" && request.url().endsWith("/api/translate")) posts.push(request.postDataJSON().text);
    });
    const album = page.locator('input[type=file]:not([capture])');
    const recognize = page.getByRole("button", { name: "Recognize text" });
    await album.setInputFiles({ name: "blank.png", mimeType: "image/png", buffer: await labelImage(page, "") });
    await recognize.click();
    await expect(page.getByText(/No readable text was found/)).toBeVisible({ timeout: 45_000 });

    const photo = await labelImage(page, "NETWORK RECOVERY");
    await album.setInputFiles({ name: "network.png", mimeType: "image/png", buffer: photo });
    const source = page.getByRole("textbox", { name: "Editable source" });
    const pack = "**/fra.traineddata.gz";
    await page.route(pack, route => route.abort("internetdisconnected"));
    await page.getByLabel("OCR language").selectOption("fra+eng");
    // Start OCR before the manual edit's auto-translate debounce expires.
    await source.fill("Keep this manual correction");
    await recognize.click();
    await expect(page.getByText(/Could not load the OCR language data/)).toBeVisible({ timeout: 45_000 });
    await expect(source).toHaveValue("Keep this manual correction");
    expect(posts).toEqual([]);
    await page.unroute(pack);
    await recognize.click();
    await expect(source).toHaveValue(/NETWORK RECOVERY/i, { timeout: 45_000 });
    await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue(mockText);
    expect(posts).toEqual(["NETWORK RECOVERY"]);
  } finally {
    await page.request.patch("/api/me/preferences", { headers, data: { autoTranslate: current.autoTranslate } });
  }
});

test("an unresponsive photo encoder times out and preview failure keeps manual input available", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.goto("/image");
  const photo = await labelImage(page, "AFTER TIMEOUT");
  const album = page.locator('input[type=file]:not([capture])');
  await album.setInputFiles({ name: "timeout.png", mimeType: "image/png", buffer: photo });
  const source = page.getByRole("textbox", { name: "Editable source" });
  const recognize = page.getByRole("button", { name: "Recognize text", exact: true });
  await expect(recognize).toBeEnabled();
  await page.evaluate(() => {
    const nativeToBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = () => {
      HTMLCanvasElement.prototype.toBlob = nativeToBlob;
    };
    const nativeTimeout = AbortSignal.timeout;
    AbortSignal.timeout = delay => {
      if (delay !== 90_000) return nativeTimeout.call(AbortSignal, delay);
      AbortSignal.timeout = nativeTimeout;
      return nativeTimeout.call(AbortSignal, 150);
    };
  });
  await source.fill("Keep this draft");
  await recognize.click();
  await expect(page.getByText(/Local text recognition timed out/)).toBeVisible();
  await expect(source).toHaveValue("Keep this draft");
  await recognize.click();
  await expect(source).toHaveValue(/AFTER TIMEOUT/i, { timeout: 45_000 });

  await page.evaluate(() => {
    const nativeGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = () => {
      HTMLCanvasElement.prototype.getContext = nativeGetContext;
      return null;
    };
  });
  await album.setInputFiles({ name: "preview-failure.png", mimeType: "image/png", buffer: photo });
  await expect(page.getByRole("alert")).toContainText("Could not display the preview");
  await source.fill("Use manual input");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toHaveValue(mockText);
});

test("signing out during an OCR download closes the worker and clears the photo for the next account", async ({ page, baseURL, playwright }, info) => {
  test.skip(info.project.name !== "chromium", "Worker request interception checked in Chromium");
  const origin = baseURL!;
  const admin = await playwright.request.newContext({
    baseURL: origin, extraHTTPHeaders: { Origin: origin, Cookie: `translator=${browserAdminSession}` },
  });
  const register = async () => {
    const [invite] = await (await admin.post("/api/admin/invites", { data: {} })).json();
    const username = "photo-" + crypto.randomUUID().slice(0, 8);
    const response = await page.request.post("/api/auth/register", { headers: { Origin: origin }, data: {
      username, password, confirmPassword: password, inviteCode: invite.code,
    } });
    expect(response.status()).toBe(201);
    return username;
  };
  try {
    const firstAccount = await register();
    await page.goto("/image");
    const album = page.locator('input[type=file]:not([capture])');
    await album.setInputFiles({ name: "first-session.png", mimeType: "image/png", buffer: await labelImage(page, "FIRST SESSION ONLY") });
    const release = Promise.withResolvers<void>();
    const pack = "**/eng.traineddata.gz";
    await page.route(pack, async route => {
      await release.promise;
      await route.continue().catch(() => {});
    });
    const requesting = page.waitForRequest(pack);
    const workers = () => page.workers().filter(worker => worker.url().includes("/ocr-v7/"));
    try {
      await page.getByRole("button", { name: "Recognize text", exact: true }).click();
      await requesting;
      expect(workers()).toHaveLength(1);
      await page.getByRole("button", { name: `Account menu for ${firstAccount}` }).click();
      await page.getByRole("menuitem", { name: "Sign out" }).click();
      await expect(page).toHaveURL(/\/login$/);
      await expect.poll(() => workers().length).toBe(0);
    } finally {
      release.resolve();
    }
    const secondAccount = await register();
    expect(secondAccount).not.toBe(firstAccount);
    await page.goto("/image");
    await expect(page.getByRole("button", { name: `Account menu for ${secondAccount}` })).toBeVisible();
    await expect(page.getByRole("img", { name: "Photo preview" })).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Editable source" })).toBeEmpty();
    await expect(page.getByRole("textbox", { name: "Translation", exact: true })).toBeEmpty();
    expect(workers()).toHaveLength(0);
  } finally { await admin.dispose(); }
});

test("stopping image translation preserves the text and permits an explicit retry", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.goto("/image");
  const source = page.getByRole("textbox", { name: "Editable source" });
  const output = page.getByRole("textbox", { name: "Translation", exact: true });
  await source.fill("Keep the corrected text");
  const release = Promise.withResolvers<void>();
  const firstRouteDone = Promise.withResolvers<void>();
  const endpoint = "**/api/translate";
  await page.route(endpoint, async route => {
    await release.promise;
    await route.abort().catch(() => {});
    firstRouteDone.resolve();
  }, { times: 1 });
  const sent = page.waitForRequest(endpoint);
  try {
    await page.getByRole("button", { name: "Translate", exact: true }).click();
    expect((await sent).postDataJSON()).toMatchObject({ text: "Keep the corrected text", saveHistory: false });
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(page.getByText(/Stopped\. Resume from this section/)).toBeVisible();
    await expect(source).toHaveValue("Keep the corrected text");
    await expect(output).toBeEmpty();
  } finally {
    release.resolve();
  }
  await firstRouteDone.promise;
  const resumed = page.waitForResponse(response => new URL(response.url()).pathname === "/api/translate" &&
    response.request().method() === "POST" && response.ok());
  await page.getByRole("button", { name: "Resume translation", exact: true }).click();
  await resumed;
  await expect(output).toHaveValue(mockText);
});
