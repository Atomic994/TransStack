import { expect, test } from "@playwright/test";
import { browserAdminSession } from "../unsplash-fixture.ts";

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
