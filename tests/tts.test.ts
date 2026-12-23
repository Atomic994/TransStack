import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  estimateTtsDurationMs, looksLikeAudio, normalizeTtsEndpoint, splitTtsSegments, ttsCacheKey, ttsFormatFromMime,
  unsupportedTtsFields, wavSampleRate, type TtsCapabilities,
} from "../shared/tts.ts";
import { Fault, type Runtime } from "../server/src/common.ts";
import { synthesizeTtsUpstream, type TtsServiceRow } from "../server/src/tts-adapters.ts";

const wav = Uint8Array.from(readFileSync("public/voice-test.wav"));
const mp3 = Uint8Array.from([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00]);
const capabilities: TtsCapabilities = {
  streaming: true, voices: true, voiceClone: true, voiceDesign: false,
  languages: true, instructions: true, refAudio: true, refText: true,
  formats: ["wav", "mp3"], maxInputChars: 4096,
};

function row(overrides: Partial<TtsServiceRow> = {}): TtsServiceRow {
  return {
    id: "tts-service", revision: "revision", name: "Fixture TTS", provider: "compatible",
    endpoint: "https://tts.example/v1", model: "fixture-tts", voice: "alloy",
    models: JSON.stringify(["fixture-tts"]), voices: JSON.stringify(["alloy"]),
    languages: JSON.stringify(["zh-CN", "en"]), capabilities: JSON.stringify(capabilities),
    secret: null, enabled: 1, tested_at: null, ...overrides,
  };
}

function runtime(upstream: typeof fetch, validateSpeechUpstream: (url: URL) => void = () => {}): Runtime {
  return {
    validateUpstream: validateSpeechUpstream,
    validateSpeechUpstream,
    upstream,
  } as unknown as Runtime;
}

test("TTS contracts normalize endpoints, formats, capability fields and cache keys", () => {
  assert.equal(normalizeTtsEndpoint("https://tts.example", "compatible"), "https://tts.example/v1/audio/speech");
  assert.equal(normalizeTtsEndpoint("https://tts.example/v1", "compatible"), "https://tts.example/v1/audio/speech");
  assert.equal(normalizeTtsEndpoint("https://tts.example/v1/audio/speech", "compatible"),
    "https://tts.example/v1/audio/speech");
  assert.equal(normalizeTtsEndpoint("http://192.168.1.10:8080/v1", "compatible"),
    "http://192.168.1.10:8080/v1/audio/speech");
  assert.equal(normalizeTtsEndpoint("https://api.openai.com/v1", "openai"),
    "https://api.openai.com/v1/audio/speech");
  assert.equal(normalizeTtsEndpoint("https://api.elevenlabs.io", "elevenlabs"), "https://api.elevenlabs.io/v1");
  for (const value of ["https://user:pass@tts.example/v1", "https://tts.example/v1?key=x",
    "https://tts.example/v1#fragment", "file:///tmp/audio"]) {
    assert.throws(() => normalizeTtsEndpoint(value, "compatible"), { message: "tts_not_configured" });
  }
  assert.equal(ttsFormatFromMime("audio/mpeg; charset=binary"), "mp3");
  assert.equal(ttsFormatFromMime("audio/ogg; codecs=opus"), "opus");
  assert.equal(ttsFormatFromMime("application/json"), null);
  assert.equal(looksLikeAudio(wav, "wav"), true);
  assert.equal(looksLikeAudio(mp3, "mp3"), true);
  assert.equal(looksLikeAudio(new Uint8Array([1, 2, 3]), "wav"), false);
  assert.equal(estimateTtsDurationMs(wav, "wav") !== null, true);
  assert.equal(wavSampleRate(wav) !== null, true);
  assert.deepEqual(unsupportedTtsFields({ voice: "alloy", language: "zh-CN", instructions: "calm", refAudio: "a", refText: "b", stream: true }, {
    voices: false, languages: false, instructions: false, refAudio: false, refText: false, streaming: false,
  }), ["voice", "language", "instructions", "ref_audio", "ref_text", "stream"]);
  const base = { scope: "connected:account", text: "hello", language: "en", provider: "openai", model: "tts-1",
    voice: "alloy", speed: 1, style: "", format: "wav" };
  assert.notEqual(ttsCacheKey(base), ttsCacheKey({ ...base, voice: "nova" }));
  assert.notEqual(ttsCacheKey(base), ttsCacheKey({ ...base, text: "hello!" }));
  assert.equal(ttsCacheKey(base), ttsCacheKey({ ...base }));
  const segments = splitTtsSegments("Visit https://example.com/v1. Model 220-240 V costs $12.50. Next sentence.", { maxChars: 80 });
  assert.ok(segments.length >= 2);
  assert.match(segments.join(" "), /https:\/\/example\.com\/v1/);
  assert.match(segments.join(" "), /220-240 V/);
  assert.ok(splitTtsSegments("x".repeat(500), { lowMemory: true }).every(segment => [...segment].length <= 120));
});

