import { expect, test } from "@playwright/test";
import { browserAdminSession } from "../unsplash-fixture.ts";

const activeProfile = {
  id: "fixture-speech",
  revision: "fixture-revision",
  name: "Fixture speech",
  provider: "compatible",
  model: "fixture-whisper",
  origin: "https://speech-fixture.example",
  destination: "gateway",
  processor: "",
  languageHints: true,
  cantoneseHint: false,
  formats: ["audio/webm"],
  auto: true,
  languages: null,
  hasKey: true,
  hasSecondaryKey: false,
  disableVendorLogging: false,
  testedAt: null,
  selectable: false,
};

test("speech settings separate the self-hosted compatible endpoint from cloud providers", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.route("**/api/admin/speech", route => route.fulfill({ json: { activeId: null, services: [] } }));
  await page.goto("/admin?tab=speech");

  await page.getByRole("button", { name: "Add configuration" }).click();
  const provider = page.getByLabel("Speech provider");
  await expect(provider.locator("optgroup")).toHaveCount(3);
  await expect(provider.locator("optgroup").nth(0)).toHaveAttribute("label", "Self-hosted compatible endpoint");
  await expect(provider.locator('option[value="compatible"]')).toHaveText("Self-hosted / OpenAI-compatible transcription");
  await expect(provider.locator("optgroup").nth(1)).toHaveAttribute("label", "Cloud short-form transcription");
  await expect(provider.locator("optgroup").nth(1).locator("option")).toHaveText([
    "OpenAI · gpt-transcribe",
    "Mistral · voxtral-mini-transcribe-3-0",
    "ElevenLabs · scribe_v3",
    "Tencent Cloud · SentenceRecognition",
    "Doubao Voice · bigmodel",
    "Deepgram · nova-3",
    "Alibaba Cloud Model Studio · qwen3-asr-flash",
    "Baidu Cloud · qianfan-asr-v1",
    "Azure AI Speech · Fast Transcription",
    "iFlytek · iat",
    "Google Cloud Speech-to-Text · chirp_3",
    "Amazon Transcribe · Streaming",
  ]);
  await expect(provider.locator("optgroup").nth(2)).toHaveAttribute("label", "Asynchronous file transcription");
  await expect(provider.locator("optgroup").nth(2).locator("option")).toHaveText([
    "AssemblyAI · assemblyai-stt-3-7",
    "Speechmatics · standard",
    "Soniox · stt-async-v6",
    "Rev AI · machine",
  ]);
  await expect(page.getByText("For oMLX, Qwen3-ASR, Whisper, Speaches, or any compatible gateway", { exact: false })).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("New API");
  await page.getByRole("button", { name: "Show details" }).nth(1).click();
  const notes = page.locator(".help-hint-content");
  await expect(notes.locator("strong")).toHaveText(["Parameters", "Prerequisites", "Returns", "Errors", "Cautions"]);
});

test("turning off speech succeeds once and leaves no stale editor open", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  page.on("dialog", dialog => dialog.accept());
  let activeId: string | null = null;
  let activeBody: unknown;
  await page.route("**/api/admin/speech", route => route.fulfill({
    json: { activeId, services: [activeProfile] },
  }));
  await page.route("**/api/admin/speech/active", async route => {
    activeBody = route.request().postDataJSON();
    activeId = activeBody && typeof activeBody === "object" && "serviceId" in activeBody
      ? (activeBody as { serviceId: string | null }).serviceId : null;
    await route.fulfill({ status: 204 });
  });
  await page.goto("/admin?tab=speech");

  await page.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByRole("heading", { name: "Edit speech configuration" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Make active" })).toBeDisabled();
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Make active" }).click();
  await expect(page.getByText("Active service · Fixture speech", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Turn off speech recognition" }).click();
  await expect.poll(() => activeBody).toEqual({ serviceId: null });
  await expect(page.getByText("Speech recognition is off", { exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Turn off speech recognition" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Edit speech configuration" })).toHaveCount(0);
});

test("service key is masked by default and toggles between show and hide", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "translator", value: browserAdminSession, url: baseURL! }]);
  await page.route("**/api/admin/speech", route => route.fulfill({ json: { activeId: null, services: [] } }));
  await page.goto("/admin?tab=speech");
  await page.getByRole("button", { name: "Add configuration" }).click();

  const key = page.getByLabel("Service key (optional for self-hosted)");
  await expect(key).toHaveAttribute("type", "password");
  await key.fill("sk-test-secret");
  const show = page.getByRole("button", { name: "Show service key" });
  await expect(show).toHaveText("Show");
  await expect(show).toHaveAttribute("aria-pressed", "false");

  await show.click();
  const hide = page.getByRole("button", { name: "Hide service key" });
  await expect(hide).toHaveText("Hide");
  await expect(hide).toHaveAttribute("aria-pressed", "true");
  await expect(key).toHaveAttribute("type", "text");
  await expect(key).toHaveValue("sk-test-secret");

  await hide.click();
  await expect(page.getByRole("button", { name: "Show service key" })).toHaveText("Show");
  await expect(key).toHaveAttribute("type", "password");
  await expect(key).toHaveValue("sk-test-secret");

  await page.getByRole("button", { name: "Show service key" }).click();
  await expect(key).toHaveAttribute("type", "text");
  await page.getByLabel("Speech provider").selectOption("openai");
  await expect(page.getByLabel("Service key (optional for self-hosted)")).toHaveAttribute("type", "password");
  await expect(page.getByRole("button", { name: "Show service key" })).toHaveText("Show");
});
