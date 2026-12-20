import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { speechMaxBytes, speechMime, speechPresets } from "../shared/speech.ts";
import { Fault, type Runtime } from "../server/src/common.ts";
import {
  compatibleEndpoint, iflytekAuthorizedUrl, prepareSpeechRequest, speechProviderEndpoint, transcribeSpeech, type SpeechAdapter,
} from "../server/src/speech-adapters.ts";
import { amazonPresignedUrl, decodeAwsEvent, encodeAwsEvent } from "../server/src/aws-transcribe.ts";
import { inspectSpeech, readSpeechBytes } from "../server/src/speech-audio.ts";
import { UpstreamSocketError } from "../server/src/upstream-socket.ts";
import { speechProviderNotes } from "../src/features/admin/speechProviderNotes.ts";

const wave = new Uint8Array(readFileSync("public/voice-test.wav"));
const adapter: SpeechAdapter = {
  provider: "compatible", endpoint: "https://asr.example/v1/audio/transcriptions", model: "test-model",
  key: null, secondary: null, languageHints: true, cantoneseHint: true, disableVendorLogging: false,
};

test("every speech preset has bilingual notes for parameters, prerequisites, returns, errors and cautions", () => {
  for (const provider of Object.keys(speechPresets) as (keyof typeof speechPresets)[]) {
    const notes = speechProviderNotes[provider];
    assert.ok(notes, provider);
    for (const key of ["parameters", "prerequisites", "returns", "errors", "cautions"] as const) {
      assert.ok(notes[key][0].trim().length > 10, provider + "." + key + ".zh");
      assert.ok(notes[key][1].trim().length > 10, provider + "." + key + ".en");
    }
  }
});

test("speech endpoints normalize versioned gateway paths once and refuse ambiguous or credential-bearing URLs", () => {
  for (const path of ["/v1", "/v1/", "/gateway/v1/audio/transcriptions/"]) {
    assert.equal(compatibleEndpoint("https://asr.example" + path).pathname, path.startsWith("/gateway") ?
      "/gateway/v1/audio/transcriptions" : "/v1/audio/transcriptions");
  }
  for (const input of ["https://asr.example/v1?secret=value", "https://user:pass@asr.example/v1",
    "https://asr.example/inference", "https://asr.example/v1/audio/transcriptions/audio/transcriptions",
    "https://asr.example%2fpath/v1", "https://asr.example/v1#fragment"]) {
    assert.throws(() => compatibleEndpoint(input), { message: "invalid_upstream" });
  }
  assert.equal(speechMime("audio/mp4;codecs=mp4a.40.2"), "audio/mp4");
  assert.equal(speechMime("video/mp4"), undefined);
  assert.equal(speechProviderEndpoint("azure", "https://speech-demo.cognitiveservices.azure.com/speechtotext/transcriptions:transcribe?api-version=2025-10-15").hostname,
    "speech-demo.cognitiveservices.azure.com");
  assert.equal(speechProviderEndpoint("alibaba", "https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/chat/completions").hostname,
    "workspace.cn-beijing.maas.aliyuncs.com");
  for (const [provider, value] of [
    ["azure", "https://example.com/speechtotext/transcriptions:transcribe?api-version=2025-10-15"],
    ["alibaba", "https://example.com/compatible-mode/v1/chat/completions"],
  ] as const) assert.throws(() => speechProviderEndpoint(provider, value), { message: "invalid_upstream" });
});

test("speech validates compressed containers, duration, actual bytes and empty recordings", async () => {
  const signal = new AbortController().signal;
  for (const [name, mime] of [["english-fragmented.m4a", "audio/mp4"], ["english.webm", "audio/webm"], ["english.ogg", "audio/ogg"]] as const) {
    const recording = new Uint8Array(readFileSync("tests/fixtures/speech/" + name));
    const audio = await inspectSpeech(recording, mime, signal);
    assert.ok(audio.seconds > 1.5 && audio.seconds < 3);
    await assert.rejects(inspectSpeech(recording, "audio/wav", signal), { message: "speech_format" });
  }
  const dataStart = wave.findIndex((_, index) => Buffer.from(wave.subarray(index, index + 4)).toString() === "data") + 8;
  const silent = wave.slice();
  silent.fill(0, dataStart);
  await assert.rejects(inspectSpeech(silent, "audio/wav", signal), { message: "speech_empty" });
  const long = new Uint8Array(dataStart + 32_000 * 31);
  long.set(wave);
  const header = new DataView(long.buffer);
  header.setUint32(4, long.byteLength - 8, true);
  header.setUint32(dataStart - 4, long.byteLength - dataStart, true);
  await assert.rejects(inspectSpeech(long, "audio/wav", signal), { message: "speech_duration" });
  const body = new Response(new ArrayBuffer(speechMaxBytes + 1)).body;
  await assert.rejects(readSpeechBytes(body, speechMaxBytes, signal, new Fault(413, "speech_too_large")), { message: "speech_too_large" });
});