test("OpenAI-compatible TTS forwards negotiated fields and accepts binary audio", async () => {
  let seen: { url: string; headers: Headers; body: Record<string, unknown> } | undefined;
  const rt = runtime(async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    seen = { url: url.href, headers, body };
    return new Response(wav, { status: 200, headers: { "Content-Type": "audio/wav" } });
  }, url => assert.equal(url.origin, "https://tts.example"));
  const result = await synthesizeTtsUpstream(rt, row(), "fixture-key", {
    requestId: "request-1", input: "你好", language: "zh-CN", instructions: "calm",
    voice: "alloy", responseFormat: "wav", speed: 1.2, stream: true, refAudio: "ref", refText: "ref text",
  }, new AbortController().signal);
  assert.deepEqual(result.bytes, wav);
  assert.equal(result.format, "wav");
  assert.equal(result.mimeType, "audio/wav");
  assert.equal(seen?.url, "https://tts.example/v1/audio/speech");
  assert.equal(seen?.headers.get("authorization"), "Bearer fixture-key");
  assert.equal(seen?.body.model, "fixture-tts");
  assert.equal(seen?.body.input, "你好");
  assert.equal(seen?.body.language, "zh-CN");
  assert.equal(seen?.body.instructions, "calm");
  assert.equal(seen?.body.stream, true);
  assert.equal(seen?.body.ref_audio, "ref");
  assert.equal(seen?.body.ref_text, "ref text");
});

test("OpenAI TTS uses stream_format and never sends unsupported language", async () => {
  const capabilities: TtsCapabilities = {
    streaming: true, voices: true, voiceClone: false, voiceDesign: false,
    languages: false, instructions: true, refAudio: false, refText: false,
    formats: ["mp3", "wav"], maxInputChars: 4096,
  };
  const openai = row({
    provider: "openai", endpoint: "https://api.openai.com/v1", capabilities: JSON.stringify(capabilities),
  });
  let body: Record<string, unknown> = {};
  const rt = runtime(async (_input, init) => {
    body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(wav, { headers: { "Content-Type": "audio/wav" } });
  });
  await synthesizeTtsUpstream(rt, openai, "fixture-key", {
    requestId: "openai-stream", input: "Hello", responseFormat: "wav", stream: true,
  }, new AbortController().signal);
  assert.equal(body.stream_format, "sse");
  assert.equal("stream" in body, false);
  await assert.rejects(synthesizeTtsUpstream(rt, openai, "fixture-key", {
    requestId: "openai-language", input: "Hello", responseFormat: "wav", language: "en",
  }, new AbortController().signal), { message: "tts_unsupported:language" });
});

test("TTS adapters reject explicit voice and omit voice when the provider does not declare voices", async () => {
  const noVoice: TtsCapabilities = {
    streaming: false, voices: false, voiceClone: false, voiceDesign: false,
    languages: false, instructions: false, refAudio: false, refText: false,
    formats: ["wav"], maxInputChars: 4096,
  };
  const limited = row({ voice: "alloy", voices: JSON.stringify(["alloy"]), capabilities: JSON.stringify(noVoice) });
  let calls = 0;
  let body: Record<string, unknown> = {};
  const rt = runtime(async (_input, init) => {
    calls++;
    body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(wav, { headers: { "Content-Type": "audio/wav" } });
  });
  await assert.rejects(synthesizeTtsUpstream(rt, limited, null, {
    requestId: "unsupported-voice", input: "Hello", responseFormat: "wav", voice: "alloy",
  }, new AbortController().signal), { message: "tts_unsupported:voice" });
  assert.equal(calls, 0);
  await synthesizeTtsUpstream(rt, limited, null, {
    requestId: "negotiated-voice", input: "Hello", responseFormat: "wav",
  }, new AbortController().signal);
  assert.equal(calls, 1);
  assert.equal("voice" in body, false);
});

