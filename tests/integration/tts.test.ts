import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { api } from "../../server/src/app.ts";
import { bootstrap } from "../../server/src/auth.ts";
import { Fault } from "../../server/src/common.ts";
import { first } from "../../server/src/db/index.ts";
import { sqlite } from "../../server/src/db/sqlite.ts";
import { digest, token } from "../../server/src/security.ts";
import { masterKey, mockOrigin, origin, password } from "../fixtures.ts";

const wav = Uint8Array.from(readFileSync("public/voice-test.wav"));

function ttsDraft(overrides: Record<string, unknown> = {}) {
  return {
    name: "Fixture TTS", provider: "compatible", endpoint: mockOrigin + "/v1",
    model: "fixture-tts", voice: "alloy", models: ["fixture-tts"], voices: ["alloy"],
    languages: ["zh-CN", "en"],
    capabilities: {
      streaming: false, voices: true, voiceClone: false, voiceDesign: false,
      languages: true, instructions: false, refAudio: false, refText: false,
      formats: ["wav"], maxInputChars: 4096,
    },
    enabled: true, key: "fixture-tts-key-never-returned", ...overrides,
  };
}

function harness(db: Awaited<ReturnType<typeof sqlite>>["db"]) {
  let holdNext = false;
  let entered: (() => void) | undefined;
  let release: ((response: Response) => void) | undefined;
  let upstreamCalls = 0;
  let lastUpstreamBody: Record<string, unknown> | undefined;
  const runtime = {
    db, origin, masterKey, clientIp: () => "tts-fixture",
    validateUpstream(url: URL) { if (url.origin !== mockOrigin) throw new Fault(400, "upstream_origin_denied"); },
    validateSpeechUpstream(url: URL) { if (url.origin !== mockOrigin) throw new Fault(400, "upstream_origin_denied"); },
    upstream: async (url: URL, options: RequestInit) => {
      upstreamCalls++;
      if (options.method === "GET") {
        assert.equal(url.pathname, "/v1/models");
        assert.equal(new Headers(options.headers).get("authorization"), "Bearer fixture-tts-key-never-returned");
        return Response.json({ data: [
          { id: "fixture-tts" }, { id: "Kokoro-82M" },
          { id: "whisper-large-v3" }, { id: "Qwen3-4B-Instruct" },
        ] });
      }
      if (typeof options.body === "string") {
        lastUpstreamBody = JSON.parse(options.body) as Record<string, unknown>;
      }
      assert.equal(url.pathname, "/v1/audio/speech");
      assert.equal(new Headers(options.headers).get("authorization"), "Bearer fixture-tts-key-never-returned");
      if (holdNext) {
        holdNext = false;
        entered?.();
        return new Promise<Response>((resolve, reject) => {
          release = resolve;
          options.signal?.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")), { once: true });
        });
      }
      return new Response(wav, { headers: { "Content-Type": "audio/wav" } });
    },
  };
  let cookie = "";
  const call = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) =>
    api.fetch(new Request(origin + "/api" + path, {
      method,
      headers: {
        Origin: origin, Cookie: cookie,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), runtime);
  return {
    runtime, call,
    setCookie(value: string) { cookie = value; },
    holdNext() {
      holdNext = true;
      return new Promise<void>(resolve => { entered = resolve; });
    },
    release() { release?.(new Response(wav, { headers: { "Content-Type": "audio/wav" } })); release = undefined; },
    upstreamCalls: () => upstreamCalls,
    lastUpstreamBody: () => lastUpstreamBody,
  };
}

async function configure(fixture: ReturnType<typeof harness>) {
  const call = fixture.call;
  const login = await call("/auth/login", "POST", { username: "owner", password });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  fixture.setCookie(cookie);
  const service = await call("/admin/tts/services", "POST", ttsDraft());
  assert.equal(service.status, 201, await service.clone().text());
  const profile = await service.json();
  assert.equal((await call("/admin/tts/services/" + profile.id + "/activate", "POST",
    { revision: profile.revision })).status, 204);
  return { cookie, profile };
}

test("Connected TTS is opt-in, encrypted, quota-bound, cancellable and never returns keys", async t => {
  const { db, connection } = sqlite(":memory:");
  t.after(() => connection.close());
  await bootstrap(db, "owner", password);
  const fixture = harness(db);
  const { cookie, profile } = await configure(fixture);
  fixture.setCookie(cookie);
  const call = fixture.call;

  const row = await first<{ secret: string }>(db, "SELECT secret FROM tts_services WHERE id=?", profile.id);
  assert.ok(row?.secret);
  assert.notEqual(row.secret, "fixture-tts-key-never-returned");
  const admin = await call("/admin/tts");
  assert.equal(admin.status, 200);
  assert.doesNotMatch(await admin.clone().text(), /fixture-tts-key-never-returned/);
  const options = await (await call("/tts/options")).json();
  assert.equal(options.enabled, true);
  assert.doesNotMatch(JSON.stringify(options), /fixture-tts-key-never-returned|fixture-tts-key|\/v1\/audio\/speech/);
  assert.deepEqual(await (await call("/tts/models")).json(), { models: ["fixture-tts"] });
  assert.deepEqual(await (await call("/tts/voices")).json(), { voices: ["alloy"] });

  const requestId = crypto.randomUUID();
  const response = await call("/tts/speech", "POST", {
    requestId, input: "你好", language: "zh-CN", voice: "alloy", responseFormat: "wav", speed: 1,
  });
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get("content-type"), "audio/wav");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-tts-request-id"), requestId);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), wav);
  assert.doesNotMatch(JSON.stringify([...response.headers]), /fixture-tts-key-never-returned/);
  const usage = await first<{ status: string; characters: number; device_id: string | null; cache_hit: number }>(
    db, "SELECT status,characters,device_id,cache_hit FROM tts_usage WHERE request_id=?", requestId);
  assert.equal(usage?.status, "success");
  assert.equal(usage?.characters, 2);
  assert.equal(usage?.device_id, null);
  assert.equal(usage?.cache_hit, 0);

  assert.equal((await call("/admin/tts/settings", "PATCH", {
    enabled: true, dailyRequestLimit: 1, dailyCharLimit: 100000,
  })).status, 204);
  const quota = await call("/tts/speech", "POST", {
    requestId: crypto.randomUUID(), input: "再来一次", responseFormat: "wav",
  });
  assert.equal(quota.status, 429);
  assert.equal((await quota.json()).error.code, "tts_quota_exceeded");

  assert.equal((await call("/admin/tts/settings", "PATCH", {
    enabled: true, dailyRequestLimit: 100, dailyCharLimit: 100000,
  })).status, 204);
  const entered = fixture.holdNext();
  const cancelledId = crypto.randomUUID();
  const running = call("/tts/speech", "POST", {
    requestId: cancelledId, input: "取消我", responseFormat: "wav",
  });
  await entered;
  assert.equal((await call("/tts/cancel", "POST", { requestId: cancelledId })).status, 204);
  const cancelled = await running;
  assert.equal(cancelled.status, 409);
  assert.equal((await cancelled.json()).error.code, "tts_cancelled");
  assert.equal((await first<{ status: string }>(db, "SELECT status FROM tts_usage WHERE request_id=?", cancelledId))?.status,
    "cancelled");
  assert.equal(fixture.upstreamCalls(), 2);
});

