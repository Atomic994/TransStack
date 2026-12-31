import { digest, token } from "../../server/src/security.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { api } from "../../server/src/app.ts";
import { bootstrap } from "../../server/src/auth.ts";
import { Fault } from "../../server/src/common.ts";
import { first } from "../../server/src/db/index.ts";
import { sqlite } from "../../server/src/db/sqlite.ts";
import { masterKey, mockOrigin, origin, password } from "../fixtures.ts";

const waveform = new Blob([new Uint8Array(readFileSync("public/voice-test.wav"))], { type: "audio/wav" });

test("speech is opt-in, same-origin, session-only, bound to the active revision and independent from translation history", async t => {
  const { db, connection } = sqlite(":memory:");
  t.after(() => connection.close());
  await bootstrap(db, "owner", password);
  let requests = 0;
  let finishPending: (() => void) | undefined;
  const delay = new Promise<void>(resolve => { finishPending = resolve; });
  let seen: (() => void) | undefined;
  const runtime = {
    db, origin, masterKey, clientIp: () => "speech-fixture",
    validateUpstream(url: URL) { if (url.origin !== mockOrigin) throw new Fault(400, "upstream_origin_denied"); },
    upstream: async (url: URL, options: RequestInit) => {
      requests++;
      assert.equal(url.pathname, "/v1/audio/transcriptions");
      assert.equal(new Headers(options.headers).get("authorization"), "Bearer local-gateway-test-key");
      const form = await new Response(options.body, { headers: options.headers }).formData();
      assert.equal(form.get("model"), "local-asr");
      assert.equal(form.get("language"), "en");
      assert.equal((form.get("file") as File).size, waveform.size);
      if (seen) {
        seen();
        await delay;
      }
      return Response.json({ text: "Do you eat tonight?", language: "en" });
    },
  };
  let cookie = "";
  const call = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}, signal?: AbortSignal) => {
    const binary = body instanceof Blob;
    return api.fetch(new Request(origin + "/api" + path, {
      method, signal, headers: { Origin: origin, Cookie: cookie,
        ...(body && !binary ? { "Content-Type": "application/json" } : {}), ...headers },
      body: binary ? body : body === undefined ? undefined : JSON.stringify(body),
    }), runtime);
  };
  assert.equal((await call("/speech/transcribe", "POST", waveform)).status, 401);
  const login = await call("/auth/login", "POST", { username: "owner", password });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie")!.split(";")[0];
  assert.deepEqual(await (await call("/speech/status")).json(), { service: null });
  assert.equal((await call("/speech/transcribe", "POST", waveform)).status, 404);
  assert.equal((await call("/speech/transcribe", "POST", waveform, { Origin: "https://external.example" })).status, 403);

  const draft = { provider: "compatible", name: "Test gateway", endpoint: mockOrigin + "/v1", model: "local-asr",
    destination: "gateway", key: "local-gateway-test-key", languageHints: true };
  assert.equal((await call("/admin/speech", "POST", { ...draft, endpoint: "https://unapproved.example/v1" })).status, 400);
  const stored = await call("/admin/speech", "POST", draft);
  assert.equal(stored.status, 201);
  const profile = await stored.json();
  assert.equal(profile.hasKey, true);
  assert.doesNotMatch(JSON.stringify(profile), /local-gateway-test-key/);
  const row = await first<{ secret: string }>(db, "SELECT secret FROM speech_services WHERE id=?", profile.id);
  assert.ok(row?.secret);
  assert.notEqual(row.secret, draft.key);

  const active = { serviceId: profile.id, revision: profile.revision };
  assert.equal((await call("/admin/speech/active", "PUT", active)).status, 204);
  const config = await (await call("/speech/status")).json();
  assert.equal(config.service.destination, "gateway");
  assert.deepEqual(config.service.formats, ["audio/wav"]);
  assert.equal(config.service.processor, "");
  assert.equal(config.service.origin, mockOrigin);
  assert.equal(config.service.endpoint, undefined);
  const headers = { "X-Speech-Revision": config.service.revision, "X-Speech-Language": "en" };
  assert.equal((await call("/speech/transcribe", "POST", waveform, { ...headers, "X-Speech-Revision": profile.revision })).status, 409);
  assert.equal((await call("/speech/transcribe", "POST", waveform, { ...headers, "Content-Type": "audio/webm" })).status, 400);
  assert.equal(requests, 0);
  const response = await call("/speech/transcribe", "POST", waveform, headers);
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(await response.json(), { text: "Do you eat tonight?", language: "en" });
  assert.equal(response.headers.get("cache-control"), "no-store");

  const value = token();
  const now = Date.now();
  await db.run("INSERT INTO extension_devices(id,user_id,origin,token_hash,created_at,expires_at) SELECT ?,id,?,?,?,? FROM users WHERE username='owner'",
    crypto.randomUUID(), origin, await digest(value), now, now + 60000);
  const bearer = { Authorization: "Bearer " + value, Origin: "chrome-extension://fixture" };
  const path = "/extension/v1/speech";
  assert.equal((await call(path + "/options")).status, 401);
  const options = await (await call(path + "/options", "GET", undefined, bearer)).json();
  assert.deepEqual(options.services, [config.service]);
  assert.equal((await call(path + "/transcribe", "POST", waveform, headers)).status, 401);
  const upload = await call(path + "/transcribe", "POST", waveform, {
    ...headers, ...bearer, "X-Speech-Service-Id": config.service.id,
  });
  assert.equal(upload.status, 200, await upload.clone().text());
  assert.deepEqual(await upload.json(), { text: "Do you eat tonight?", language: "en" });

  const entered = new Promise<void>(resolve => { seen = resolve; });
  const running = call("/speech/transcribe", "POST", waveform, headers);
  await entered;
  assert.equal((await call("/speech/transcribe", "POST", waveform, headers)).status, 429);
  assert.equal((await call("/admin/speech/active", "PUT", { serviceId: null })).status, 204);
  finishPending!();
  assert.equal((await running).status, 409);
  assert.equal(requests, 3);
  assert.equal((await first<{ total: number }>(db, "SELECT count(*) AS total FROM history"))?.total, 0);
  assert.ok((await db.all<{ lease_until: number }>("SELECT lease_until FROM speech_attempts")).every(attempt => attempt.lease_until === 0));

  const sampleTest = await call("/admin/speech/" + profile.id + "/test", "POST", waveform, {
    "X-Speech-Revision": profile.revision, "X-Speech-Language": "en",
  });
  assert.equal(sampleTest.status, 200, await sampleTest.clone().text());
  assert.equal((await sampleTest.json()).mime, "audio/wav");
  assert.deepEqual(await (await call("/speech/status")).json(), { service: null });
});

