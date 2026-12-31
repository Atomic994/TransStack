import { expect, test, type Page } from "@playwright/test";
import { key, mockOrigin, password } from "../fixtures.ts";
import { browserAdminSession } from "../unsplash-fixture.ts";

async function adminPage(page: Page, baseURL: string) {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL }]);
}

test("settings editors open in place with compact action buttons", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/login");
  await page.getByLabel("Username", { exact: true }).fill("e2e-admin");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login$/);

  await page.goto("/settings?section=translation");
  await page.getByRole("button", { name: "New prompt template", exact: true }).click();
  const promptEditor = page.locator(".settings-editor");
  await expect(page.getByRole("heading", { name: "New prompt template", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "New prompt template", exact: true })).toHaveCount(0);
  const actionWidths = await promptEditor.locator(".settings-editor-actions button").evaluateAll(buttons =>
    buttons.map(button => button.getBoundingClientRect().width));
  expect(actionWidths).toHaveLength(2);
  expect(actionWidths.every(width => width >= 80 && width <= 140)).toBeTruthy();

  const name = "Editor layout " + crypto.randomUUID().slice(0, 6);
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByLabel("Template content", { exact: true }).fill("Improve {{text}}");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const record = page.locator(".admin-record").filter({ hasText: name });
  await expect(record).toBeVisible();
  await record.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(record).toHaveClass(/is-editing/);
  await expect(record.locator("xpath=following-sibling::*[1]")).toHaveClass(/settings-editor/);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator(".settings-editor")).toHaveCount(0);
  page.on("dialog", dialog => dialog.accept());
  await record.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(record).toHaveCount(0);

  await page.goto("/admin?tab=providers");
  const provider = page.locator(".admin-record").filter({ hasText: "Fixture gateway" });
  await provider.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(provider).toHaveClass(/is-editing/);
  await expect(provider.locator("xpath=following-sibling::*[1]")).toHaveClass(/settings-editor/);
  await expect(page.getByRole("heading", { name: "Edit provider", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator(".settings-editor")).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin?tab=models");
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Edit model", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test("provider editor tests unsaved values and shows upstream status", async ({ page, baseURL }) => {
  await adminPage(page, baseURL!);
  await page.goto("/admin?tab=providers");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByLabel("Name", { exact: true }).fill("NewAPI draft");
  await page.getByLabel("API base URL", { exact: true }).fill(mockOrigin + "/v1");
  await page.getByLabel("API key", { exact: true }).fill(key);
  await page.getByRole("button", { name: "Test", exact: true }).click();
  const result = page.locator(".settings-editor .provider-test-result");
  await expect(result).toBeVisible();
  await expect(result).toContainText("Test passed");
  await expect(result).toContainText("HTTP 200");
  await expect(result).toContainText("1 model");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator(".settings-editor")).toHaveCount(0);
});

test("trusted origins can be added, disabled, edited and deleted", async ({ page, baseURL }) => {
  await adminPage(page, baseURL!);
  await page.goto("/admin?tab=trusted");
  await expect(page.locator("#trusted-origins-heading")).toHaveText("Trusted origins");

  const builtins = page.locator(".trusted-origin-grid");
  await expect(builtins).toContainText("Mathpix");
  await expect(builtins).toContainText("https://api.mathpix.com");
  await expect(builtins).toContainText("https://api.openai.com");

  await page.getByRole("button", { name: "Add trusted origin", exact: true }).click();
  await page.getByLabel("Trusted origin (HTTPS)", { exact: true }).fill("http://bad.example");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Enter a valid public HTTPS origin");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  await page.getByRole("button", { name: "Add trusted origin", exact: true }).click();
  await page.getByLabel("Trusted origin (HTTPS)", { exact: true }).fill("https://custom.example/v1");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const record = page.locator(".admin-record").filter({ hasText: "https://custom.example" });
  await expect(record).toBeVisible();
  await expect(record).toContainText("Enabled");

  await record.getByRole("button", { name: "Disable", exact: true }).click();
  await expect(record).toContainText("Disabled");

  await record.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Trusted origin (HTTPS)", { exact: true }).fill("https://moved.example");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const moved = page.locator(".admin-record").filter({ hasText: "https://moved.example" });
  await expect(moved).toBeVisible();
  await expect(moved).toContainText("Disabled");

  page.on("dialog", dialog => dialog.accept());
  await moved.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(moved).toHaveCount(0);
});

