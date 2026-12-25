import { expect, test } from "@playwright/test";
import { browserAdminSession } from "../unsplash-fixture.ts";

test("Arabic Radix selects use rtl direction and logical item indicators", async ({ page }) => {
  await page.setViewportSize({ width: 834, height: 720 });
  await page.addInitScript(() => localStorage.setItem("i18nextLng", "ar"));
  await page.goto("/login");

  const trigger = page.locator(".auth-options button[role=combobox]").first();
  await trigger.click();
  const menu = page.locator(".auth-select-content");
  await expect(menu).toHaveAttribute("dir", "rtl");
  await expect(menu).toHaveCSS("direction", "rtl");

  const option = page.getByRole("option", { name: "العربية", exact: true });
  const indicator = option.locator('[data-slot="select-item-indicator"]');
  await expect(option).toBeVisible();
  const [triggerBox, menuBox, optionBox, indicatorBox] = await Promise.all([
    trigger.boundingBox(), menu.boundingBox(), option.boundingBox(), indicator.boundingBox(),
  ]);
  expect(triggerBox).not.toBeNull();
  expect(menuBox).not.toBeNull();
  expect(optionBox).not.toBeNull();
  expect(indicatorBox).not.toBeNull();
  expect(Math.abs(menuBox!.x - triggerBox!.x)).toBeLessThan(1);
  expect(indicatorBox!.x).toBeLessThan(optionBox!.x + optionBox!.width / 2);
});

test("Arabic portaled menus and popovers receive rtl direction", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => localStorage.setItem("i18nextLng", "ar"));
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.goto("/");
  await expect(page.locator(".workspace-header")).toBeVisible();

  await page.locator(".account-trigger").click();
  const accountMenu = page.locator(".account-menu");
  await expect(accountMenu).toHaveAttribute("dir", "rtl");
  await expect(accountMenu).toHaveCSS("direction", "rtl");
  await expect(accountMenu.locator(".directional")).toHaveCSS("transform", "matrix(-1, 0, 0, 1, 0, 0)");
  await page.keyboard.press("Escape");
  await expect(accountMenu).toHaveCount(0);

  await page.locator('[data-language-side="target"] .language-trigger').click();
  const picker = page.locator(".language-picker");
  await expect(picker).toHaveAttribute("dir", "rtl");
  await expect(picker).toHaveCSS("direction", "rtl");
  await expect(picker.locator(".language-picker-close .directional")).toHaveCSS("transform", "matrix(-1, 0, 0, 1, 0, 0)");
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);

  await page.locator(".translation-options-trigger").click();
  const options = page.locator(".translation-options-menu");
  await expect(options).toHaveAttribute("dir", "rtl");
  await expect(options).toHaveCSS("direction", "rtl");
  await page.keyboard.press("Escape");
  await expect(options).toHaveCount(0);

  await page.goto("/settings?section=translation");
  const help = page.locator(".help-hint-trigger").first();
  await expect(help).toBeVisible();
  await help.click();
  const helpContent = page.locator(".help-hint-content");
  await expect(helpContent).toHaveAttribute("dir", "rtl");
  await expect(helpContent).toHaveCSS("direction", "rtl");
  await expect(help.locator(".directional")).toHaveCSS("transform", "matrix(-1, 0, 0, 1, 0, 0)");
});

test("Arabic directional icons mirror collapsed arrows and keep expanded arrows pointing down", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => localStorage.setItem("i18nextLng", "ar"));
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.goto("/settings?section=translation");

  const promptDisclosure = page.locator('section[aria-labelledby="prompt-templates-heading"] .disclosure-button');
  const domainDisclosure = page.locator('section[aria-labelledby="domain-templates-heading"] .disclosure-button');
  await expect(promptDisclosure).toHaveAttribute("aria-expanded", "false");
  await expect(domainDisclosure).toHaveAttribute("aria-expanded", "false");
  const mirrored = "matrix(-1, 0, 0, 1, 0, 0)";
  await expect(promptDisclosure.locator("svg")).toHaveCSS("transform", mirrored);
  await expect(domainDisclosure.locator("svg")).toHaveCSS("transform", mirrored);

  await promptDisclosure.click();
  await expect(promptDisclosure).toHaveAttribute("aria-expanded", "true");
  await expect(promptDisclosure.locator("svg")).toHaveCSS("transform", "matrix(0, 1, -1, 0, 0, 0)");

  await page.goto("/settings?section=about");
  const externalLinks = page.locator(".about-details a .directional");
  await expect(externalLinks).toHaveCount(2);
  await expect(externalLinks.first()).toHaveCSS("transform", mirrored);
});