test("regional speech endpoints use the speech-only Worker allowlist without widening other providers", async t => {
  const { db, connection } = sqlite(":memory:");
  t.after(() => connection.close());
  await bootstrap(db, "owner", password);
  const regional = "https://westus2.cognitiveservices.azure.com";
  const runtime = {
    db, origin, masterKey, clientIp: () => "speech-regional-fixture",
    validateUpstream() { throw new Fault(400, "upstream_origin_denied"); },
    validateSpeechUpstream(url: URL) { if (url.origin !== regional) throw new Fault(400, "upstream_origin_denied"); },
    upstream: async () => { throw new Error("no upstream request expected while saving"); },
  };
  const call = (path: string, body?: unknown, cookie = "") => api.fetch(new Request(origin + "/api" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { Origin: origin, Cookie: cookie, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), runtime);
  const login = await call("/auth/login", { username: "owner", password });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const response = await call("/admin/speech", {
    name: "Regional speech", provider: "azure",
    endpoint: regional + "/speechtotext/transcriptions:transcribe?api-version=2025-10-15",
    key: "speech-only-secret",
  }, cookie);
  assert.equal(response.status, 201, await response.clone().text());
  const profile = await response.json();
  assert.equal(profile.hasKey, true);
  assert.equal(profile.origin, regional);
  assert.doesNotMatch(JSON.stringify(profile), /speech-only-secret/);
});

test("speech services can be renamed, cloned and selected without changing the active lock", async t => {
  const { db, connection } = sqlite(":memory:");
  t.after(() => connection.close());
  await bootstrap(db, "owner", password);
  const calls: string[] = [];
  const runtime = {
    db, origin, masterKey, clientIp: () => "speech-choice-fixture",
    validateUpstream(url: URL) { if (url.origin !== mockOrigin) throw new Fault(400, "upstream_origin_denied"); },
    upstream: async (_url: URL, options: RequestInit) => {
      const form = await new Response(options.body, { headers: options.headers }).formData();
      const model = String(form.get("model"));
      calls.push(model);
      return Response.json({ text: model === "model-b" ? "second" : "first", language: "en" });
    },
  };
  let cookie = "";
  const call = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) => {
    const binary = body instanceof Blob;
    return api.fetch(new Request(origin + "/api" + path, {
      method, headers: { Origin: origin, Cookie: cookie,
        ...(body && !binary ? { "Content-Type": "application/json" } : {}), ...headers },
      body: binary ? body : body === undefined ? undefined : JSON.stringify(body),
    }), runtime);
  };
  const login = await call("/auth/login", "POST", { username: "owner", password });
  cookie = login.headers.get("set-cookie")!.split(";")[0];

  const base = { provider: "compatible", endpoint: mockOrigin + "/v1", destination: "gateway", languageHints: true };
  const first = await (await call("/admin/speech", "POST", {
    ...base, name: "First", model: "model-a", key: "key-a",
  })).json();
  const second = await (await call("/admin/speech", "POST", {
    ...base, name: "Second", model: "model-b", key: "key-b", selectable: true,
    models: ["model-b", "语音/large", "语音/large"],
  })).json();
  const hidden = await (await call("/admin/speech", "POST", {
    ...base, name: "Hidden", model: "model-c", key: "key-c",
  })).json();

  assert.equal((await call("/admin/speech/active", "PUT", { serviceId: first.id, revision: first.revision })).status, 204);
  const options = await (await call("/speech/options")).json();
  assert.equal(options.defaultServiceId, first.id);
  assert.deepEqual(options.services.map((item: { id: string }) => item.id), [first.id, second.id]);
  assert.deepEqual(options.services[0].models, ["model-a"]);
  assert.deepEqual(options.services[1].models, ["model-b", "语音/large"]);
  assert.doesNotMatch(JSON.stringify(options), /key-a|key-b|"endpoint"|\/v1/);

  const renamed = await call("/admin/speech/" + first.id + "/name", "PATCH", {
    name: "Renamed active", revision: first.revision,
  });
  assert.equal(renamed.status, 200, await renamed.clone().text());
  const renamedProfile = await renamed.json();
  assert.equal(renamedProfile.name, "Renamed active");
  assert.equal(renamedProfile.revision, first.revision);
  assert.equal((await (await call("/speech/status")).json()).service.name, "Renamed active");
  assert.equal((await call("/admin/speech/" + first.id, "PATCH", {
    ...base, name: "Cannot edit", model: "model-a", key: "key-a", revision: first.revision,
  })).status, 409);

  const defaultReply = await call("/speech/transcribe", "POST", waveform, {
    "X-Speech-Revision": (await (await call("/speech/status")).json()).service.revision, "X-Speech-Language": "en",
  });
  assert.equal(defaultReply.status, 200, await defaultReply.clone().text());
  assert.equal((await defaultReply.json()).text, "first");
  const selectedReply = await call("/speech/transcribe", "POST", waveform, {
    "X-Speech-Service-Id": second.id, "X-Speech-Revision": second.revision, "X-Speech-Language": "en",
  });
  assert.equal(selectedReply.status, 200, await selectedReply.clone().text());
  assert.equal((await selectedReply.json()).text, "second");
  assert.equal((await call("/speech/transcribe", "POST", waveform, {
    "X-Speech-Service-Id": hidden.id, "X-Speech-Revision": hidden.revision, "X-Speech-Language": "en",
  })).status, 404);
  assert.deepEqual(calls, ["model-a", "model-b"]);
  const transcribeWith = (model: string) => call("/speech/transcribe", "POST", waveform, {
    "X-Speech-Service-Id": second.id, "X-Speech-Revision": second.revision,
    "X-Speech-Language": "en", "X-Speech-Model-Id": encodeURIComponent(model),
  });
  assert.equal((await transcribeWith("model-a")).status, 400);
  assert.equal((await transcribeWith("语音/large")).status, 200);
  assert.deepEqual(calls, ["model-a", "model-b", "语音/large"]);

  const clone = await call("/admin/speech/" + first.id + "/clone", "POST", { name: "Clone" });
  assert.equal(clone.status, 201, await clone.clone().text());
  const cloned = await clone.json();
  assert.notEqual(cloned.id, first.id);
  assert.equal(cloned.name, "Clone");
  assert.equal(cloned.hasKey, false);
  assert.equal(cloned.selectable, false);
  assert.equal(cloned.revision === first.revision, false);
  assert.equal((await (await call("/speech/status")).json()).service.id, first.id);

  const keyClone = await call("/admin/speech/" + first.id + "/clone", "POST", { name: "Clone with key", copyKey: true });
  assert.equal(keyClone.status, 201, await keyClone.clone().text());
  const clonedWithKey = await keyClone.json();
  assert.equal(clonedWithKey.hasKey, true);
  assert.doesNotMatch(JSON.stringify(clonedWithKey), /key-a/);
  assert.equal((await call("/admin/speech/active", "PUT", {
    serviceId: clonedWithKey.id, revision: clonedWithKey.revision,
  })).status, 204);
  const clonedReply = await call("/speech/transcribe", "POST", waveform, {
    "X-Speech-Revision": (await (await call("/speech/status")).json()).service.revision, "X-Speech-Language": "en",
  });
  assert.equal(clonedReply.status, 200, await clonedReply.clone().text());
  assert.equal((await clonedReply.json()).text, "first");

  assert.equal((await call("/admin/speech/active", "PUT", { serviceId: null })).status, 204);
  assert.deepEqual(await (await call("/speech/options")).json(), { defaultServiceId: null, services: [] });
});