test("Connected extension TTS requires a paired device and isolates cancellation by device", async t => {
  const { db, connection } = sqlite(":memory:");
  t.after(() => connection.close());
  await bootstrap(db, "owner", password);
  const fixture = harness(db);
  const { cookie } = await configure(fixture);
  fixture.setCookie(cookie);
  const call = fixture.call;

  const pair = async () => {
    const verifier = token();
    const started = await call("/extension/v1/pairings", "POST", { challenge: await digest(verifier) });
    const { id } = await started.json();
    assert.equal((await call("/extension-devices/pairings/" + id, "POST")).status, 204);
    const redeemed = await call("/extension/v1/pairings/" + id + "/redeem", "POST", { verifier });
    assert.equal(redeemed.status, 200);
    return redeemed.json() as Promise<{ token: string; deviceId: string }>;
  };
  const firstDevice = await pair();
  const secondDevice = await pair();
  const bearer = (value: string) => ({ Authorization: `Bearer ${value}`, Origin: "chrome-extension://fixture" });

  assert.equal((await call("/extension/v1/tts/capabilities")).status, 401);
  const capabilities = await call("/extension/v1/tts/capabilities", "GET", undefined, bearer(firstDevice.token));
  assert.equal(capabilities.status, 200);
  const capabilityPayload = await capabilities.json();
  assert.equal(capabilityPayload.capabilities.tts, true);
  assert.equal(capabilityPayload.capabilities.ttsVoices, true);
  assert.doesNotMatch(JSON.stringify(capabilityPayload), /fixture-tts-key-never-returned/);
  assert.deepEqual((await (await call("/extension/v1/tts/models", "GET", undefined, bearer(firstDevice.token))).json()).models,
    ["fixture-tts"]);
  assert.deepEqual((await (await call("/extension/v1/tts/voices", "GET", undefined, bearer(firstDevice.token))).json()).voices,
    ["alloy"]);
  const extra = await (await call("/admin/tts/services", "POST",
    ttsDraft({ name: "Extra", models: ["fixture-tts", "extra"] }))).json();
  const disabled = await (await call("/admin/tts/services", "POST",
    ttsDraft({ name: "Disabled", enabled: false }))).json();
  const catalog = await (await call("/extension/v1/tts/models", "GET", undefined, bearer(firstDevice.token))).json();
  assert.deepEqual(catalog.providers.map((item: { id: string }) => item.id), [catalog.provider.id, extra.id]);
  assert.doesNotMatch(JSON.stringify(catalog.providers), /fixture-tts-key-never-returned|endpoint|secret/);
  for (const [serviceId, expected] of [[extra.id, 200], [disabled.id, 404]]) {
    const response = await call("/extension/v1/tts/speech", "POST", {
      requestId: crypto.randomUUID(), input: "多服务商", serviceId, model: "extra", responseFormat: "wav",
    }, bearer(firstDevice.token));
    assert.equal(response.status, expected, await response.text());
  }

  const entered = fixture.holdNext();
  const requestId = crypto.randomUUID();
  const running = call("/extension/v1/tts/speech", "POST", {
    requestId, input: "设备隔离", responseFormat: "wav",
  }, bearer(firstDevice.token));
  await entered;
  assert.equal((await call("/extension/v1/tts/cancel", "POST", { requestId }, bearer(secondDevice.token))).status, 204);
  assert.equal((await first<{ status: string }>(db, "SELECT status FROM tts_usage WHERE request_id=?", requestId))?.status,
    "running");
  fixture.release();
  const completed = await running;
  assert.equal(completed.status, 200, await completed.clone().text());
  assert.deepEqual(new Uint8Array(await completed.arrayBuffer()), wav);
  assert.equal((await first<{ device_id: string }>(db, "SELECT device_id FROM tts_usage WHERE request_id=?", requestId))?.device_id,
    firstDevice.deviceId);
});