test("each P0 transcription adapter maps auth, audio, source hint and response independently", async () => {
  const audio = await inspectSpeech(wave, "audio/wav", new AbortController().signal);
  const cases = [
    { provider: "compatible", endpoint: adapter.endpoint, model: "local-model", field: "language", source: "yue", hint: "yue",
      key: null, result: { text: "  今晚你食唔食飯呀？ " }, language: undefined },
    { provider: "compatible", endpoint: "https://gateway.example/v1/audio/transcriptions", model: "gateway-model",
      field: "language", source: "zh-TW", hint: "zh", key: "synthetic-gateway-key",
      result: { text: "Says hello", language: "zh" }, language: "zh" },
    { provider: "openai", endpoint: "https://api.openai.com/v1/audio/transcriptions", model: "gpt-transcribe",
      field: "languages[]", source: "fr", hint: "fr", key: "test-openai", result: { text: "Bonjour", languages: [{ code: "fr" }] }, language: "fr" },
    { provider: "mistral", endpoint: "https://api.mistral.ai/v1/audio/transcriptions", model: "voxtral-mini-transcribe-3-0",
      field: "language", source: "de", hint: "de", key: "test-mistral", result: { text: "Guten Abend", language: "de" }, language: "de" },
    { provider: "elevenlabs", endpoint: "https://api.elevenlabs.io/v1/speech-to-text", model: "scribe_v3",
      field: "language_code", source: "yue", hint: "yue", key: "test-scribe",
      result: { text: "今晚食飯。", language_code: "yue", language_probability: 0.93 }, language: "yue" },
  ] as const;
  for (const item of cases) {
    const scribe = item.provider === "elevenlabs";
    let requests = 0;
    const runtime = {
      validateUpstream(url: URL) { assert.equal(url.origin, new URL(item.endpoint).origin); },
      async upstream(input: URL, options: RequestInit) {
        requests++;
        assert.equal(input.href, item.endpoint + (scribe ? "?enable_logging=false" : ""));
        assert.equal(options.redirect, "manual");
        const headers = new Headers(options.headers);
        assert.equal(headers.get(scribe ? "xi-api-key" : "authorization"), item.key ? scribe ? item.key : "Bearer " + item.key : null);
        const form = await new Response(options.body, { headers }).formData();
        assert.deepEqual(Array.from(form.keys()), ["file", scribe ? "model_id" : "model", item.field]);
        assert.equal(form.get(scribe ? "model_id" : "model"), item.model);
        assert.equal(form.get(item.field), item.hint);
        const upload = form.get("file") as File;
        assert.equal(upload.name, "recording.wav");
        assert.equal(upload.type, "audio/wav");
        assert.deepEqual(new Uint8Array(await upload.arrayBuffer()), wave);
        return Response.json(item.result);
      },
    } as unknown as Runtime;
    const result = await transcribeSpeech(runtime, { ...adapter, ...item, disableVendorLogging: scribe }, audio, item.source, new AbortController().signal);
    assert.equal(result.text, item.result.text.trim());
    assert.equal(result.language, item.language);
    assert.equal(requests, 1);
  }
  const defaults = await prepareSpeechRequest({ ...adapter, languageHints: false }, audio, "en");
  assert.deepEqual(Array.from((defaults.body as FormData).keys()), ["file", "model"]);
});

