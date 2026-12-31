import { changePin } from "../../shared/pinnedModels.ts";
import { Hono } from "hono";
import { z } from "zod";
import { DAY, Fault, flag, id, json, page, preferences, settings, source, target, text, type App, type Ctx } from "./common.ts";
import { first, type Value } from "./db/index.ts";
import type { HistoryFilterOptions, HistoryItem } from "../../shared/contracts.ts";
import { builtinActions } from "../../shared/learning.ts";

const pref = z.strictObject({
  sourceLanguage: source, targetLanguage: target, modelId: z.union([id, z.literal("")]), historyEnabled: flag, autoTranslate: flag,
  theme: z.enum(["system", "light", "dark"]), uiLanguage: z.enum(["", "ar", "de", "en", "es", "fr", "hi", "id", "it", "ja", "ko", "nl", "pt", "ru", "yue", "zh-CN", "zh-TW"]),
  themeExplicit: flag,
  pinned: z.array(id).max(50), recentSource: z.array(target).max(3), recentTarget: z.array(target).max(3),
  speechRate: z.number().min(0.5).max(2), speechVoice: z.string().max(240),
  ttsEnabled: flag, ttsProvider: z.enum(["browser", "connected", "standalone"]),
  ttsLanguage: z.string().max(20), ttsServiceId: z.string().max(120), ttsModel: z.string().max(160),
  ttsVoice: z.string().max(160), ttsFormat: z.enum(["wav", "mp3", "opus", "aac", "flac", "pcm"]),
  ttsAllowCloud: flag, ttsFallbackBrowser: flag, ttsCacheEnabled: flag,
  ttsCacheLimitMb: z.number().int().min(8).max(256), ttsLowMemory: flag,
  templateModels: z.record(z.string().max(80), z.union([id, z.null()])).refine(value =>
    Object.keys(value).every(key => builtinActions.some(action => action.id === key))),
});
export const data = new Hono<App>();
function preferenceAccount(c: Ctx) {
  const user = c.get("user").id;
  const intendedAccount = c.req.header("X-Translator-Account");
  if (intendedAccount && intendedAccount !== user) throw new Fault(409, "preference_account_changed");
  return user;
}
data.get("/me/preferences", async c => c.json(await preferences(c.env.db, preferenceAccount(c))));
data.patch("/me/preferences", async c => {
  const user = preferenceAccount(c);
  const { pin, ...diff } = await json(c, pref.partial().extend({
    pin: z.strictObject({ id, checked: flag }).optional(),
  }).refine(value => !value.pin || value.pinned === undefined).refine(value => value.themeExplicit === undefined ||
    !!value.theme && (value.themeExplicit || value.theme === "light")));
  if (diff.theme && diff.themeExplicit === undefined) diff.themeExplicit = true;
  // Retry only when another tab changed the same collection.
  if (pin) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const current = await preferences(c.env.db, user);
      const pinned = changePin(current.pinned, pin);
      if (pinned.length > 50) throw new Fault(400, "invalid_request");
      const written = await c.env.db.run(
        "INSERT INTO preferences VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET value=json_patch(preferences.value,?) " +
        "WHERE coalesce(json_extract(preferences.value,'$.pinned'),'[]')=?",
        user, JSON.stringify({ ...current, ...diff, pinned }), JSON.stringify({ ...diff, pinned }), JSON.stringify(current.pinned));
      if (written) return c.json(await preferences(c.env.db, user));
    }
    throw new Fault(409, "conflict");
  }
  const baseline = await preferences(c.env.db, user);
  await c.env.db.run(`INSERT INTO preferences VALUES (?,?) ON CONFLICT(user_id)
    DO UPDATE SET value=json_patch(preferences.value,?)`, user, JSON.stringify({ ...baseline, ...diff }), JSON.stringify(diff));
  return c.json(await preferences(c.env.db, user));
});

const fields = `id,request_id,source_text,output_text,source_language,detected_language,target_language,model_id,model_name,
  action_id,action_name,domain_id,favorite,created_at,format`;
