import { Hono } from "hono";
import { z } from "zod";
import { limit } from "./auth.ts";
import { audit, DAY, Fault, flag, id, json, preferences, settings, source, target, text, type App, type Ctx, type User } from "./common.ts";
import { first } from "./db/index.ts";
import { digest, token } from "./security.ts";
import { modelCatalog, translate } from "./translation.ts";
import { detectLanguage } from "../../shared/language.ts";
import { glossaryVersion } from "./learning.ts";
import { extensionOcr } from "./ocr.ts";
import { translationTaskTypes } from "../../shared/contracts.ts";

const extensionCapabilities = Object.freeze({
  manualTranslate: true, dictionary: true, dictionaryContext: true, saveVocabulary: true, glossary: true,
  taskTypes: true,
});

const pairingMs = 5 * 60_000;
const deviceMs = 30 * DAY;
const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const validPair = (c: Ctx) => {
  const parsed = id.safeParse(c.req.param("id"));
  if (!parsed.success) throw new Fault(404, "pairing_unavailable");
  return parsed.data;
};

async function requireEnabled(c: Ctx) {
  if (!(await settings(c.env.db)).extensionEnabled) throw new Fault(403, "extensions_disabled");
}

async function currentDevice(c: Ctx, requireActiveSite = true) {
  if (requireActiveSite) await requireEnabled(c);
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(c.req.header("Authorization") ?? "");
  if (!match) throw new Fault(401, "device_unauthorized");
  const hashed = await digest(match[1]);
  const row = await first<User & { device_id: string }>(c.env.db, `SELECT u.*,d.id AS device_id
    FROM extension_devices d JOIN users u ON u.id=d.user_id
    WHERE d.token_hash=? AND d.origin=? AND d.expires_at>? AND u.enabled=1`, hashed, c.env.origin, Date.now());
  if (!row) throw new Fault(401, "device_unauthorized");
  c.set("user", row);
  return row;
}

export const extension = new Hono<App>();
extension.get("/status", async c => c.json({
  version: 1, origin: c.env.origin, enabled: (await settings(c.env.db)).extensionEnabled, guideExample: true,
}));

extension.post("/pairings", async c => {
  await requireEnabled(c);
  await limit(c, [[`extension-pair:${c.env.clientIp(c.req.raw)}`, 12]]);
  const input = await json(c, z.strictObject({ challenge: opaque }), 1024);
  const pairId = crypto.randomUUID();
  const now = Date.now();
  await c.env.db.run("INSERT INTO extension_pairings(id,origin,proof_hash,created_at,expires_at) VALUES (?,?,?,?,?)",
    pairId, c.env.origin, input.challenge, now, now + pairingMs);
  return c.json({ id: pairId, expiresAt: now + pairingMs }, 201);
});

extension.post("/pairings/:id/redeem", async c => {
  await requireEnabled(c);
  const pairId = validPair(c);
  await limit(c, [[`extension-redeem-ip:${c.env.clientIp(c.req.raw)}`, 60], [`extension-redeem:${pairId}`, 20]]);
  const input = await json(c, z.strictObject({ verifier: opaque }), 1024);
  const challenge = await digest(input.verifier);
  const { db, origin } = c.env;
  const now = Date.now();
  const pair = await first<{ user_id: string | null }>(db, `SELECT user_id FROM extension_pairings
    WHERE id=? AND origin=? AND proof_hash=? AND expires_at>? AND redeemed_device IS NULL`, pairId, origin, challenge, now);
  if (!pair) throw new Fault(404, "pairing_unavailable");
  if (!pair.user_id) throw new Fault(409, "pairing_pending");
  const value = token();
  const deviceId = crypto.randomUUID();
  const expiresAt = now + deviceMs;
  const [claimed, inserted] = await db.batch([
    [`UPDATE extension_pairings SET redeemed_device=?
      WHERE id=? AND origin=? AND proof_hash=? AND expires_at>? AND redeemed_device IS NULL
      AND EXISTS(SELECT 1 FROM users WHERE id=extension_pairings.user_id AND enabled=1)
      AND (SELECT count(*) FROM extension_devices WHERE user_id=extension_pairings.user_id AND expires_at>?)<10
      AND COALESCE((SELECT json_extract(value,'$.extensionEnabled') FROM site_settings WHERE key='site'),1)=1`,
    deviceId, pairId, origin, challenge, now, now],
    [`INSERT INTO extension_devices SELECT ?,user_id,origin,?,?,? FROM extension_pairings
      WHERE id=? AND redeemed_device=?`, deviceId, await digest(value), now, expiresAt, pairId, deviceId],
    [`INSERT INTO audit SELECT ?,user_id,'extension_paired',?,? FROM extension_pairings
      WHERE id=? AND redeemed_device=?`, crypto.randomUUID(), deviceId, now, pairId, deviceId],
  ]);
  if (!claimed || !inserted) throw new Fault(409, "pairing_unavailable");
  return c.json({ token: value, expiresAt, deviceId });
});

