import { Hono } from "hono";
import { z } from "zod";
import { Fault, flag, id, int, json, page, target, text, type App, type Ctx } from "./common.ts";
import { first, type Database, type Query } from "./db/index.ts";
import { digest } from "./security.ts";
import { builtinActions, builtinPrompt, csvCell, parseCsv, type UserAction } from "../../shared/learning.ts";
import type { Preferences } from "../../shared/contracts.ts";

export const learning = new Hono<App>();
const userId = (c: Ctx) => c.get("user").id;
const normal = (term: string) => term.normalize("NFC").trim();

const action = z.strictObject({ name: text(100), instruction: text(4000), format: z.enum(["text", "markdown"]),
  modelId: id.nullable(), order: int(-10_000, 10_000), pinned: flag });
const actionColumns = "id,name,instruction,format,model_id,sort_order,pinned,version";
export async function resolveAction(db: Database, owner: string, actionId: string,
  templateModels: Preferences["templateModels"] = {}) {
  const built = builtinActions.find(item => item.id === actionId);
  if (built) return { instruction: builtinPrompt(built.id), model_id: templateModels[built.id] ?? null, version: 1, format: built.format };
  return first<UserAction>(db, `SELECT ${actionColumns} FROM actions WHERE id=? AND user_id=?`, actionId, owner);
}
async function validateModel(c: Ctx, modelId: string | null) {
  if (modelId && !await first(c.env.db, `SELECT m.id FROM models m JOIN providers p ON p.id=m.provider_id
    WHERE m.id=? AND m.enabled=1 AND m.is_public=1 AND p.enabled=1 AND p.secret IS NOT NULL`, modelId)) {
    throw new Fault(404, "model_unavailable");
  }
}
learning.get("/actions", async c => c.json(await c.env.db.all<UserAction>(`SELECT ${actionColumns} FROM actions
  WHERE user_id=? ORDER BY pinned DESC,sort_order,name LIMIT 100`, userId(c))));
learning.post("/actions", async c => {
  const data = await json(c, action);
  await validateModel(c, data.modelId);
  const rowId = crypto.randomUUID();
  const owner = userId(c);
  const changed = await c.env.db.run(`INSERT INTO actions(id,user_id,name,instruction,format,model_id,sort_order,pinned,updated_at)
    SELECT ?,?,?,?,?,?,?,?,? WHERE (SELECT count(*) FROM actions WHERE user_id=?)<100`,
  rowId, owner, data.name, data.instruction, data.format, data.modelId, data.order, Number(data.pinned), Date.now(), owner);
  if (!changed) throw new Fault(409, "action_limit");
  return c.json({ id: rowId }, 201);
});
learning.patch("/actions/:id", async c => {
  const data = await json(c, action);
  await validateModel(c, data.modelId);
  if (!await c.env.db.run(`UPDATE actions SET name=?,instruction=?,format=?,model_id=?,sort_order=?,pinned=?,version=version+1,
    updated_at=? WHERE id=? AND user_id=?`, data.name, data.instruction, data.format, data.modelId, data.order, Number(data.pinned),
  Date.now(), c.req.param("id"), userId(c))) throw new Fault(404, "action_missing");
  return c.body(null, 204);
});
learning.delete("/actions/:id", async c => {
  if (!await c.env.db.run("DELETE FROM actions WHERE id=? AND user_id=?", c.req.param("id"), userId(c))) throw new Fault(404, "action_missing");
  return c.body(null, 204);
});

