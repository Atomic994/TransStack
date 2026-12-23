import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "allow" });

async function activateServiceWorker(page: Page) {
  await page.goto("/login");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

test("exposes installable web app metadata and all manifest icon sizes", async ({ page, request }) => {
  await page.goto("/login");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
  await expect(page.locator('meta[name="theme-color"]')).toHaveCount(2);
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute("content", "yes");
  await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute("content", "default");
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "TransStack");
  await expect(page.locator('meta[name="mobile-web-app-capable"]')).toHaveAttribute("content", "yes");

  const response = await request.get("/manifest.webmanifest");
  expect(response.ok()).toBeTruthy();
  expect(response.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = await response.json() as {
    name: string; short_name: string; start_url: string; scope: string; display: string;
    theme_color: string; background_color: string;
    icons: { src: string; sizes: string; type: string; purpose: string }[];
  };
  expect(manifest).toMatchObject({
    name: "译桌 · TransStack",
    short_name: "TransStack",
    start_url: "./",
    scope: "./",
    display: "standalone",
    theme_color: "#0842a0",
    background_color: "#fcfdff",
  });
  for (const icon of manifest.icons) {
    const asset = await request.get(icon.src);
    expect(asset.ok()).toBeTruthy();
    expect(asset.headers()["content-type"]).toContain("image/png");
    const bytes = await asset.body();
    const [width, height] = icon.sizes.split("x").map(Number);
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([width, height]);
  }
});

test("registers the versioned service worker and serves the cached shell offline", async ({ page, context }) => {
  await activateServiceWorker(page);
  const registration = await page.evaluate(async () => {
    const current = await navigator.serviceWorker.ready;
    return { scope: current.scope, scriptURL: current.active?.scriptURL, state: current.active?.state };
  });
  expect(registration.scope).toBe("http://localhost:5270/");
  expect(registration.scriptURL).toBe("http://localhost:5270/sw.js");
  expect(registration.state).toBe("activated");

  const cacheSnapshot = await page.evaluate(async () => {
    const result: Record<string, string[]> = {};
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      result[name] = (await cache.keys()).map(request => new URL(request.url).pathname);
    }
    return result;
  });
  const appCacheName = Object.keys(cacheSnapshot).find(name => name.startsWith("transstack-pwa-app-"));
  expect(appCacheName).toBeTruthy();
  const appEntries = cacheSnapshot[appCacheName!];
  expect(appEntries).toContain("/");
  expect(appEntries).toContain("/manifest.webmanifest");
  expect(appEntries).toContain("/icons/icon-192.png");
  expect(appEntries.some(path => path.startsWith("/assets/") && path.endsWith(".js"))).toBeTruthy();
  expect(Object.values(cacheSnapshot).flat().some(path => path.startsWith("/api"))).toBeFalsy();

  await context.setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.getElementById("app-splash"));
  await expect(page.locator("#root")).not.toBeEmpty();
  await context.setOffline(false);
});

test("captures beforeinstallprompt and opens the install flow from the app button", async ({ page }) => {
  await page.goto("/login");
  const prevented = await page.evaluate(() => {
    const state = window as Window & { __pwaPromptCalls?: number };
    state.__pwaPromptCalls = 0;
    const event = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(event, {
      prompt: async () => { state.__pwaPromptCalls = (state.__pwaPromptCalls ?? 0) + 1; },
      userChoice: Promise.resolve({ outcome: "dismissed", platform: "web" }),
    });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBeTruthy();
  const install = page.getByRole("button", { name: "Install app" });
  await expect(install).toBeVisible();
  await install.click();
  await expect(install).toHaveCount(0);
  await expect.poll(async () =>
    page.evaluate(() => (window as Window & { __pwaPromptCalls?: number }).__pwaPromptCalls)
  ).toBe(1);
});

test("Chrome reports no manifest or installability errors", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "chromium", "Chrome DevTools Protocol is Chromium-only");
  await activateServiceWorker(page);
  const cdp = await context.newCDPSession(page);
  const manifest = await cdp.send("Page.getAppManifest") as { errors: unknown[] };
  expect(manifest.errors).toEqual([]);
  const installability = await cdp.send("Page.getInstallabilityErrors") as { installabilityErrors: unknown[] };
  expect(installability.installabilityErrors).toEqual([]);
});
