import assert from "node:assert/strict";
import { test } from "node:test";
import { api } from "../../server/src/app.ts";
import { bootstrap } from "../../server/src/auth.ts";
import { cleanup } from "../../server/src/common.ts";
import { sqlite } from "../../server/src/db/sqlite.ts";
import { protocols, type Protocol } from "../../shared/contracts.ts";
import { readSSE } from "../../shared/sse.ts";
import { fixtureResponse, key, masterKey, mockOrigin, mockText, origin, password } from "../fixtures.ts";

type Caller = (path: string, method?: string, body?: unknown, cookie?: string, requestOrigin?: string, account?: string) => Promise<Response>;
const cookie = (response: Response) => response.headers.get("Set-Cookie")?.split(";")[0] ?? "";
function client(fetcher: (request: Request) => Response | Promise<Response>): Caller {
  return async (path, method = "GET", body, session = "", requestOrigin = origin, account) => fetcher(new Request(origin + "/api" + path, {
    method, headers: { Origin: requestOrigin, Cookie: session, "Content-Type": "application/json",
      ...(account ? { "X-Translator-Account": account } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
}
const register = (username: string, inviteCode: string) => ({ username, password, confirmPassword: password, inviteCode });
const payload = (modelId?: string) => ({ requestId: crypto.randomUUID(), text: "Hello there, how are you today?", sourceLanguage: "en",
  targetLanguage: "zh-CN", modelId });

test("SQLite shared application: invites, auth, shared models, history, privacy and quota", async t => {
  const { db, connection } = sqlite(":memory:");
  t.after(() => connection.close());
  let observedSignal: AbortSignal | undefined;
  let mockDelay = 0;
  let redirect = false;
  const call = client(request => api.fetch(request, {
    db, origin, masterKey, clientIp: () => "mock-ip", validateUpstream(url) { assert.equal(url.origin, mockOrigin); },
    upstream: async (input, init) => {
      observedSignal = init?.signal ?? undefined;
      const headers = new Headers(init?.headers);
      assert.ok([headers.get("authorization"), headers.get("x-api-key"), headers.get("x-goog-api-key")].some(value => value?.endsWith(key)));
      assert.equal(init?.redirect, "manual");
      if (redirect) return new Response("", { status: 302, headers: { Location: "https://unapproved.example" } });
      return fixtureResponse(new URL(String(input)).pathname, observedSignal, mockDelay);
    },
  }));
  assert.equal(await bootstrap(db, "admin", password), 1);
  assert.equal(await bootstrap(db, "admin2", password), 0);
  const admin = cookie(await call("/auth/login", "POST", { username: "admin", password }));
  assert.match(admin, /^__Host-translator=/);
  assert.equal((await call("/translate", "POST", payload())).status, 401);
  assert.equal((await call("/admin/invites", "POST", {}, admin, "https://other.example")).status, 403);
  assert.equal((await call("/auth/register", "POST", register("missing", "invalid"))).status, 400);

  async function invite(maxUses = 1) {
    const response = await call("/admin/invites", "POST", { maxUses }, admin);
    assert.equal(response.status, 201);
    return (await response.json() as { id: string; code: string }[])[0];
  }
  const single = await invite();
  const contenders = await Promise.all(Array.from({ length: 20 }, (_, i) => call("/auth/register", "POST", register(`user-${i}`, single.code))));
  assert.equal(contenders.filter(response => response.status === 201).length, 1);
  assert.equal(contenders.filter(response => response.status === 400).length, 19);
  const pair = await invite(2);
  const [a, b] = await Promise.all(["alice", "bobby"].map(name => call("/auth/register", "POST", register(name, pair.code)).then(cookie)));
  assert.ok(a && b);
  const alice = await (await call("/auth/me", "GET", undefined, a)).json() as { id: string };
  const staleSave = await call("/me/preferences", "PATCH", { theme: "dark" }, b, origin, alice.id);
  assert.equal(staleSave.status, 409);
  assert.equal((await (await call("/me/preferences", "GET", undefined, b)).json() as { theme: string }).theme, "system");
  const languageSave = await call("/me/preferences", "PATCH", { uiLanguage: "yue" }, b);
  assert.equal(languageSave.status, 200);
  assert.equal((await languageSave.json() as { uiLanguage: string }).uiLanguage, "yue");
  const duplicate = await invite();
  assert.equal((await call("/auth/register", "POST", register("alice", duplicate.code))).status, 409);
  assert.equal((await db.all<{ used_count: number }>("SELECT used_count FROM invites WHERE id=?", duplicate.id))[0].used_count, 0);
  const revoked = await invite();
  assert.equal((await call("/admin/invites/" + revoked.id + "/revoke", "POST", undefined, admin)).status, 204);
  assert.equal((await call("/auth/register", "POST", register("revoked", revoked.code))).status, 400);
  const expired = await invite();
  await db.run("UPDATE invites SET expires_at=? WHERE id=?", Date.now() - 1, expired.id);
  assert.equal((await call("/auth/register", "POST", register("expired", expired.code))).status, 400);
  for (const path of ["users", "invites", "settings", "providers", "models", "usage", "audit", "domains", "login-attempts"]) {
    assert.equal((await call("/admin/" + path, "GET", undefined, a)).status, 403);
  }

  const ids = new Map<Protocol, string>();
  let firstProvider = "";
  for (const protocol of protocols) {
    const provider = await call("/admin/providers", "POST", { name: protocol, protocol,
      baseUrl: mockOrigin + "/gateway/v1", key, enabled: true, timeoutMs: 4000 }, admin);
    assert.equal(provider.status, 201, await provider.clone().text());
    const { id } = await provider.json() as { id: string };
    firstProvider ||= id;
    const model = await call("/admin/models", "POST", { providerId: id, upstreamModel: "fixture-model", displayName: protocol,
      enabled: true, public: true, order: ids.size, maxInput: 100, maxOutput: 100 }, admin);
    assert.equal(model.status, 201, await model.clone().text());
    ids.set(protocol, (await model.json() as { id: string }).id);
  }
  const publicModels = await (await call("/models", "GET", undefined, a)).text();
  assert.ok(!publicModels.includes(key) && !publicModels.includes(mockOrigin));
  const adminProviders = await (await call("/admin/providers", "GET", undefined, admin)).text();
  assert.ok(!adminProviders.includes(key) && !adminProviders.includes("v1."));
  assert.notEqual((await db.all<{ secret: string }>("SELECT secret FROM providers LIMIT 1"))[0].secret, key);

  for (const id of ids.values()) {
    const response = await call("/translate", "POST", payload(id), a);
    assert.equal(response.status, 200, await response.clone().text());
    const events = await Array.fromAsync(readSSE(response.body!));
    assert.equal(events.filter(event => event.event === "delta").map(event => JSON.parse(event.data).text).join(""), mockText);
    assert.ok(!JSON.stringify(events).includes("PRIVATE REASONING"));
    assert.deepEqual(events.slice(-2).map(event => event.event), ["usage", "done"]);
    assert.equal(JSON.parse(events.at(-2)!.data).inputTokens, 4);
  }
  assert.deepEqual(await (await call("/history", "GET", undefined, a)).json(), []);
  const options = await (await call("/models", "GET", undefined, b)).json() as { defaultId: string };
  assert.equal(options.defaultId, ids.get("openai_completions"));
  const duplicatePayload = payload();
  assert.equal((await call("/translate", "POST", { ...duplicatePayload, apiKey: key }, a)).status, 400);
  assert.equal((await call("/translate", "POST", payload(crypto.randomUUID()), a)).status, 404);

  await call("/me/preferences", "PATCH", { historyEnabled: true }, a);
  const successful = await call("/translate", "POST", duplicatePayload, a);
  const events = await Array.fromAsync(readSSE(successful.body!));
  const history = JSON.parse(events.at(-1)!.data).historyId;
  assert.ok(history);
  assert.equal((await call("/translate", "POST", duplicatePayload, a)).status, 409);
  assert.equal((await call("/history/" + history, "GET", undefined, b)).status, 404);
  assert.equal((await call("/history/" + history, "DELETE", undefined, admin)).status, 404);
  assert.deepEqual(await (await call("/history/export", "GET", undefined, b)).json(), []);
  assert.equal((await (await call("/me/preferences", "GET", undefined, b)).json() as { historyEnabled: boolean }).historyEnabled, false);
  assert.equal((await call("/history/" + history, "PATCH", { favorite: true }, a)).status, 204);
  assert.equal((await call("/history", "DELETE", { scope: "history", confirm: true }, a)).status, 200);
  assert.equal((await call("/history/" + history, "GET", undefined, a)).status, 200);
  const fromB = payload();
  const completedB = await Array.fromAsync(readSSE((await call("/translate", "POST", fromB, b)).body!));
  assert.equal(completedB.at(-1)?.event, "done");
  const saved = await call("/history/favorite", "POST", {
    requestId: fromB.requestId, sourceText: fromB.text, outputText: mockText, sourceLanguage: "en",
    targetLanguage: "zh-CN", detectedLanguage: "en", modelName: "Fixture", actionId: "builtin-translate", domainId: "general",
  }, b);
  assert.equal(saved.status, 201);
  const manualId = (await saved.json() as { id: string }).id;
  assert.equal((await call("/history/" + manualId, "PATCH", { favorite: false }, b)).status, 204);
  assert.equal((await call("/history/" + manualId, "GET", undefined, b)).status, 404);
  const incrementalPayload = { ...payload(), saveHistory: false };
  const incrementalEvents = await Array.fromAsync(readSSE((await call("/translate", "POST", incrementalPayload, a)).body!));
  assert.equal(incrementalEvents.at(-1)?.event, "done");
  const incrementalSaved = await call("/history/save", "POST", {
    requestId: incrementalPayload.requestId, sourceText: "One\nTwo", outputText: "一\n二", sourceLanguage: "en",
    targetLanguage: "zh-CN", detectedLanguage: "en", modelName: "Fixture", actionId: "builtin-translate", domainId: "general",
  }, a);
  assert.equal(incrementalSaved.status, 201);
  const incrementalId = (await incrementalSaved.json() as { id: string }).id;
  const incrementalRow = await (await call("/history/" + incrementalId, "GET", undefined, a)).json() as {
    source_text: string; output_text: string; favorite: number;
  };
  assert.equal(incrementalRow.source_text, "One\nTwo");
  assert.equal(incrementalRow.output_text, "一\n二");
  assert.equal(incrementalRow.favorite, 0);
  const [storedIncremental] = await db.all<{ saved_automatically: number }>(
    "SELECT saved_automatically FROM history WHERE id=?", incrementalId);
  assert.equal(storedIncremental.saved_automatically, 1);
  const repeatedSave = await call("/history/save", "POST", {
    requestId: incrementalPayload.requestId, sourceText: "One\nTwo", outputText: "一\n二", sourceLanguage: "en",
    targetLanguage: "zh-CN", detectedLanguage: "en", modelName: "Fixture", actionId: "builtin-translate", domainId: "general",
  }, a);
  assert.equal(repeatedSave.status, 201);
  assert.equal((await repeatedSave.json() as { id: string }).id, incrementalId);

  redirect = true;
  const redirected = await Array.fromAsync(readSSE((await call("/translate", "POST", payload(), a)).body!));
  assert.equal(redirected.at(-1)?.event, "error");
  redirect = false;
  mockDelay = 80;
  const users = await (await call("/admin/users?q=alice", "GET", undefined, admin)).json() as { id: string }[];
  await call("/admin/users/" + users[0].id, "PATCH", { enabled: true, role: "user", confirmRole: false,
    requestLimit: null, charLimit: null, concurrentLimit: 1 }, admin);
  const ongoing = await call("/translate", "POST", payload(), a);
  assert.equal((await call("/translate", "POST", payload(), a)).status, 429);
  await ongoing.body!.cancel();
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(observedSignal?.aborted, true);
  mockDelay = 0;
  assert.equal((await call("/translate", "POST", payload(), a)).status, 200);

  const patch = { name: "Disabled", protocol: "openai_completions", baseUrl: mockOrigin + "/gateway/v1", enabled: false, timeoutMs: 5000 };
  assert.equal((await call("/admin/providers/" + firstProvider, "PATCH", patch, admin)).status, 204);
  assert.equal((await call("/translate", "POST", payload(ids.get("openai_completions")), b)).status, 404);
  const newDefault = await (await call("/models", "GET", undefined, b)).json() as { defaultId: string };
  assert.equal(newDefault.defaultId, ids.get("openai_responses"));
  assert.equal((await call("/auth/logout", "POST", undefined, b)).status, 204);
  assert.equal((await call("/auth/me", "GET", undefined, b)).status, 401);
  await cleanup(db, Date.now() + 400 * 86_400_000);
  assert.equal((await db.all<{ status: string }>("SELECT status FROM translation_requests WHERE status='running'")).length, 0);
});
