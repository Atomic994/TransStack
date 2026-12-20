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

  const entered = new Promise<void>(resolve => { seen = resolve; });
  const running = call("/speech/transcribe", "POST", waveform, headers);
  await entered;
  assert.equal((await call("/speech/transcribe", "POST", waveform, headers)).status, 429);
  assert.equal((await call("/admin/speech/active", "PUT", { serviceId: null })).status, 204);
  finishPending!();
  assert.equal((await running).status, 409);
  assert.equal(requests, 2);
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
