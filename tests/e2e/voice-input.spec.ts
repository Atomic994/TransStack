import { expect, test, type Page } from "@playwright/test";
import { browserAdminSession } from "../unsplash-fixture.ts";

const routeProfile = {
  id: "fixture-service", revision: "fixture-revision", name: "Fixture ASR", provider: "compatible",
  model: "fixture-whisper", origin: "https://speech-fixture.example", destination: "gateway", processor: "",
  languageHints: true, cantoneseHint: false, formats: ["audio/webm"], auto: true, languages: null,
};
const secondProfile = {
  ...routeProfile, id: "fixture-service-2", revision: "fixture-revision-2", name: "Second ASR",
  model: "fixture-qwen", origin: "https://second-speech.example",
};

async function setup(page: Page, baseURL: string, denied = false, profiles = [routeProfile]) {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL }]);
  await page.addInitScript(({ denied }) => {
    const stats = { opens: 0, closes: 0 };
    Object.assign(window, { testMicrophone: stats });
    Object.defineProperty(window, "AudioContext", { configurable: true, value: undefined });
    const track = { stop() { stats.closes++; } };
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true, value: { async getUserMedia(options: MediaStreamConstraints) {
        if (options.audio !== true || options.video) throw new Error("unexpected capture");
        stats.opens++;
        if (denied) throw new DOMException("Denied by fixture", "NotAllowedError");
        return stream;
      } },
    });
    class Recorder {
      static isTypeSupported(mime: string) { return mime === "audio/webm;codecs=opus"; }
      state = "inactive";
      mimeType = "audio/webm;codecs=opus";
      ondataavailable?: (event: { data: Blob }) => void;
      onstop?: () => void;
      start() { this.state = "recording"; }
      stop() {
        this.state = "inactive";
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob([Uint8Array.of(26, 69, 223, 163)], { type: this.mimeType }) });
          this.onstop?.();
        });
      }
    }
    Object.defineProperty(window, "MediaRecorder", { configurable: true, value: Recorder });
  }, { denied });
  await page.route("**/api/speech/options", route => route.fulfill({
    json: { defaultServiceId: profiles[0].id, services: profiles },
  }));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Text translation", exact: true })).toBeVisible();
}

async function stats(page: Page) {
  return page.evaluate(() => (window as unknown as { testMicrophone: { opens: number; closes: number } }).testMicrophone);
}

