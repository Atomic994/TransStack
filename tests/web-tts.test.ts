import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  buildWebTtsRequest, discoverWebTtsModels, normalizeWebTtsProvider, synthesizeWebTts,
  testWebTtsProvider, type WebTtsProviderRecord,
} from "../src/features/tts/webTtsProvider.ts";

const wav = Uint8Array.from(readFileSync("public/voice-test.wav"));
const KEY = "isolated-web-tts-key-never-returned";

function record(overrides: Partial<WebTtsProviderRecord> = {}): WebTtsProviderRecord {
  const config = normalizeWebTtsProvider({
    name: "Fixture", provider: "compatible", kind: "openai_compatible",
    baseUrl: "http://192.168.1.10:8080/v1", modelId: "Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit",
    voice: "Vivian", responseFormat: "wav", capabilities: {
      languages: false, instructions: false, refAudio: false, refText: false, streaming: true,
      formats: ["wav", "mp3"], maxInputChars: 4096,
    },
  });
  return { ...config, apiKey: KEY, updatedAt: 1, ...overrides };
}

test("web TTS normalizes endpoints and capability negotiation without dropping fields", () => {
  assert.equal(normalizeWebTtsProvider({ baseUrl: "http://192.168.1.10:8080/v1", modelId: "fixture" }).baseUrl,
    "http://192.168.1.10:8080/v1");
  assert.throws(() => normalizeWebTtsProvider({ baseUrl: "https://tts.example/v1?key=x", modelId: "fixture" }),
    { message: "tts_not_configured" });
  const current = record();
  assert.throws(() => buildWebTtsRequest(current, { input: "Hello", language: "en" }),
    { message: "tts_unsupported:language" });
  assert.throws(() => buildWebTtsRequest(current, { input: "Hello", instructions: "calm" }),
    { message: "tts_unsupported:instructions" });
  const restricted = record({
    capabilities: { ...current.capabilities, voices: false, languages: false, instructions: false,
      refAudio: false, refText: false, streaming: false },
  });
  const normalizedRestricted = normalizeWebTtsProvider({
    name: "Restricted", provider: "compatible", baseUrl: "https://tts.example/v1",
    modelId: "fixture", voice: "Vivian", voices: ["Vivian"], responseFormat: "wav",
    capabilities: { ...current.capabilities, voices: false },
  });
  assert.equal(normalizedRestricted.voice, "");
  assert.deepEqual(normalizedRestricted.voices, []);
  for (const [request, code] of [
    [{ input: "Hello", voice: "Vivian" }, "voice"],
    [{ input: "Hello", language: "en" }, "language"],
    [{ input: "Hello", instructions: "calm" }, "instructions"],
    [{ input: "Hello", refAudio: "reference" }, "ref_audio"],
    [{ input: "Hello", refText: "reference text" }, "ref_text"],
    [{ input: "Hello", stream: true }, "stream"],
  ] as const) {
    assert.throws(() => buildWebTtsRequest(restricted, request), { message: `tts_unsupported:${code}` });
  }
  const stale = { ...restricted, voice: "Vivian", voices: ["Vivian"] };
  const negotiated = buildWebTtsRequest(stale, { input: "Hello" });
  assert.equal("voice" in negotiated.body, false);
  assert.equal("language" in negotiated.body, false);
  const request = buildWebTtsRequest(current, { input: "Hello", stream: true, speed: 1.1 });
  assert.equal(request.url, "http://192.168.1.10:8080/v1/audio/speech");
  assert.equal(request.headers.get("authorization"), `Bearer ${KEY}`);
  assert.equal(request.body.stream, true);
  assert.equal("language" in request.body, false);
  const openai = record({
    provider: "openai", baseUrl: "https://api.openai.com/v1", apiKey: KEY,
    capabilities: { ...current.capabilities, languages: false, streaming: true, instructions: true },
  });
  const streamed = buildWebTtsRequest(openai, { input: "Hello", stream: true });
  assert.equal(streamed.body.stream_format, "sse");
  assert.equal("stream" in streamed.body, false);
  const eleven = record({
    provider: "elevenlabs", baseUrl: "https://api.elevenlabs.io",
    capabilities: { ...current.capabilities, formats: ["mp3"], languages: true, streaming: false, voiceClone: false },
  });
  const native = buildWebTtsRequest(eleven, {
    input: "Hello", responseFormat: "mp3", voice: "Vivian", language: "zh-CN",
  });
  assert.equal(native.url, "https://api.elevenlabs.io/v1/text-to-speech/Vivian?output_format=mp3_44100_128");
  assert.equal(native.headers.get("xi-api-key"), KEY);
  assert.doesNotMatch(native.url, new RegExp(KEY));
  assert.equal(native.body.language_code, "zh");
  assert.throws(() => buildWebTtsRequest(eleven, { input: "Hello", responseFormat: "mp3", instructions: "x" }),
    { message: "tts_unsupported:instructions" });
});