extension.get("/models", async c => {
  const user = await currentDevice(c);
  const { models, defaultId, site } = await modelCatalog(c);
  const prefs = await preferences(c.env.db, user.id);
  return c.json({ account: { id: user.id, username: user.username }, models, defaultId, maxInput: site.maxInput,
    target: prefs.targetLanguage, modelId: prefs.modelId || defaultId, capabilities: extensionCapabilities,
    terminologyVersion: await glossaryVersion(c.env.db, user.id) });
});

extension.post("/disconnect", async c => {
  const device = await currentDevice(c, false);
  await c.env.db.batch([["DELETE FROM extension_devices WHERE id=?", device.device_id],
    audit(device.id, "extension_revoked", device.device_id)]);
  return c.body(null, 204);
});

const requestMetadata = {
  taskType: z.enum(translationTaskTypes).optional(),
  site: z.string().trim().max(255).optional(),
  platform: z.string().trim().max(40).optional(),
  itemId: z.string().trim().max(160).optional(),
  context: z.string().max(2000).optional(),
  contentHash: z.string().regex(/^[a-f0-9]{8,64}$/i).optional(),
  terminologyVersion: z.string().trim().max(128).optional(),
  idempotencyKey: id.optional(),
  clientVersion: z.string().trim().max(40).optional(),
};
const base = z.strictObject({
  requestId: id, modelId: id, sourceLanguage: source, targetLanguage: target, ...requestMetadata,
});
const selection = base.extend({
  text: z.string().min(1).max(20_000).refine(value => value.trim().length > 0),
  actionId: z.enum(["builtin-translate", "builtin-dictionary"]).default("builtin-translate"),
  contextText: z.string().trim().max(2000).optional(),
  useGlossary: flag.default(false),
}).refine(input => !input.contextText || input.actionId === "builtin-dictionary");
const batch = base.extend({
  segments: z.array(z.strictObject({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/), text: text(4000),
    itemId: z.string().trim().max(160).optional(),
    contentHash: z.string().regex(/^[a-f0-9]{8,64}$/i).optional(),
    context: z.string().max(2000).optional(),
  })).min(1).max(8),
  useGlossary: flag.default(false),
}).refine(({ segments }) => new Set(segments.map(segment => segment.id)).size === segments.length &&
  segments.reduce((size, segment) => size + [...segment.text].length, 0) <= 2000);

extension.post("/translate", async c => {
  const device = await currentDevice(c);
  const input = await json(c, selection);
  if (input.idempotencyKey && input.idempotencyKey !== input.requestId) throw new Fault(400, "invalid_input");
  return translate(c, { ...input, saveHistory: false, domainId: "general" },
    { deviceId: device.device_id, useGlossary: input.useGlossary, validate: async () => { await currentDevice(c); } });
});
extension.post("/batch", async c => {
  const device = await currentDevice(c);
  const { segments, ...input } = await json(c, batch, 16 * 1024);
  if (input.idempotencyKey && input.idempotencyKey !== input.requestId) throw new Fault(400, "invalid_input");
  return translate(c, { ...input, text: segments.map(segment => segment.text).join("\n"), saveHistory: false,
    actionId: "builtin-translate", domainId: "general" },
  { deviceId: device.device_id, segments, useGlossary: input.useGlossary, validate: async () => { await currentDevice(c); } });
});
extension.post("/ocr", async c => {
  const device = await currentDevice(c);
  await limit(c, [[`extension-ocr:${device.device_id}`, 30]]);
  return extensionOcr(c);
});
extension.post("/cancel", async c => {
  const device = await currentDevice(c, false);
  const { requestId } = await json(c, z.strictObject({ requestId: id }), 1024);
  await c.env.db.run(`UPDATE translation_requests SET status='cancelled',elapsed_ms=?-started_at
    WHERE user_id=? AND request_id=? AND extension_device_id=? AND status='running'`,
  Date.now(), device.id, requestId, device.device_id);
  return c.body(null, 204);
});

