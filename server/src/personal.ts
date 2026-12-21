import { Hono } from "hono";
import { z } from "zod";
import { DAY, Fault, json, preferences, settings, type App, type Ctx } from "./common.ts";
import type { Database, Query, Value } from "./db/index.ts";
import { digest } from "./security.ts";
import type { HistoryItem } from "../../shared/contracts.ts";
import {
  glossaryForExport, historyForExport, historyKey, importedHistory, normalizedTerm, personalBundle, personalBundleSchema,
  personalMaxBytes, planPersonalImport, preferencesForExport, vocabularyForExport,
  type Glossary, type PersonalBundle, type Vocabulary,
} from "../../shared/personalData.ts";

export const personal = new Hono<App>();

function destination(c: Ctx) {
  const owner = c.get("user").id;
  if (c.req.header("X-Translator-Account") !== owner) throw new Fault(409, "personal_account_changed");
  return owner;
}

async function exportPersonal(db: Database, owner: string, now: number) {
  const [history, vocabulary, glossary, prefs] = await Promise.all([
    db.all<HistoryItem>(`SELECT h.id,h.request_id,h.source_text,h.output_text,h.source_language,h.detected_language,
      h.target_language,h.model_id,h.model_name,h.action_id,coalesce(h.action_name,a.name) AS action_name,
      h.domain_id,h.favorite,h.created_at,h.format,h.saved_automatically FROM history h
      LEFT JOIN actions a ON a.user_id=h.user_id AND a.id=h.action_id
      WHERE h.user_id=? AND (h.favorite=1 OR h.expires_at>?) ORDER BY h.created_at,h.id`, owner, now),
    db.all<Vocabulary>(`SELECT word,source_lang,meaning_lang,definition,phonetic,examples,context,review_count,created_at,updated_at
      FROM vocabulary WHERE user_id=? AND deleted_at IS NULL ORDER BY created_at,id`, owner),
    db.all<Glossary>(`SELECT source_lang,target_lang,source_term,target_term,case_sensitive
      FROM glossary WHERE user_id=? ORDER BY id`, owner),
    preferences(db, owner),
  ]);
  return personalBundle({ history: history.map(historyForExport), vocabulary: vocabulary.map(vocabularyForExport),
    glossary: glossary.map(glossaryForExport), preferences: preferencesForExport(prefs) });
}

const change = z.strictObject({
  bundle: z.looseObject({ format: z.literal("transstack-personal-data"), schemaVersion: z.number() }),
  includePreferences: z.boolean(),
  receipt: z.string().max(64).optional(),
});
const guarded = `EXISTS(SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id
  WHERE s.user_id=? AND s.token_hash=? AND s.expires_at>? AND s.last_seen_at>? AND u.enabled=1 AND u.admin_setup=0)`;
const chunkLimit = 512 * 1024;

function insertRows(table: string, columns: string[], items: object[], owner: string, auth: Value[]) {
  const statements: Query[] = [];
  const encoder = new TextEncoder();
  const select = columns.map(column => `json_extract(entry.value,'$.${column}')`).join(",");
  const sql = `INSERT INTO ${table}(user_id,${columns.join(",")})
    SELECT ?,${select} FROM json_each(?) entry WHERE ${guarded} ON CONFLICT DO NOTHING`;
  let chunk: string[] = [];
  let bytes = 2;
  function flush() {
    if (chunk.length) statements.push([sql, owner, `[${chunk.join(",")}]`, ...auth]);
    chunk = [];
    bytes = 2;
  }
  for (const row of items) {
    const encoded = JSON.stringify(row);
    const length = encoder.encode(encoded).length + 1;
    if (bytes + length > chunkLimit) flush();
    chunk.push(encoded);
    bytes += length;
  }
  flush();
  return statements;
}

function previewSignature(c: Ctx, bundle: PersonalBundle, includePreferences: boolean, issued: number) {
  return digest(JSON.stringify([c.get("session"), c.get("user").id, issued, includePreferences, bundle]));
}

personal.get("/me/personal-data", async c => {
  const bundle = await exportPersonal(c.env.db, destination(c), Date.now());
  c.header("Content-Disposition", 'attachment; filename="transstack-personal-data.json"');
  return c.json(bundle);
});