test("web TTS accepts binary, JSON Base64 and SSE audio and rejects JSON errors or bad status", async () => {
  const current = record();
  let seenUrl = "";
  let seenBody: Record<string, unknown> = {};
  const fetchStub = async (url: RequestInfo | URL, init?: RequestInit) => {
    seenUrl = String(url);
    seenBody = JSON.parse(String(init?.body));
    return new Response(wav, { headers: { "Content-Type": "audio/wav", "Content-Length": String(wav.length) } });
  };
  const binary = await synthesizeWebTts(current, { input: "你好", speed: 1 }, { fetchImpl: fetchStub as typeof fetch });
  assert.equal(seenUrl, "http://192.168.1.10:8080/v1/audio/speech");
  assert.deepEqual(binary.bytes, wav);
  assert.equal(seenBody.input, "你好");
  assert.equal(binary.statusCode, 200);
  assert.doesNotMatch(JSON.stringify(binary), new RegExp(KEY));
  const encoded = Buffer.from(wav).toString("base64");
  const json = await synthesizeWebTts(current, { input: "你好" }, {
    fetchImpl: (async () => Response.json({ audio_base64: encoded })) as typeof fetch,
  });
  assert.deepEqual(json.bytes, wav);
  const middle = Math.floor(wav.length / 2);
  const sseBody = [
    `data: ${JSON.stringify({ audio: Buffer.from(wav.slice(0, middle)).toString("base64") })}`,
    `data: ${JSON.stringify({ audio: Buffer.from(wav.slice(middle)).toString("base64") })}`,
    "data: [DONE]",
    "",
  ].join("\n\n");
  const sse = await synthesizeWebTts(current, { input: "你好" }, {
    fetchImpl: (async () => new Response(sseBody, { headers: { "Content-Type": "text/event-stream" } })) as typeof fetch,
  });
  assert.deepEqual(sse.bytes, wav);
  await assert.rejects(synthesizeWebTts(current, { input: "你好" }, {
    fetchImpl: (async () => Response.json({ error: { message: "not audio" } })) as typeof fetch,
  }), { message: "tts_upstream_invalid_audio" });
  const unauthorized = await synthesizeWebTts(current, { input: "你好" }, {
    fetchImpl: (async () => new Response(null, { status: 401, headers: { "Content-Type": "application/json" } })) as typeof fetch,
  }).catch(error => error);
  assert.equal(unauthorized.message, "tts_upstream_auth_failed");
  assert.equal(unauthorized.httpStatus, 401);
  assert.equal(unauthorized.contentType, "application/json");
  const controller = new AbortController();
  const pending = synthesizeWebTts(current, { input: "取消" }, {
    signal: controller.signal,
    fetchImpl: ((_url: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")), { once: true });
    })) as typeof fetch,
  });
  controller.abort();
  await assert.rejects(pending, { message: "tts_cancelled" });
});

test("web TTS discovers TTS models and returns test metadata without keys", async () => {
  const discoverDraft = normalizeWebTtsProvider({
    provider: "compatible", kind: "newapi", baseUrl: "http://127.0.0.1:18794/v1",
    modelId: "",
  }, undefined, { allowMissingModel: true });
  assert.equal(discoverDraft.modelId, "");
  assert.throws(() => normalizeWebTtsProvider({
    provider: "compatible", kind: "newapi", baseUrl: "http://127.0.0.1:18794/v1", modelId: "",
  }), { message: "tts_model_not_found" });
  let discoveryUrl = "";
  const withoutModel = await discoverWebTtsModels({ ...discoverDraft, apiKey: KEY, updatedAt: 1 },
    (async (url: RequestInfo | URL) => {
      discoveryUrl = String(url);
      return Response.json({ data: [{ id: "Kokoro-82M" }] });
    }) as typeof fetch);
  assert.equal(discoveryUrl, "http://127.0.0.1:18794/v1/models");
  assert.deepEqual(withoutModel.ttsModels, ["Kokoro-82M"]);
  const current = record();
  let authorization = "";
  const discovered = await discoverWebTtsModels(current, (async (_url: RequestInfo | URL, init?: RequestInit) => {
    authorization = new Headers(init?.headers).get("authorization") ?? "";
    return Response.json({ data: [
      { id: "Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit" }, { id: "Kokoro-82M" },
      { id: "whisper-large-v3" }, { id: "Qwen3-4B-Instruct" }, { id: "custom-model" },
    ] });
  }) as typeof fetch);
  assert.equal(authorization, `Bearer ${KEY}`);
  assert.deepEqual(discovered.ttsModels, ["Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit", "Kokoro-82M"]);
  assert.deepEqual(discovered.otherModels, ["whisper-large-v3", "Qwen3-4B-Instruct", "custom-model"]);
  const tested = await testWebTtsProvider(current, "Connection test.", (async () =>
    new Response(wav, { headers: { "Content-Type": "audio/wav" } })) as typeof fetch);
  assert.equal(tested.statusCode, 200);
  assert.equal(tested.byteLength, wav.length);
  assert.deepEqual(tested.bytes, wav);
  assert.doesNotMatch(JSON.stringify(tested), new RegExp(KEY));
});