test("speech model discovery runs through the server and reuses saved keys without returning them", async t => {
  const { db, connection } = sqlite(":memory:");
  t.after(() => connection.close());
  await bootstrap(db, "owner", password);
  const key = "saved-speech-model-discovery-key";
  const calls: { method: string; path: string; authorization: string }[] = [];
  const runtime = {
    db, origin, masterKey, clientIp: () => "speech-discovery-fixture",
    validateUpstream() { throw new Fault(400, "upstream_origin_denied"); },
    validateSpeechUpstream(url: URL) {
      if (url.origin !== mockOrigin) throw new Fault(400, "upstream_origin_denied");
    },
    upstream: async (url: URL, options: RequestInit) => {
      calls.push({
        method: options.method ?? "GET",
        path: url.pathname,
        authorization: new Headers(options.headers).get("authorization") ?? "",
      });
      return Response.json({ data: [
        { id: "Qwen3-ASR-0.6B" }, { id: "Qwen3-4B-Instruct" },
        { id: "whisper-large-v3" }, { id: "custom-model" },
      ] });
    },
  };
  let cookie = "";
  const call = (path: string, method = "GET", body?: unknown) => api.fetch(new Request(origin + "/api" + path, {
    method,
    headers: { Origin: origin, Cookie: cookie, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), runtime);
  const login = await call("/auth/login", "POST", { username: "owner", password });
  cookie = login.headers.get("set-cookie")!.split(";")[0];

  const draft = await call("/admin/speech/discover-models", "POST", {
    provider: "compatible", endpoint: mockOrigin + "/v1", key,
  });
  assert.equal(draft.status, 200, await draft.clone().text());
  const discovered = await draft.json();
  assert.deepEqual(discovered, {
    models: ["Qwen3-ASR-0.6B", "Qwen3-4B-Instruct", "whisper-large-v3", "custom-model"],
    asrModels: ["Qwen3-ASR-0.6B", "whisper-large-v3"],
    otherModels: ["Qwen3-4B-Instruct", "custom-model"],
  });
  assert.doesNotMatch(JSON.stringify(discovered), new RegExp(key));

  const stored = await call("/admin/speech", "POST", {
    provider: "compatible", name: "Discovered ASR", endpoint: mockOrigin + "/v1", model: "Qwen3-ASR-0.6B",
    destination: "gateway", key,
  });
  assert.equal(stored.status, 201);
  const profile = await stored.json();
  const saved = await call("/admin/speech/discover-models", "POST", {
    id: profile.id, provider: "compatible", endpoint: mockOrigin + "/v1",
  });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.deepEqual(calls, [
    { method: "GET", path: "/v1/models", authorization: `Bearer ${key}` },
    { method: "GET", path: "/v1/models", authorization: `Bearer ${key}` },
  ]);
});
