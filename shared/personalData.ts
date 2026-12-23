import { z } from "zod";
import { LANGUAGES } from "../src/constants/languages.ts";
import { builtinActions } from "./learning.ts";
import type { HistoryItem, Preferences } from "./contracts.ts";

export const personalFormat = "transstack-personal-data";
export const personalMaxBytes = 8 * 1024 * 1024;
export const personalMaxRows = 10_000;
export const localAccount = "transstack-local";
const code = z.string().refine(value => LANGUAGES.some(language => language.code === value));
const language = z.union([z.literal("auto"), code]);
const time = z.number().int().min(0).max(8_640_000_000_000_000);
const value = (max: number) => z.string().max(max);
const required = (max: number) => value(max).min(1).refine(term => term.trim().length > 0);
const bit = z.union([z.literal(0), z.literal(1)]);
const format = z.enum(["text", "markdown"]);
const locales = ["", "ar", "de", "en", "es", "fr", "hi", "id", "it", "ja", "ko", "nl", "pt", "ru", "yue", "zh-CN", "zh-TW"] as const;
const builtinIds = new Set<string>(builtinActions.map(action => action.id));
export function portableAction(id: string) {
  return builtinIds.has(id) ? id : "imported";
}

export const portablePreferences = z.strictObject({
  sourceLanguage: language, targetLanguage: code, theme: z.enum(["system", "light", "dark"]),
  themeExplicit: z.boolean(), uiLanguage: z.enum(locales), autoTranslate: z.boolean(),
  recentSource: z.array(code).max(3), recentTarget: z.array(code).max(3), speechRate: z.number().min(0.5).max(2),
  speechVoice: value(240), ttsEnabled: z.boolean(), ttsProvider: z.enum(["browser", "connected", "standalone"]),
  ttsLanguage: value(20), ttsServiceId: value(120), ttsModel: value(160),
  ttsVoice: value(160), ttsFormat: z.enum(["wav", "mp3", "opus", "aac", "flac", "pcm"]),
  ttsAllowCloud: z.boolean(), ttsFallbackBrowser: z.boolean(), ttsCacheEnabled: z.boolean(),
  ttsCacheLimitMb: z.number().int().min(8).max(256), ttsLowMemory: z.boolean(),
}).partial();
export const portableHistory = z.strictObject({
  source_text: required(20_000), output_text: required(200_000), source_language: language,
  detected_language: code.nullable(), target_language: code,
  model_name: required(100), action_id: required(80), action_name: value(100).nullable(),
  domain_id: required(80), favorite: bit, saved_automatically: bit, created_at: time, format,
});
export const portableVocabulary = z.strictObject({
  word: required(120), source_lang: code, meaning_lang: code, definition: required(4000),
  phonetic: value(180), examples: value(2000), context: value(2000),
  review_count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), created_at: time, updated_at: time,
});
export const portableGlossary = z.strictObject({
  source_lang: code, target_lang: code, source_term: required(200), target_term: required(200), case_sensitive: bit,
});
export const personalBundleSchema = z.strictObject({
  format: z.literal(personalFormat), schemaVersion: z.literal(1), exportedAt: z.iso.datetime(),
  history: z.array(portableHistory).max(personalMaxRows), vocabulary: z.array(portableVocabulary).max(personalMaxRows),
  glossary: z.array(portableGlossary).max(personalMaxRows), preferences: portablePreferences.optional(),
});
export type PersonalBundle = z.infer<typeof personalBundleSchema>;
export type PortablePreferences = z.infer<typeof portablePreferences>;
export type PortableHistory = z.infer<typeof portableHistory>;
export type Vocabulary = z.infer<typeof portableVocabulary> & { id: string };
export type Glossary = z.infer<typeof portableGlossary> & { id: string };
export type StoredHistory = HistoryItem & { saved_automatically: number };
export const normalizedTerm = (term: string) => term.normalize("NFC").trim();

