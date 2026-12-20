import assert from "node:assert/strict";
import { test } from "node:test";
import { readSSE } from "../shared/sse.ts";
import { detectLanguage } from "../shared/language.ts";
import { decryptSecret, encryptSecret, hashPassword, verifyPassword } from "../server/src/security.ts";
import { baseURL, endpoint, workerEgress } from "../server/src/providers.ts";
import { chineseWritingCodes, LANGUAGES, translationLanguages } from "../src/constants/languages.ts";
import { languageGuidance } from "../shared/translationGuidance.ts";
import { brand, brandTitle, defaultBrandParts, siteTitle } from "../shared/brand.ts";
import { builtinPrompt, builtinPromptRoles } from "../shared/learning.ts";
import { masterKey, password } from "./fixtures.ts";
import { BUILTIN_UPSTREAM_ORIGINS } from "../shared/upstreamOrigins.ts";

test("SSE decodes UTF-8, split CRLF and multiple data lines without dispatching partial frames", async () => {
  const bytes = new TextEncoder().encode(": ping\r\nevent: delta\r\ndata: 你好\r\ndata: welt\r\n\r\nevent: done\ndata: {}\n\ndata: partial");
  const body = new ReadableStream<Uint8Array>({ start(controller) {
    for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  } });
  const events = await Array.fromAsync(readSSE(body));
  assert.deepEqual(events, [{ event: "delta", data: "你好\nwelt" }, { event: "done", data: "{}" }]);
});
test("an SSE consumer can finish before the transport acknowledges cancellation", async () => {
  const teardown = Promise.withResolvers<void>();
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode("event: done\ndata: {}\n\n")); },
    cancel() { cancelled = true; return teardown.promise; },
  });
  const events = readSSE(body);
  assert.deepEqual(await events.next(), { done: false, value: { event: "done", data: "{}" } });
  const returned = events.return(undefined);
  try {
    const prompt = await Promise.race([returned.then(() => true), new Promise(resolve => setImmediate(() => resolve(false)))]);
    assert.equal(prompt, true);
    assert.equal(cancelled, true);
    assert.equal(body.locked, false);
  } finally {
    teardown.resolve();
    await returned;
  }
});
test("default roots and custom versioned gateway paths", () => {
  for (const base of ["https://api.openai.com", "https://api.openai.com/v1/"]) {
    assert.equal(endpoint(base, "openai_completions", "/chat/completions").pathname, "/v1/chat/completions");
  }
  assert.equal(endpoint("https://gateway.example/new-api/v1", "openai_responses", "/responses").pathname, "/new-api/v1/responses");
  assert.equal(endpoint("https://generativelanguage.googleapis.com", "google_gemini_content", "/models").pathname, "/v1beta/models");
});
test("Worker outbound policy rejects unapproved origins and IP literals before fetching", () => {
  const check = workerEgress("https://gateway.example");
  assert.doesNotThrow(() => check(baseURL("https://gateway.example/v1")));
  const multiple = workerEgress("https://gateway.example/v1, https://other.example/");
  assert.doesNotThrow(() => multiple(baseURL("https://gateway.example/chat/completions")));
  assert.doesNotThrow(() => multiple(baseURL("https://other.example/v1")));
  assert.throws(() => multiple(baseURL("https://sub.gateway.example/v1")));
  for (const candidate of ["http://gateway.example", "https://gateway.example:8443", "https://sub.gateway.example",
    "https://127.0.0.1", "https://[::1]", "https://192.0.2.1", "https://user@gateway.example", "https://gateway.example/?x=1"]) {
    assert.throws(() => check(baseURL(candidate)));
  }
  const builtin = workerEgress("");
  for (const origin of [
    "https://vision.googleapis.com", "https://aip.baidubce.com", "https://ocr.tencentcloudapi.com",
    "https://ocr-api.cn-hangzhou.aliyuncs.com", "https://api.textin.com", "https://api.mathpix.com",
    "https://api.ocr.space", "https://api.mistral.ai",
  ]) {
    assert.doesNotThrow(() => builtin(new URL(origin + "/v1/check")), origin);
  }
  assert.ok(BUILTIN_UPSTREAM_ORIGINS.some(item => item.origin === "https://api.mathpix.com"));
  const dynamic = workerEgress("", ["https://custom.example"]);
  assert.doesNotThrow(() => dynamic(new URL("https://custom.example/v1/chat/completions")));
  assert.throws(() => dynamic(new URL("https://other.example/v1")));
  assert.throws(() => dynamic(new URL("https://sub.custom.example/v1")));
  for (const candidate of ["http://custom.example", "https://custom.example:8443", "https://127.0.0.1",
    "https://user@custom.example", "https://custom.example/?x=1", "https://*.custom.example"]) {
    const invalid = workerEgress("", [candidate]);
    assert.throws(() => invalid(new URL(candidate)));
  }
  const withoutBuiltins = workerEgress("https://unsplash.example", [], { includeBuiltins: false });
  assert.doesNotThrow(() => withoutBuiltins(new URL("https://unsplash.example/v1")));
  assert.throws(() => withoutBuiltins(new URL("https://api.openai.com/v1")));
  assert.throws(() => builtin(new URL("https://westus2.cognitiveservices.azure.com/speechtotext/transcriptions:transcribe")));
  assert.throws(() => builtin(new URL("https://api.deepgram.com/v1/listen")));
  const speech = workerEgress("", [], { includeSpeechBuiltins: true, includeSpeechDynamic: true });
  assert.doesNotThrow(() => speech(new URL("https://api.deepgram.com/v1/listen")));
  assert.doesNotThrow(() => speech(new URL("https://api.assemblyai.com/v2/upload")));
  for (const origin of [
    "https://westus2.cognitiveservices.azure.com",
    "https://workspace.cn-beijing.maas.aliyuncs.com",
    "https://us-west2-speech.googleapis.com",
    "https://transcribestreaming.eu-west-1.amazonaws.com",
    "https://eu2.asr.api.speechmatics.com",
  ]) {
    assert.doesNotThrow(() => speech(new URL(origin + "/speech")), origin);
  }
  assert.throws(() => speech(new URL("https://dynamic.example/speech")));
});
test("Argon2id hashes are salted and share the reviewed work factors", async () => {
  const started = performance.now();
  const first = await hashPassword(password);
  assert.match(first, /^argon2id-v1\$m=19456,t=2,p=1\$/);
  assert.notEqual(first, await hashPassword(password));
  assert.equal(await verifyPassword(password, first), true);
  assert.equal(await verifyPassword(password + "?", first), false);
  assert.equal(await verifyPassword(password), false);
  assert.ok(performance.now() - started > 0);
});
test("AES-GCM encrypted credentials are bound to their provider ID", async () => {
  const first = await encryptSecret(masterKey, "provider-a", "test-token");
  assert.notEqual(first, await encryptSecret(masterKey, "provider-a", "test-token"));
  assert.equal(await decryptSecret(masterKey, "provider-a", first), "test-token");
  await assert.rejects(decryptSecret(masterKey, "provider-b", first));
});
test("local language detection distinguishes simplified, traditional and unknown", () => {
  assert.equal(detectLanguage("这是用来测试的中文书面语言"), "zh-CN");
  assert.equal(detectLanguage("這是用來測試的中文書面語言"), "zh-TW");
  assert.equal(detectLanguage("これは日本語で書かれた文です。"), "ja");
  assert.equal(detectLanguage("Hi"), null);
  assert.equal(detectLanguage("This is an English sentence with natural words."), "en");
});
test("translation and dictionary share the Chinese writing variants without duplicate codes", () => {
  const expected = new Map([
    ["zh-TW", "中文（繁體）"],
    ["yue", "中文（粤语）"],
    ["lzh", "中文（古文）"],
    ["zh-x-early-modern", "中文（近代白话文）"],
    ["zh-x-modern-vernacular", "中文（现代白话文）"],
  ]);
  for (const [code, nativeName] of expected) {
    assert.equal(translationLanguages.find(language => language.code === code)?.nativeName, nativeName);
  }
  assert.ok(translationLanguages.find(language => language.code === "lzh")?.searchTerms.includes("文言文"));
  assert.ok(translationLanguages.find(language => language.code === "zh-x-early-modern")?.searchTerms.includes("民国白话文"));
  assert.ok(translationLanguages.find(language => language.code === "zh-x-modern-vernacular")?.searchTerms.includes("现代白话"));
  assert.ok(LANGUAGES.some(language => language.code === "x-binary"));
  assert.ok(!translationLanguages.some(language => language.code === "x-binary"));
  assert.ok(chineseWritingCodes.includes("yue"));
  assert.equal(new Set(LANGUAGES.map(language => language.code)).size, LANGUAGES.length);
});
test("translation guidance targets authentic Cantonese, Taiwan usage and Modern Standard Arabic", () => {
  assert.match(languageGuidance("yue"), /Cantonese/);
  assert.match(languageGuidance("zh-TW"), /Taiwan/);
  assert.match(languageGuidance("ar"), /Modern Standard Arabic/);
  assert.equal(languageGuidance("en"), "");
  assert.equal(translationLanguages.find(language => language.code === "ar")?.promptName, "Modern Standard Arabic");
});
test("default site name follows the interface language while custom names stay unchanged", () => {
  const expected: Record<string, string> = {
    "zh-CN": "译桌 · TransStack", "zh-TW": "譯桌 · TransStack", en: "TransStack",
    yue: "譯枱 · TransStack",
    ja: "翻訳作業台 · TransStack", ko: "번역 작업대 · TransStack", ru: "Стол переводчика · TransStack",
    fr: "Bureau de traduction · TransStack", de: "Übersetzungswerkstatt · TransStack",
    es: "Escritorio de traducción · TransStack", pt: "Mesa de tradução · TransStack",
    it: "Postazione di traduzione · TransStack", nl: "Vertaalwerkbank · TransStack",
    ar: "مكتب الترجمة · TransStack", hi: "अनुवाद डेस्क · TransStack", id: "Meja Terjemahan · TransStack",
  };
  for (const [language, title] of Object.entries(expected)) {
    assert.equal(brandTitle(language), title);
    assert.equal(siteTitle(undefined, language), title);
    assert.equal(siteTitle(brand.chinese, language), title);
  }
  assert.equal(siteTitle("自定义站点", "ja"), "自定义站点");
  assert.equal(siteTitle("Bureau de traduction · TransStack", "de"), "Übersetzungswerkstatt · TransStack");
  assert.deepEqual(defaultBrandParts("翻訳作業台 · TransStack"), { primary: "翻訳作業台", secondary: "TransStack" });
  assert.equal(brandTitle("yue-Hant"), "譯枱 · TransStack");
  assert.equal(brandTitle("zh-HK"), "譯枱 · TransStack");
  assert.equal(brandTitle("zh-Hant-TW"), "譯桌 · TransStack");
  assert.deepEqual(defaultBrandParts("譯枱 · TransStack"), { primary: "譯枱", secondary: "TransStack" });
  assert.deepEqual(defaultBrandParts("TransStack"), { primary: "TransStack" });
});
test("the five workbench prompt templates pair distinct roles with their task instructions", () => {
  const ids = ["builtin-translate", "builtin-polish", "builtin-summarize", "builtin-explain", "builtin-code"] as const;
  const roles = ids.map(id => builtinPromptRoles[id]);
  for (const role of roles) assert.ok(role);
  assert.equal(new Set(roles).size, ids.length);
  for (const id of ids) assert.ok(builtinPrompt(id).startsWith(builtinPromptRoles[id] + "\n"));
  assert.equal(builtinPromptRoles["builtin-dictionary"], undefined);
  assert.equal(builtinPromptRoles["builtin-memory-story"], undefined);
});