test("Tencent signs its native JSON and uses Cantonese engine without sending an audio URL", async () => {
  const audio = await inspectSpeech(wave, "audio/wav", new AbortController().signal);
  const config = { ...adapter, provider: "tencent", endpoint: "https://asr.tencentcloudapi.com/", key: "testId", secondary: "testSecret" } as const;
  const now = Date.UTC(2026, 11, 18, 4);
  const request = await prepareSpeechRequest(config, audio, "yue", now);
  const headers = new Headers(request.headers);
  const body = String(request.body);
  const parsed = JSON.parse(body);
  assert.equal(parsed.EngSerViceType, "16k_yue");
  assert.equal(parsed.VoiceFormat, "wav");
  assert.equal(parsed.DataLen, wave.length);
  assert.equal(parsed.Data, Buffer.from(wave).toString("base64"));
  assert.equal(parsed.SourceType, 1);
  assert.equal(parsed.Url, undefined);
  assert.equal(headers.get("X-TC-Action"), "SentenceRecognition");
  assert.equal(headers.get("X-TC-Version"), "2019-06-14");
  assert.equal(headers.get("X-TC-Timestamp"), String(now / 1000));
  const sha = (value: string) => createHash("sha256").update(value).digest("hex");
  const mac = (key: Buffer | string, value: string) => createHmac("sha256", key).update(value).digest();
  const prefix = "TC3-HMAC-SHA256";
  const canonical = ["POST", "/", "", "content-type:application/json; charset=utf-8\nhost:asr.tencentcloudapi.com\n",
    "content-type;host", sha(body)].join("\n");
  const date = "2026-12-18";
  const scope = date + "/asr/tc3_request";
  const signature = mac(mac(mac(mac("TC3testSecret", date), "asr"), "tc3_request"),
    [prefix, now / 1000, scope, sha(canonical)].join("\n")).toString("hex");
  assert.equal(headers.get("Authorization"), prefix + " Credential=testId/" + scope + ", SignedHeaders=content-type;host, Signature=" + signature);
  await assert.rejects(prepareSpeechRequest(config, audio, "auto"), { message: "speech_language_required" });
  const mock = (data: unknown) => ({ validateUpstream() {}, upstream: async () => Response.json(data) }) as unknown as Runtime;
  assert.deepEqual(await transcribeSpeech(mock({ Response: { Result: "測試" } }), config, audio, "yue", new AbortController().signal), { text: "測試" });
  await assert.rejects(transcribeSpeech(mock({ Response: { Error: { Code: "FailedOperation.UserHasNoAmount" } } }),
    config, audio, "yue", new AbortController().signal), { message: "speech_upstream_limit" });
});

function doubaoResponse(value: unknown, sequence: number, final: boolean, type = 9) {
  const payload = new TextEncoder().encode(JSON.stringify(value));
  const bytes = new Uint8Array(12 + payload.length);
  bytes.set([0x11, (type << 4) | (final ? 3 : 1), 0x10, 0x00], 0);
  new DataView(bytes.buffer).setInt32(4, final ? -sequence : sequence);
  new DataView(bytes.buffer).setUint32(8, payload.length);
  bytes.set(payload, 12);
  return bytes;
}

test("Doubao sends one WAV session after recording and reads its final native WebSocket result", async () => {
  const audio = await inspectSpeech(wave, "audio/wav", new AbortController().signal);
  const config = { ...adapter, provider: "doubao", endpoint: "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream",
    model: "bigmodel", key: "test-doubao" } as const;
  const sent: Uint8Array[] = [];
  let headers = new Headers();
  let closed = false;
  const responses = [
    doubaoResponse({ result: [{ text: "你好" }] }, 1, false),
    doubaoResponse({ result: [{ text: "你好，世界" }] }, 2, true),
  ];
  const runtime = {
    validateUpstream(url: URL) { assert.equal(url.origin, "https://openspeech.bytedance.com"); },
    async openSpeechSocket(url: URL, values: Record<string, string>) {
      assert.equal(url.protocol, "wss:");
      headers = new Headers(values);
      return {
        send(frame: Uint8Array) { sent.push(frame); },
        close() { closed = true; },
        async next() { return responses.shift()!; },
      };
    },
  } as unknown as Runtime;
  const result = await transcribeSpeech(runtime, config, audio, "zh-CN", new AbortController().signal);
  assert.deepEqual(result, { text: "你好，世界" });
  assert.equal(headers.get("X-Api-Key"), "test-doubao");
  assert.equal(headers.get("X-Api-Resource-Id"), "volc.seedasr.sauc.duration");
  assert.match(headers.get("X-Api-Request-Id") ?? "", /^[0-9a-f-]{36}$/);
  assert.equal(headers.get("X-Api-Sequence"), "-1");
  assert.deepEqual(Array.from(sent[0].subarray(0, 4)), [0x11, 0x10, 0x10, 0]);
  const requestLength = new DataView(sent[0].buffer, sent[0].byteOffset).getUint32(4);
  const request = JSON.parse(new TextDecoder().decode(sent[0].subarray(8, 8 + requestLength)));
  assert.equal(request.audio.format, "wav");
  assert.equal(request.audio.rate, 16000);
  assert.equal(request.audio.language, "zh-CN");
  assert.equal(request.request.model_name, "bigmodel");
  assert.equal(sent[1][1], 0x21);
  assert.equal(sent.at(-1)![1], 0x23);
  assert.ok(new DataView(sent.at(-1)!.buffer, sent.at(-1)!.byteOffset).getInt32(4) < 0);
  assert.equal(closed, true);
});