test("TTS adapters decode JSON Base64 and SSE Base64 chunks without playing text", async () => {
  const json = await synthesizeTtsUpstream(runtime(async () => Response.json({
    audio_base64: Buffer.from(wav).toString("base64"),
  })), row(), null, {
    requestId: "request-json", input: "hello", responseFormat: "wav",
  }, new AbortController().signal);
  assert.deepEqual(json.bytes, wav);

  const cut = Math.floor(wav.length / 2);
  const frames = [
    { audio: Buffer.from(wav.subarray(0, cut)).toString("base64") },
    { data: { audio_base64: Buffer.from(wav.subarray(cut)).toString("base64") } },
  ].map(item => `data: ${JSON.stringify(item)}\n\n`).join("") + "data: [DONE]\n\n";
  const sse = await synthesizeTtsUpstream(runtime(async () => new Response(frames, {
    headers: { "Content-Type": "text/event-stream; charset=utf-8" },
  })), row(), null, {
    requestId: "request-sse", input: "hello", responseFormat: "wav",
  }, new AbortController().signal);
  assert.deepEqual(sse.bytes, wav);
  await assert.rejects(synthesizeTtsUpstream(runtime(async () => Response.json({ error: { message: "not audio" } })),
    row(), null, { requestId: "request-error", input: "hello", responseFormat: "wav" },
    new AbortController().signal), { message: "tts_upstream_invalid_audio" });
  await assert.rejects(synthesizeTtsUpstream(runtime(async () => new Response(
    'data: {"error":{"message":"bad"}}\n\n', { headers: { "Content-Type": "text/event-stream" } },
  )), row(), null, { requestId: "request-sse-error", input: "hello", responseFormat: "wav" },
  new AbortController().signal), { message: "tts_upstream_invalid_audio" });
});

test("TTS adapters enforce capability negotiation and do not silently drop native-only fields", async () => {
  const limited = { ...capabilities, languages: false, instructions: false, refAudio: false, refText: false, streaming: false };
  await assert.rejects(synthesizeTtsUpstream(runtime(async () => new Response(wav, {
    headers: { "Content-Type": "audio/wav" },
  })), row({ capabilities: JSON.stringify(limited) }), null, {
    requestId: "unsupported", input: "hello", language: "en", responseFormat: "wav",
  }, new AbortController().signal), { message: "tts_unsupported:language" });

  for (const provider of ["elevenlabs", "cartesia"] as const) {
    let called = false;
    await assert.rejects(synthesizeTtsUpstream(runtime(async () => {
      called = true;
      return new Response(mp3, { headers: { "Content-Type": "audio/mpeg" } });
    }), row({ provider, capabilities: JSON.stringify({ ...capabilities, formats: ["mp3"] }),
      endpoint: provider === "elevenlabs" ? "https://api.elevenlabs.io" : "https://api.cartesia.ai",
    }), "fixture-key", {
      requestId: `native-${provider}`, input: "hello", responseFormat: "mp3", instructions: "calm",
    }, new AbortController().signal), { message: "tts_unsupported:instructions" });
    assert.equal(called, false);
  }
});

test("TTS adapters map HTTP, timeout and network failures to actionable codes", async () => {
  for (const [status, code, expected] of [
    [401, "tts_upstream_auth_failed", 502], [403, "tts_upstream_auth_failed", 502],
    [404, "tts_upstream_not_found", 502], [408, "tts_upstream_timeout", 503],
    [413, "tts_upstream_response_too_large", 413], [429, "tts_upstream_rate_limited", 429],
    [500, "tts_upstream_unreachable", 502],
  ] as const) {
    await assert.rejects(synthesizeTtsUpstream(runtime(async () => new Response(null, { status })),
      row(), null, { requestId: `status-${status}`, input: "hello", responseFormat: "wav" },
      new AbortController().signal), (error: unknown) => error instanceof Fault && error.code === code && error.status === expected);
  }
  await assert.rejects(synthesizeTtsUpstream(runtime(async () => {
    throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
  }), row(), null, { requestId: "timeout", input: "hello", responseFormat: "wav" },
  new AbortController().signal), { message: "tts_upstream_timeout" });
  await assert.rejects(synthesizeTtsUpstream(runtime(async () => {
    throw new TypeError("network down");
  }), row(), null, { requestId: "network", input: "hello", responseFormat: "wav" },
  new AbortController().signal), { message: "tts_upstream_unreachable" });
});
