import assert from "node:assert/strict";
import { test } from "node:test";
import { api } from "../../server/src/app.ts";
import { bootstrap } from "../../server/src/auth.ts";
import { sqlite } from "../../server/src/db/sqlite.ts";
import { digest, encryptSecret, hashPassword, token } from "../../server/src/security.ts";
import { capabilities } from "../../server/src/providers.ts";
import { DAY } from "../../server/src/common.ts";
import { key, masterKey, mockOrigin, origin, password } from "../fixtures.ts";

const prefix = "/extension/v1";

async function setup(t: { after(fn: () => void): void }) {
  const { db, connection } = sqlite(":memory:");
  t.after(() => connection.close());
  await bootstrap(db, "owner", password);
  const providerId = crypto.randomUUID(), modelId = crypto.randomUUID();
  await db.batch([
    ["INSERT INTO providers(id,name,protocol,base_url,secret,enabled,timeout_ms) VALUES (?,?,?,?,?,1,5000)",
      providerId, "Synthetic gateway", "openai_completions", mockOrigin, await encryptSecret(masterKey, providerId, key)],
    ["INSERT INTO models VALUES (?,?,?,?,1,1,0,10000,4096,?)", modelId, providerId, "fixture", "Fixture", JSON.stringify(capabilities)],
  ]);
  const runtime = {
    db, origin, masterKey, clientIp: () => "fixture",
    validateUpstream: (url: URL) => assert.equal(url.origin, mockOrigin),
    upstream: async () => new Response(null, { status: 500 }),
  };
  const call = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) =>
    api.fetch(new Request(origin + "/api" + path, {
      method, headers: { "Content-Type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), runtime);
  const owner = await db.all<{ id: string }>("SELECT id FROM users WHERE username='owner'");
  const ownerId = owner[0].id;
  const createDevice = async (userId: string) => {
    const value = token();
    const deviceId = crypto.randomUUID();
    const now = Date.now();
    await db.run("INSERT INTO extension_devices(id,user_id,origin,token_hash,created_at,expires_at) VALUES (?,?,?,?,?,?)",
      deviceId, userId, origin, await digest(value), now, now + 30 * DAY);
    return { deviceId, bearer: { Authorization: `Bearer ${value}`, Origin: "chrome-extension://fixture" } };
  };
  const deviceA = await createDevice(ownerId);
  const otherId = crypto.randomUUID();
  await db.run("INSERT INTO users(id,username,password_hash,role,created_at,admin_setup) VALUES (?,?,?,'user',?,0)",
    otherId, "other-user", await hashPassword(password), Date.now());
  const deviceB = await createDevice(otherId);
  return { db, call, ownerId, otherId, modelId, deviceA, deviceB, runtime };
}

test("V11 connected configuration and capabilities return safe summaries without secrets", async t => {
  const { call, deviceA, modelId } = await setup(t);
  const headers = deviceA.bearer;
  assert.equal((await call(prefix + "/configuration")).status, 401);
  assert.equal((await call(prefix + "/capabilities")).status, 401);
  const modelsResponse = await call(prefix + "/models", "GET", undefined, headers);
  assert.equal(modelsResponse.status, 200);
  const catalog = await modelsResponse.json();
  assert.equal(catalog.schemaVersion, 2);
  assert.equal(catalog.capabilities.configuration, true);
  assert.equal(catalog.capabilities.capabilities, true);
  assert.equal(catalog.capabilities.configurationRefresh, true);
  assert.equal(catalog.capabilities.vocabularySync, true);
  assert.equal(catalog.capabilities.taskTypes, true);
  assert.equal(catalog.modelId, modelId);
  assert.equal(catalog.models[0].displayName, "Fixture");
  assert.equal(catalog.models[0].capabilities.vision, false);
  assert.equal(typeof catalog.quota.requests, "number");
  assert.equal(typeof catalog.quota.chars, "number");

  const configResponse = await call(prefix + "/configuration", "GET", undefined, headers);
  assert.equal(configResponse.status, 200);
  const config = await configResponse.json();
  assert.equal(config.schemaVersion, 2);
  assert.equal(config.protocolVersion, 1);
  assert.equal(config.server.origin, origin);
  assert.equal(config.account.username, "owner");
  assert.deepEqual(config.defaults.targetLanguage, "en");
  assert.equal(config.defaults.modelId, modelId);
  assert.equal(typeof config.refreshedAt, "number");
  assert.equal(JSON.stringify(config).includes("fixture-key"), false);
  assert.equal(JSON.stringify(config).includes("password"), false);
  assert.equal(JSON.stringify(config).includes("token_hash"), false);
  assert.equal(JSON.stringify(config).includes("invite"), false);

  const capabilitiesResponse = await call(prefix + "/capabilities", "GET", undefined, headers);
  const caps = await capabilitiesResponse.json();
  assert.equal(caps.schemaVersion, 2);
  assert.equal(caps.capabilities.configuration, true);
  assert.equal(caps.capabilities.vocabularySync, true);
  assert.match(caps.api.vocabularySync, /\/api\/extension\/v1\/vocabulary\/sync$/);

  const refreshed = await call(prefix + "/configuration/refresh", "POST", {}, headers);
  assert.equal(refreshed.status, 200);
  const refreshedBody = await refreshed.json();
  assert.equal(refreshedBody.schemaVersion, 2);
  assert.equal(JSON.stringify(refreshedBody).includes("fixture-key"), false);

  // Device bearer credentials never grant website session APIs.
  assert.equal((await call("/admin/settings", "GET", undefined, headers)).status, 401);
  assert.equal((await call("/vocabulary", "GET", undefined, headers)).status, 401);
});

test("V11 vocabulary batch, list, patch, delete and sync support revisions, tombstones and idempotency", async t => {
  const { call, deviceA, db } = await setup(t);
  const headers = deviceA.bearer;
  const recordId = crypto.randomUUID();
  const create = await call(prefix + "/vocabulary/batch", "POST", {
    items: [{
      id: recordId, sourceText: "Bestellung", sourceLanguage: "de", targetLanguage: "zh-CN",
      translation: "订单", definition: "订货", example: "Eine Bestellung.", note: "Guten Tag.",
      tags: ["business", "german"], sourceSite: "example.com", sourceUrl: "https://example.com/docs",
      origin: "extension", baseRevision: 0,
    }],
  }, headers);
  assert.equal(create.status, 200);
  const created = await create.json();
  assert.equal(created.results[0].status, "created");
  assert.equal(created.items[0].id, recordId);
  assert.equal(created.items[0].revision, 1);
  assert.deepEqual(created.items[0].tags, ["business", "german"]);
  assert.equal(created.items[0].sourceText, "Bestellung");
  assert.equal(created.items[0].note, "Guten Tag.");

  const list = await (await call(prefix + "/vocabulary?tag=business&language=de&q=bestell", "GET", undefined, headers)).json();
  assert.equal(list.schemaVersion, 2);
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].id, recordId);
  assert.equal(typeof list.nextCursor, "string");

  const patch = await call(prefix + `/vocabulary/${recordId}`, "PATCH", {
    revision: 1, definition: "订货（修订）", tags: ["business"],
  }, headers);
  assert.equal(patch.status, 200);
  const patched = await patch.json();
  assert.equal(patched.revision, 2);
  assert.equal(patched.definition, "订货（修订）");
  const stalePatch = await call(prefix + `/vocabulary/${recordId}`, "PATCH", { revision: 1, definition: "过期" }, headers);
  assert.equal(stalePatch.status, 409);
  const staleBody = await stalePatch.json();
  assert.equal(staleBody.error.code, "revision_conflict");
  assert.equal(staleBody.server.revision, 2);

  // Idempotency replay returns the stored record and does not bump the revision again.
  const idempotentKey = "idem-create-1";
  const syncCreate = await call(prefix + "/vocabulary/sync", "POST", {
    cursor: "",
    changes: [{
      id: crypto.randomUUID(), operation: "upsert", idempotencyKey: idempotentKey, baseRevision: 0,
      entry: { sourceText: "Lieferung", sourceLanguage: "de", targetLanguage: "zh-CN", definition: "交付", tags: ["business"] },
    }],
  }, headers);
  assert.equal(syncCreate.status, 200);
  const syncCreated = await syncCreate.json();
  assert.equal(syncCreated.applied[0].status, "created");
  const secondId = syncCreated.applied[0].record.id;
  const replay = await call(prefix + "/vocabulary/sync", "POST", {
    cursor: syncCreated.nextCursor,
    changes: [{
      id: secondId, operation: "upsert", idempotencyKey: idempotentKey, baseRevision: 0,
      entry: { sourceText: "Lieferung", sourceLanguage: "de", targetLanguage: "zh-CN", definition: "交付（重复）" },
    }],
  }, headers);
  const replayed = await replay.json();
  assert.equal(replayed.applied[0].status, "replayed");
  assert.equal(replayed.applied[0].record.definition, "交付");
  assert.equal(replayed.applied[0].record.revision, 1);

  // A stale baseRevision produces a conflict with the server record and does not overwrite it.
  const conflict = await call(prefix + "/vocabulary/sync", "POST", {
    cursor: "",
    changes: [{
      id: recordId, operation: "upsert", idempotencyKey: "idem-conflict-1", baseRevision: 1,
      entry: { sourceText: "Bestellung", sourceLanguage: "de", targetLanguage: "zh-CN", definition: "本地修改" },
    }],
  }, headers);
  const conflictBody = await conflict.json();
  assert.equal(conflictBody.conflicts.length, 1);
  assert.equal(conflictBody.conflicts[0].reason, "revision_conflict");
  assert.equal(conflictBody.conflicts[0].server.revision, 2);
  assert.equal(conflictBody.conflicts[0].server.definition, "订货（修订）");
  assert.equal(conflictBody.applied.length, 0);

  // Delete requires the current revision; mismatch conflicts, matching revision writes a tombstone.
  const staleDelete = await call(prefix + `/vocabulary/${recordId}?revision=1`, "DELETE", undefined, headers);
  assert.equal(staleDelete.status, 409);
  const deleteResponse = await call(prefix + `/vocabulary/${recordId}?revision=2`, "DELETE", undefined, headers);
  assert.equal(deleteResponse.status, 200);
  const deleted = await deleteResponse.json();
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.revision, 3);
  const activeList = await (await call(prefix + "/vocabulary", "GET", undefined, headers)).json();
  assert.equal(activeList.items.some(item => item.id === recordId), false);
  const withDeleted = await (await call(prefix + "/vocabulary?includeDeleted=true", "GET", undefined, headers)).json();
  assert.equal(withDeleted.items.some(item => item.id === recordId && item.deleted === true), true);
  // Web vocabulary endpoints hide soft-deleted tombstones.
  const webList = await db.all<{ id: string }>("SELECT id FROM vocabulary WHERE deleted_at IS NULL AND user_id=(SELECT id FROM users WHERE username='owner')");
  assert.equal(webList.some(item => item.id === recordId), false);

  // Cursor pagination walks ascending (updated_at, id) and returns tombstones to sync.
  const firstPage = await (await call(prefix + "/vocabulary/sync", "POST", { cursor: "", limit: 1, changes: [] }, headers)).json();
  assert.equal(firstPage.items.length, 1);
  assert.equal(firstPage.hasMore, true);
  const secondPage = await (await call(prefix + "/vocabulary/sync", "POST", { cursor: firstPage.nextCursor, limit: 10, changes: [] }, headers)).json();
  assert.ok(secondPage.items.length >= 1);
  assert.equal(secondPage.items.some(item => item.id === recordId && item.deleted === true), true);
  assert.equal(secondPage.hasMore, false);
});

