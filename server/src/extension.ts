import { speechOptions, speechTranscription } from "./speech.ts";
import { configSync } from "./personal-sync.ts";
import { Hono } from "hono";
import { z } from "zod";
import { limit } from "./auth.ts";
import { audit, DAY, Fault, flag, id, json, preferences, settings, source, target, text, type App, type Ctx, type User } from "./common.ts";
import { first } from "./db/index.ts";
import { digest, token } from "./security.ts";
import { modelCatalog, translate } from "./translation.ts";
import { detectLanguage } from "../../shared/language.ts";
import { glossaryVersion } from "./learning.ts";
import { extensionOcr, extensionOcrOptions } from "./ocr.ts";
import { translationTaskTypes } from "../../shared/contracts.ts";
import { cancelTts, extensionTtsCapabilities, extensionTtsCatalog, extensionTtsSpeech } from "./tts.ts";

const EXTENSION_SCHEMA_VERSION = 2;
const extensionCapabilities = Object.freeze({
  manualTranslate: true, dictionary: true, dictionaryContext: true, analysis: true, saveVocabulary: true, glossary: true,
  textDeltas: true, taskTypes: true, configuration: true, capabilities: true, configurationRefresh: true,
  vocabulary: true, vocabularySync: true, vocabularyBatch: true, vocabularyTags: true, quota: true,
  tts: true, ttsStreaming: true, ttsVoices: true,
});
const extensionApi = Object.freeze({
  configuration: "/api/extension/v1/configuration",
  capabilities: "/api/extension/v1/capabilities",
  configurationRefresh: "/api/extension/v1/configuration/refresh",
  vocabulary: "/api/extension/v1/vocabulary",
  vocabularyBatch: "/api/extension/v1/vocabulary/batch",
  vocabularySync: "/api/extension/v1/vocabulary/sync",
  ttsCapabilities: "/api/extension/v1/tts/capabilities",
  ttsModels: "/api/extension/v1/tts/models",
  ttsVoices: "/api/extension/v1/tts/voices",
  ttsSpeech: "/api/extension/v1/tts/speech",
  ttsCancel: "/api/extension/v1/tts/cancel",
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

async function configurationPayload(c: Ctx, user: User) {
  const catalog = await modelCatalog(c);
  const prefs = await preferences(c.env.db, user.id);
  const site = await settings(c.env.db);
  const terminologyVersion = await glossaryVersion(c.env.db, user.id);
  const modelId = prefs.modelId || catalog.defaultId;
  return {
    schemaVersion: EXTENSION_SCHEMA_VERSION,
    protocolVersion: 1,
    account: { id: user.id, username: user.username },
    server: { origin: c.env.origin },
    capabilities: extensionCapabilities,
    api: extensionApi,
    models: catalog.models,
    defaultId: catalog.defaultId,
    defaults: {
      sourceLanguage: prefs.sourceLanguage, targetLanguage: prefs.targetLanguage,
      modelId, maxInput: site.maxInput,
    },
    maxInput: site.maxInput,
    sourceLanguage: prefs.sourceLanguage,
    target: prefs.targetLanguage,
    modelId,
    quota: catalog.quota,
    terminologyVersion,
    refreshedAt: Date.now(),
  };
}

export const extension = new Hono<App>();
extension.get("/sync/capabilities", async c => {
  const device = await currentDevice(c);
  const grant = await first(c.env.db, "SELECT device FROM sync_grants WHERE device=?", device.device_id);
  return c.json({ schemaVersion: 1, categories: ["action","term","binding","language","provider"], config: Boolean(grant), vocabulary: true });
});
extension.on(["GET","POST"], "/sync/config", async c => {
  const device = await currentDevice(c);
  await limit(c, [[`config-sync:${device.device_id}`, 120]]);
  return configSync(c, device.id, device.device_id);
});
extension.get("/status", async c => c.json({
  version: 1, origin: c.env.origin, enabled: (await settings(c.env.db)).extensionEnabled, guideExample: true,
  schemaVersion: EXTENSION_SCHEMA_VERSION,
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
  const payload = await configurationPayload(c, user);
  return c.json({
    schemaVersion: payload.schemaVersion, protocolVersion: payload.protocolVersion,
    account: payload.account, models: payload.models, defaultId: payload.defaultId,
    maxInput: payload.maxInput, sourceLanguage: payload.sourceLanguage,
    target: payload.target, modelId: payload.modelId,
    capabilities: payload.capabilities, terminologyVersion: payload.terminologyVersion, quota: payload.quota,
  });
});

extension.get("/configuration", async c => {
  const user = await currentDevice(c);
  return c.json(await configurationPayload(c, user));
});

extension.get("/capabilities", async c => {
  await currentDevice(c);
  return c.json({
    schemaVersion: EXTENSION_SCHEMA_VERSION, protocolVersion: 1,
    capabilities: extensionCapabilities, api: extensionApi, refreshedAt: Date.now(),
  });
});

extension.post("/configuration/refresh", async c => {
  const user = await currentDevice(c);
  return c.json(await configurationPayload(c, user));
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
  actionId: z.enum(["builtin-translate", "builtin-dictionary", "builtin-explain"]).default("builtin-translate"),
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
  return translate(c, { ...input, saveHistory: false, preserveLineBreaks: false, domainId: "general" },
    { deviceId: device.device_id, useGlossary: input.useGlossary,
      context: input.actionId === "builtin-translate" ? input.context : undefined,
      validate: async () => { await currentDevice(c); } });
});
extension.post("/batch", async c => {
  const device = await currentDevice(c);
  const { segments, ...input } = await json(c, batch, 16 * 1024);
  if (input.idempotencyKey && input.idempotencyKey !== input.requestId) throw new Fault(400, "invalid_input");
  return translate(c, { ...input, text: segments.map(segment => segment.text).join("\n"), saveHistory: false, preserveLineBreaks: false,
    actionId: "builtin-translate", domainId: "general" },
  { deviceId: device.device_id, segments, useGlossary: input.useGlossary, validate: async () => { await currentDevice(c); } });
});
extension.get("/ocr/options", async c => {
  await currentDevice(c);
  return extensionOcrOptions(c);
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

extension.get("/speech/options", async c => {
  await currentDevice(c);
  return speechOptions(c);
});
extension.post("/speech/transcribe", async c => {
  await currentDevice(c);
  return speechTranscription(c, () => currentDevice(c));
});

extension.get("/tts/capabilities", async c => {
  await currentDevice(c);
  return c.json({ schemaVersion: EXTENSION_SCHEMA_VERSION, protocolVersion: 1, capabilities: await extensionTtsCapabilities(c) });
});
extension.get("/tts/models", async c => {
  await currentDevice(c);
  const catalog = await extensionTtsCatalog(c);
  return c.json({
    schemaVersion: EXTENSION_SCHEMA_VERSION, enabled: catalog.capabilities.tts,
    models: catalog.models, provider: catalog.provider, providers: catalog.providers, capabilities: catalog.capabilities,
  });
});
extension.get("/tts/voices", async c => {
  await currentDevice(c);
  const catalog = await extensionTtsCatalog(c);
  return c.json({
    schemaVersion: EXTENSION_SCHEMA_VERSION, enabled: catalog.capabilities.tts,
    voices: catalog.voices, languages: catalog.languages, provider: catalog.provider,
  });
});
extension.post("/tts/speech", async c => {
  const device = await currentDevice(c);
  return extensionTtsSpeech(c, device.device_id);
});
extension.post("/tts/cancel", async c => {
  const device = await currentDevice(c);
  const { requestId } = await json(c, z.strictObject({ requestId: id }), 1024);
  await cancelTts(c, requestId, device.device_id);
  return c.body(null, 204);
});

// ---- Vocabulary (V11) ----
type VocabularyRow = {
  id: string; user_id: string; word_normalized: string; word: string; source_lang: string; meaning_lang: string;
  definition: string; phonetic: string; examples: string; context: string; review_count: number;
  created_at: number; updated_at: number; translation: string; tags: string; source_site: string; source_url: string;
  origin: string; revision: number; deleted_at: number | null;
};
const vocabSelect = "id,user_id,word_normalized,word,source_lang,meaning_lang,definition,phonetic,examples,context,review_count,created_at,updated_at,translation,tags,source_site,source_url,origin,revision,deleted_at";
const legacyVocabularyFields = "id,word,source_lang,meaning_lang,definition,context,created_at,updated_at";
const normalizedWord = (value: string) => value.normalize("NFC").trim().toLowerCase();

function parsedTags(raw: string): string[] {
  try {
    const value = JSON.parse(raw || "[]");
    return Array.isArray(value) ? value.filter(item => typeof item === "string").slice(0, 20) : [];
  } catch { return []; }
}

function publicVocabularyRow(row: VocabularyRow) {
  return {
    id: row.id,
    sourceText: row.word,
    sourceLanguage: row.source_lang,
    targetLanguage: row.meaning_lang,
    translation: row.translation ?? "",
    definition: row.definition ?? "",
    example: row.examples ?? "",
    note: row.context ?? "",
    tags: parsedTags(row.tags),
    sourceSite: row.source_site ?? "",
    sourceUrl: row.source_url ?? "",
    origin: row.origin ?? "web",
    revision: row.revision ?? 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deleted: row.deleted_at != null,
    deletedAt: row.deleted_at ?? null,
  };
}

const vocabTags = z.array(z.string().trim().min(1).max(32)).max(20);
const vocabFields = {
  sourceText: text(120),
  sourceLanguage: source,
  targetLanguage: target,
  translation: z.string().trim().max(4000).optional(),
  definition: z.string().trim().max(4000).optional(),
  example: z.string().trim().max(2000).optional(),
  note: z.string().trim().max(2000).optional(),
  tags: vocabTags.optional(),
  sourceSite: z.string().trim().max(255).optional(),
  sourceUrl: z.string().trim().max(2048).refine(value => !value || /^https?:\/\//i.test(value), "invalid_url").optional(),
  origin: z.enum(["web", "extension", "import", "standalone"]).optional(),
  createdAt: z.number().int().min(0).max(8_640_000_000_000_000).optional(),
  updatedAt: z.number().int().min(0).max(8_640_000_000_000_000).optional(),
};
const vocabEntry = z.strictObject(vocabFields);
const vocabItem = vocabEntry.extend({
  id: id.optional(),
  baseRevision: z.number().int().min(0).max(1_000_000).optional(),
  idempotencyKey: z.string().trim().min(1).max(100).optional(),
});
const vocabPatch = z.strictObject({
  sourceText: text(120).optional(),
  sourceLanguage: source.optional(),
  targetLanguage: target.optional(),
  translation: z.string().trim().max(4000).optional(),
  definition: z.string().trim().max(4000).optional(),
  example: z.string().trim().max(2000).optional(),
  note: z.string().trim().max(2000).optional(),
  tags: vocabTags.optional(),
  sourceSite: z.string().trim().max(255).optional(),
  sourceUrl: z.string().trim().max(2048).refine(value => !value || /^https?:\/\//i.test(value), "invalid_url").optional(),
  origin: z.enum(["web", "extension", "import", "standalone"]).optional(),
  revision: z.number().int().min(0).max(1_000_000).optional(),
}).refine(value => Object.keys(value).length > 0);

function sourceLanguageFor(item: { sourceText: string; sourceLanguage: string; targetLanguage: string; definition?: string }) {
  if (item.sourceLanguage !== "auto") return item.sourceLanguage;
  return detectLanguage(item.sourceText) ?? detectLanguage(item.definition ?? "") ?? item.targetLanguage;
}

function encodeCursor(row: { updated_at: number; id: string }) {
  return btoa(JSON.stringify({ t: row.updated_at, i: row.id })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeCursor(value: string | undefined) {
  if (!value) return null;
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const parsed = JSON.parse(atob(normalized + "=".repeat((4 - normalized.length % 4) % 4)));
    if (!Number.isFinite(parsed?.t) || typeof parsed?.i !== "string") throw new Error("invalid");
    return { t: Number(parsed.t), i: parsed.i };
  } catch { throw new Fault(400, "invalid_cursor"); }
}

async function findMutation(c: Ctx, userId: string, key: string) {
  return first<{ vocabulary_id: string; action: string; revision: number }>(c.env.db,
    "SELECT vocabulary_id,action,revision FROM vocabulary_sync_mutations WHERE user_id=? AND idempotency_key=?", userId, key);
}

async function recordMutation(c: Ctx, userId: string, key: string, vocabularyId: string, action: string, revision: number, now: number) {
  await c.env.db.run(`INSERT OR IGNORE INTO vocabulary_sync_mutations
    (user_id,idempotency_key,vocabulary_id,action,revision,created_at) VALUES (?,?,?,?,?,?)`,
  userId, key, vocabularyId, action, revision, now);
}

async function vocabularyRow(c: Ctx, userId: string, idValue: string) {
  return first<VocabularyRow>(c.env.db, `SELECT ${vocabSelect} FROM vocabulary WHERE id=? AND user_id=?`, idValue, userId);
}

type UpsertResult = {
  status: "created" | "updated" | "unchanged" | "replayed" | "conflict";
  record?: ReturnType<typeof publicVocabularyRow> | null;
  conflict?: { id: string; operation: string; reason: string; local: unknown; server: ReturnType<typeof publicVocabularyRow> | null };
};

async function upsertVocabularyItem(c: Ctx, userId: string, item: z.output<typeof vocabItem>, now = Date.now()): Promise<UpsertResult> {
  const { db } = c.env;
  if (item.idempotencyKey) {
    const mutation = await findMutation(c, userId, item.idempotencyKey);
    if (mutation) {
      const row = await vocabularyRow(c, userId, mutation.vocabulary_id);
      return { status: "replayed", record: row ? publicVocabularyRow(row) : null };
    }
  }
  const sourceLanguage = sourceLanguageFor(item);
  const normalized = normalizedWord(item.sourceText);
  let existing: VocabularyRow | undefined;
  if (item.id) existing = await vocabularyRow(c, userId, item.id);
  if (!existing) {
    existing = await first<VocabularyRow>(db, `SELECT ${vocabSelect} FROM vocabulary
      WHERE user_id=? AND word_normalized=? AND source_lang=?`, userId, normalized, sourceLanguage);
  }
  if (existing) {
    if (Number.isInteger(item.baseRevision) && item.baseRevision !== existing.revision) {
      return { status: "conflict", conflict: { id: item.id ?? existing.id, operation: "upsert", reason: "revision_conflict",
        local: item, server: publicVocabularyRow(existing) } };
    }
    if (item.id && existing.id !== item.id) {
      return { status: "conflict", conflict: { id: item.id, operation: "upsert", reason: "duplicate_word",
        local: item, server: publicVocabularyRow(existing) } };
    }
    const nextRevision = (existing.revision ?? 1) + 1;
    const next = {
      word: item.sourceText,
      meaning_lang: item.targetLanguage,
      definition: item.definition !== undefined ? item.definition : existing.definition,
      translation: item.translation !== undefined ? item.translation : existing.translation,
      examples: item.example !== undefined ? item.example : existing.examples,
      context: item.note !== undefined ? item.note : existing.context,
      tags: item.tags !== undefined ? JSON.stringify(item.tags) : existing.tags,
      source_site: item.sourceSite !== undefined ? item.sourceSite : existing.source_site,
      source_url: item.sourceUrl !== undefined ? item.sourceUrl : existing.source_url,
      origin: item.origin ?? existing.origin ?? "extension",
    };
    const updated = await db.run(`UPDATE vocabulary SET word=?,word_normalized=?,source_lang=?,meaning_lang=?,definition=?,translation=?,
      examples=?,context=?,tags=?,source_site=?,source_url=?,origin=?,revision=?,deleted_at=NULL,updated_at=?
      WHERE id=? AND user_id=? AND revision=?`,
    next.word, normalized, sourceLanguage, next.meaning_lang, next.definition, next.translation, next.examples,
    next.context, next.tags, next.source_site, next.source_url, next.origin, nextRevision, now, existing.id, userId, existing.revision);
    const row = await vocabularyRow(c, userId, existing.id);
    if (!updated) return { status:"conflict", conflict:{ id:existing.id,operation:"upsert",reason:"revision_conflict",
      local:item,server:row ? publicVocabularyRow(row) : null } };
    if (item.idempotencyKey) await recordMutation(c, userId, item.idempotencyKey, existing.id, "upsert", nextRevision, now);
    return { status: "updated", record: row ? publicVocabularyRow(row) : null };
  }
  if (item.baseRevision !== undefined && item.baseRevision > 0) {
    return { status: "conflict", conflict: { id: item.id ?? crypto.randomUUID(), operation: "upsert",
      reason: "revision_conflict", local: item, server: null } };
  }
  const newId = item.id ?? crypto.randomUUID();
  const idTaken = await first<{ user_id: string }>(db, "SELECT user_id FROM vocabulary WHERE id=?", newId);
  if (idTaken) {
    return { status: "conflict", conflict: { id: newId, operation: "upsert", reason: "revision_conflict",
      local: item, server: idTaken.user_id === userId ? null : null } };
  }
  const createdAt = Number.isFinite(item.createdAt) ? Math.min(Number(item.createdAt), now) : now;
  await db.run(`INSERT INTO vocabulary(id,user_id,word_normalized,word,source_lang,meaning_lang,definition,phonetic,
    examples,context,created_at,updated_at,translation,tags,source_site,source_url,origin,revision,deleted_at)
    VALUES (?,?,?,?,?,?,?,'',?,?,?,?,?,?,?,?,?,1,NULL)`,
  newId, userId, normalized, item.sourceText, sourceLanguage, item.targetLanguage,
  item.definition ?? "", item.example ?? "", item.note ?? "", createdAt, now,
  item.translation ?? "", JSON.stringify(item.tags ?? []), item.sourceSite ?? "", item.sourceUrl ?? "", item.origin ?? "extension");
  const row = await vocabularyRow(c, userId, newId);
  if (item.idempotencyKey) await recordMutation(c, userId, item.idempotencyKey, newId, "upsert", 1, now);
  return { status: "created", record: row ? publicVocabularyRow(row) : null };
}

async function deleteVocabularyItem(c: Ctx, userId: string, itemId: string,
  options: { baseRevision?: number; idempotencyKey?: string; now?: number } = {}) {
  const now = options.now ?? Date.now();
  if (options.idempotencyKey) {
    const mutation = await findMutation(c, userId, options.idempotencyKey);
    if (mutation) {
      const row = await vocabularyRow(c, userId, mutation.vocabulary_id);
      return { status: "replayed" as const, record: row ? publicVocabularyRow(row) : null };
    }
  }
  const existing = await vocabularyRow(c, userId, itemId);
  if (!existing) return { status: "missing" as const };
  if (Number.isInteger(options.baseRevision) && options.baseRevision !== existing.revision) {
    return { status: "conflict" as const, conflict: { id: itemId, operation: "delete", reason: "revision_conflict",
      local: { id: itemId, operation: "delete", baseRevision: options.baseRevision }, server: publicVocabularyRow(existing) } };
  }
  if (existing.deleted_at != null) {
    if (options.idempotencyKey) await recordMutation(c, userId, options.idempotencyKey, itemId, "delete", existing.revision, now);
    return { status: "deleted" as const, record: publicVocabularyRow(existing) };
  }
  const revision = (existing.revision ?? 1) + 1;
  const removed = await c.env.db.run("UPDATE vocabulary SET deleted_at=?,updated_at=?,revision=? WHERE id=? AND user_id=? AND revision=?",
    now, now, revision, itemId, userId, existing.revision);
  if (!removed) {
    const latest = await vocabularyRow(c,userId,itemId);
    return { status:"conflict" as const,conflict:{ id:itemId,operation:"delete",reason:"revision_conflict",
      local:{id:itemId,operation:"delete",baseRevision:options.baseRevision},server:latest ? publicVocabularyRow(latest) : null } };
  }
  if (options.idempotencyKey) await recordMutation(c, userId, options.idempotencyKey, itemId, "delete", revision, now);
  const row = await vocabularyRow(c, userId, itemId);
  return { status: "deleted" as const, record: row ? publicVocabularyRow(row) : null };
}

async function pullVocabulary(c: Ctx, userId: string, options: {
  cursor?: string; limit?: number; includeDeleted?: boolean; q?: string; language?: string; tag?: string;
}) {
  const limitValue = Math.max(1, Math.min(500, options.limit ?? 200));
  const cursor = decodeCursor(options.cursor);
  const conditions = ["user_id=?"];
  const values: (string | number)[] = [userId];
  if (!options.includeDeleted) conditions.push("deleted_at IS NULL");
  if (cursor) {
    conditions.push("(updated_at>? OR (updated_at=? AND id>?))");
    values.push(cursor.t, cursor.t, cursor.i);
  }
  const q = (options.q ?? "").trim().toLowerCase().slice(0, 120);
  if (q) {
    conditions.push("(instr(lower(word),?)>0 OR instr(lower(definition),?)>0 OR instr(lower(translation),?)>0)");
    values.push(q, q, q);
  }
  if (options.language) {
    conditions.push("(source_lang=? OR meaning_lang=?)");
    values.push(options.language, options.language);
  }
  if (options.tag) {
    conditions.push("EXISTS(SELECT 1 FROM json_each(vocabulary.tags) t WHERE lower(t.value)=lower(?))");
    values.push(options.tag);
  }
  const rows = await c.env.db.all<VocabularyRow>(`SELECT ${vocabSelect} FROM vocabulary
    WHERE ${conditions.join(" AND ")} ORDER BY updated_at ASC,id ASC LIMIT ?`, ...values, limitValue + 1);
  const hasMore = rows.length > limitValue;
  const page = hasMore ? rows.slice(0, limitValue) : rows;
  const last = page.at(-1);
  return {
    items: page.map(publicVocabularyRow),
    nextCursor: last ? encodeCursor(last) : options.cursor ?? "",
    hasMore,
  };
}

const legacySavedVocabulary = z.strictObject({
  word: text(120), sourceLanguage: z.union([z.literal("auto"), target]), meaningLanguage: target,
  definition: z.string().trim().max(4000).optional(), context: z.string().trim().max(2000).optional(),
});

extension.get("/vocabulary", async c => {
  const device = await currentDevice(c);
  const limitParam = c.req.query("limit");
  const limitValue = limitParam === undefined ? 200 : Number(limitParam);
  if (!Number.isInteger(limitValue) || limitValue < 1 || limitValue > 500) throw new Fault(400, "invalid_page");
  const includeDeleted = ["true", "1"].includes((c.req.query("includeDeleted") ?? "").toLowerCase());
  const page = await pullVocabulary(c, device.id, {
    cursor: c.req.query("cursor"), limit: limitValue, includeDeleted,
    q: c.req.query("q"), language: c.req.query("language"), tag: c.req.query("tag"),
  });
  return c.json({ schemaVersion: EXTENSION_SCHEMA_VERSION, serverTime: Date.now(), ...page });
});

extension.post("/vocabulary/batch", async c => {
  const device = await currentDevice(c);
  const input = await json(c, z.strictObject({ items: z.array(vocabItem).min(1).max(100) }), 256 * 1024);
  const now = Date.now();
  const results = [];
  const conflicts = [];
  const items = [];
  for (const item of input.items) {
    const result = await upsertVocabularyItem(c, device.id, item, now);
    if (result.status === "conflict") {
      conflicts.push(result.conflict);
      results.push({ id: item.id ?? null, status: "conflict", conflict: result.conflict });
    } else {
      results.push({ id: result.record?.id ?? item.id ?? null, status: result.status, record: result.record });
      if (result.record) items.push(result.record);
    }
  }
  return c.json({ schemaVersion: EXTENSION_SCHEMA_VERSION, serverTime: now, results, items, conflicts });
});

extension.patch("/vocabulary/:id", async c => {
  const device = await currentDevice(c);
  const itemId = c.req.param("id");
  if (!id.safeParse(itemId).success) throw new Fault(404, "word_missing");
  const patch = await json(c, vocabPatch, 32 * 1024);
  const existing = await vocabularyRow(c, device.id, itemId);
  if (!existing || existing.deleted_at != null) throw new Fault(404, "word_missing");
  if (patch.revision !== undefined && patch.revision !== existing.revision) {
    return c.json({ error: { code: "revision_conflict", message: "revision_conflict", requestId: crypto.randomUUID() },
      server: publicVocabularyRow(existing) }, 409);
  }
  const sourceText = patch.sourceText ?? existing.word;
  const sourceLanguage = patch.sourceLanguage !== undefined
    ? sourceLanguageFor({ sourceText, sourceLanguage: patch.sourceLanguage, targetLanguage: patch.targetLanguage ?? existing.meaning_lang,
      definition: patch.definition ?? existing.definition })
    : existing.source_lang;
  const normalized = normalizedWord(sourceText);
  const duplicate = await first<VocabularyRow>(c.env.db, `SELECT ${vocabSelect} FROM vocabulary
    WHERE user_id=? AND word_normalized=? AND source_lang=? AND id<>?`, device.id, normalized, sourceLanguage, itemId);
  if (duplicate) {
    return c.json({ error: { code: "duplicate_word", message: "duplicate_word", requestId: crypto.randomUUID() },
      server: publicVocabularyRow(duplicate) }, 409);
  }
  const now = Date.now();
  const revision = (existing.revision ?? 1) + 1;
  await c.env.db.run(`UPDATE vocabulary SET word=?,word_normalized=?,source_lang=?,meaning_lang=?,definition=?,translation=?,
    examples=?,context=?,tags=?,source_site=?,source_url=?,origin=?,revision=?,updated_at=?
    WHERE id=? AND user_id=? AND deleted_at IS NULL`,
  sourceText, normalized, sourceLanguage, patch.targetLanguage ?? existing.meaning_lang,
  patch.definition !== undefined ? patch.definition : existing.definition,
  patch.translation !== undefined ? patch.translation : existing.translation,
  patch.example !== undefined ? patch.example : existing.examples,
  patch.note !== undefined ? patch.note : existing.context,
  patch.tags !== undefined ? JSON.stringify(patch.tags) : existing.tags,
  patch.sourceSite !== undefined ? patch.sourceSite : existing.source_site,
  patch.sourceUrl !== undefined ? patch.sourceUrl : existing.source_url,
  patch.origin ?? existing.origin, revision, now, itemId, device.id);
  const row = await vocabularyRow(c, device.id, itemId);
  return c.json(publicVocabularyRow(row!));
});

extension.delete("/vocabulary/:id", async c => {
  const device = await currentDevice(c);
  const itemId = c.req.param("id");
  if (!id.safeParse(itemId).success) throw new Fault(404, "word_missing");
  const revisionParam = c.req.query("revision");
  let baseRevision: number | undefined;
  if (revisionParam !== undefined) {
    const parsed = Number(revisionParam);
    if (!Number.isInteger(parsed) || parsed < 0) throw new Fault(400, "invalid_input");
    baseRevision = parsed;
  }
  const idempotencyKey = c.req.header("Idempotency-Key")?.trim().slice(0, 100) || undefined;
  const result = await deleteVocabularyItem(c, device.id, itemId, { baseRevision, idempotencyKey });
  if (result.status === "missing") throw new Fault(404, "word_missing");
  if (result.status === "conflict") {
    return c.json({ error: { code: "revision_conflict", message: "revision_conflict", requestId: crypto.randomUUID() },
      server: result.conflict?.server ?? null }, 409);
  }
  return c.json(result.record ?? { id: itemId, deleted: true });
});

extension.post("/vocabulary/sync", async c => {
  const device = await currentDevice(c);
  const input = await json(c, z.strictObject({
    cursor: z.string().max(1000).optional(),
    limit: z.number().int().min(1).max(500).optional(),
    changes: z.array(z.strictObject({
      id,
      operation: z.enum(["upsert", "delete"]),
      idempotencyKey: z.string().trim().min(1).max(100).optional(),
      baseRevision: z.number().int().min(0).max(1_000_000).optional(),
      entry: vocabEntry.optional(),
    })).max(100).optional(),
  }).refine(body => (body.changes ?? []).every(change => change.operation !== "upsert" || change.entry), "invalid_input"), 512 * 1024);
  const now = Date.now();
  const applied: unknown[] = [];
  const conflicts: unknown[] = [];
  for (const change of input.changes ?? []) {
    if (change.operation === "delete") {
      const result = await deleteVocabularyItem(c, device.id, change.id, {
        baseRevision: change.baseRevision, idempotencyKey: change.idempotencyKey, now,
      });
      if (result.status === "conflict") {
        conflicts.push(result.conflict);
      } else if (result.status === "missing") {
        applied.push({ id: change.id, operation: "delete", status: "deleted", record: null });
      } else {
        applied.push({ id: change.id, operation: "delete", status: result.status, record: result.record ?? null });
      }
      continue;
    }
    const result = await upsertVocabularyItem(c, device.id, {
      ...change.entry!,
      id: change.id,
      baseRevision: change.baseRevision,
      idempotencyKey: change.idempotencyKey,
    }, now);
    if (result.status === "conflict") conflicts.push(result.conflict);
    else applied.push({ id: result.record?.id ?? change.id, operation: "upsert", status: result.status, record: result.record ?? null });
  }
  const page = await pullVocabulary(c, device.id, {
    cursor: input.cursor, limit: input.limit ?? 200, includeDeleted: true,
  });
  return c.json({
    schemaVersion: EXTENSION_SCHEMA_VERSION, serverTime: now, applied, conflicts,
    items: page.items, nextCursor: page.nextCursor, hasMore: page.hasMore,
  });
});

// Legacy endpoint kept for 0.7.x and earlier extensions.
extension.post("/vocabulary", async c => {
  const device = await currentDevice(c);
  const input = await json(c, legacySavedVocabulary, 12 * 1024);
  const sourceLanguage = input.sourceLanguage === "auto"
    ? detectLanguage(input.word) ?? detectLanguage(input.definition ?? "") ?? input.meaningLanguage : input.sourceLanguage;
  if (!sourceLanguage) throw new Fault(400, "invalid_language");
  const normalized = input.word.normalize("NFC").trim().toLowerCase();
  const now = Date.now();
  const hasDefinition = input.definition !== undefined ? 1 : 0;
  const hasContext = input.context !== undefined ? 1 : 0;
  await c.env.db.run(`INSERT INTO vocabulary(id,user_id,word_normalized,word,source_lang,meaning_lang,definition,phonetic,examples,context,created_at,updated_at,origin)
    VALUES (?,?,?,?,?,?,?,'','',?,?,?,'extension') ON CONFLICT(user_id,word_normalized,source_lang) DO UPDATE SET
      word=excluded.word,meaning_lang=excluded.meaning_lang,
      definition=CASE WHEN ? THEN excluded.definition ELSE definition END,
      context=CASE WHEN ? THEN excluded.context ELSE context END,
      deleted_at=NULL,revision=revision+1,updated_at=excluded.updated_at`,
  crypto.randomUUID(), device.id, normalized, input.word.trim(), sourceLanguage, input.meaningLanguage,
  input.definition ?? "", input.context ?? "", now, now, hasDefinition, hasContext);
  return c.json(await first(c.env.db, `SELECT ${legacyVocabularyFields} FROM vocabulary
    WHERE user_id=? AND word_normalized=? AND source_lang=?`, device.id, normalized, sourceLanguage), 201);
});

// This router is mounted after the website's Origin and session checks.
export const extensionDevices = new Hono<App>();
extensionDevices.get("/", async c => c.json({
  enabled: (await settings(c.env.db)).extensionEnabled,
  devices: await c.env.db.all<{ id: string; createdAt: number; expiresAt: number }>(`SELECT id,created_at AS createdAt,expires_at AS expiresAt,
    v.device IS NOT NULL AS vaultSync,v.last_sync AS vaultLastSync,g.device IS NOT NULL AS configSync,g.last_sync AS lastSync
    FROM extension_devices LEFT JOIN sync_grants g ON g.device=id LEFT JOIN vault_grants v ON v.device=id WHERE user_id=? AND origin=? AND expires_at>? ORDER BY created_at DESC`,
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

extensionDevices.post("/:id/extend", async c => {
  const deviceId = validPair(c);
  const userId = c.get("user").id;
  await limit(c, [[`extension-extend:${userId}`, 60]]);
  const now = Date.now();
  const updated = await first<{ expiresAt: number }>(c.env.db, `UPDATE extension_devices
    SET expires_at=MAX(expires_at,?) + ?
    WHERE id=? AND user_id=? AND origin=? AND expires_at>?
    RETURNING expires_at AS expiresAt`, now, deviceMs, deviceId, userId, c.env.origin, now);
  if (!updated) throw new Fault(404, "device_unavailable");
  const [auditSql, ...auditValues] = audit(userId, "extension_extended", deviceId);
  await c.env.db.run(auditSql, ...auditValues);
  return c.json(updated);
});

extensionDevices.on(["POST","DELETE"], "/:id/config", async c => {
  const device = validPair(c);
  const owner = c.get("user").id;
  const query = "SELECT id FROM extension_devices WHERE id=? AND user_id=? AND origin=? AND expires_at>?";
  await c.env.db.run(c.req.method === "POST" ? "INSERT OR IGNORE INTO sync_grants(device) " + query :
    "DELETE FROM sync_grants WHERE device IN (" + query + ")", device, owner, c.env.origin, Date.now());
  return c.body(null, 204);
});
extensionDevices.on(["POST","DELETE"], "/:id/vault", async c => {
  const device = validPair(c);
  const owner = c.get("user").id;
  const query = "SELECT id FROM extension_devices WHERE id=? AND user_id=? AND origin=? AND expires_at>?";
  await c.env.db.run(c.req.method === "POST" ? "INSERT OR IGNORE INTO vault_grants(device) " + query :
    "DELETE FROM vault_grants WHERE device IN (" + query + ")", device, owner, c.env.origin, Date.now());
  return c.body(null, 204);
});


const encoded = (size: number) => z.string().length(size).regex(/^[A-Za-z0-9_-]+$/);
const wrappedKey = z.object({ iv: encoded(16), data: encoded(64) }).strict();
const vaultEnvelope = z.object({
  header: z.object({
    id: z.string().uuid(), version: z.literal(1), iterations: z.literal(600000),
    salt: encoded(22), wrapped: wrappedKey, recovery: wrappedKey,
  }).strict(),
  payload: z.object({ iv: encoded(16), data: z.string().min(24).max(1048576).regex(/^[A-Za-z0-9_-]+$/) }).strict(),
}).strict();
const vaultRevision = z.object({ revision: z.number().int().nonnegative() }).strict();

extension.get("/sync/vault/status", async c => {
  const user = await currentDevice(c);
  await limit(c, [[`vault:${user.device_id}`, 60]]);
  const row = await first<{revision:number|null; updated_at:number|null; present:number}>(c.env.db,
    `SELECT revision,updated_at,envelope IS NOT NULL AS present FROM vault_grants
     LEFT JOIN account_vaults ON owner=? WHERE device=?`, user.id, user.device_id);
  if (!row) throw new Fault(403, "vault_denied");
  return c.json({ owner:user.id, revision:row.revision ?? 0, updatedAt:row.updated_at, exists:!!row.present });
});

extension.on(["GET","PUT","DELETE"], "/sync/vault", async c => {
  const user = await currentDevice(c);
  await limit(c, [[`vault:${user.device_id}`, 60]]);
  const db = c.env.db;
  if (!await first(db, "SELECT device FROM vault_grants WHERE device=?", user.device_id))
    throw new Fault(403, "vault_denied");
  if (c.req.method === "GET") {
    const row = await first<{revision:number; envelope:string|null; updated_at:number}>(db,
      "SELECT revision,envelope,updated_at FROM account_vaults WHERE owner=?", user.id);
    await db.run("UPDATE vault_grants SET last_sync=? WHERE device=?", Date.now(), user.device_id);
    return c.json({ owner:user.id, revision:row?.revision ?? 0, updatedAt:row?.updated_at,
      exists:!!row?.envelope, envelope:row?.envelope ? JSON.parse(row.envelope) : undefined });
  }
  const input = c.req.method === "PUT"
    ? await json(c, vaultRevision.extend({ envelope:vaultEnvelope }), 1052672)
    : await json(c, vaultRevision);
  const data = "envelope" in input ? JSON.stringify(input.envelope) : null;
  const now = Date.now();
  // Keep a tombstone so stale clients cannot recreate a deleted vault.
  const row = await first<{revision:number}>(db, `INSERT INTO account_vaults(owner,revision,envelope,updated_at)
    SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM vault_grants WHERE device=?)
    AND (?=0 OR EXISTS(SELECT 1 FROM account_vaults WHERE owner=? AND revision=?))
    ON CONFLICT(owner) DO UPDATE SET revision=excluded.revision,envelope=excluded.envelope,
    updated_at=excluded.updated_at WHERE account_vaults.revision=?
    RETURNING revision`, user.id, input.revision+1, data, now, user.device_id,
    input.revision, user.id, input.revision, input.revision);
  if (!row) throw new Fault(409, "sync_conflict");
  await db.run("UPDATE vault_grants SET last_sync=? WHERE device=?", now, user.device_id);
  return c.json({ revision:row.revision });
});

// The QR challenge grants access to ciphertext only. It never contains vault keys.
extension.post("/sync/vault/request", async c => {
  const user = await currentDevice(c);
  await limit(c, [[`vault-request:${user.device_id}`, 6]]);
  const code = token().slice(0, 16);
  const expiresAt = Date.now()+300000;
  const issued = await c.env.db.run(`INSERT OR REPLACE INTO vault_requests(device,proof,expires_at)
    SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM vault_grants WHERE device=?)`,
    user.device_id, await digest(code), expiresAt, user.device_id);
  if (!issued) throw new Fault(409, "vault_already_granted");
  return c.json({ code, expiresAt, device:user.device_id });
});

extension.post("/sync/vault/approve", async c => {
  const user = await currentDevice(c);
  await limit(c, [[`vault-approve:${user.device_id}`, 10]]);
  const input = await json(c,z.object({code:encoded(16)}).strict());
  const now = Date.now();
  const approved = await first<{device:string}>(c.env.db,`INSERT OR IGNORE INTO vault_grants(device)
    SELECT d.id FROM vault_requests r JOIN extension_devices d ON d.id=r.device
    WHERE r.proof=? AND r.expires_at>? AND d.user_id=? AND d.origin=? AND d.expires_at>?
      AND d.id<>? AND EXISTS(SELECT 1 FROM vault_grants WHERE device=?)
    RETURNING device`,await digest(input.code),now,user.id,c.env.origin,now,user.device_id,user.device_id);
  if (!approved) throw new Fault(403,"vault_request_invalid");
  return c.json({device:approved.device});
});

extension.get("/sync/vault/devices", async c => {
  const user = await currentDevice(c);
  await limit(c, [[`vault-devices:${user.device_id}`, 30]]);
  const devices = await c.env.db.all<{id:string; paired:number; granted:number}>(`
    SELECT d.id, d.created_at AS paired, g.device IS NOT NULL AS granted
    FROM extension_devices d LEFT JOIN vault_grants g ON g.device=d.id
    WHERE d.user_id=? AND d.origin=? AND d.expires_at>? AND d.id<>?
      AND EXISTS(SELECT 1 FROM vault_grants WHERE device=?)
    ORDER BY d.created_at DESC`,user.id,c.env.origin,Date.now(),user.device_id,user.device_id);
  return c.json({devices});
});

extension.get("/sync/vault/history", async c => {
  const user = await currentDevice(c);
  await limit(c, [[`vault-history:${user.device_id}`, 30]]);
  const db = c.env.db;
  if (!await first(db,"SELECT device FROM vault_grants WHERE device=?",user.device_id))
    throw new Fault(403,"vault_denied");
  const revision = c.req.query("revision");
  if (revision === undefined) {
    const versions = await db.all<{revision:number; updatedAt:number}>(
      "SELECT revision,updated_at AS updatedAt FROM vault_history WHERE owner=? ORDER BY revision DESC LIMIT 10",user.id);
    return c.json({versions});
  }
  if (!/^[1-9]\d{0,14}$/.test(revision)) throw new Fault(400,"invalid_input");
  const row = await first<{envelope:string}>(db,
    "SELECT envelope FROM vault_history WHERE owner=? AND revision=?",user.id,Number(revision));
  if (!row) throw new Fault(404,"vault_history_missing");
  return c.json({envelope:JSON.parse(row.envelope)});
});