function historyScope(c: Ctx) {
  const filters = ["user_id=?", "(favorite=1 OR expires_at>?)"];
  const values: Value[] = [c.get("user").id, Date.now()];
  if (c.req.query("favorite") === "1") filters.push("favorite=1");
  return { filters, values };
}
function historyFilter(c: Ctx) {
  const { filters, values } = historyScope(c);
  const search = c.req.query("q")?.trim().slice(0, 200);
  if (search) {
    filters.push("(instr(lower(source_text),lower(?))>0 OR instr(lower(output_text),lower(?))>0)");
    values.push(search, search);
  }
  for (const [query, column] of [["source", "source_language"], ["target", "target_language"], ["action", "action_id"], ["model", "model_id"]]) {
    const value = c.req.query(query);
    if (value) { filters.push(`${column}=?`); values.push(value.slice(0, 120)); }
  }
  return { where: filters.join(" AND "), values };
}
data.get("/history", async c => {
  const { where, values } = historyFilter(c);
  const { limit, offset } = page(c);
  return c.json(await c.env.db.all<HistoryItem>(
    `SELECT ${fields} FROM history WHERE ${where} ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`, ...values, limit, offset));
});
data.get("/history/export", async c => {
  const { where, values } = historyFilter(c);
  const rows = await c.env.db.all<HistoryItem>(
    `SELECT ${fields} FROM history WHERE ${where} ORDER BY created_at DESC,id DESC LIMIT 100`, ...values);
  c.header("Content-Disposition", 'attachment; filename="translation-history.json"');
  return c.json(rows);
});
data.get("/history/filters", async c => {
  const { filters, values } = historyScope(c);
  const where = filters.join(" AND ");
  const { db } = c.env;
  const [models, actions] = await Promise.all([
    db.all<HistoryFilterOptions["models"][number]>(`
      SELECT model_id AS id, model_name AS name FROM (
        SELECT model_id, model_name, row_number() OVER (PARTITION BY model_id ORDER BY created_at DESC,id DESC) AS position
        FROM history WHERE ${where}
      ) WHERE position=1 ORDER BY name,id`, ...values),
      db.all<HistoryFilterOptions["actions"][number]>(`
      SELECT used.action_id AS id, COALESCE(a.name,used.action_name) AS name FROM (
        SELECT action_id,max(action_name) AS action_name FROM history WHERE ${where} GROUP BY action_id
      ) used LEFT JOIN actions a ON a.id=used.action_id AND a.user_id=?
      ORDER BY COALESCE(a.name,used.action_id),used.action_id`, ...values, c.get("user").id),
  ]);
  return c.json({ models, actions } satisfies HistoryFilterOptions);
});
data.delete("/history", async c => {
  const input = await json(c, z.strictObject({ scope: z.enum(["history", "favorites"]), confirm: z.literal(true) }));
  const count = await c.env.db.run("DELETE FROM history WHERE user_id=? AND favorite=?", c.get("user").id, Number(input.scope === "favorites"));
  return c.json({ count });
});
data.get("/history/:id", async c => {
  const row = await first<HistoryItem>(c.env.db, `SELECT ${fields} FROM history WHERE id=? AND user_id=? AND (favorite=1 OR expires_at>?)`,
    c.req.param("id"), c.get("user").id, Date.now());
  if (!row) throw new Fault(404, "history_missing");
  return c.json(row);
});
data.patch("/history/:id", async c => {
  const input = await json(c, z.strictObject({ favorite: flag }));
  const user = c.get("user").id;
  const id = c.req.param("id");
  const changes = await c.env.db.batch([
    ["DELETE FROM history WHERE id=? AND user_id=? AND favorite=1 AND saved_automatically=0 AND ?=0", id, user, Number(input.favorite)],
    [`UPDATE history SET favorite=? WHERE id=? AND user_id=? AND (favorite=1 OR expires_at>?)`, Number(input.favorite), id, user, Date.now()],
  ]);
  if (!changes.some(Boolean)) throw new Fault(404, "history_missing");
  return c.body(null, 204);
});
data.delete("/history/:id", async c => {
  if (!await c.env.db.run("DELETE FROM history WHERE id=? AND user_id=?", c.req.param("id"), c.get("user").id)) throw new Fault(404, "history_missing");
  return c.body(null, 204);
});
const historyPayload = z.strictObject({
  requestId: id, sourceText: z.string().min(1).max(20_000), outputText: z.string().min(1).max(200_000),
  sourceLanguage: source, targetLanguage: target, detectedLanguage: target.nullable(), modelName: text(100),
  actionId: text(80), domainId: text(80), format: z.enum(["text", "markdown"]).default("text"),
});
data.post("/history/favorite", async c => {
  const input = await json(c, historyPayload, 950_000);
  const user = c.get("user").id;
  const site = await settings(c.env.db);
  const newId = crypto.randomUUID();
  const changed = await c.env.db.run(`INSERT INTO history(id,user_id,request_id,source_text,output_text,source_language,
    detected_language,target_language,model_id,model_name,action_id,domain_id,favorite,created_at,expires_at,format,saved_automatically)
    SELECT ?,user_id,request_id,?,?,?,?,?,model_id,?,?,?,1,started_at,started_at+?,?,0
    FROM translation_requests WHERE user_id=? AND request_id=? AND status='done'
    ON CONFLICT(user_id,request_id) DO UPDATE SET favorite=1`,
  newId, input.sourceText, input.outputText, input.sourceLanguage, input.detectedLanguage, input.targetLanguage,
  input.modelName, input.actionId, input.domainId, site.retentionDays * DAY, input.format, user, input.requestId);
  if (!changed) throw new Fault(404, "request_missing");
  return c.json(await first<{ id: string }>(c.env.db, "SELECT id FROM history WHERE user_id=? AND request_id=?", user, input.requestId), 201);
});
data.post("/history/save", async c => {
  const input = await json(c, historyPayload, 950_000);
  const user = c.get("user").id;
  const site = await settings(c.env.db);
  const newId = crypto.randomUUID();
  await c.env.db.run(`INSERT INTO history(id,user_id,request_id,source_text,output_text,source_language,
    detected_language,target_language,model_id,model_name,action_id,domain_id,favorite,created_at,expires_at,format,saved_automatically)
    SELECT ?,user_id,request_id,?,?,?,?,?,model_id,?,?,?,0,started_at,started_at+?,?,1
    FROM translation_requests
    WHERE user_id=? AND request_id=? AND status='done'
      AND EXISTS(SELECT 1 FROM preferences WHERE user_id=? AND json_extract(value,'$.historyEnabled')=1)
      AND COALESCE((SELECT json_extract(value,'$.history') FROM site_settings WHERE key='site'),1)=1
    ON CONFLICT(user_id,request_id) DO NOTHING`,
  newId, input.sourceText, input.outputText, input.sourceLanguage, input.detectedLanguage, input.targetLanguage,
  input.modelName, input.actionId, input.domainId, site.retentionDays * DAY, input.format, user, input.requestId, user);
  const row = await first<{ id: string }>(c.env.db, "SELECT id FROM history WHERE user_id=? AND request_id=?", user, input.requestId);
  if (!row) throw new Fault(404, "request_missing");
  return c.json({ id: row.id }, 201);
});