const savedVocabulary = z.strictObject({
  word: text(120), sourceLanguage: z.union([z.literal("auto"), target]), meaningLanguage: target,
  definition: z.string().trim().max(4000).optional(), context: z.string().trim().max(2000).optional(),
});
const vocabularyFields = "id,word,source_lang,meaning_lang,definition,context,created_at,updated_at";

extension.post("/vocabulary", async c => {
  const device = await currentDevice(c);
  const input = await json(c, savedVocabulary, 12 * 1024);
  const sourceLanguage = input.sourceLanguage === "auto"
    ? detectLanguage(input.word) ?? detectLanguage(input.definition ?? "") ?? input.meaningLanguage : input.sourceLanguage;
  if (!sourceLanguage) throw new Fault(400, "invalid_language");
  const normalized = input.word.normalize("NFC").trim().toLowerCase();
  const now = Date.now();
  const hasDefinition = input.definition !== undefined ? 1 : 0;
  const hasContext = input.context !== undefined ? 1 : 0;
  await c.env.db.run(`INSERT INTO vocabulary(id,user_id,word_normalized,word,source_lang,meaning_lang,definition,phonetic,examples,context,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,'','',?,?,?) ON CONFLICT(user_id,word_normalized,source_lang) DO UPDATE SET
      word=excluded.word,meaning_lang=excluded.meaning_lang,
      definition=CASE WHEN ? THEN excluded.definition ELSE definition END,
      context=CASE WHEN ? THEN excluded.context ELSE context END,
      updated_at=excluded.updated_at`,
  crypto.randomUUID(), device.id, normalized, input.word.trim(), sourceLanguage, input.meaningLanguage,
  input.definition ?? "", input.context ?? "", now, now, hasDefinition, hasContext);
  return c.json(await first(c.env.db, `SELECT ${vocabularyFields} FROM vocabulary
    WHERE user_id=? AND word_normalized=? AND source_lang=?`, device.id, normalized, sourceLanguage), 201);
});

// This router is mounted after the website's Origin and session checks.
export const extensionDevices = new Hono<App>();
extensionDevices.get("/", async c => c.json({
  enabled: (await settings(c.env.db)).extensionEnabled,
  devices: await c.env.db.all<{ id: string; createdAt: number; expiresAt: number }>(`SELECT id,created_at AS createdAt,expires_at AS expiresAt
    FROM extension_devices WHERE user_id=? AND origin=? AND expires_at>? ORDER BY created_at DESC`,
  c.get("user").id, c.env.origin, Date.now()),
}));
extensionDevices.get("/pairings/:id", async c => {
  await requireEnabled(c);
  const pair = await first<{ expiresAt: number }>(c.env.db, `SELECT expires_at AS expiresAt FROM extension_pairings
    WHERE id=? AND origin=? AND expires_at>? AND user_id IS NULL`, validPair(c), c.env.origin, Date.now());
  if (!pair) throw new Fault(404, "pairing_unavailable");
  return c.json(pair);
});
extensionDevices.post("/pairings/:id", async c => {
  await requireEnabled(c);
  const userId = c.get("user").id;
  await limit(c, [[`extension-approve:${userId}`, 10]]);
  const now = Date.now();
  const changed = await c.env.db.run(`UPDATE extension_pairings SET user_id=?
    WHERE id=? AND origin=? AND expires_at>? AND user_id IS NULL
    AND (SELECT count(*) FROM extension_devices WHERE user_id=? AND expires_at>?)<10`,
  userId, validPair(c), c.env.origin, now, userId, now);
  if (!changed) throw new Fault(409, "pairing_unavailable");
  return c.body(null, 204);
});
extensionDevices.delete("/:id", async c => {
  const deviceId = validPair(c);
  const userId = c.get("user").id;
  await c.env.db.batch([["DELETE FROM extension_devices WHERE id=? AND user_id=?", deviceId, userId],
    [`INSERT INTO audit SELECT ?,?,'extension_revoked',?,? WHERE changes()=1`, crypto.randomUUID(), userId, deviceId, Date.now()]]);
  return c.body(null, 204);
});