test("Arabic empty textarea placeholders use RTL while user content keeps auto direction", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => localStorage.setItem("i18nextLng", "ar"));
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.goto("/");

  const textareas = page.locator(".translation-panel textarea");
  const source = textareas.first();
  const output = textareas.nth(1);
  await expect(source).toHaveAttribute("dir", "auto");
  await expect(output).toHaveAttribute("dir", "auto");
  await expect(source).toHaveCSS("direction", "rtl");
  await expect(source).toHaveCSS("text-align", "start");
  await expect(output).toHaveCSS("direction", "rtl");

  await source.fill("English input");
  await expect(source).toHaveCSS("direction", "ltr");
  await source.fill("نص عربي");
  await expect(source).toHaveCSS("direction", "rtl");
});

test("Arabic language indicator tracks the inline-start edge", async ({ page, baseURL }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => localStorage.setItem("i18nextLng", "ar"));
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.goto("/");
  await expect(page.locator(".workspace-header")).toBeVisible();

  const targetSide = page.locator('[data-language-side="target"]');
  const trigger = targetSide.locator(".language-trigger");
  const indicator = targetSide.locator(".language-indicator");
  const aligned = () => expect.poll(async () => {
    const [line, button] = await Promise.all([indicator.boundingBox(), trigger.boundingBox()]);
    return !!line && !!button
      && Math.abs(line.x - button.x) < 1
      && Math.abs(line.width - button.width) < 1;
  }).toBe(true);
  await aligned();

  const origin = await indicator.evaluate(element => {
    const style = getComputedStyle(element);
    return { x: parseFloat(style.transformOrigin), width: parseFloat(style.width) };
  });
  expect(Math.abs(origin.x - origin.width)).toBeLessThan(1);

  await page.evaluate(async () => { await document.fonts.ready; });
  await aligned();
  const before = (await indicator.boundingBox())!;
  const shortcut = targetSide.locator(".language-shortcut").first();
  await expect(shortcut).toBeEnabled();
  const title = await shortcut.getAttribute("title");
  await shortcut.click();
  const middle = await indicator.evaluate(async line => {
    for (let frame = 0; frame < 10; frame++) {
      const animation = line.getAnimations()[0];
      if (animation) {
        animation.currentTime = Number(animation.effect?.getTiming().duration) / 2;
        const box = line.getBoundingClientRect();
        return { right: box.right, width: box.width };
      }
      await new Promise(requestAnimationFrame);
    }
    return null;
  });
  expect(middle).not.toBeNull();
  await expect(trigger).toHaveAttribute("title", title!);
  await aligned();
  const after = (await indicator.boundingBox())!;
  const rightEdges = [before.x + before.width, after.x + after.width];
  expect(middle!.right).toBeGreaterThanOrEqual(Math.min(...rightEdges) - 1);
  expect(middle!.right).toBeLessThanOrEqual(Math.max(...rightEdges) + 1);
  expect(middle!.width).toBeGreaterThanOrEqual(Math.min(before.width, after.width) - 1);
  expect(middle!.width).toBeLessThanOrEqual(Math.max(before.width, after.width) + 1);

  await page.setViewportSize({ width: 390, height: 844 });
  await aligned();
  await trigger.click();
  const compact = await page.evaluate(() => {
    const option = document.querySelector<HTMLButtonElement>('.language-picker .language-options button[aria-pressed="false"]');
    if (!option) return null;
    option.click();
    return new Promise<{ right: number; width: number } | null>(resolve => {
      requestAnimationFrame(() => {
        const line = document.querySelector<HTMLElement>('[data-language-side="target"] .language-indicator');
        const animation = line?.getAnimations()[0];
        if (!line || !animation) { resolve(null); return; }
        animation.currentTime = Number(animation.effect?.getTiming().duration) / 2;
        const box = line.getBoundingClientRect();
        resolve({ right: box.right, width: box.width });
      });
    });
  });
  expect(compact).not.toBeNull();
  await aligned();
  const final = (await indicator.boundingBox())!;
  expect(compact!.width).toBeLessThan(final.width - 5);
  expect(Math.abs(compact!.right - (final.x + final.width))).toBeLessThan(2);
});

