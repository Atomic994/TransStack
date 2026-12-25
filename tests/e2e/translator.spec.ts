import { expect, test } from "@playwright/test";
import { createHash, randomBytes } from "node:crypto";
import { mockText, password } from "../fixtures.ts";
import { browserAdminSession } from "../unsplash-fixture.ts";

test("invited account translates, restores history and signs out across widths", async ({ page, playwright }, info) => {
  const origin = "http://localhost:5270";
  const admin = await playwright.request.newContext({ baseURL: origin, extraHTTPHeaders: { Origin: origin } });
  try {
    const login = await admin.post("/api/auth/login", { data: { username: "e2e-admin", password } });
    expect(login.ok()).toBeTruthy();
    const create = await admin.post("/api/admin/invites", { data: { maxUses: 1 } });
    expect(create.ok()).toBeTruthy();
    const invitation = (await create.json())[0].code;
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
    await page.getByRole("link", { name: "Register with invitation" }).click();
    await expect(page).toHaveURL(/\/register$/);
    await expect(page.getByRole("heading", { name: "Create an account", exact: true })).toBeVisible();
    const username = "e2e-" + info.project.name + "-" + info.repeatEachIndex;
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.getByLabel("Invitation code").fill(invitation);
    await expect(page.getByLabel("Username")).toHaveValue(username);
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue(password);
    await expect(page.getByLabel("Confirm password")).toHaveValue(password);
    await page.getByRole("button", { name: "Create an account" }).click();
    await expect(page).toHaveURL(origin + "/", { timeout: 25_000 });
    await expect(page.getByRole("heading", { name: "Text translation" })).toBeVisible();
    const account = page.getByRole("button", { name: `Account menu for ${username}` });
    await page.getByRole("button", { name: "Translation options" }).click();
    await expect(page.getByLabel("Model", { exact: true })).toHaveValue(/^[\w-]{36}$/);
    await page.keyboard.press("Escape");
    await account.click();
    await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("link", { name: "Administration", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "History and privacy" }).click();
    page.once("dialog", dialog => dialog.accept());
    await page.getByLabel("Save cloud history").click();
    await expect(page.getByLabel("Save cloud history")).toBeChecked();
    await expect(page.getByRole("status")).toContainText("Saved");
    await page.getByRole("button", { name: "Appearance and language" }).click();
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await expect(page.locator("html")).toHaveClass("dark");
    await page.getByRole("button", { name: "Light · Lavender", exact: true }).click();
    await expect(page.locator("html")).not.toHaveClass("dark");
    await expect(page.getByRole("status")).toContainText("Saved");
    await page.getByRole("link", { name: "Close settings" }).click();
    const source = page.getByRole("textbox", { name: "Source text" });
    await source.fill("This is an English fixture for browser testing.");
    await source.press("Control+Enter");
    const output = page.getByRole("textbox", { name: "Translation", exact: true });
    await expect(output).toHaveValue(mockText);
    await expect(page.getByRole("button", { name: "Translate", exact: true })).toBeEnabled();
    for (const width of [1440, 768, 390, 360]) {
      await page.setViewportSize({ width, height: 860 });
      await expect(page.getByRole("button", { name: "Translate", exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (info.project.name === "chromium" && (width === 1440 || width === 390)) {
        await page.screenshot({ path: info.outputPath("translator-" + width + ".png"), fullPage: true });
      }
    }
    const targetLanguage = page.getByRole("button", { name: /^Target language:/ });
    await targetLanguage.click();
    await page.getByRole("searchbox", { name: "Search languages" }).fill("Deutsch");
    await expect(page.getByRole("dialog").getByRole("button", { name: "German", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(targetLanguage).toBeFocused();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Favorite translation" }).click();
    await expect(page.getByRole("button", { name: "Favorite translation" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("navigation", { name: "Site navigation" }).getByRole("link", { name: "Library" }).click();
    await page.getByRole("link", { name: "Favorites", exact: true }).click();
    await page.getByRole("button", { name: "Restore", exact: true }).click();
    await expect(output).toHaveValue(mockText);
    await page.goto("/admin");
    await expect(page.getByRole("alert")).toContainText("administrator");
    await account.click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect(await page.evaluate(() => Object.values(localStorage).join(" "))).not.toContain(mockText);
  } finally { await admin.dispose(); }
});

test("language menus search both sides and stay usable on a narrow screen", async ({ page }, info) => {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: "http://localhost:5270" }]);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");
  const source = page.getByRole("button", { name: /^Source language:/ });
  const target = page.getByRole("button", { name: /^Target language:/ });
  const sourceMenu = page.getByRole("dialog", { name: "Choose source language" });
  const targetMenu = page.getByRole("dialog", { name: "Choose target language" });
  const search = page.getByRole("searchbox", { name: "Search languages" });
  await source.press("Enter");
  await expect(sourceMenu.getByRole("button", { name: "Detect language", exact: true })).toBeVisible();
  expect(await sourceMenu.getByRole("button").count()).toBeGreaterThan(100);
  await expect(search).toBeFocused();
  await expect(sourceMenu.locator(".language-options-group").getByRole("button")).toHaveText([
    "Chinese (Simplified)", "Traditional Chinese", "Chinese (Cantonese)", "Early Modern Vernacular Chinese",
    "Modern Vernacular Chinese", "Classical Chinese",
  ]);
  await search.fill("繁体中文");
  await expect(sourceMenu.getByRole("button", { name: "Traditional Chinese", exact: true })).toBeVisible();
  await search.fill("modern vernacular");
  await expect(sourceMenu.getByRole("button", { name: "Modern Vernacular Chinese", exact: true })).toBeVisible();
  await search.fill("古文");
  await expect(sourceMenu.getByRole("button", { name: "Classical Chinese", exact: true })).toBeVisible();
  await search.fill("nihongo");
  await search.press("ArrowDown");
  const japanese = sourceMenu.getByRole("button", { name: "Japanese", exact: true });
  await expect(japanese).toBeFocused();
  await japanese.press("Enter");
  await expect(source).toHaveAccessibleName("Source language: Japanese");
  await expect(source).toBeFocused();
  await source.click();
  await expect(sourceMenu.getByRole("heading", { name: "Recently used" })).toBeVisible();
  await expect(sourceMenu.getByRole("button", { name: "Japanese", exact: true })).toHaveAttribute("aria-pressed", "true");
  await target.click();
  await expect(sourceMenu).toHaveCount(0);
  await expect(targetMenu.getByRole("button", { name: "Detect language", exact: true })).toHaveCount(0);
  await search.fill("Base64");
  await expect(targetMenu.getByRole("status")).toHaveText("No matching languages");
  await search.fill("二进制");
  await expect(targetMenu.getByRole("status")).toHaveText("No matching languages");
  await search.fill("fr-CA");
  await search.press("Enter");
  await expect(target).toHaveAccessibleName("Target language: Canadian French");
  await page.getByRole("button", { name: "Swap languages" }).click();
  await expect(source).toHaveAccessibleName("Source language: Canadian French");
  await expect(target).toHaveAccessibleName("Target language: Japanese");
  await target.click();
  const bounds = await targetMenu.boundingBox();
  expect(bounds?.width).toBeGreaterThan(260);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  if (info.project.name === "chromium") await page.screenshot({ path: info.outputPath("mobile-language-picker.png") });
  await page.getByRole("heading", { name: "Text translation" }).click();
  await expect(targetMenu).toHaveCount(0);

  const header = page.getByRole("banner");
  const moreTools = header.getByRole("button", { name: "More tools" });
  const sidebar = page.getByRole("dialog", { name: "More tools" });
  const modes = page.getByRole("main").getByRole("navigation", { name: "Translation modes" });
  await expect(modes).toHaveCount(0);
  expect((await moreTools.boundingBox())!.x).toBeLessThan((await header.getByRole("link", { name: "TransStack", exact: true }).boundingBox())!.x);
  await moreTools.press("Enter");
  await expect(sidebar.getByRole("link", { name: "Text", exact: true })).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  await expect(moreTools).toBeFocused();
  for (const [label, path, title] of [
    ["Image", "/image", "Image translation"],
    ["Document", "/document", "Document translation"],
    ["Compare", "/compare", "Compare models"],
  ]) {
    await moreTools.click();
    await sidebar.getByRole("link", { name: label, exact: true }).click();
    await expect(sidebar).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await target.click();
    await expect(targetMenu.getByRole("heading", { name: "All languages" })).toBeVisible();
    await targetMenu.getByRole("button", { name: "Close language list" }).click();
    await expect(targetMenu).toHaveCount(0);
  }
  await moreTools.click();
  await sidebar.getByRole("link", { name: "Browser extension", exact: true }).click();
  await expect(page).toHaveURL(/\/extensions$/);
  await expect(sidebar).toHaveCount(0);
  await expect(page.getByText("This account has no paired devices.")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  const translate = header.getByRole("navigation", { name: "Site navigation" }).getByRole("link", { name: "Translate" });
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 860 });
    await expect(modes).toHaveCount(0);
    await expect(translate).toHaveCSS("color", "rgb(8, 66, 160)");
    await expect(translate).toHaveCSS("background-color", "rgb(211, 227, 253)");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await moreTools.click();
    const currentMode = sidebar.getByRole("link", { name: "Browser extension", exact: true });
    await expect(currentMode).toHaveAttribute("aria-current", "page");
    await expect(currentMode).toHaveCSS("background-color", "rgb(211, 227, 253)");
    await page.keyboard.press("Escape");
  }
  await translate.click();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Text translation" })).toBeVisible();
  await expect(sidebar).toHaveCount(0);
  const expand = page.getByRole("button", { name: "Choose target language", exact: true });
  await expand.click();
  await expect(search).toBeFocused();
  await search.fill("fr_CA");
  await search.press("Enter");
  await expect(target).toHaveAccessibleName("Target language: Canadian French");
  await expect(expand).toBeFocused();

  const targetSide = page.locator('[data-language-side="target"]');
  const underline = targetSide.locator(".language-indicator");
  await expect.poll(async () => Math.abs((await underline.boundingBox())!.x - (await target.boundingBox())!.x)).toBeLessThan(1);
  const previousX = (await underline.boundingBox())!.x;
  const middleX = await targetSide.getByRole("button", { name: "English", exact: true }).evaluate(button => {
    const line = button.parentElement!.querySelector(".language-indicator")!;
    button.click();
    return new Promise<number | null>(resolve => requestAnimationFrame(() => {
      const animation = line.getAnimations()[0];
      if (!animation) { resolve(null); return; }
      animation.currentTime = Number(animation.effect?.getTiming().duration) / 2;
      resolve(line.getBoundingClientRect().left);
    }));
  });
  expect(middleX).not.toBeNull();
  await expect(target).toHaveAccessibleName("Target language: English");
  await expect.poll(async () => Math.abs((await underline.boundingBox())!.x - (await target.boundingBox())!.x)).toBeLessThan(1);
  expect(middleX!).toBeGreaterThan((await underline.boundingBox())!.x);
  expect(middleX!).toBeLessThan(previousX);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await targetSide.getByRole("button", { name: "Spanish", exact: true }).click();
  await expect(target).toHaveAccessibleName("Target language: Spanish");
  expect(await underline.evaluate(line => line.getAnimations().length)).toBe(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await target.click();
  await search.fill("Japanese");
  const middleWidth = await targetMenu.getByRole("button", { name: "Japanese", exact: true }).evaluate(button => {
    const line = document.querySelector('[data-language-side="target"] .language-indicator')!;
    button.click();
    return new Promise<number | null>(resolve => requestAnimationFrame(() => {
      const animation = line.getAnimations()[0];
      if (!animation) { resolve(null); return; }
      animation.currentTime = Number(animation.effect?.getTiming().duration) / 2;
      resolve(line.getBoundingClientRect().width);
    }));
  });
  expect(middleWidth).not.toBeNull();
  await expect(target).toHaveAccessibleName("Target language: Japanese");
  const finalWidth = (await target.boundingBox())!.width;
  expect(middleWidth!).toBeLessThan(finalWidth - 5);
  await expect.poll(async () => (await underline.boundingBox())!.width).toBeCloseTo(finalWidth, 0);

  const sourceText = page.getByRole("textbox", { name: "Source text", exact: true });
  const sourcePanel = sourceText.locator("..");
  await page.keyboard.press("Tab");
  await sourceText.focus();
  await expect(sourceText).toBeFocused();
  await expect(sourceText).toHaveCSS("outline-style", "none");
  await expect(sourcePanel).toHaveCSS("border-top-left-radius", "14px");
  await expect(sourcePanel).toHaveCSS("border-top-right-radius", "14px");
  await expect(sourcePanel).toHaveCSS("border-top-color", "rgb(8, 66, 160)");
});

test("extension page manages pairing and devices without duplicating text translation", async ({ page }, info) => {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: "http://localhost:5270" }]);
  await page.goto("/extensions");
  await expect(page.getByRole("heading", { name: "Browser extension", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pairing and page translation", exact: true })).toBeVisible();
  await expect(page.locator(".extension-feature-chips, .extension-scope-note")).toHaveCount(0);
  await expect(page.getByText("This page does not fetch URLs or open pages for you.", { exact: false })).toHaveCount(0);
  const aboutExtension = page.getByRole("button", { name: "About the browser extension" });
  await expect(aboutExtension).toBeVisible();
  await aboutExtension.click();
  await expect(page.getByText("This page does not fetch URLs or open pages for you.", { exact: false })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Text translation", exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Source text", exact: true })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "Instant translate", exact: true })).toHaveCount(0);
  await expect(page.getByText("This account has no paired devices.", { exact: true })).toBeVisible();
  const copyOrigin = page.getByRole("button", { name: "Copy", exact: true });
  await expect(copyOrigin).toBeVisible();
  await copyOrigin.click();
  await expect(page.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 860 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (info.project.name === "chromium" && (width === 1440 || width === 390)) {
      await page.screenshot({ path: info.outputPath(`extension-page-${width}.png`), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1440, height: 860 });
  const subtitle = page.locator(".extension-subtitle");
  const subtitleLayout = await subtitle.evaluate(element => {
    const style = getComputedStyle(element);
    return { height: element.getBoundingClientRect().height, lineHeight: Number.parseFloat(style.lineHeight) };
  });
  expect(subtitleLayout.height).toBeLessThan(subtitleLayout.lineHeight * 1.6);
});

test("browser extension login redirects through the site and authorizes without a code", async ({ page, playwright }, info) => {
  const origin = "http://localhost:5270";
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const request = await playwright.request.newContext({ baseURL: origin });
  try {
    const started = await request.post("/api/extension/v1/pairings", { data: { challenge } });
    expect(started.status()).toBe(201);
    const pairing = await started.json() as { id: string };

    await page.goto(`/login?extension=1#pair=${pairing.id}`);
    await expect(page).toHaveURL(new RegExp(`/login\\?extension=1#pair=${pairing.id}$`));
    await page.getByLabel("Username").fill("e2e-admin");
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(page).toHaveURL(new RegExp(`/extensions#pair=${pairing.id}$`), { timeout: 25_000 });
    await expect(page.getByText("Authorization is complete. You can close this page; the extension will connect automatically.", { exact: true }))
      .toBeVisible({ timeout: 25_000 });
    await expect(page.getByText(pairing.id.slice(0, 8), { exact: false })).toHaveCount(0);

    const redeemed = await request.post(`/api/extension/v1/pairings/${pairing.id}/redeem`, { data: { verifier } });
    expect(redeemed.status()).toBe(200);
    const connected = await redeemed.json() as { token: string; deviceId: string; expiresAt: number };
    expect(connected.token).toMatch(/^[\w-]{43}$/);
    await page.goto("/extensions");
    const extend = page.getByRole("button", { name: /^Extend device [A-F0-9]{8} by 30 days$/ });
    const revoke = page.getByRole("button", { name: "Revoke", exact: true });
    await expect(extend).toBeVisible();
    await expect(revoke).toBeVisible();
    const revokeBox = await revoke.boundingBox();
    expect(revokeBox!.width).toBeGreaterThan(56);
    expect(revokeBox!.height).toBeLessThan(48);
    const extensionResponse = page.waitForResponse(response =>
      response.url().endsWith(`/api/extension-devices/${connected.deviceId}/extend`) && response.request().method() === "POST");
    await extend.click();
    expect((await extensionResponse).status()).toBe(200);
    const reloaded = await page.evaluate(async deviceId => {
      const response = await fetch("/api/extension-devices");
      const body = await response.json() as { devices: Array<{ id: string; expiresAt: number }> };
      return body.devices.find(device => device.id === deviceId);
    }, connected.deviceId);
    expect(reloaded!.expiresAt).toBeGreaterThanOrEqual(connected.expiresAt + 29 * 86_400_000);
    const revoked = await page.evaluate(async deviceId => {
      const response = await fetch(`/api/extension-devices/${deviceId}`, { method: "DELETE" });
      return response.status;
    }, connected.deviceId);
    expect(revoked).toBe(204);
    if (info.project.name === "chromium") await page.screenshot({ path: info.outputPath("extension-login-complete.png"), fullPage: true });
  } finally {
    await request.dispose();
  }
});

test("domain labels follow the interface language while custom names and request ids are preserved", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.addInitScript(() => localStorage.setItem("i18nextLng", "zh-CN"));
  await page.route("**/api/domains", async route => {
    const response = await route.fetch();
    const domains = (await response.json() as { id: string; name: string }[]).map(domain =>
      domain.id === "education" ? { ...domain, name: "School Handbook" } : domain);
    await route.fulfill({ response, json: [...domains, { id: "fixture-domain", name: "General" }] });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "翻译选项" }).click();
  const domain = page.getByLabel("领域", { exact: true });
  await expect(domain.locator("option")).toHaveCount(8);
  const expectedLabels = {
    general: "通用", medical: "医疗", finance: "金融", education: "School Handbook",
    legal: "法律", it: "信息技术", commerce: "电子商务", "fixture-domain": "General",
  };
  for (const [id, label] of Object.entries(expectedLabels)) {
    await expect(domain.locator(`option[value="${id}"]`)).toHaveText(label);
  }
  await domain.selectOption("medical");
  await page.getByRole("heading", { name: "文本翻译" }).click();
  const source = page.getByRole("textbox", { name: "原文", exact: true });
  const request = page.waitForRequest(candidate => candidate.method() === "POST" && candidate.url().endsWith("/api/translate"));
  await source.fill("Fixture text for a medical document.");
  await source.press("Control+Enter");
  expect((await request).postDataJSON()).toMatchObject({ domainId: "medical" });
  await expect(page.getByRole("textbox", { name: "译文", exact: true })).toHaveValue(mockText);
  await page.goto("/admin?tab=domains");
  await expect(page).toHaveURL(/\/settings\?section=translation$/);
  await expect(page.getByRole("heading", { name: "领域模板", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /展开领域模板列表/ })).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("教育", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /展开领域模板列表/ }).click();
  await expect(page.getByRole("button", { name: /收起领域模板列表/ })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("教育", { exact: true })).toBeVisible();
  await expect(page.getByText("医疗", { exact: true })).toBeVisible();
});
