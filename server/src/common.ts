import type { Context } from "hono";
import { z } from "zod";
import { LANGUAGES } from "../../src/constants/languages.ts";
import { defaultPreferences, type Identity, type Preferences } from "../../shared/contracts.ts";
import { brand } from "../../shared/brand.ts";
import { first, type Database, type Query } from "./db/index.ts";

export type UpstreamSocketMessage = string | Uint8Array;

export interface UpstreamSocket {
  send(data: UpstreamSocketMessage): void;
  close(): void;
  next(signal: AbortSignal): Promise<UpstreamSocketMessage>;
}

export interface Runtime {
  db: Database;
  origin: string;
  masterKey: string;
  upstream: typeof fetch;
  validateUpstream: (url: URL) => void;
  validateSpeechUpstream?: (url: URL) => void;
  openSpeechSocket?: (url: URL, headers: Record<string, string>, signal: AbortSignal) => Promise<UpstreamSocket>;
  speechPollIntervalMs?: number;
  speechFrameDelayMs?: number;
  validateLoginPhotoUpstream?: (url: URL) => void;
  clientIp: (request: Request) => string;
  waitUntil?: (promise: Promise<unknown>) => void;
  initialAdmin?: { username: string; password: string };
}
export interface User extends Identity {
  enabled: number; password_hash: string; request_limit: number | null;
  char_limit: number | null; concurrent_limit: number | null; admin_setup: number;
}
export type App = { Bindings: Runtime; Variables: { user: User; session: string } };
export type Ctx = Context<App>;
export class Fault extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 502 | 503, public code: string) { super(code); }
}
export const DAY = 86_400_000;
export const languages = new Map(LANGUAGES.map(language => [language.code, language.promptName]));
export const target = z.string().refine(code => languages.has(code));
export const source = z.union([z.literal("auto"), target]);
export const id = z.string().uuid();
export const flag = z.boolean();
export const text = (max: number) => z.string().trim().min(1).max(max);
export const int = (min: number, max: number) => z.number().int().min(min).max(max);
export const password = z.string().min(12).max(128);
export const username = z.string().trim().regex(/^[a-zA-Z0-9_.-]{3,32}$/).transform(name => name.toLowerCase());

export function withTimeout(parent: AbortSignal, milliseconds: number) {
  const controller = new AbortController();
  const abort = () => controller.abort(parent.reason);
  if (parent.aborted) controller.abort(parent.reason);
  else parent.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), milliseconds);
  return {
    signal: controller.signal,
    done() {
      clearTimeout(timer);
      parent.removeEventListener("abort", abort);
    },
  };
}

export async function json<T extends z.ZodType>(c: Ctx, schema: T, limit = 64 * 1024): Promise<z.output<T>> {
  if (!/^application\/json(?:\s*;|$)/i.test(c.req.header("Content-Type") ?? "")) throw new Fault(400, "invalid_json");
  const reader = c.req.raw.body?.getReader();
  if (!reader) throw new Fault(400, "invalid_json");
  let data = "";
  let size = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > limit) {
        // Do not wait for a client that keeps uploading after rejection.
        void reader.cancel().catch(() => {});
        throw new Fault(413, "body_too_large");
      }
      data += decoder.decode(part.value, { stream: true });
    }
    data += decoder.decode();
    const parsed = schema.safeParse(JSON.parse(data));
    if (!parsed.success) throw new Fault(400, "invalid_input");
    return parsed.data;
  } catch (error) {
    if (error instanceof Fault) throw error;
    throw new Fault(400, "invalid_json");
  } finally {
    reader.releaseLock();
  }
}