export function historyForExport(row: HistoryItem): PortableHistory {
  return {
    source_text: row.source_text, output_text: row.output_text, source_language: row.source_language,
    detected_language: row.detected_language, target_language: row.target_language, model_name: row.model_name,
    action_id: portableAction(row.action_id), action_name: row.action_name || null, domain_id: row.domain_id,
    favorite: row.favorite ? 1 : 0, saved_automatically: row.saved_automatically === 0 ? 0 : 1,
    created_at: row.created_at, format: row.format,
  };
}
export function vocabularyForExport(row: Vocabulary): PersonalBundle["vocabulary"][number] {
  const { word, source_lang, meaning_lang, definition, phonetic, examples, context, review_count, created_at, updated_at } = row;
  return { word, source_lang, meaning_lang, definition, phonetic, examples, context, review_count, created_at, updated_at };
}
export function glossaryForExport(row: Glossary): PersonalBundle["glossary"][number] {
  const { source_lang, target_lang, source_term, target_term, case_sensitive } = row;
  return { source_lang, target_lang, source_term, target_term, case_sensitive };
}
export function preferencesForExport(prefs: Preferences): PortablePreferences {
  const { sourceLanguage, targetLanguage, theme, themeExplicit, uiLanguage, autoTranslate,
    recentSource, recentTarget, speechRate, speechVoice, ttsEnabled, ttsProvider, ttsLanguage, ttsServiceId,
    ttsModel, ttsVoice, ttsFormat, ttsAllowCloud, ttsFallbackBrowser, ttsCacheEnabled, ttsCacheLimitMb,
    ttsLowMemory } = prefs;
  const locale = z.enum(locales).safeParse(uiLanguage);
  return { sourceLanguage, targetLanguage, theme, themeExplicit, uiLanguage: locale.success ? locale.data : undefined,
    autoTranslate, recentSource, recentTarget, speechRate, speechVoice, ttsEnabled, ttsProvider, ttsLanguage,
    ttsServiceId, ttsModel, ttsVoice, ttsFormat, ttsAllowCloud, ttsFallbackBrowser, ttsCacheEnabled,
    ttsCacheLimitMb, ttsLowMemory };
}
export function personalBundle(content: Pick<PersonalBundle, "history" | "vocabulary" | "glossary" | "preferences">): PersonalBundle {
  return { format: personalFormat, schemaVersion: 1, exportedAt: new Date().toISOString(), ...content };
}

const columns = portableHistory.keyof().options.filter(column => column !== "favorite" && column !== "saved_automatically");
export const historyKey = (row: PortableHistory) => JSON.stringify(columns.map(column => column === "action_id"
  ? portableAction(row.action_id) : row[column]));
export const vocabularyKey = (row: PersonalBundle["vocabulary"][number]) => JSON.stringify([row.source_lang, normalizedTerm(row.word).toLowerCase()]);
export function glossaryKey(row: PersonalBundle["glossary"][number]) {
  const term = normalizedTerm(row.source_term);
  return JSON.stringify([row.source_lang, row.target_lang, row.case_sensitive, row.case_sensitive ? term : term.toLowerCase()]);
}
export interface MergeSummary {
  added: number;
  skipped: number;
  conflicts: number;
  unavailable: number;
  expired: number;
}
export function planPersonalImport(incoming: PersonalBundle, current: PersonalBundle, oldestVisible = 0) {
  const summary: MergeSummary = { added: 0, skipped: 0, conflicts: 0, unavailable: 0, expired: 0 };
  function merge<T>(source: T[], target: T[], key: (row: T) => string, equal: (a: T, b: T) => boolean, accept: (row: T) => boolean = () => true) {
    const known = new Map(target.map(row => [key(row), row]));
    return source.filter(row => {
      const id = key(row);
      const existing = known.get(id);
      if (existing) {
        if (equal(existing, row)) summary.skipped++;
        else summary.conflicts++;
        return false;
      }
      if (!accept(row)) return false;
      known.set(id, row);
      summary.added++;
      return true;
    });
  }
  const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
  const history = merge(incoming.history, current.history, historyKey,
    (a, b) => a.favorite === b.favorite && a.saved_automatically === b.saved_automatically, row => {
    if (!row.favorite && row.created_at <= oldestVisible && oldestVisible > 0) {
      summary.expired++;
      summary.unavailable++;
      return false;
    }
    return true;
  });
  const vocabulary = merge(incoming.vocabulary, current.vocabulary, vocabularyKey, same);
  const glossary = merge(incoming.glossary, current.glossary, glossaryKey, same);
  return { history, vocabulary, glossary, summary };
}

export function importedHistory(row: PortableHistory, id: string): StoredHistory {
  return {
    ...row, action_id: portableAction(row.action_id), id, request_id: id,
    model_id: `imported:${row.model_name}`,
  };
}