test("Doubao maps native error frames and refuses missing WebSocket transport without cloud fallback", async () => {
  const audio = await inspectSpeech(wave, "audio/wav", new AbortController().signal);
  const config = { ...adapter, provider: "doubao", endpoint: "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_nostream",
    model: "bigmodel", key: "test-doubao" } as const;
  const errorPayload = new TextEncoder().encode(JSON.stringify({ error: "invalid token" }));
  const errorFrame = new Uint8Array(12 + errorPayload.length);
  errorFrame.set([0x11, 0xf0, 0x10, 0x00], 0);
  new DataView(errorFrame.buffer).setUint32(4, 401);
  new DataView(errorFrame.buffer).setUint32(8, errorPayload.length);
  errorFrame.set(errorPayload, 12);
  const runtime = {
    validateUpstream() {},
    async openSpeechSocket() {
      return { send() {}, close() {}, async next() { return errorFrame; } };
    },
  } as unknown as Runtime;
  await assert.rejects(transcribeSpeech(runtime, config, audio, "auto", new AbortController().signal),
    { message: "speech_upstream_auth" });
  const missing = { validateUpstream() {} } as unknown as Runtime;
  await assert.rejects(transcribeSpeech(missing, config, audio, "auto", new AbortController().signal),
    { message: "speech_transport_unavailable" });
});

