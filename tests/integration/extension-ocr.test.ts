import assert from "node:assert/strict";
import { test } from "node:test";
import { api } from "../../server/src/app.ts";
import { bootstrap } from "../../server/src/auth.ts";
import { sqlite } from "../../server/src/db/sqlite.ts";
import { capabilities } from "../../server/src/providers.ts";
import { digest, encryptSecret, token } from "../../server/src/security.ts";
import { key, masterKey, mockOrigin, origin, password } from "../fixtures.ts";

const picture = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z7ZkAAAAASUVORK5CYII=";
const googleOrigin = "https://vision.googleapis.com";
const image = { pageNumber: 1, dataUrl: `data:image/png;base64,${picture}` };

function sse(text: string) {
  return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`, {
    headers: { "Content-Type": "text/event-stream" },
  });
}

test("extension OCR uses the active dedicated service, AI fallback and collaboration without duplicate billing", async t => {
  const { db, connection } = sqlite(":memory:");
  t.after(() => connection.close());
  await bootstrap(db, "ocr-owner", password);
  const providerId = crypto.randomUUID();
  const modelId = crypto.randomUUID();
  await db.batch([
    ["INSERT INTO providers(id,name,protocol,base_url,secret,enabled,timeout_ms) VALUES (?,?,?,?,?,1,5000)",
      providerId, "OCR fixture gateway", "openai_completions", mockOrigin, await encryptSecret(masterKey, providerId, key)],
    ["INSERT INTO models VALUES (?,?,?,?,1,1,0,10000,4096,?)", modelId, providerId, "fixture-vision",
      "Fixture Vision", JSON.stringify({ ...capabilities, vision: true })],
  ]);

  let googleCalls = 0;
  let aiCalls = 0;
  let googleFailure = false;
  let aiText = "AI OCR fixture";
  const runtime = {
    db, origin, masterKey, clientIp: () => "extension-ocr-fixture",
    validateUpstream(url: URL) {
      if (![googleOrigin, mockOrigin].includes(url.origin)) throw new Error(`unexpected upstream ${url.origin}`);
    },
    upstream: async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.origin === googleOrigin) {
        googleCalls++;
        if (googleFailure) return new Response("provider unavailable", { status: 503 });
        return Response.json({ responses: [{ fullTextAnnotation: { pages: [{ blocks: [{ paragraphs: [{
          words: [{ symbols: [{ text: "PRIMARY" }] }],
        }] }] }] } }] });
      }
      if (url.origin === mockOrigin) {
        aiCalls++;
        return sse(JSON.stringify({ paragraphs: [{ text: aiText, uncertain: false }] }));
      }
      throw new Error(`unexpected upstream ${url.href}`);
    },
  };
  const call = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) =>
    api.fetch(new Request(origin + "/api" + path, {
      method, headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), runtime);
  const login = await call("/auth/login", "POST", { username: "ocr-owner", password }, { Origin: origin });
  assert.equal(login.status, 200);
  const admin = { Cookie: login.headers.get("Set-Cookie")!.split(";")[0], Origin: origin };
  const verifier = token();
  const pairing = await call("/extension/v1/pairings", "POST", { challenge: await digest(verifier) });
  assert.equal(pairing.status, 201);
  const { id } = await pairing.json();
  assert.equal((await call(`/extension-devices/pairings/${id}`, "POST", undefined, admin)).status, 204);
  const redeemed = await call(`/extension/v1/pairings/${id}/redeem`, "POST", { verifier });
  assert.equal(redeemed.status, 200);
  const device = await redeemed.json();
  const bearer = { Authorization: `Bearer ${device.token}`, Origin: "chrome-extension://fixture" };
  const ocrPath = "/extension/v1/ocr";
  const requestId = crypto.randomUUID();
  const payload = { requestId, language: "eng", images: [image] };

  assert.equal((await call(ocrPath, "POST", payload)).status, 401);
  const aiOnly = await call(ocrPath, "POST", payload, bearer);
  assert.equal(aiOnly.status, 200);
  const aiOnlyBody = await aiOnly.json();
  assert.equal(aiOnlyBody.usedAi, true);
  assert.equal(aiOnlyBody.fallback, true);
  assert.equal(aiOnlyBody.warning, "ocr_ai_only");
  assert.equal(aiOnlyBody.results[0].paragraphs[0].text, "AI OCR fixture");
  assert.equal(aiCalls, 1);

  const googleSettings = {
    enabled: true, userScope: "all", batchPages: 2, dailyPages: 20, strategy: "api_only", key: "google-fixture-key",
  };
  assert.equal((await call("/admin/ocr/google", "PATCH", googleSettings, admin)).status, 200);
  const primary = await call(ocrPath, "POST", { ...payload, requestId: crypto.randomUUID() }, bearer);
  assert.equal(primary.status, 200);
  const primaryBody = await primary.json();
  assert.equal(primaryBody.providerId, "google");
  assert.equal(primaryBody.usedAi, false);
  assert.equal(primaryBody.results[0].paragraphs[0].text, "PRIMARY");
  assert.equal(googleCalls, 1);
  assert.equal(aiCalls, 1);

  const duplicateId = crypto.randomUUID();
  const duplicatePayload = { ...payload, requestId: duplicateId };
  const first = await call(ocrPath, "POST", duplicatePayload, bearer);
  assert.equal(first.status, 200);
  const callsAfterFirst = googleCalls;
  const duplicate = await call(ocrPath, "POST", duplicatePayload, bearer);
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json()).error.code, "duplicate_request");
  assert.equal(googleCalls, callsAfterFirst);

  googleFailure = true;
  const fallbackSettings = { ...googleSettings, strategy: "fallback" };
  assert.equal((await call("/admin/ocr/google", "PATCH", fallbackSettings, admin)).status, 200);
  const fallback = await call(ocrPath, "POST", { ...payload, requestId: crypto.randomUUID() }, bearer);
  assert.equal(fallback.status, 200);
  const fallbackBody = await fallback.json();
  assert.equal(fallbackBody.usedAi, true);
  assert.equal(fallbackBody.fallback, true);
  assert.equal(fallbackBody.warning, "ocr_ai_fallback");
  assert.equal(fallbackBody.results[0].paragraphs[0].text, "AI OCR fixture");

  googleFailure = false;
  aiText = "DIFFERENT";
  const collabSettings = { ...googleSettings, strategy: "collab" };
  assert.equal((await call("/admin/ocr/google", "PATCH", collabSettings, admin)).status, 200);
  const mismatch = await call(ocrPath, "POST", { ...payload, requestId: crypto.randomUUID() }, bearer);
  assert.equal(mismatch.status, 200);
  const mismatchBody = await mismatch.json();
  assert.equal(mismatchBody.warning, "ocr_collab_mismatch");
  assert.equal(mismatchBody.results[0].paragraphs[0].uncertain, true);
  assert.equal(mismatchBody.usedAi, true);

  aiText = "PRIMARY";
  const matched = await call(ocrPath, "POST", { ...payload, requestId: crypto.randomUUID() }, bearer);
  assert.equal(matched.status, 200);
  const matchedBody = await matched.json();
  assert.equal(matchedBody.warning, "ocr_collab_matched");
  assert.equal(matchedBody.results[0].paragraphs[0].uncertain, false);

  googleFailure = true;
  assert.equal((await call("/admin/ocr/google", "PATCH", googleSettings, admin)).status, 200);
  const aiCallsBeforeApiOnly = aiCalls;
  const apiOnly = await call(ocrPath, "POST", { ...payload, requestId: crypto.randomUUID() }, bearer);
  assert.equal(apiOnly.status, 200);
  const apiOnlyBody = await apiOnly.json();
  assert.equal(apiOnlyBody.status, "error");
  assert.equal(apiOnlyBody.usedAi, false);
  assert.ok(apiOnlyBody.errors.length > 0);
  assert.equal(aiCalls, aiCallsBeforeApiOnly);
  const aiCallsBeforeInvalid = aiCalls;
  assert.equal((await call(ocrPath, "POST", { ...payload, requestId: crypto.randomUUID(), images: [] }, bearer)).status, 400);
  assert.equal((await call(ocrPath, "POST", {
    ...payload, requestId: crypto.randomUUID(), images: [image, { ...image, pageNumber: 1 }],
  }, bearer)).status, 400);
  assert.equal(aiCalls, aiCallsBeforeInvalid);
  googleFailure = false;
  assert.equal((await call(ocrPath + "/options")).status, 401);
  assert.equal((await call("/admin/ocr/google", "PATCH", { ...googleSettings, makeDefault: false }, admin)).status, 200);
  const options = await (await call(ocrPath + "/options", "GET", undefined, bearer)).json();
  assert.equal(options.defaultProviderId, null);
  assert.equal((await call("/admin/ocr/ocrspace", "PATCH",
    { ...googleSettings, makeDefault: true, key: "space-fixture-key" }, admin)).status, 200);
  const multiple = await (await call(ocrPath + "/options", "GET", undefined, bearer)).json();
  assert.equal(multiple.defaultProviderId, "ocrspace");
  assert.deepEqual(multiple.providers.map((item: { id: string }) => item.id).sort(), ["google", "ocrspace"]);
  assert.equal(options.providers[0].id, "google");
  assert.equal(options.visionModels[0].id, modelId);
  assert.doesNotMatch(JSON.stringify(options), /google-fixture-key|secret|endpoint/);
  const recognize = (fields: Record<string, unknown>) => call(ocrPath, "POST",
    { ...payload, requestId: crypto.randomUUID(), ...fields }, bearer);
  assert.equal((await (await recognize({ providerId: "google" })).json()).providerId, "google");
  assert.equal((await (await call(ocrPath + "/options", "GET", undefined, bearer)).json()).defaultProviderId, "ocrspace");
  assert.equal((await recognize({ providerId: "baidu", modelId })).status, 403);
  assert.equal((await recognize({ visionOnly: true })).status, 400);
  assert.equal((await (await recognize({ visionOnly: true, modelId })).json()).usedAi, true);
});