personal.post("/me/personal-data/:phase", async c => {
  const owner = destination(c);
  const phase = c.req.param("phase");
  if (phase !== "preview" && phase !== "import") throw new Fault(404, "not_found");
  const request = await json(c, change, personalMaxBytes + 128);
  if (request.bundle.schemaVersion !== 1) throw new Fault(400, "personal_version");
  const parsed = personalBundleSchema.safeParse(request.bundle);
  if (!parsed.success) throw new Fault(400, parsed.error.issues.some(issue => issue.code === "too_big")
    ? "personal_limits" : "personal_invalid");
  const { db } = c.env;
  const now = Date.now();
  if (phase === "import") {
    const [timestamp, signature] = (request.receipt ?? "").split(".");
    const issued = Number(timestamp);
    if (!Number.isSafeInteger(issued) || issued > now || issued < now - 20 * 60_000 ||
        signature !== await previewSignature(c, parsed.data, request.includePreferences, issued)) {
      throw new Fault(409, "personal_preview_required");
    }
  }
  const site = await settings(db);
  const duration = site.retentionDays * DAY;
  const existing = await exportPersonal(db, owner, now);
  const { history, vocabulary, glossary, summary } = planPersonalImport(parsed.data, existing, now - duration);
  const applyPreferences = request.includePreferences && !!parsed.data.preferences;
  if (phase === "preview") return c.json({ summary, preferences: applyPreferences,
    receipt: `${now}.${await previewSignature(c, parsed.data, request.includePreferences, now)}` });

  const imported = await Promise.all(history.map(async row => {
    const id = crypto.randomUUID();
    return { ...importedHistory(row, id), import_hash: await digest(historyKey(row)), expires_at: row.created_at + duration };
  }));
  const words = vocabulary.map(row => ({ ...row, id: crypto.randomUUID(), word_normalized: normalizedTerm(row.word).toLowerCase() }));
  const terms = glossary.map(row => ({ ...row, id: crypto.randomUUID(), normalized_term: row.case_sensitive
    ? normalizedTerm(row.source_term) : normalizedTerm(row.source_term).toLowerCase() }));
  const checkedAt = Date.now();
  const auth = [owner, c.get("session"), checkedAt, checkedAt - site.idleHours * 3_600_000];
  const writes: Query[] = [
    ...insertRows("history", ["id", "request_id", "source_text", "output_text", "source_language", "detected_language",
      "target_language", "model_id", "model_name", "action_id", "action_name", "domain_id", "favorite", "created_at",
      "expires_at", "format", "saved_automatically", "import_hash"], imported, owner, auth),
    ...insertRows("vocabulary", ["id", "word_normalized", "word", "source_lang", "meaning_lang", "definition", "phonetic",
      "examples", "context", "review_count", "created_at", "updated_at"], words, owner, auth),
    ...insertRows("glossary", ["id", "source_lang", "target_lang", "normalized_term", "source_term", "target_term",
      "case_sensitive"], terms, owner, auth),
  ];
  if (applyPreferences) {
    const previous = await preferences(db, owner);
    const changes = parsed.data.preferences;
    writes.push([`INSERT INTO preferences SELECT ?,? WHERE ${guarded}
      ON CONFLICT(user_id) DO UPDATE SET value=json_patch(preferences.value,?)`,
    owner, JSON.stringify({ ...previous, ...changes }), ...auth, JSON.stringify(changes)]);
  }
  // A final read in the same batch verifies the session guard even if there were zero inserts.
  writes.push([`UPDATE sessions SET last_seen_at=max(last_seen_at,?) WHERE token_hash=? AND ${guarded}`,
    checkedAt, c.get("session"), ...auth]);
  const results = await db.batch(writes);
  if (!results.pop()) throw new Fault(409, "personal_account_changed");
  const preferencesWritten = applyPreferences ? !!results.pop() : false;
  const added = results.reduce((total, count) => total + count, 0);
  return c.json({ summary: { ...summary, added, conflicts: summary.conflicts + summary.added - added }, preferences: preferencesWritten });
});
