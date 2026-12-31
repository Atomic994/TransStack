import { z } from "zod";
import { ApiError, type ApiOptions } from "./api";
import { localCatalog, localDomains, personalDb } from "./localData";
import { glossaryKey, portableGlossary, portableVocabulary, vocabularyKey, type StoredHistory } from "../../shared/personalData";
import type { UserAction } from "../../shared/learning";

const actionInput = z.strictObject({
  name: z.string().trim().min(1).max(100), instruction: z.string().trim().min(1).max(4000),
  format: z.enum(["text", "markdown"]), modelId: z.string().uuid().nullable(),
  order: z.number().int().min(-10_000).max(10_000), pinned: z.boolean(),
});
function validate<T>(schema: z.ZodType<T>, input: unknown) {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApiError(400, "invalid_input");
  return result.data;
}

function pageBounds(search: URLSearchParams) {
  const start = Number(search.get("offset") ?? 0);
  const limit = Number(search.get("limit") ?? 30);
  if (!Number.isSafeInteger(start) || start < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ApiError(400, "invalid_page");
  }
  return { start, limit };
}

function pageRows<T>(rows: T[], search: URLSearchParams) {
  const { start, limit } = pageBounds(search);
  return rows.slice(start, start + limit);
}
const newest = (a: StoredHistory, b: StoredHistory) => b.created_at - a.created_at || a.id.localeCompare(b.id);
const lower = (text: string) => text.toLowerCase();

async function historyRequest([item]: string[], search: URLSearchParams, method: string, body: Record<string, unknown>) {
  const table = personalDb.history;
  if (method === "GET" && item && item !== "filters") {
    const record = await table.get(item);
    if (!record) throw new ApiError(404, "history_missing");
    return record;
  }
  if (method === "GET") {
    const records = (await table.toArray()).sort(newest).filter(row => search.get("favorite") !== "1" || row.favorite);
    if (item === "filters") {
      const actions = new Map((await personalDb.actions.toArray()).map(action => [action.id, action.name]));
      return { models: [...new Map(records.map(row => [row.model_id, { id: row.model_id, name: row.model_name }])).values()],
        actions: [...new Map(records.map(row => [row.action_id, { id: row.action_id, name: row.action_name ?? actions.get(row.action_id) ?? null }])).values()] };
    }
    const q = lower(search.get("q")?.trim() ?? "");
    return pageRows(records.filter(row => (!q || lower(row.source_text).includes(q) || lower(row.output_text).includes(q))
      && (!search.get("source") || search.get("source") === row.source_language)
      && (!search.get("target") || search.get("target") === row.target_language)
      && (!search.get("action") || search.get("action") === row.action_id)
      && (!search.get("model") || search.get("model") === row.model_id)), search);
  }
  if (item && method === "PATCH") return personalDb.transaction("rw", table, async () => {
    const row = await table.get(item);
    if (!row) throw new ApiError(404, "history_missing");
    if (body.favorite !== true && !row.saved_automatically) await table.delete(item);
    else await table.update(item, { favorite: body.favorite === true ? 1 : 0 });
  });
  if (method === "DELETE") {
    if (item) return table.delete(item);
    if (body.confirm !== true || !["favorites", "history"].includes(String(body.scope))) throw new ApiError(400, "invalid_input");
    return table.filter(row => Boolean(row.favorite) === (body.scope === "favorites")).delete();
  }
  throw new ApiError(404, "not_found");
}

async function glossaryRequest(item: string | undefined, search: URLSearchParams, method: string, body: Record<string, unknown>) {
  const table = personalDb.glossary;
  if (method === "GET") return pageRows((await table.toArray()).sort((a, b) => a.source_term.localeCompare(b.source_term)), search);
  if (method === "DELETE" && item) return table.delete(item);
  const row = validate(portableGlossary, {
    source_lang: body.sourceLanguage, target_lang: body.targetLanguage, source_term: body.sourceTerm, target_term: body.targetTerm,
    case_sensitive: body.caseSensitive === true ? 1 : 0,
  });
  return personalDb.transaction("rw", table, async () => {
    const existing = await table.filter(record => glossaryKey(record) === glossaryKey(row)).first();
    if (item && existing && item !== existing.id) throw new ApiError(409, "constraint_conflict");
    return table.put({ ...row, id: item ?? existing?.id ?? crypto.randomUUID() });
  });
}