const vocab = z.strictObject({
  word: text(120), sourceLanguage: target, meaningLanguage: target, definition: text(4000),
  phonetic: z.string().trim().max(180).default(""), examples: z.string().trim().max(2000).default(""), context: z.string().trim().max(2000).default(""),
});
const vocabFields = "id,word,source_lang,meaning_lang,definition,phonetic,examples,context,review_count,created_at,updated_at";
type CsvRow = Record<string, string | number | null>;
function csv(c: Ctx, name: string, rows: CsvRow[], columns: string[]) {
  const lines = [columns.join(","), ...rows.map(row => columns.map(column => csvCell(row[column])).join(","))];
  return c.body("\uFEFF" + lines.join("\r\n"), 200, { "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${name}.csv"` });
}
learning.get("/vocabulary", async c => {
  const { limit, offset } = page(c);
  const q = (c.req.query("q") ?? "").trim().slice(0, 120).toLowerCase();
  return c.json(await c.env.db.all(`SELECT ${vocabFields} FROM vocabulary WHERE user_id=? AND deleted_at IS NULL AND
    (?='' OR instr(lower(word),?)>0 OR instr(lower(definition),?)>0) ORDER BY updated_at DESC,id DESC LIMIT ? OFFSET ?`,
  userId(c), q, q, q, limit, offset));
});
learning.get("/vocabulary/random", async c => c.json(await first(c.env.db,
  `SELECT ${vocabFields} FROM vocabulary WHERE user_id=? AND deleted_at IS NULL ORDER BY random() LIMIT 1`, userId(c)) ?? null));
learning.get("/vocabulary/export", async c => csv(c, "vocabulary", await c.env.db.all<CsvRow>(
  `SELECT ${vocabFields} FROM vocabulary WHERE user_id=? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 500`, userId(c)), vocabFields.split(",")));
learning.post("/vocabulary", async c => {
  const item = await json(c, vocab);
  const rowId = crypto.randomUUID();
  const owner = userId(c);
  const normalized = normal(item.word).toLowerCase();
  const now = Date.now();
  await c.env.db.run(`INSERT INTO vocabulary(id,user_id,word_normalized,word,source_lang,meaning_lang,definition,phonetic,examples,context,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,word_normalized,source_lang) DO UPDATE SET
      definition=excluded.definition,meaning_lang=excluded.meaning_lang,phonetic=excluded.phonetic,examples=excluded.examples,
      context=excluded.context,deleted_at=NULL,revision=revision+1,updated_at=excluded.updated_at`, rowId, owner, normalized, item.word, item.sourceLanguage,
  item.meaningLanguage, item.definition, item.phonetic, item.examples, item.context, now, now);
  return c.json(await first(c.env.db, `SELECT ${vocabFields} FROM vocabulary WHERE user_id=? AND word_normalized=? AND source_lang=?`,
    owner, normalized, item.sourceLanguage), 201);
});
learning.patch("/vocabulary/:id", async c => {
  const item = await json(c, vocab);
  if (!await c.env.db.run(`UPDATE vocabulary SET word_normalized=?,word=?,source_lang=?,meaning_lang=?,definition=?,phonetic=?,
    examples=?,context=?,revision=revision+1,updated_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL`, normal(item.word).toLowerCase(), item.word, item.sourceLanguage,
  item.meaningLanguage, item.definition, item.phonetic, item.examples, item.context, Date.now(), c.req.param("id"), userId(c))) {
    throw new Fault(404, "word_missing");
  }
  return c.body(null, 204);
});
learning.post("/vocabulary/:id/review", async c => {
  if (!await c.env.db.run("UPDATE vocabulary SET review_count=review_count+1 WHERE id=? AND user_id=? AND deleted_at IS NULL", c.req.param("id"), userId(c))) {
    throw new Fault(404, "word_missing");
  }
  return c.body(null, 204);
});
learning.delete("/vocabulary/:id", async c => {
  if (!await c.env.db.run("UPDATE vocabulary SET deleted_at=?,updated_at=?,revision=revision+1 WHERE id=? AND user_id=? AND deleted_at IS NULL",
    Date.now(), Date.now(), c.req.param("id"), userId(c))) throw new Fault(404, "word_missing");
  return c.body(null, 204);
});

const term = z.strictObject({ sourceLanguage: target, targetLanguage: target, sourceTerm: text(200), targetTerm: text(200),
  caseSensitive: flag });
const glossaryFields = "id,source_lang,target_lang,source_term,target_term,case_sensitive";
function termValues(item: z.output<typeof term>) {
  return [item.sourceLanguage, item.targetLanguage, normal(item.sourceTerm),
    item.caseSensitive ? normal(item.sourceTerm) : normal(item.sourceTerm).toLowerCase(), normal(item.targetTerm), Number(item.caseSensitive)] as const;
}
function insertTerm(item: z.output<typeof term>, owner: string): Query {
  return [`INSERT INTO glossary VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(user_id,source_lang,target_lang,normalized_term,case_sensitive)
    DO UPDATE SET source_term=excluded.source_term,target_term=excluded.target_term`, crypto.randomUUID(), owner, ...termValues(item)];
}
learning.get("/glossary", async c => {
  const { limit, offset } = page(c);
  return c.json(await c.env.db.all(`SELECT ${glossaryFields} FROM glossary WHERE user_id=? ORDER BY source_term,id LIMIT ? OFFSET ?`,
    userId(c), limit, offset));
});
const csvTerms = ["source_lang", "target_lang", "source_term", "target_term", "case_sensitive"];
learning.get("/glossary/export", async c => csv(c, "glossary", await c.env.db.all<CsvRow>(
  `SELECT ${csvTerms.join(",")} FROM glossary WHERE user_id=? ORDER BY source_term,id LIMIT 500`, userId(c)), csvTerms));
learning.post("/glossary/import", async c => {
  const { csv: content } = await json(c, z.strictObject({ csv: z.string().min(1).max(35_000) }));
  let rows: string[][];
  try { rows = parseCsv(content); } catch { throw new Fault(400, "invalid_csv"); }
  const headers = rows.shift();
  if (headers?.join(",") !== csvTerms.join(",") || !rows.length || rows.length > 100) throw new Fault(400, "invalid_csv");
  const parsed = rows.map(row => term.safeParse({ sourceLanguage: row[0], targetLanguage: row[1], sourceTerm: row[2],
    targetTerm: row[3], caseSensitive: row[4] === "1" }));
  if (rows.some(row => row.length !== 5 || !["0", "1"].includes(row[4])) || parsed.some(row => !row.success)) throw new Fault(400, "invalid_csv");
  await c.env.db.batch(parsed.map(row => insertTerm(row.data!, userId(c))));
  return c.json({ imported: rows.length });
});
learning.post("/glossary", async c => {
  const item = await json(c, term);
  await c.env.db.run(...insertTerm(item, userId(c)));
  return c.body(null, 204);
});
learning.patch("/glossary/:id", async c => {
  const input = await json(c, term);
  if (!await c.env.db.run(`UPDATE glossary SET source_lang=?,target_lang=?,source_term=?,normalized_term=?,target_term=?,case_sensitive=?
    WHERE id=? AND user_id=?`, ...termValues(input), c.req.param("id"), userId(c))) throw new Fault(404, "term_missing");
  return c.body(null, 204);
});
learning.delete("/glossary/:id", async c => {
  if (!await c.env.db.run("DELETE FROM glossary WHERE id=? AND user_id=?", c.req.param("id"), userId(c))) throw new Fault(404, "term_missing");
  return c.body(null, 204);
});
export function glossary(
  db: Database, user: string, from: string | null, to: string, value: string,
) {
  if (!from) return Promise.resolve([]);
  const source = normal(value);
  return db.all<{ source_term: string; target_term: string }>(`SELECT source_term,target_term FROM glossary
    WHERE user_id=? AND source_lang=? AND target_lang=?
    AND instr(CASE case_sensitive WHEN 1 THEN ? ELSE ? END,normalized_term)>0
    ORDER BY length(source_term) DESC,case_sensitive DESC,id LIMIT 20`, user, from, to, source, source.toLowerCase());
}

export async function glossaryVersion(db: Database, user: string) {
  const rows = await db.all<{
    source_lang: string; target_lang: string; source_term: string; target_term: string; case_sensitive: number;
  }>(`SELECT source_lang,target_lang,source_term,target_term,case_sensitive FROM glossary
    WHERE user_id=? ORDER BY source_lang,target_lang,normalized_term,case_sensitive,id`, user);
  return digest(JSON.stringify(rows));
}
