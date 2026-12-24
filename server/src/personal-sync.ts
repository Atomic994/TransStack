import { z } from "zod";
import { Fault, id, json, source, target, text, type Ctx } from "./common.ts";
import { first, type Database, type Query } from "./db/index.ts";

const safe = (n: number) => text(n).refine(s =>
  !/bearer\s+|sk-[\w-]{8,}|(?:api[-_ ]?key|authorization|cookie|token|password|secret)["']?\s*[:=]|data:(?:image|audio)\//i.test(s));
const action = z.strictObject({ name: safe(100), instruction: safe(4000), format: z.enum(["text","markdown"]),
  order: z.int().min(-10000).max(10000), pinned: z.boolean() });
const term = z.strictObject({ sourceLanguage: target, targetLanguage: target, sourceTerm: safe(200),
  targetTerm: safe(200), caseSensitive: z.boolean() });
const feature = z.enum(["default","quick","selection","paragraph","article","social_post","custom_region","caption_batch","input","dictionary","analysis","ocr"]);
const binding = z.strictObject({ modelId:z.union([z.literal(""),safe(270).refine(v=>/^[\w-]{1,64}::[^\s]+$/u.test(v))]),
  promptId:z.string().max(80).regex(/^[\w-]*$/) });
const language = z.strictObject({ sourceLanguage:source, targetLanguage:target });
const provider = z.strictObject({
  name:safe(80), modelId:safe(200),
  protocol:z.enum(["openai-chat-completions","openai_responses","anthropic_messages","google_gemini_content"]),
  baseUrl:safe(200).refine(value=>{
    try {
      const u=new URL(value);
      return u.protocol==="https:" && !u.username && !u.password && !u.search && !u.hash &&
        /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) && !/\.(local|internal|lan|localhost|home|arpa)$/i.test(u.hostname) &&
        /^\/(?:v[0-9]+(?:beta)?)?$/.test(u.pathname);
    } catch { return false; }
  }),
});
const kinds = {action,term,binding,language,provider};
const kind = z.enum(["action","term","binding","language","provider"]);
const base = { id, mutationId: id, baseRevision: z.int().nonnegative() };
const change = z.union([
  z.strictObject({ ...base, kind: z.literal("action"), payload: action, deleted: z.literal(false) }),
  z.strictObject({ ...base, kind: z.literal("term"), payload: term, deleted: z.literal(false) }),
  z.strictObject({ ...base, kind:z.literal("provider"),payload:provider,deleted:z.literal(false) }),
  z.strictObject({ ...base, kind:z.enum(["action","term","provider"]), deleted: z.literal(true) }),
  z.strictObject({ ...base, kind:z.literal("binding"), id:feature, payload:binding, deleted:z.literal(false) }),
  z.strictObject({ ...base, kind:z.literal("language"), id:z.literal("language"), payload:language, deleted:z.literal(false) }),
]);
const schema = z.strictObject({ schemaVersion: z.literal(1), cursor: z.int().nonnegative(),
  categories: z.array(kind).min(1).max(5), changes: z.array(change).max(20) });
type Row = { id: string; kind: z.infer<typeof kind>; revision: number; deleted: number; data: string };
const select = `SELECT i.record AS id,i.kind,i.revision,i.deleted,
 CASE WHEN i.kind='provider' THEN d.payload WHEN i.kind='binding' THEN b.payload WHEN i.kind='language' THEN json_object(
 'sourceLanguage',coalesce(json_extract(p.value,'$.sourceLanguage'),'auto'),'targetLanguage',json_extract(p.value,'$.targetLanguage'))
 WHEN i.kind='action' THEN json_object('name',a.name,'instruction',a.instruction,'format',a.format,
 'order',a.sort_order,'pinned',a.pinned) ELSE json_object('sourceTerm',g.source_term,'targetTerm',g.target_term,
 'sourceLanguage',g.source_lang,'targetLanguage',g.target_lang,'caseSensitive',g.case_sensitive) END AS data
 FROM sync_index i LEFT JOIN extension_provider_descriptions d ON i.owner=d.user_id AND d.id=i.record AND i.kind='provider'
 LEFT JOIN extension_bindings b ON i.owner=b.user_id AND b.feature=i.record AND i.kind='binding'
 LEFT JOIN preferences p ON i.owner=p.user_id AND i.kind='language'
 LEFT JOIN actions a ON a.user_id=i.owner AND a.id=i.record AND i.kind='action'
 LEFT JOIN glossary g ON g.user_id=i.owner AND g.id=i.record AND i.kind='term' WHERE i.owner=?`;
function record(row: Row) {
  const { id, kind, revision, deleted } = row;
  if (deleted) return { id, kind, revision, deleted: true };
  const data = JSON.parse(row.data);
  if (kind === "action") data.pinned = Boolean(data.pinned);
  else if (kind === "term") data.caseSensitive = Boolean(data.caseSensitive);
  const parsed = kinds[kind].safeParse(data);
  if (!parsed.success) return { id, kind, revision, blocked: true };
  return { id, kind, revision, deleted: false, payload: parsed.data };
}

async function mutate(db: Database, owner: string, device: string, item: z.infer<typeof change>) {
  const { id, kind, mutationId, baseRevision } = item;
  const where = "owner=? AND kind=? AND record=?";
  const guard = `COALESCE((SELECT revision FROM sync_index WHERE ${where}),0)=?
    AND EXISTS(SELECT 1 FROM sync_grants WHERE device=?)
    AND NOT EXISTS(SELECT 1 FROM sync_receipts WHERE owner=? AND mutation=?)`;
  const args = [owner,kind,id,baseRevision,device,owner,mutationId];
  let query: Query;
  if (item.deleted) {
    query = [`DELETE FROM ${kind === "action" ? "actions" : kind === "term" ? "glossary" : "extension_provider_descriptions"} WHERE user_id=? AND id=? AND ${guard}`, owner,id,...args];
  } else if (item.kind === "provider") {
    query = [`INSERT INTO extension_provider_descriptions SELECT ?,?,? WHERE ${guard}
      AND ((SELECT count(*) FROM extension_provider_descriptions WHERE user_id=?)<50
        OR EXISTS(SELECT 1 FROM extension_provider_descriptions WHERE user_id=? AND id=?))
      ON CONFLICT(user_id,id) DO UPDATE SET payload=excluded.payload`,owner,id,JSON.stringify(item.payload),...args,owner,owner,id];
  } else if (item.kind === "binding") {
    query = [`INSERT INTO extension_bindings SELECT ?,?,? WHERE ${guard}
      ON CONFLICT(user_id,feature) DO UPDATE SET payload=excluded.payload`,owner,id,JSON.stringify(item.payload),...args];
  } else if (item.kind === "language") {
    query = [`INSERT INTO preferences SELECT ?,? WHERE ${guard} ON CONFLICT(user_id)
      DO UPDATE SET value=json_patch(preferences.value,excluded.value)`,owner,JSON.stringify(item.payload),...args];
  } else if (item.kind === "action") {
    const p = item.payload;
    query = [`INSERT INTO actions(id,user_id,name,instruction,format,sort_order,pinned,updated_at)
      SELECT ?,?,?,?,?,?,?,? WHERE ${guard} AND ((SELECT count(*) FROM actions WHERE user_id=?)<100
      OR EXISTS(SELECT 1 FROM actions WHERE user_id=? AND id=?))
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,instruction=excluded.instruction,format=excluded.format,
      sort_order=excluded.sort_order,pinned=excluded.pinned,updated_at=excluded.updated_at,version=version+1
      WHERE actions.user_id=excluded.user_id`, id,owner,p.name,p.instruction,p.format,p.order,Number(p.pinned),Date.now(),...args,owner,owner,id];
  } else {
    const p = item.payload;
    const source = p.sourceTerm.normalize("NFC");
    query = [`INSERT INTO glossary SELECT ?,?,?,?,?,?,?,? WHERE ${guard}
      AND ((SELECT count(*) FROM glossary WHERE user_id=?)<500 OR EXISTS(SELECT 1 FROM glossary WHERE user_id=? AND id=?))
      ON CONFLICT(id) DO UPDATE SET source_lang=excluded.source_lang,target_lang=excluded.target_lang,
      source_term=excluded.source_term,normalized_term=excluded.normalized_term,target_term=excluded.target_term,
      case_sensitive=excluded.case_sensitive WHERE glossary.user_id=excluded.user_id`,
    id,owner,p.sourceLanguage,p.targetLanguage,source,p.caseSensitive ? source : source.toLowerCase(),
    p.targetTerm.normalize("NFC"),Number(p.caseSensitive),...args,owner,owner,id];
  }
  try {
    await db.batch([query,[`INSERT INTO sync_receipts SELECT ?,?,revision FROM sync_index WHERE ${where} AND changes()=1`,
      owner,mutationId,owner,kind,id]]);
  } catch (error) {
    if (!String(error).includes("UNIQUE constraint failed: glossary")) throw error;
    throw new Fault(409,"duplicate_term");
  }
  const receipt = await first<{revision:number}>(db,"SELECT revision FROM sync_receipts WHERE owner=? AND mutation=?",owner,mutationId);
  if (receipt) return { mutationId, revision:receipt.revision };
  const latest = await first<Row>(db,select+" AND i.kind=? AND i.record=?",owner,kind,id);
  if (!latest) throw new Fault(409,"sync_conflict");
  return { mutationId, conflict:record(latest) };
}

export async function configSync(c: Ctx, owner: string, device: string) {
  const db = c.env.db;
  if (!await first(db,"SELECT device FROM sync_grants WHERE device=?",device)) throw new Fault(403,"sync_not_allowed");
  const input = c.req.method === "GET" ? { cursor:Number(c.req.query("cursor") || 0),categories:kind.options,changes:[] } :
    await json(c,schema,100_000);
  if (!Number.isSafeInteger(input.cursor) || input.cursor<0 || input.changes.some(m=>!input.categories.includes(m.kind)))
    throw new Fault(400,"invalid_input");
  const acknowledgements = [], conflicts = [];
  for (const item of input.changes) {
    const result = await mutate(db,owner,device,item);
    if (result.conflict) conflicts.push(result.conflict);
    else acknowledgements.push(result);
  }
  const rows = await db.all<Row>(select+` AND i.revision>? AND i.kind IN (?,?,?,?,?) ORDER BY i.revision LIMIT 51`,
    owner,input.cursor,...Array.from({length:5},(_,i)=>input.categories[i] ?? ""));
  const records = rows.slice(0,50).map(record);
  const latest = await first<{rev:number}>(db,"SELECT max(revision) rev FROM sync_index WHERE owner=?",owner);
  await db.run("UPDATE sync_grants SET last_sync=? WHERE device=?",Date.now(),device);
  return c.json({ schemaVersion:1, requestId:crypto.randomUUID(), records, acknowledgements, conflicts,
    nextCursor:records.at(-1)?.revision ?? input.cursor, hasMore:rows.length>50, serverRevision:latest?.rev ?? 0 });
}