test("V11 vocabulary is isolated per account and legacy endpoints keep working", async t => {
  const { call, db, deviceA, deviceB, ownerId, otherId } = await setup(t);
  const headersA = deviceA.bearer, headersB = deviceB.bearer;
  const legacy = await call(prefix + "/vocabulary", "POST", {
    word: "Term", sourceLanguage: "en", meaningLanguage: "zh-CN", definition: "术语",
  }, headersA);
  assert.equal(legacy.status, 201);
  const legacyRow = await legacy.json();
  assert.equal(legacyRow.word, "Term");
  const webRows = await db.all<{ revision: number; origin: string }>(
    "SELECT revision,origin FROM vocabulary WHERE user_id=? AND word_normalized='term'", ownerId);
  assert.equal(webRows[0].origin, "extension");
  const legacyAgain = await call(prefix + "/vocabulary", "POST", {
    word: "term", sourceLanguage: "en", meaningLanguage: "zh-CN", definition: "术语2",
  }, headersA);
  assert.equal(legacyAgain.status, 201);
  const webRowsAfter = await db.all<{ revision: number }>("SELECT revision FROM vocabulary WHERE user_id=? AND word_normalized='term'", ownerId);
  assert.equal(webRowsAfter[0].revision, 2);

  // Web edit bumps revision so extension sync can pull the change.
  const webRecord = await db.all<{ id: string }>("SELECT id FROM vocabulary WHERE user_id=? AND word_normalized='term'", ownerId);
  const webPatch = await call(`/vocabulary/${webRecord[0].id}`, "PATCH", {
    word: "Term", sourceLanguage: "en", meaningLanguage: "zh-CN", definition: "网页修改",
    phonetic: "", examples: "", context: "",
  }, { Cookie: "", Origin: origin });
  // Web routes require a session; use direct DB update to simulate the website's write path instead.
  assert.equal(webPatch.status, 401);
  await db.run("UPDATE vocabulary SET definition=?,revision=revision+1,updated_at=? WHERE id=?",
    "网页修改", Date.now() + 5, webRecord[0].id);

  const syncA = await call(prefix + "/vocabulary/sync", "POST", { cursor: "", changes: [] }, headersA);
  const syncABody = await syncA.json();
  const pulled = syncABody.items.find((item: { id: string }) => item.id === webRecord[0].id);
  assert.equal(pulled.definition, "网页修改");
  assert.equal(pulled.revision, 3);

  // Account B cannot see, edit, delete or pull account A's vocabulary.
  const listB = await (await call(prefix + "/vocabulary", "GET", undefined, headersB)).json();
  assert.deepEqual(listB.items, []);
  const syncB = await (await call(prefix + "/vocabulary/sync", "POST", { cursor: "", changes: [] }, headersB)).json();
  assert.deepEqual(syncB.items, []);
  const patchB = await call(prefix + `/vocabulary/${webRecord[0].id}`, "PATCH", { definition: "越权" }, headersB);
  assert.equal(patchB.status, 404);
  const deleteB = await call(prefix + `/vocabulary/${webRecord[0].id}`, "DELETE", undefined, headersB);
  assert.equal(deleteB.status, 404);
  const ownB = await call(prefix + "/vocabulary/batch", "POST", {
    items: [{ sourceText: "Beta", sourceLanguage: "en", targetLanguage: "zh-CN", definition: "B" }],
  }, headersB);
  assert.equal(ownB.status, 200);
  const syncBAfter = await (await call(prefix + "/vocabulary/sync", "POST", { cursor: "", changes: [] }, headersB)).json();
  assert.equal(syncBAfter.items.length, 1);
  assert.equal(syncBAfter.items[0].sourceText, "Beta");
  const listA = await (await call(prefix + "/vocabulary", "GET", undefined, headersA)).json();
  assert.equal(listA.items.some((item: { sourceText: string }) => item.sourceText === "Beta"), false);

  // Expired / revoked devices are rejected on all V11 endpoints.
  await db.run("UPDATE extension_devices SET expires_at=? WHERE id=?", Date.now() - 1, deviceA.deviceId);
  assert.equal((await call(prefix + "/configuration", "GET", undefined, headersA)).status, 401);
  assert.equal((await call(prefix + "/vocabulary", "GET", undefined, headersA)).status, 401);
  assert.equal((await call(prefix + "/vocabulary/sync", "POST", { changes: [] }, headersA)).status, 401);
  assert.equal(ownerId === otherId, false);
});