async function startRecording(page: Page) {
  await page.getByRole("button", { name: "Voice input" }).click();
  await expect(page.getByRole("button", { name: "Start recording" })).toBeVisible();
  expect((await stats(page)).opens).toBe(0);
  await expect(page.getByText("Final processor unknown", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Start recording" }).click();
}

test("voice asks before recording, stops before uploading, and keeps auto-translation off until the Translate button", async ({ page, baseURL }) => {
  const url = baseURL!;
  let uploads = 0;
  let translations = 0;
  await setup(page, url);
  const settings = await page.request.get("/api/me/preferences");
  const { sourceLanguage, autoTranslate } = await settings.json();
  const response = await page.request.patch("/api/me/preferences", {
    headers: { Origin: url }, data: { autoTranslate: true, sourceLanguage: "auto" },
  });
  expect(response.ok()).toBeTruthy();
  await page.reload();
  await page.route("**/api/speech/transcribe", route => {
    uploads++;
    expect(route.request().headers()["x-speech-service-id"]).toBe(routeProfile.id);
    expect(route.request().headers()["x-speech-revision"]).toBe(routeProfile.revision);
    expect(route.request().headers()["x-speech-language"]).toBe("auto");
    expect(route.request().headers()["content-type"]).toBe("audio/webm");
    return route.fulfill({ json: { text: "Do you eat tonight?" } });
  });
  await page.route("**/api/translate", route => { translations++; return route.continue(); });
  try {
    await startRecording(page);
    await expect(page.getByRole("button", { name: "Stop and transcribe" })).toBeVisible();
    expect(uploads).toBe(0);
    await page.waitForTimeout(210);
    await page.getByRole("button", { name: "Stop and transcribe" }).click();
    const source = page.getByRole("textbox", { name: "Source text" });
    await expect(source).toHaveValue("Do you eat tonight?");
    expect(await stats(page)).toEqual({ opens: 1, closes: 1 });
    await source.fill("Do you eat together tonight?");
    await source.press("Control+Enter");
    await page.waitForTimeout(1150);
    expect(translations).toBe(0);
    expect(uploads).toBe(1);
    await page.getByRole("button", { name: "Translate", exact: true }).click();
    await expect.poll(() => translations).toBe(1);
  } finally {
    await page.request.patch("/api/me/preferences", { headers: { Origin: url }, data: { autoTranslate, sourceLanguage } });
  }
});

test("voice previews changes to the draft and cancels when the tab goes to the background", async ({ page, baseURL }) => {
  await setup(page, baseURL!);
  let uploads = 0;
  await page.route("**/api/speech/transcribe", route => {
    uploads++;
    return route.fulfill({ json: { text: "New line" } });
  });
  await startRecording(page);
  const source = page.getByRole("textbox", { name: "Source text" });
  await source.fill("Manually edited");
  await page.waitForTimeout(210);
  await page.getByRole("button", { name: "Stop and transcribe" }).click();
  await expect(page.getByRole("button", { name: "Append to source" })).toBeVisible();
  await expect(source).toHaveValue("Manually edited");
  await page.getByRole("button", { name: "Append to source" }).click();
  await expect(source).toHaveValue("Manually edited\nNew line");
  await page.getByRole("button", { name: "Voice input" }).click();
  await page.getByRole("button", { name: "Start recording" }).click();
  await expect(page.getByRole("button", { name: "Stop and transcribe" })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.getByText("Recording or transcription was interrupted.", { exact: false })).toBeVisible();
  expect(await stats(page)).toEqual({ opens: 2, closes: 2 });
  expect(uploads).toBe(1);
});

test("voice permission denial preserves the source and uploads nothing", async ({ page, baseURL }) => {
  await setup(page, baseURL!, true);
  let uploads = 0;
  await page.route("**/api/speech/transcribe", route => { uploads++; return route.abort(); });
  const source = page.getByRole("textbox", { name: "Source text" });
  await source.fill("Keyboard draft");
  await startRecording(page);
  await expect(page.getByText("Microphone access is blocked.", { exact: false })).toBeVisible();
  await expect(source).toHaveValue("Keyboard draft");
  await source.fill("Typing still works");
  expect(uploads).toBe(0);
});

test("voice confirmation can switch between administrator-approved speech services", async ({ page, baseURL }) => {
  await setup(page, baseURL!, false, [routeProfile, secondProfile]);
  let selected: { id: string; revision: string } | undefined;
  await page.route("**/api/speech/transcribe", route => {
    selected = {
      id: route.request().headers()["x-speech-service-id"] ?? "",
      revision: route.request().headers()["x-speech-revision"] ?? "",
    };
    return route.fulfill({ json: { text: "Selected service result" } });
  });
  await page.getByRole("button", { name: "Voice input" }).click();
  const service = page.getByRole("combobox", { name: "Speech recognition service" });
  await expect(service).toBeVisible();
  await expect(service.locator("option")).toHaveText([
    "Fixture ASR · fixture-whisper",
    "Second ASR · fixture-qwen",
  ]);
  await service.selectOption(secondProfile.id);
  await expect(page.getByText("https://second-speech.example", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Start recording" }).click();
  await expect(page.getByRole("button", { name: "Stop and transcribe" })).toBeVisible();
  await page.waitForTimeout(210);
  await page.getByRole("button", { name: "Stop and transcribe" }).click();
  await expect(page.getByRole("textbox", { name: "Source text" })).toHaveValue("Selected service result");
  expect(selected).toEqual({ id: secondProfile.id, revision: secondProfile.revision });
});