test("Arabic layouts stay mirrored without overflow at 320, 375, 834 and 1280", async ({ page, baseURL }) => {
  await page.addInitScript(() => localStorage.setItem("i18nextLng", "ar"));
  for (const width of [320, 375, 834, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/login");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { name: "تسجيل الدخول", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    const backdrop = page.locator(".auth-backdrop");
    const body = page.locator(".auth-body");
    const options = page.locator(".auth-options");
    const content = page.locator(".auth-content");
    if (width >= 768) {
      await expect.poll(async () => {
        const [backdropBox, bodyBox, optionsBox, contentBox] = await Promise.all([
          backdrop.boundingBox(), body.boundingBox(), options.boundingBox(), content.boundingBox(),
        ]);
        return !!backdropBox && !!bodyBox && !!optionsBox && !!contentBox
          && backdropBox.x > bodyBox.x
          && Math.abs(backdropBox.x + backdropBox.width - width) < 1
          && bodyBox.x < 1
          && Math.abs(optionsBox.x - 24) < 1
          && Math.abs(contentBox.x + contentBox.width / 2 - (bodyBox.x + bodyBox.width / 2)) < 1;
      }).toBe(true);
    } else {
      await expect(backdrop).toBeHidden();
      await expect.poll(async () => {
        const [bodyBox, optionsBox, contentBox] = await Promise.all([
          body.boundingBox(), options.boundingBox(), content.boundingBox(),
        ]);
        const start = width <= 360 ? 8 : 16;
        return !!bodyBox && !!optionsBox && !!contentBox
          && bodyBox.x < 1
          && Math.abs(bodyBox.width - width) < 1
          && Math.abs(optionsBox.x - start) < 1
          && Math.abs(contentBox.x + contentBox.width / 2 - width / 2) < 1;
      }).toBe(true);
    }
  }

  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  for (const width of [320, 375, 834, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.locator(".workspace-header")).toBeVisible();
    await expect(page.locator(".translation-panel").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    const panels = page.locator(".translation-panel");
    const sourceBox = (await panels.first().boundingBox())!;
    const targetBox = (await panels.nth(1).boundingBox())!;
    if (width >= 768) {
      expect(sourceBox.x).toBeGreaterThan(targetBox.x);
      expect(Math.abs(sourceBox.y - targetBox.y)).toBeLessThan(1);
    } else {
      expect(sourceBox.y).toBeLessThan(targetBox.y);
    }
  }
});

test("Arabic PDF styles keep accents and separators on the inline-start side", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.addInitScript(() => localStorage.setItem("i18nextLng", "ar"));
  await page.goto("/login");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { name: "تسجيل الدخول", exact: true })).toBeVisible();

  const styles = await page.evaluate(() => {
    const host = document.createElement("div");
    host.style.width = "320px";
    host.innerHTML = `
      <button class="pdf-page-chip ready" type="button"></button>
      <div class="pdf-ocr-alternative"><ol><li>x</li></ol></div>
      <div class="pdf-paragraph-meta"><span>a</span><button type="button">b</button></div>
      <div class="pdf-reading-paragraph"><div>a</div><div>b</div></div>
      <div class="pdf-print-document"><div class="pdf-print-paragraph"><div>a</div><div>b</div></div></div>`;
    document.body.append(host);
    const chip = getComputedStyle(host.querySelector(".pdf-page-chip")!);
    const list = getComputedStyle(host.querySelector(".pdf-ocr-alternative ol")!);
    const reading = getComputedStyle(host.querySelector(".pdf-reading-paragraph > div + div")!);
    const meta = host.querySelector(".pdf-paragraph-meta")!;
    const button = meta.querySelector("button")!;
    return {
      chipRightWidth: chip.borderRightWidth,
      chipRightColor: chip.borderRightColor,
      listRightPadding: list.paddingRight,
      readingRightBorder: reading.borderRightWidth,
      readingLeftBorder: reading.borderLeftWidth,
      buttonOffsetFromLeft: button.getBoundingClientRect().left - meta.getBoundingClientRect().left,
    };
  });
  expect(styles.chipRightWidth).toBe("4px");
  expect(styles.chipRightColor).toBe("rgb(33, 132, 91)");
  expect(styles.listRightPadding).toBe("20px");
  expect(styles.readingRightBorder).toBe("1px");
  expect(styles.readingLeftBorder).toBe("0px");
  expect(styles.buttonOffsetFromLeft).toBeLessThan(1);

  await page.setViewportSize({ width: 390, height: 900 });
  const mobile = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector(".pdf-reading-paragraph > div + div")!);
    return { right: style.borderRightWidth, top: style.borderTopWidth };
  });
  expect(mobile.right).toBe("0px");
  expect(mobile.top).toBe("1px");

  await page.emulateMedia({ media: "print" });
  const print = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector(".pdf-print-paragraph > div + div")!);
    return { paddingRight: parseFloat(style.paddingRight), borderRight: parseFloat(style.borderRightWidth) };
  });
  expect(print.paddingRight).toBeGreaterThan(10);
  expect(print.borderRight).toBeGreaterThan(0);
});