export const siteSchema = z.strictObject({
  name: text(80), registration: flag, defaultModel: z.union([z.literal(""), id]),
  sourceLanguage: source, targetLanguage: target, autoTranslate: flag, retentionDays: int(1, 3650),
  history: flag, requestLimit: int(1, 100_000), charLimit: int(1, 100_000_000),
  concurrentLimit: int(1, 50), globalRequests: int(1, 10_000_000),
  globalChars: int(1, 2_000_000_000), globalConcurrent: int(1, 1000),
  taskRequestLimit: int(1, 100_000).optional(), taskCharLimit: int(1, 100_000_000).optional(),
  maxInput: int(1, 10_000), firstTimeout: int(1000, 60_000),
  absoluteHours: int(1, 720), idleHours: int(1, 168),
  loginFailureLimit: int(2, 50), loginFailureWindowMinutes: int(1, 1440), loginBlockMinutes: int(1, 10080),
  extensionEnabled: flag.optional(),
});
export const defaults = {
  name: brand.chinese, registration: true, defaultModel: "", sourceLanguage: "auto", targetLanguage: "en",
  autoTranslate: true, retentionDays: 90, history: true, requestLimit: 100, charLimit: 100_000,
  concurrentLimit: 2, globalRequests: 10_000, globalChars: 10_000_000, globalConcurrent: 25,
  taskRequestLimit: 100, taskCharLimit: 100_000,
  maxInput: 10_000, firstTimeout: 60_000, absoluteHours: 168, idleHours: 24,
  loginFailureLimit: 5, loginFailureWindowMinutes: 15, loginBlockMinutes: 15,
  extensionEnabled: true,
};
export async function settings(db: Database) {
  const row = await first<{ value: string }>(db, "SELECT value FROM site_settings WHERE key='site'");
  return { ...defaults, ...(row ? JSON.parse(row.value) as Partial<typeof defaults> : {}) };
}
export async function preferences(db: Database, userId: string): Promise<Preferences> {
  const row = await first<{ value: string }>(db, "SELECT value FROM preferences WHERE user_id=?", userId);
  const site = await settings(db);
  const stored: Partial<Preferences> = row ? JSON.parse(row.value) : {};
  const templateModels = stored.templateModels && typeof stored.templateModels === "object"
    ? Object.fromEntries(Object.entries(stored.templateModels).filter(([, value]) => typeof value === "string" && value))
    : {};
  return { ...defaultPreferences, sourceLanguage: site.sourceLanguage, targetLanguage: site.targetLanguage,
    ...stored, themeExplicit: stored.themeExplicit ?? Object.hasOwn(stored, "theme"), templateModels };
}
export function audit(actor: string | null, event: string, object: string | null = null): Query {
  return ["INSERT INTO audit VALUES (?,?,?,?,?)", crypto.randomUUID(), actor, event, object, Date.now()];
}
export function publicIdentity(user: User): Identity {
  const { id, username, role } = user;
  const adminSetup = user.admin_setup === 2 ? "password" : user.admin_setup === 1 ? "profile" : undefined;
  return { id, username, role, adminSetup };
}
export function page(c: Ctx) {
  const limit = Number(c.req.query("limit") ?? 30);
  const offset = Number(c.req.query("offset") ?? 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
    throw new Fault(400, "invalid_page");
  }
  return { limit, offset };
}
export async function cleanup(db: Database, now = Date.now()) {
  const background = await first<{ photos: string | null }>(db, "SELECT photos FROM login_background WHERE id=1");
  let customImageId = "";
  try {
    const photos = JSON.parse(background?.photos ?? "[]") as { source?: string; cacheId?: string }[];
    const custom = Array.isArray(photos) ? photos.find(photo => photo?.source === "custom"
      && /^[a-f0-9]{64}$/.test(photo.cacheId ?? "")) : undefined;
    customImageId = custom?.cacheId ?? "";
  } catch { /* Invalid published metadata already falls back to built-in covers. */ }
  const cacheCutoff = now - DAY;
  await db.batch([
    ["DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM sessions WHERE expires_at<? OR last_seen_at<? LIMIT 500)", now, now - 7 * DAY],
    ["DELETE FROM reset_tokens WHERE token_hash IN (SELECT token_hash FROM reset_tokens WHERE expires_at<? LIMIT 500)", now],
    ["DELETE FROM rate_limits WHERE bucket IN (SELECT bucket FROM rate_limits WHERE expires_at<? LIMIT 500)", now],
    ["DELETE FROM login_attempts WHERE id IN (SELECT id FROM login_attempts WHERE created_at<? LIMIT 1000)", now - 30 * DAY],
    ["DELETE FROM login_locks WHERE rowid IN (SELECT rowid FROM login_locks WHERE locked_until<=? AND updated_at<? LIMIT 500)", now, now - 2 * DAY],
    ["DELETE FROM speech_attempts WHERE started_at<? AND lease_until<?", now - 120_000, now],
    ["DELETE FROM tts_usage WHERE created_at<? AND status<>'running'", now - 180 * DAY],
    ["DELETE FROM extension_pairings WHERE id IN (SELECT id FROM extension_pairings WHERE expires_at<=? LIMIT 500)", now],
    ["DELETE FROM extension_devices WHERE id IN (SELECT id FROM extension_devices WHERE expires_at<=? LIMIT 500)", now],
    ["DELETE FROM history WHERE id IN (SELECT id FROM history WHERE favorite=0 AND expires_at<=? LIMIT 500)", now],
    ["UPDATE translation_requests SET status='error' WHERE rowid IN (SELECT rowid FROM translation_requests WHERE status='running' AND lease_until<=? LIMIT 500)", now],
    [`DELETE FROM login_background_collection_photos WHERE cached_at<?
      AND collection_id NOT IN (SELECT collection_id FROM login_background WHERE id=1 AND collection_id<>'')`, cacheCutoff],
    [`DELETE FROM login_background_images WHERE created_at<? AND id<>?
      AND NOT EXISTS(SELECT 1 FROM login_background_collection_photos p WHERE p.image_id=login_background_images.id)`,
      cacheCutoff, customImageId],
  ]);
}