test("Deepgram, Alibaba, Baidu and Azure use their native fields, authentication and response shapes", async () => {
  const audio = await inspectSpeech(wave, "audio/wav", new AbortController().signal);
  const signal = new AbortController().signal;
  const run = async (provider: "deepgram" | "alibaba" | "baidu" | "azure", endpoint: string, response: unknown,
    check: (url: URL, headers: Headers, body: BodyInit | null | undefined) => Promise<void> | void) => {
    const runtime = {
      validateUpstream(url: URL) { assert.equal(url.protocol, "https:"); },
      async upstream(url: URL, init: RequestInit) {
        await check(url, new Headers(init.headers), init.body);
        return Response.json(response);
      },
    } as unknown as Runtime;
    return transcribeSpeech(runtime, { ...adapter, provider, endpoint, key: "synthetic-key", model: endpoint.includes("transcriptions:") ?
      "Fast Transcription" : endpoint.includes("dashscope") ? "qwen3-asr-flash" : endpoint.includes("baidu") ? "qianfan-asr-v1" : "nova-3" },
    audio, "yue", signal);
  };

  assert.deepEqual(await run("deepgram", "https://api.deepgram.com/v1/listen", {
    results: { channels: [{ alternatives: [{ transcript: "今晚食飯" }] }] },
  }, async (url, headers, body) => {
    assert.equal(url.searchParams.get("model"), "nova-3");
    assert.equal(url.searchParams.get("language"), "zh-HK");
    assert.equal(headers.get("Authorization"), "Token synthetic-key");
    assert.deepEqual(new Uint8Array(await (body as Blob).arrayBuffer()), wave);
  }), { text: "今晚食飯" });

  assert.deepEqual(await run("alibaba", "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions", {
    choices: [{ message: { content: "今晚食飯" } }],
  }, (url, headers, body) => {
    assert.equal(url.pathname, "/compatible-mode/v1/chat/completions");
    assert.equal(headers.get("Authorization"), "Bearer synthetic-key");
    const payload = JSON.parse(String(body));
    assert.equal(payload.model, "qwen3-asr-flash");
    assert.equal(payload.stream, false);
    assert.deepEqual(payload.asr_options, { enable_itn: true, language: "yue" });
    assert.equal(payload.messages[0].content[0].input_audio.data,
      "data:audio/wav;base64," + Buffer.from(wave).toString("base64"));
  }), { text: "今晚食飯" });

  assert.deepEqual(await run("baidu", "https://aip.baidubce.com/rest/2.0/speech/publiccloudspeech/v1/voice/server_api", {
    err_no: 0, result: ["今晚食飯"],
  }, (url, headers, body) => {
    assert.equal(url.hostname, "aip.baidubce.com");
    assert.equal(headers.get("Authorization"), "Bearer synthetic-key");
    const payload = JSON.parse(String(body));
    assert.equal(payload.format, "wav");
    assert.equal(payload.len, wave.length);
    assert.equal(payload.speech, Buffer.from(wave).toString("base64"));
    assert.equal(payload.model, "qianfan-asr-v1");
  }), { text: "今晚食飯" });

  assert.deepEqual(await run("azure",
    "https://speech-demo.cognitiveservices.azure.com/speechtotext/transcriptions:transcribe?api-version=2025-10-15", {
      combinedPhrases: [{ text: "今晚食飯" }],
    }, async (url, headers, body) => {
      assert.equal(url.searchParams.get("api-version"), "2025-10-15");
      assert.equal(headers.get("Ocp-Apim-Subscription-Key"), "synthetic-key");
      const form = await new Response(body, { headers }).formData();
      assert.deepEqual(JSON.parse(String(form.get("definition"))), { locales: ["zh-HK"] });
      assert.equal((form.get("audio") as File).size, wave.length);
    }), { text: "今晚食飯" });

  const baiduError = {
    validateUpstream() {},
    upstream: async () => Response.json({ err_no: 3302, err_msg: "authentication token invalid" }),
  } as unknown as Runtime;
  await assert.rejects(transcribeSpeech(baiduError, { ...adapter, provider: "baidu",
    endpoint: "https://aip.baidubce.com/rest/2.0/speech/publiccloudspeech/v1/voice/server_api",
    key: "synthetic-key", model: "qianfan-asr-v1" }, audio, "auto", signal), { message: "speech_upstream_auth" });
});

test("iFlytek signs its WebSocket URL and sends PCM frames through the native text protocol", async () => {
  const audio = await inspectSpeech(wave, "audio/wav", new AbortController().signal);
  const authorized = await iflytekAuthorizedUrl("wss://iat-api.xfyun.cn/v2/iat", "test-key", "test-secret",
    Date.UTC(2026, 11, 20, 1, 2, 3));
  assert.equal(authorized.searchParams.get("host"), "iat-api.xfyun.cn");
  assert.equal(authorized.searchParams.get("date"), "Sun, 20 Dec 2026 01:02:03 GMT");
  const decodedAuthorization = Buffer.from(authorized.searchParams.get("authorization") ?? "", "base64").toString("utf8");
  assert.match(decodedAuthorization, /api_key="test-key".*algorithm="hmac-sha256".*signature="[^"]+"/);
  const frames: string[] = [];
  const replies = [
    JSON.stringify({ code: 0, data: { status: 0, result: { ws: [{ cw: [{ w: "你好" }] }] } } }),
    JSON.stringify({ code: 0, data: { status: 2, result: { ws: [{ cw: [{ w: "世界" }] }] } } }),
  ];
  const runtime = {
    validateUpstream(url: URL) { assert.equal(url.protocol, "https:"); },
    async openSpeechSocket(url: URL) {
      assert.equal(url.searchParams.get("host"), "iat-api.xfyun.cn");
      return {
        send(frame: string) { frames.push(frame); },
        close() {},
        async next() { return replies.shift()!; },
      };
    },
  } as unknown as Runtime;
  const result = await transcribeSpeech(runtime, { ...adapter, provider: "iflytek", endpoint: "wss://iat-api.xfyun.cn/v2/iat",
    model: "iat", key: "test-key", secondary: "test-secret", appId: "test-app" }, audio, "zh-CN", new AbortController().signal);
  assert.deepEqual(result, { text: "你好世界" });
  assert.ok(frames.length > 2);
  const first = JSON.parse(frames[0]);
  const last = JSON.parse(frames.at(-1)!);
  assert.equal(first.common.app_id, "test-app");
  assert.equal(first.business.language, "zh_cn");
  assert.equal(first.data.status, 0);
  assert.equal(first.data.encoding, "raw");
  assert.equal(last.data.status, 2);
});

