import assert from "node:assert/strict";
import { test } from "node:test";
import { api } from "../../server/src/app.ts";
import { bootstrap } from "../../server/src/auth.ts";
import { sqlite } from "../../server/src/db/sqlite.ts";
import { capabilities } from "../../server/src/providers.ts";
import { digest, encryptSecret, token } from "../../server/src/security.ts";
import { fixtureResponse, key, masterKey, mockOrigin, origin, password } from "../fixtures.ts";

test("translation task types keep separate daily request and character limits", async t => {
  const { db, connection } = sqlite(":memory:");
  t.after(() => connection.close());
  await bootstrap(db, "task-owner", password);
  const providerId = crypto.randomUUID();
  const modelId = crypto.randomUUID();
  await db.batch([
    ["INSERT INTO providers(id,name,protocol,base_url,secret,enabled,timeout_ms) VALUES (?,?,?,?,?,1,5000)",
      providerId, "Task fixture gateway", "openai_completions", mockOrigin, await encryptSecret(masterKey, providerId, key)],
    ["INSERT INTO models VALUES (?,?,?,?,1,1,0,10000,4096,?)", modelId, providerId, "fixture",
      "Fixture Task Model", JSON.stringify(capabilities)],
  ]);
  let upstreamCalls = 0;
  const runtime = {
    db, origin, masterKey, clientIp: () => "task-limit-fixture",
    validateUpstream(url: URL) { assert.equal(url.origin, mockOrigin); },
    upstream: async (input: RequestInfo | URL) => {
      upstreamCalls++;
      return fixtureResponse(new URL(String(input)).pathname);
    },
  };
  const call = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) =>
    api.fetch(new Request(origin + "/api" + path, {
      method, headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), runtime);
  const login = await call("/auth/login", "POST", { username: "task-owner", password }, { Origin: origin });
  assert.equal(login.status, 200);
  const admin = { Cookie: login.headers.get("Set-Cookie")!.split(";")[0], Origin: origin };
  const settings = await (await call("/admin/settings", "GET", undefined, admin)).json();
  const saved = await call("/admin/settings", "PATCH", {
    ...settings, taskRequestLimit: 2, taskCharLimit: 10,
  }, admin);
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).taskRequestLimit, 2);

  const verifier = token();
  const pairing = await call("/extension/v1/pairings", "POST", { challenge: await digest(verifier) });
  const { id } = await pairing.json();
  assert.equal((await call(`/extension-devices/pairings/${id}`, "POST", undefined, admin)).status, 204);
  const redeemed = await call(`/extension/v1/pairings/${id}/redeem`, "POST", { verifier });
  const device = await redeemed.json();
  const bearer = { Authorization: `Bearer ${device.token}`, Origin: "chrome-extension://fixture" };
  const translate = (text: string, taskType?: string) => {
    const requestId = crypto.randomUUID();
    return call("/extension/v1/translate", "POST", {
      requestId, idempotencyKey: requestId, modelId, sourceLanguage: "en", targetLanguage: "zh-CN",
      text, ...(taskType ? { taskType } : {}),
    }, bearer);
  };

  const first = await translate("123456", "social_post");
  assert.equal(first.status, 200);
  await first.text();
  const second = await translate("12345", "social_post");
  assert.equal(second.status, 429);
  assert.equal((await second.json()).error.code, "quota_exceeded");
  assert.equal(upstreamCalls, 1);

  const otherTask = await translate("abcdef", "custom_region");
  assert.equal(otherTask.status, 200);
  await otherTask.text();
  const otherTaskAgain = await translate("abcde", "custom_region");
  assert.equal(otherTaskAgain.status, 429);
  assert.equal(upstreamCalls, 2);

  const omittedType = await translate("123456");
  assert.equal(omittedType.status, 200);
  await omittedType.text();
  const selectionSecond = await translate("12345");
  assert.equal(selectionSecond.status, 429);
  assert.equal(upstreamCalls, 3);

  const rows = await db.all<{ task_type: string; input_chars: number }>(
    "SELECT task_type,input_chars FROM translation_requests WHERE status='done' ORDER BY started_at",
  );
  assert.deepEqual(rows.map(row => [row.task_type, row.input_chars]), [
    ["social_post", 6], ["custom_region", 6], ["selection", 6],
  ]);
});