test("Connected TTS negotiates voice and extension fields before reserving usage", async t => {
  const { db, connection } = sqlite(":memory:");
  t.after(() => connection.close());
  await bootstrap(db, "owner", password);
  const fixture = harness(db);
  const login = await fixture.call("/auth/login", "POST", { username: "owner", password });
  assert.equal(login.status, 200);
  fixture.setCookie(login.headers.get("set-cookie")!.split(";")[0]);
  const call = fixture.call;
  const capabilities = {
    streaming: false, voices: false, voiceClone: false, voiceDesign: false,
    languages: false, instructions: false, refAudio: false, refText: false,
    formats: ["wav"], maxInputChars: 4096,
  };
  const service = await call("/admin/tts/services", "POST", ttsDraft({
    name: "Negotiated TTS", voice: "alloy", voices: ["alloy"], capabilities,
  }));
  assert.equal(service.status, 201, await service.clone().text());
  const profile = await service.json();
  assert.equal(profile.voice, "");
  assert.deepEqual(profile.voices, []);
  assert.equal((await call("/admin/tts/services/" + profile.id + "/activate", "POST",
    { revision: profile.revision })).status, 204);
  assert.deepEqual(await (await call("/tts/voices")).json(), { voices: [] });

  for (const [field, value, code] of [
    ["voice", "alloy", "voice"],
    ["language", "zh-CN", "language"],
    ["instructions", "calm", "instructions"],
    ["refAudio", "reference", "ref_audio"],
    ["refText", "reference text", "ref_text"],
  ] as const) {
    const response = await call("/tts/speech", "POST", {
      requestId: crypto.randomUUID(), input: "你好", responseFormat: "wav", [field]: value,
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, `tts_unsupported:${code}`);
  }
  assert.equal(fixture.upstreamCalls(), 0);
  assert.equal((await first<{ count: number }>(db, "SELECT count(*) AS count FROM tts_usage"))?.count, 0);

  const ok = await call("/tts/speech", "POST", {
    requestId: crypto.randomUUID(), input: "你好", responseFormat: "wav",
  });
  assert.equal(ok.status, 200, await ok.clone().text());
  const upstream = fixture.lastUpstreamBody();
  assert.ok(upstream);
  for (const field of ["voice", "language", "instructions", "ref_audio", "ref_text", "stream", "stream_format"]) {
    assert.equal(field in upstream, false);
  }
  assert.equal((await first<{ count: number }>(db, "SELECT count(*) AS count FROM tts_usage"))?.count, 1);
});

test("Connected TTS discovers and filters models through the server without returning keys", async t => {
  const { db, connection } = sqlite(":memory:");
  t.after(() => connection.close());
  await bootstrap(db, "owner", password);
  const fixture = harness(db);
  const { cookie, profile } = await configure(fixture);
  fixture.setCookie(cookie);
  const call = fixture.call;

  const draft = await call("/admin/tts/discover-models", "POST", {
    provider: "compatible", endpoint: mockOrigin + "/v1", key: "fixture-tts-key-never-returned",
  });
  assert.equal(draft.status, 200, await draft.clone().text());
  const discovered = await draft.json();
  assert.deepEqual(discovered, {
    models: ["fixture-tts", "Kokoro-82M", "whisper-large-v3", "Qwen3-4B-Instruct"],
    ttsModels: ["fixture-tts", "Kokoro-82M"],
    otherModels: ["whisper-large-v3", "Qwen3-4B-Instruct"],
  });
  assert.doesNotMatch(JSON.stringify(discovered), /fixture-tts-key-never-returned/);

  const saved = await call("/admin/tts/discover-models", "POST", {
    id: profile.id, provider: "compatible", endpoint: mockOrigin + "/v1",
  });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.deepEqual((await saved.json()).ttsModels, ["fixture-tts", "Kokoro-82M"]);
});