test("domain template disclosure sits above the create action", async ({ page, baseURL }) => {
  await adminPage(page, baseURL!);
  await page.goto("/settings?section=translation");
  const domain = page.locator('section[aria-labelledby="domain-templates-heading"]');
  const disclosure = domain.locator(".disclosure-button");
  const create = domain.getByRole("button", { name: "New domain template", exact: true });
  await expect(disclosure).toContainText("Show domain templates");
  const disclosureBox = await disclosure.boundingBox();
  const createBox = await create.boundingBox();
  expect(disclosureBox!.y).toBeLessThan(createBox!.y);

  await disclosure.click();
  await expect(disclosure).toContainText("Hide domain templates");
  await expect(domain.locator(".admin-record").first()).toBeVisible();
  await create.click();
  await expect(domain.getByRole("heading", { name: "New domain template", exact: true })).toBeVisible();
  await expect(domain.getByRole("button", { name: "New domain template", exact: true })).toHaveCount(0);
  const editor = domain.locator(".settings-editor");
  const editorBox = await editor.boundingBox();
  const disclosureAfterOpen = await disclosure.boundingBox();
  expect(disclosureAfterOpen!.y).toBeLessThan(editorBox!.y);
});

test("site settings card aligns actions and adapts to mobile", async ({ page, baseURL }) => {
  await adminPage(page, baseURL!);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin?tab=settings&section=site");
  const card = page.locator(".settings-group-card:not([hidden])");
  await expect(page.locator(".settings-content > h2")).toHaveText("Site settings");
  await expect(card).toBeVisible();

  const input = card.getByLabel("Site name");
  const reset = card.getByRole("button", { name: "Use default site name" });
  const inputBox = (await input.boundingBox())!;
  const resetBox = (await reset.boundingBox())!;
  expect(resetBox.x).toBeGreaterThan(inputBox.x + inputBox.width);
  expect(Math.abs((inputBox.y + inputBox.height) - (resetBox.y + resetBox.height))).toBeLessThanOrEqual(2);
  expect(Math.round(resetBox.height)).toBe(Math.round(inputBox.height));

  const save = card.getByRole("button", { name: "Save settings" });
  await expect(save).toBeDisabled();
  const cardBox = (await card.boundingBox())!;
  const saveBox = (await save.boundingBox())!;
  expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(cardBox.y + cardBox.height);

  const flags = card.locator(".site-settings-flags");
  expect(await flags.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(" ").length)).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => flags.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(" ").length)).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test("only translation settings load the shared model list", async ({ page, baseURL }) => {
  await adminPage(page, baseURL!);
  let requests = 0;
  page.on("request", request => {
    if (new URL(request.url()).pathname.endsWith("/models")) requests++;
  });
  await page.goto("/settings?section=appearance");
  await expect(page.locator(".settings-content select").first()).toBeVisible();
  expect(requests).toBe(0);
  await page.goto("/settings?section=translation");
  await expect(page.getByRole("button", { name: "New prompt template", exact: true })).toBeVisible();
  await expect(page.locator(".settings-card select").first().locator("option").nth(1)).toBeAttached();
  expect(requests).toBe(1);
});

test("two tabs merge model pins and receive preference changes without reloading", async ({ page, baseURL }) => {
  await adminPage(page, baseURL!);
  const other = await page.context().newPage();
  const initial = await (await page.request.get("/api/me/preferences")).json();
  const pin = (tab: Page, suffix = "") => tab.getByRole("checkbox", { name: "Fixture Translator" + suffix, exact: true });
  const auto = (tab: Page) => tab.getByRole("checkbox", { name: "Auto-translate after typing" });
  const save = (data: object) => page.request.patch("/api/me/preferences", { headers: { Origin: baseURL! }, data });
  try {
    await save({ pinned: [], autoTranslate: false });
    for (const tab of [page, other]) {
      await tab.goto("/settings?section=translation");
      await expect(pin(tab)).toBeVisible();
    }
    await Promise.all([pin(page).check(), pin(other, " B").check()]);
    for (const tab of [page, other]) {
      await expect(pin(tab)).toBeChecked();
      await expect(pin(tab, " B")).toBeChecked();
    }
    await pin(page).uncheck();
    await expect(pin(other)).not.toBeChecked();
    await auto(other).check();
    await expect(auto(page)).toBeChecked();
    await page.reload();
    await expect(pin(page, " B")).toBeChecked();
    await expect(pin(page)).not.toBeChecked();
  } finally {
    await other.close();
    await save({ pinned: initial.pinned, autoTranslate: initial.autoTranslate });
  }
});