test("Google Chirp 3 uses synchronous JSON audio content and reads transcript candidates", async () => {
  const audio = await inspectSpeech(wave, "audio/wav", new AbortController().signal);
  const runtime = {
    validateUpstream(url: URL) { assert.equal(url.hostname, "speech.googleapis.com"); },
    async upstream(url: URL, init: RequestInit) {
      assert.equal(url.pathname, "/v2/projects/demo-project/locations/global/recognizers/_:recognize");
      assert.equal(new Headers(init.headers).get("Authorization"), "Bearer google-token");
      const payload = JSON.parse(String(init.body));
      assert.equal(payload.config.model, "chirp_3");
      assert.deepEqual(payload.config.languageCodes, ["yue-Hant-HK"]);
      assert.equal(payload.content, Buffer.from(wave).toString("base64"));
      return Response.json({ results: [{ languageCode: "yue-Hant-HK", alternatives: [{ transcript: "今晚食飯" }] }] });
    },
  } as unknown as Runtime;
  const result = await transcribeSpeech(runtime, { ...adapter, provider: "google",
    endpoint: "https://speech.googleapis.com/v2/projects/demo-project/locations/global/recognizers/_:recognize",
    model: "chirp_3", key: "google-token" }, audio, "yue", new AbortController().signal);
  assert.deepEqual(result, { text: "今晚食飯", language: "yue-Hant-HK" });
});

test("Amazon Transcribe presigns a regional WebSocket and exchanges CRC event-stream messages", async () => {
  const audio = await inspectSpeech(wave, "audio/wav", new AbortController().signal);
  const signed = await amazonPresignedUrl("wss://transcribestreaming.us-east-1.amazonaws.com:8443/stream-transcription-websocket",
    "AKIATEST", "secret-test", "en-US", Date.UTC(2026, 11, 20));
  assert.equal(signed.searchParams.get("X-Amz-Algorithm"), "AWS4-HMAC-SHA256");
  assert.match(signed.searchParams.get("X-Amz-Credential") ?? "", /^AKIATEST\/20261220\/us-east-1\/transcribe\/aws4_request$/);
  assert.equal(signed.searchParams.get("language-code"), "en-US");
  assert.equal(signed.searchParams.get("media-encoding"), "pcm");
  assert.match(signed.searchParams.get("X-Amz-Signature") ?? "", /^[0-9a-f]{64}$/);
  const roundTrip = encodeAwsEvent({ ":event-type": "TranscriptEvent", ":message-type": "event" },
    new TextEncoder().encode('{"ok":true}'));
  const decoded = decodeAwsEvent(roundTrip);
  assert.equal(decoded.headers[":event-type"], "TranscriptEvent");
  assert.deepEqual(JSON.parse(new TextDecoder().decode(decoded.payload)), { ok: true });

  const frames: Uint8Array[] = [];
  const replies: (Uint8Array | Error)[] = [
    encodeAwsEvent({ ":event-type": "TranscriptEvent", ":message-type": "event" }, new TextEncoder().encode(JSON.stringify({
      Transcript: { Results: [{ ResultId: "result-1", IsPartial: false, Alternatives: [{ Transcript: "Hello world" }] }] },
    }))),
    new UpstreamSocketError("speech websocket closed"),
  ];
  const runtime = {
    validateUpstream(url: URL) { assert.equal(url.hostname, "transcribestreaming.us-east-1.amazonaws.com"); },
    async openSpeechSocket(url: URL) {
      assert.equal(url.searchParams.get("sample-rate"), "16000");
      return {
        send(frame: Uint8Array) { frames.push(frame); },
        close() {},
        async next() {
          const next = replies.shift()!;
          if (next instanceof Error) throw next;
          return next;
        },
      };
    },
  } as unknown as Runtime;
  const result = await transcribeSpeech(runtime, { ...adapter, provider: "amazon",
    endpoint: "wss://transcribestreaming.us-east-1.amazonaws.com:8443/stream-transcription-websocket", model: "Streaming",
    key: "AKIATEST", secondary: "secret-test" }, audio, "en", new AbortController().signal);
  assert.deepEqual(result, { text: "Hello world" });
  assert.ok(frames.length > 2);
  assert.equal(decodeAwsEvent(frames[0]).headers[":event-type"], "AudioEvent");
  assert.equal(decodeAwsEvent(frames.at(-1)!).payload.length, 0);
});