async function vocabularyRequest([item, action]: string[], search: URLSearchParams, method: string, body: Record<string, unknown>) {
  const table = personalDb.vocabulary;
  if (method === "GET") {
    if (item === "random") return personalDb.transaction("r", table, async () => {
      const count = await table.count();
      return count ? (await table.offset(Math.floor(Math.random() * count)).first()) ?? null : null;
    });
    const { start, limit } = pageBounds(search);
    const q = lower(search.get("q")?.trim() ?? "");
    const records = table.orderBy("updated_at").reverse();
    const matches = q ? records.filter(row => lower(row.word).includes(q) || lower(row.definition).includes(q)) : records;
    return matches.offset(start).limit(limit).toArray();
  }
  if (method === "DELETE" && item) return table.delete(item);
  return personalDb.transaction("rw", table, async () => {
    const prior = item ? await table.get(item) : undefined;
    if (item && !prior) throw new ApiError(404, "word_missing");
    if (action === "review" && prior) return table.update(prior.id, { review_count: prior.review_count + 1 });
    const now = Date.now();
    const row = validate(portableVocabulary, {
      word: body.word, source_lang: body.sourceLanguage, meaning_lang: body.meaningLanguage, definition: body.definition,
      phonetic: body.phonetic ?? "", examples: body.examples ?? "", context: body.context ?? "",
      review_count: prior?.review_count ?? 0, created_at: prior?.created_at ?? now, updated_at: now,
    });
    const duplicate = await table.filter(record => vocabularyKey(record) === vocabularyKey(row)).first();
    if (item && duplicate && duplicate.id !== item) throw new ApiError(409, "constraint_conflict");
    return table.put({ ...row, id: item ?? duplicate?.id ?? crypto.randomUUID(),
      created_at: duplicate?.created_at ?? row.created_at, review_count: duplicate?.review_count ?? row.review_count });
  });
}

async function actionsRequest(item: string | undefined, method: string, body: unknown) {
  const table = personalDb.actions;
  if (method === "GET") {
    return (await table.toArray()).sort((a, b) => b.pinned - a.pinned || a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  }
  if (item && method === "DELETE") return table.delete(item);
  const fields = validate(actionInput, body);
  return personalDb.transaction("rw", table, async () => {
    if (!item && await table.count() >= 100) throw new ApiError(409, "action_limit");
    const prior = item ? await table.get(item) : undefined;
    const id = item ?? crypto.randomUUID();
    const row: UserAction = { id, name: fields.name, instruction: fields.instruction, format: fields.format,
      model_id: fields.modelId, sort_order: fields.order, pinned: fields.pinned ? 1 : 0, version: (prior?.version ?? 0) + 1 };
    await table.put(row);
    return { id };
  });
}

export async function localRequest(path: string, options: ApiOptions) {
  const url = new URL(path, "https://local.invalid");
  const [, section, ...parts] = url.pathname.split("/");
  const method = options.method ?? "GET";
  const body = (options.body ?? {}) as Record<string, unknown>;
  switch (section) {
    case "models": return localCatalog();
    case "domains": return localDomains;
    case "history": return historyRequest(parts, url.searchParams, method, body);
    case "vocabulary": return vocabularyRequest(parts, url.searchParams, method, body);
    case "glossary": return glossaryRequest(parts[0], url.searchParams, method, body);
    case "actions": return actionsRequest(parts[0], method, body);
    default: throw new ApiError(404, "not_found");
  }
}