test("async-provider facades upload in memory, poll without logging audio and clean up vendor jobs", async () => {
  const audio = await inspectSpeech(wave, "audio/wav", new AbortController().signal);
  const signal = new AbortController().signal;

  const assemblyCalls: string[] = [];
  const assembly = {
    speechPollIntervalMs: 1,
    validateUpstream() {},
    async upstream(url: URL, init: RequestInit) {
      assemblyCalls.push(`${init.method} ${url.pathname}`);
      if (url.pathname === "/v2/upload") {
        assert.equal(new Headers(init.headers).get("Authorization"), "assembly-key");
        assert.equal((init.body as Blob).size, wave.length);
        return Response.json({ upload_url: "https://cdn.assemblyai.example/private-upload" });
      }
      if (url.pathname === "/v2/transcript" && init.method === "POST") {
        const body = JSON.parse(String(init.body));
        assert.deepEqual(body.speech_models, ["assemblyai-stt-3-7"]);
        assert.equal(body.audio_url, "https://cdn.assemblyai.example/private-upload");
        return Response.json({ id: "job-1", status: "queued" });
      }
      if (url.pathname === "/v2/transcript/job-1" && init.method === "GET") {
        return Response.json({ id: "job-1", status: "completed", text: "Hello assembly", language_code: "en" });
      }
      if (init.method === "DELETE") return new Response(null, { status: 204 });
      return new Response(null, { status: 404 });
    },
  } as unknown as Runtime;
  assert.deepEqual(await transcribeSpeech(assembly, { ...adapter, provider: "assemblyai", endpoint: "https://api.assemblyai.com/v2",
    model: "assemblyai-stt-3-7", key: "assembly-key" }, audio, "auto", signal),
  { text: "Hello assembly", language: "en" });
  assert.deepEqual(assemblyCalls, ["POST /v2/upload", "POST /v2/transcript", "GET /v2/transcript/job-1", "DELETE /v2/transcript/job-1"]);

  const sm = {
    validateUpstream() {},
    async upstream(url: URL, init: RequestInit) {
      assert.equal(url.hostname, "eu1.asr.api.speechmatics.com");
      assert.equal(new Headers(init.headers).get("Authorization"), "Bearer sm-key");
      if (init.method === "DELETE") {
        assert.equal(url.pathname, "/v2/jobs/sm-job");
        return new Response(null, { status: 204 });
      }
      assert.equal(url.searchParams.get("wait"), "45");
      assert.equal(url.searchParams.get("format"), "txt");
      const form = await new Response(init.body, { headers: init.headers }).formData();
      assert.equal(JSON.parse(String(form.get("config"))).transcription_config.language, "yue");
      assert.equal(JSON.parse(String(form.get("config"))).transcription_config.model, "standard");
      assert.equal((form.get("data_file") as File).size, wave.length);
      return Response.json({ id: "sm-job", status: "done", transcript: { txt: "今晚食飯" } });
    },
  } as unknown as Runtime;
  assert.deepEqual(await transcribeSpeech(sm, { ...adapter, provider: "speechmatics",
    endpoint: "https://eu1.asr.api.speechmatics.com/v2/jobs", model: "standard", key: "sm-key" }, audio, "yue", signal),
  { text: "今晚食飯" });

  const sonioxCalls: string[] = [];
  const soniox = {
    speechPollIntervalMs: 1,
    validateUpstream() {},
    async upstream(url: URL, init: RequestInit) {
      sonioxCalls.push(`${init.method} ${url.pathname}`);
      if (url.pathname === "/v1/files" && init.method === "POST") {
        const form = await new Response(init.body, { headers: init.headers }).formData();
        assert.equal((form.get("file") as File).size, wave.length);
        return Response.json({ id: "file-1" });
      }
      if (url.pathname === "/v1/transcriptions" && init.method === "POST") {
        assert.deepEqual(JSON.parse(String(init.body)), { model: "stt-async-v6", file_id: "file-1", enable_language_identification: true });
        return Response.json({ id: "tx-1", status: "queued" });
      }
      if (url.pathname === "/v1/transcriptions/tx-1" && init.method === "GET") return Response.json({ id: "tx-1", status: "completed" });
      if (url.pathname === "/v1/transcriptions/tx-1/transcript" && init.method === "GET") return Response.json({ text: "Hello Soniox" });
      if (init.method === "DELETE") return new Response(null, { status: 204 });
      return new Response(null, { status: 404 });
    },
  } as unknown as Runtime;
  assert.deepEqual(await transcribeSpeech(soniox, { ...adapter, provider: "soniox", endpoint: "https://api.soniox.com/v1",
    model: "stt-async-v6", key: "soniox-key" }, audio, "auto", signal), { text: "Hello Soniox" });
  assert.deepEqual(sonioxCalls, ["POST /v1/files", "POST /v1/transcriptions", "GET /v1/transcriptions/tx-1",
    "GET /v1/transcriptions/tx-1/transcript", "DELETE /v1/transcriptions/tx-1", "DELETE /v1/files/file-1"]);

  const revCalls: string[] = [];
  const rev = {
    speechPollIntervalMs: 1,
    validateUpstream() {},
    async upstream(url: URL, init: RequestInit) {
      revCalls.push(`${init.method} ${url.pathname}`);
      if (url.pathname === "/speechtotext/v1/jobs" && init.method === "POST") {
        const form = await new Response(init.body, { headers: init.headers }).formData();
        assert.deepEqual(JSON.parse(String(form.get("options"))), { transcriber: "machine", language: "en" });
        assert.equal((form.get("media") as File).size, wave.length);
        return Response.json({ id: "rev-1", status: "in_progress" });
      }
      if (url.pathname === "/speechtotext/v1/jobs/rev-1" && init.method === "GET") {
        return Response.json({ id: "rev-1", status: "transcribed" });
      }
      if (url.pathname === "/speechtotext/v1/jobs/rev-1/transcript" && init.method === "GET") {
        assert.equal(new Headers(init.headers).get("Accept"), "text/plain");
        return new Response("Hello Rev", { headers: { "Content-Type": "text/plain" } });
      }
      if (init.method === "DELETE") return new Response(null, { status: 204 });
      return new Response(null, { status: 404 });
    },
  } as unknown as Runtime;
  assert.deepEqual(await transcribeSpeech(rev, { ...adapter, provider: "revai", endpoint: "https://api.rev.ai/speechtotext/v1",
    model: "machine", key: "rev-key" }, audio, "en", signal), { text: "Hello Rev" });
  assert.deepEqual(revCalls, ["POST /speechtotext/v1/jobs", "GET /speechtotext/v1/jobs/rev-1",
    "GET /speechtotext/v1/jobs/rev-1/transcript", "DELETE /speechtotext/v1/jobs/rev-1"]);
});

test("upstream failures use bounded responses and are never retried", async () => {
  const signal = new AbortController().signal;
  const audio = await inspectSpeech(wave, "audio/wav", signal);
  for (const [status, code] of [[401, "speech_upstream_auth"], [429, "speech_upstream_limit"], [413, "speech_too_large"],
    [415, "speech_format"], [504, "speech_timeout"], [307, "speech_upstream_failed"]] as const) {
    let count = 0;
    const runtime = { validateUpstream() {}, upstream: async () => {
      count++;
      return new Response(null, { status });
    } } as unknown as Runtime;
    await assert.rejects(transcribeSpeech(runtime, adapter, audio, "auto", signal), { message: code });
    assert.equal(count, 1);
  }
});
