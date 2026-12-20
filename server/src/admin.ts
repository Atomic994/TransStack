import { Hono } from "hono";
import { z } from "zod";
import { audit, DAY, Fault, flag, id, int, json, page, settings, siteSchema, text, type App, type Ctx } from "./common.ts";
import { first, type Database, type Query } from "./db/index.ts";
import { baseURL, capabilities, capabilitySchema, discoverModels, probeProvider, protocolSchema, type Provider } from "./providers.ts";
import { decryptSecret, digest, encryptSecret, token } from "./security.ts";
import { limit } from "./auth.ts";
import type { ProviderTestResult } from "../../shared/contracts.ts";
import {
  builtinTrustedOrigins, isBuiltinTrustedOrigin, normalizeTrustedOrigin, trustedOriginRows, type TrustedOriginRow,
} from "./trusted-origins.ts";

export const admin = new Hono<App>();
const hour = 3_600_000;
const userQuota = { requestLimit: int(1, 100_000).nullable(), charLimit: int(1, 100_000_000).nullable(),
  concurrentLimit: int(1, 50).nullable() };
const inviteSelect = `SELECT i.id,i.prefix,i.max_uses,i.used_count,i.expires_at,i.revoked_at,i.note,i.created_at,
  u.username AS creator, CASE WHEN i.revoked_at IS NOT NULL THEN 'revoked' WHEN i.expires_at<=? THEN 'expired'
  WHEN i.used_count>=i.max_uses THEN 'exhausted' ELSE 'active' END AS status FROM invites i JOIN users u ON i.created_by=u.id`;

function actor(c: Ctx) { return c.get("user").id; }
async function mutate(c: Ctx, statement: Query, event: string, target: string) {
  return (await c.env.db.batch([statement, audit(actor(c), event, target)]))[0];
}

admin.get("/invites", async c => {
  const { limit, offset } = page(c);
  const status = c.req.query("status") ?? "";
  return c.json(await c.env.db.all(`SELECT * FROM (${inviteSelect}) WHERE ?='' OR status=?
    ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`, Date.now(), status, status, limit, offset));
});
admin.get("/invites/:id/redemptions", async c => {
  const { limit, offset } = page(c);
  return c.json(await c.env.db.all(`SELECT u.username,r.redeemed_at FROM invite_redemptions r
    JOIN users u ON r.user_id=u.id WHERE r.invite_id=? ORDER BY r.redeemed_at DESC LIMIT ? OFFSET ?`, c.req.param("id"), limit, offset));
});
admin.post("/invites", async c => {
  const input = await json(c, z.strictObject({ maxUses: int(1, 1000).default(1), days: int(1, 365).default(7),
    note: z.string().max(300).default(""), count: int(1, 20).default(1) }));
  const now = Date.now();
  const results = await Promise.all(Array.from({ length: input.count }, async () => {
    const code = token(18).match(/.{4}/g)!.join(".");
    return { id: crypto.randomUUID(), code, hash: await digest(code), prefix: code.slice(0, 4) };
  }));
  await c.env.db.batch(results.flatMap(({ id, hash, prefix }): Query[] => [
    ["INSERT INTO invites(id,code_hash,prefix,max_uses,expires_at,created_by,note,created_at) VALUES (?,?,?,?,?,?,?,?)",
      id, hash, prefix, input.maxUses, now + input.days * DAY, actor(c), input.note, now],
    audit(actor(c), "invite_created", id),
  ]));
  return c.json(results.map(({ id, code }) => ({ id, code })), 201);
});
admin.post("/invites/:id/revoke", async c => {
  const id = c.req.param("id");
  if (!await mutate(c, ["UPDATE invites SET revoked_at=? WHERE id=? AND revoked_at IS NULL", Date.now(), id], "invite_revoked", id)) {
    throw new Fault(404, "invite_unavailable");
  }
  return c.body(null, 204);
});

admin.get("/users", async c => {
  const { limit, offset } = page(c);
  const query = (c.req.query("q") ?? "").slice(0, 32).toLowerCase();
  return c.json(await c.env.db.all(`SELECT u.id,u.username,u.role,u.enabled,u.created_at,u.last_login_at,u.last_login_ip,
    u.request_limit,u.char_limit,u.concurrent_limit,COALESCE(d.requests,0) AS today_requests,COALESCE(d.chars,0) AS today_chars
    FROM users u LEFT JOIN usage_daily d ON d.scope=u.id AND d.day=? WHERE instr(u.username,?)>0 OR ?=''
    ORDER BY u.created_at DESC, u.id LIMIT ? OFFSET ?`, Math.floor(Date.now() / DAY), query, query, limit, offset));
});
admin.patch("/users/:id", async c => {
  const target = c.req.param("id");
  const input = await json(c, z.strictObject({ role: z.enum(["admin", "user"]), confirmRole: flag, enabled: flag, ...userQuota }));
  const { db } = c.env;
  const user = await first<{ role: string }>(db, "SELECT role FROM users WHERE id=?", target);
  if (!user) throw new Fault(404, "user_missing");
  if (user.role !== input.role && !input.confirmRole) throw new Fault(400, "confirm_role");
  try {
    const result = await db.batch([
      [`UPDATE users SET role=?,enabled=?,request_limit=?,char_limit=?,concurrent_limit=? WHERE id=? AND role=?`,
        input.role, Number(input.enabled), input.requestLimit, input.charLimit, input.concurrentLimit, target, user.role],
      ["DELETE FROM sessions WHERE user_id=? AND EXISTS (SELECT 1 FROM users WHERE id=? AND enabled=0)", target, target],
      audit(actor(c), user.role === input.role ? "user_updated" : "role_changed", target),
    ]);
    if (!result[0]) throw new Fault(409, "user_changed");
  } catch (error) {
    if (/last_admin/.test(String(error))) throw new Fault(409, "last_admin");
    throw error;
  }
  return c.body(null, 204);
});
admin.post("/users/:id/reset-password", async c => {
  const target = c.req.param("id");
  const { db } = c.env;
  if (!await first(db, "SELECT id FROM users WHERE id=?", target)) throw new Fault(404, "user_missing");
  const reset = token();
  await db.batch([
    ["DELETE FROM reset_tokens WHERE user_id=?", target],
    ["INSERT INTO reset_tokens(token_hash,user_id,expires_at) VALUES (?,?,?)", await digest(reset), target, Date.now() + 900_000],
    ["DELETE FROM sessions WHERE user_id=?", target],
    audit(actor(c), "reset_issued", target),
  ]);
  return c.json({ token: reset, expiresIn: 900 });
});

const providerFields = {
  name: text(100), protocol: protocolSchema, baseUrl: text(400), key: z.string().trim().max(4096).optional(),
  clearKey: flag.optional(), enabled: flag, timeoutMs: int(1000, 180_000),
};
const providerSchema = z.strictObject(providerFields);
const providerTestSchema = z.strictObject({ id: id.optional(), ...providerFields });
admin.get("/providers", async c => c.json(await c.env.db.all(`SELECT id,name,protocol,base_url,enabled,timeout_ms,
  last_test_at,last_test_ok,secret IS NOT NULL AS has_key FROM providers ORDER BY name,id LIMIT 500`)));
function normalizedProviderBase(value: string) {
  const url = baseURL(value);
  return url.origin + url.pathname.replace(/\/+$/, "");
}
async function providerInput(c: Ctx) {
  const input = await json(c, providerSchema);
  const baseUrl = normalizedProviderBase(input.baseUrl);
  c.env.validateUpstream(new URL(baseUrl));
  if (input.key && input.clearKey) throw new Fault(400, "invalid_key_change");
  if (input.key && /[^\x21-\x7e]/.test(input.key)) throw new Fault(400, "invalid_key");
  return { ...input, baseUrl };
}
admin.post("/providers", async c => {
  const input = await providerInput(c);
  const id = crypto.randomUUID();
  const secret = input.key ? await encryptSecret(c.env.masterKey, id, input.key) : null;
  await mutate(c, ["INSERT INTO providers(id,name,protocol,base_url,secret,enabled,timeout_ms) VALUES (?,?,?,?,?,?,?)",
    id, input.name, input.protocol, input.baseUrl, secret, Number(input.enabled), input.timeoutMs], "provider_created", id);
  return c.json({ id }, 201);
});
admin.patch("/providers/:id", async c => {
  const id = c.req.param("id");
  const input = await providerInput(c);
  const secret = input.key ? await encryptSecret(c.env.masterKey, id, input.key) : null;
  // Require an explicit key decision when changing the destination of a stored credential.
  const changed = await mutate(c, [`UPDATE providers SET name=?,protocol=?,base_url=?,enabled=?,timeout_ms=?,
    secret=CASE WHEN ? THEN NULL ELSE coalesce(?,secret) END WHERE id=?
    AND (secret IS NULL OR (base_url=? AND protocol=?) OR ? OR ? IS NOT NULL)`,
  input.name, input.protocol, input.baseUrl, Number(input.enabled), input.timeoutMs, Number(!!input.clearKey),
  secret, id, input.baseUrl, input.protocol, Number(!!input.clearKey), secret], "provider_updated", id);
  if (!changed) throw new Fault(409, "provider_missing_or_key_required");
  return c.body(null, 204);
});
admin.delete("/providers/:id", async c => {
  const id = c.req.param("id");
  if (!await mutate(c, ["DELETE FROM providers WHERE id=?", id], "provider_deleted", id)) throw new Fault(404, "provider_missing");
  return c.body(null, 204);
});

function testFailure(error: unknown): ProviderTestResult {
  return { ok: false, statusCode: null, code: error instanceof Fault ? error.code : "invalid_upstream" };
}
admin.post("/providers/test", async c => {
  await limit(c, [[`provider-test:${actor(c)}`, 20]]);
  const input = await json(c, providerTestSchema);
  if (input.key && input.clearKey) return c.json({ ok: false, statusCode: null, code: "invalid_key_change" } satisfies ProviderTestResult);
  if (input.key && /[^\x21-\x7e]/.test(input.key)) return c.json({ ok: false, statusCode: null, code: "invalid_key" } satisfies ProviderTestResult);
  let baseUrl: string;
  try {
    baseUrl = normalizedProviderBase(input.baseUrl);
    c.env.validateUpstream(new URL(baseUrl));
  } catch (error) {
    return c.json(testFailure(error));
  }
  let key = input.key ?? "";
  if (input.id) {
    const row = await first<Provider>(c.env.db, "SELECT * FROM providers WHERE id=?", input.id);
    if (!row) throw new Fault(404, "provider_missing");
    if (input.clearKey) key = "";
    else if (!key) {
      let storedBase = row.base_url;
      try { storedBase = normalizedProviderBase(row.base_url); } catch { /* Invalid legacy URLs still require a new key. */ }
      if (row.protocol !== input.protocol || storedBase !== baseUrl) {
        return c.json({ ok: false, statusCode: null, code: "provider_missing_or_key_required" } satisfies ProviderTestResult);
      }
      if (!row.secret) return c.json({ ok: false, statusCode: null, code: "provider_key_missing" } satisfies ProviderTestResult);
      try { key = await decryptSecret(c.env.masterKey, row.id, row.secret); }
      catch { return c.json({ ok: false, statusCode: null, code: "provider_key_unavailable" } satisfies ProviderTestResult); }
    }
  }
  if (!key) return c.json({ ok: false, statusCode: null, code: "provider_key_missing" } satisfies ProviderTestResult);
  return c.json(await probeProvider(c.env, { protocol: input.protocol, baseUrl, key, timeoutMs: input.timeoutMs }));
});

async function discover(c: Ctx) {
  const id = c.req.param("id")!;
  await limit(c, [[`provider-test:${actor(c)}`, 20]]);
  const row = await first<Provider>(c.env.db, "SELECT * FROM providers WHERE id=?", id);
  if (!row) throw new Fault(404, "provider_missing");
  try {
    const models = await discoverModels(c.env, row);
    await c.env.db.run("UPDATE providers SET last_test_at=?,last_test_ok=1 WHERE id=?", Date.now(), id);
    return models;
  } catch (error) {
    await c.env.db.run("UPDATE providers SET last_test_at=?,last_test_ok=0 WHERE id=?", Date.now(), id);
    if (error instanceof Fault) throw error;
    throw new Fault(502, "upstream_error");
  }
}
async function testStoredProvider(c: Ctx): Promise<ProviderTestResult & { count: number }> {
  const id = c.req.param("id")!;
  const row = await first<Provider>(c.env.db, "SELECT * FROM providers WHERE id=?", id);
  if (!row) throw new Fault(404, "provider_missing");
  let result: ProviderTestResult;
  if (!row.secret) result = { ok: false, statusCode: null, code: "provider_key_missing" };
  else {
    let key = "";
    try { key = await decryptSecret(c.env.masterKey, row.id, row.secret); } catch { /* Report an unreadable key below. */ }
    result = key
      ? await probeProvider(c.env, { protocol: row.protocol, baseUrl: row.base_url, key, timeoutMs: row.timeout_ms })
      : { ok: false, statusCode: null, code: "provider_key_unavailable" };
  }
  await c.env.db.run("UPDATE providers SET last_test_at=?,last_test_ok=? WHERE id=?", Date.now(), Number(result.ok), id);
  return { ...result, count: result.modelCount ?? 0 };
}
admin.post("/providers/:id/test", async c => {
  await limit(c, [[`provider-test:${actor(c)}`, 20]]);
  return c.json(await testStoredProvider(c));
});
admin.post("/providers/:id/refresh-models", async c => c.json({ models: await discover(c) }));

const modelSchema = z.strictObject({
  providerId: id, upstreamModel: text(200), displayName: text(100), enabled: flag, public: flag,
  order: int(-10_000, 10_000), maxInput: int(1, 10_000), maxOutput: int(1, 32_768),
  capabilities: capabilitySchema.default(capabilities),
});
function modelValues(input: z.output<typeof modelSchema>) {
  return [input.providerId, input.upstreamModel, input.displayName, Number(input.enabled), Number(input.public),
    input.order, input.maxInput, input.maxOutput, JSON.stringify(input.capabilities)] as const;
}
admin.get("/models", async c => c.json(await c.env.db.all("SELECT * FROM models ORDER BY sort_order,display_name,id LIMIT 1000")));
admin.post("/models", async c => {
  const input = await json(c, modelSchema);
  const id = crypto.randomUUID();
  await mutate(c, ["INSERT INTO models VALUES (?,?,?,?,?,?,?,?,?,?)", id, ...modelValues(input)], "model_created", id);
  return c.json({ id }, 201);
});
admin.patch("/models/:id", async c => {
  const id = c.req.param("id");
  const input = await json(c, modelSchema);
  if (!await mutate(c, [`UPDATE models SET provider_id=?,upstream_model=?,display_name=?,enabled=?,is_public=?,
    sort_order=?,max_input=?,max_output=?,capabilities=? WHERE id=?`, ...modelValues(input), id], "model_updated", id)) {
    throw new Fault(404, "model_missing");
  }
  return c.body(null, 204);
});
admin.delete("/models/:id", async c => {
  const id = c.req.param("id");
  if (!await mutate(c, ["DELETE FROM models WHERE id=?", id], "model_deleted", id)) throw new Fault(404, "model_missing");
  return c.body(null, 204);
});

const trustedOriginSchema = z.strictObject({ origin: text(400), enabled: flag.default(true) });
const trustedOriginUpdateSchema = z.strictObject({ origin: text(400).optional(), enabled: flag.optional() })
  .refine(value => value.origin !== undefined || value.enabled !== undefined);
function customTrustedOrigin(row: TrustedOriginRow) {
  return { id: row.id, origin: row.origin, enabled: Boolean(row.enabled), builtin: false,
    created_at: row.created_at, updated_at: row.updated_at };
}
function builtinOriginRoute(id: string) {
  if (id.startsWith("builtin")) throw new Fault(409, "builtin_origin");
}
function duplicateTrustedOrigin(error: unknown): never {
  if (/UNIQUE constraint failed/.test(String(error))) throw new Fault(409, "trusted_origin_exists");
  throw error;
}
admin.get("/trusted-origins", async c => c.json({
  builtins: builtinTrustedOrigins(),
  custom: (await trustedOriginRows(c.env.db)).map(customTrustedOrigin),
}));
admin.post("/trusted-origins", async c => {
  const input = await json(c, trustedOriginSchema);
  const origin = normalizeTrustedOrigin(input.origin);
  if (isBuiltinTrustedOrigin(origin)) throw new Fault(409, "builtin_origin");
  if (await first(c.env.db, "SELECT id FROM trusted_origins WHERE origin=?", origin)) {
    throw new Fault(409, "trusted_origin_exists");
  }
  const trustedId = crypto.randomUUID();
  const now = Date.now();
  try {
    await mutate(c, ["INSERT INTO trusted_origins(id,origin,enabled,created_at,updated_at) VALUES (?,?,?,?,?)",
      trustedId, origin, Number(input.enabled), now, now], "trusted_origin_created", trustedId);
  } catch (error) {
    duplicateTrustedOrigin(error);
  }
  return c.json({ id: trustedId, origin, enabled: input.enabled }, 201);
});
admin.patch("/trusted-origins/:id", async c => {
  const trustedId = c.req.param("id");
  builtinOriginRoute(trustedId);
  const input = await json(c, trustedOriginUpdateSchema);
  const current = await first<TrustedOriginRow>(c.env.db,
    "SELECT id,origin,enabled,created_at,updated_at FROM trusted_origins WHERE id=?", trustedId);
  if (!current) throw new Fault(404, "trusted_origin_missing");
  const origin = input.origin === undefined ? current.origin : normalizeTrustedOrigin(input.origin);
  if (isBuiltinTrustedOrigin(origin)) throw new Fault(409, "builtin_origin");
  if (await first(c.env.db, "SELECT id FROM trusted_origins WHERE origin=? AND id<>?", origin, trustedId)) {
    throw new Fault(409, "trusted_origin_exists");
  }
  const enabled = input.enabled === undefined ? Boolean(current.enabled) : input.enabled;
  try {
    await mutate(c, ["UPDATE trusted_origins SET origin=?,enabled=?,updated_at=? WHERE id=?",
      origin, Number(enabled), Date.now(), trustedId], "trusted_origin_updated", trustedId);
  } catch (error) {
    duplicateTrustedOrigin(error);
  }
  return c.body(null, 204);
});
admin.delete("/trusted-origins/:id", async c => {
  const trustedId = c.req.param("id");
  builtinOriginRoute(trustedId);
  if (!await first(c.env.db, "SELECT id FROM trusted_origins WHERE id=?", trustedId)) {
    throw new Fault(404, "trusted_origin_missing");
  }
  await mutate(c, ["DELETE FROM trusted_origins WHERE id=?", trustedId], "trusted_origin_deleted", trustedId);
  return c.body(null, 204);
});

admin.get("/settings", async c => c.json(await settings(c.env.db)));
admin.patch("/settings", async c => {
  const input = await json(c, siteSchema);
  const config = await settings(c.env.db);
  input.extensionEnabled ??= config.extensionEnabled;
  input.taskRequestLimit ??= config.taskRequestLimit;
  input.taskCharLimit ??= config.taskCharLimit;
  await c.env.db.batch([
    ["INSERT INTO site_settings VALUES ('site',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", JSON.stringify(input)],
    audit(actor(c), "settings_updated", "site"),
    ["UPDATE sessions SET expires_at=created_at+? WHERE expires_at>created_at+?", input.absoluteHours * hour, input.absoluteHours * hour],
  ]);
  return c.json(input);
});
const domain = z.strictObject({ name: text(100), instruction: text(2000) });
admin.post("/domains", async c => {
  const input = await json(c, domain);
  const id = crypto.randomUUID();
  await mutate(c, ["INSERT INTO domains(id,name,instruction) VALUES (?,?,?)", id, input.name, input.instruction], "domain_created", id);
  return c.json({ id }, 201);
});
admin.patch("/domains/:id", async c => {
  const input = await json(c, domain);
  const id = c.req.param("id");
  if (!await mutate(c, ["UPDATE domains SET name=?,instruction=?,version=version+1 WHERE id=?", input.name, input.instruction, id], "domain_updated", id)) {
    throw new Fault(404, "domain_missing");
  }
  return c.body(null, 204);
});
admin.delete("/domains/:id", async c => {
  const id = c.req.param("id");
  if (id === "general") throw new Fault(409, "default_domain");
  if (!await mutate(c, ["DELETE FROM domains WHERE id=?", id], "domain_deleted", id)) throw new Fault(404, "domain_missing");
  return c.body(null, 204);
});
admin.get("/domains", async c => c.json(await c.env.db.all("SELECT * FROM domains ORDER BY name,id LIMIT 500")));

async function usage(db: Database, firstDay: number, lastDay: number) {
  return first(db, `SELECT count(*) AS requests,COALESCE(sum(input_chars),0) AS characters,
    sum(input_tokens) AS inputTokens,sum(output_tokens) AS outputTokens,
    count(input_tokens) AS knownInputRequests,count(output_tokens) AS knownOutputRequests,
    avg(CASE WHEN status='running' THEN NULL WHEN status='error' THEN 1.0 ELSE 0.0 END) AS failureRate,
    avg(ttft_ms) AS meanTtftMs FROM translation_requests WHERE day BETWEEN ? AND ?`, firstDay, lastDay);
}
admin.get("/usage", async c => {
  const { db } = c.env;
  const now = Date.now();
  const date = new Date(now);
  const day = Math.floor(now / DAY);
  const monthStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / DAY;
  const [counts, today, month] = await Promise.all([
    first(db, `SELECT count(*) AS users, COALESCE(sum(enabled),0) AS enabled,
      COALESCE(sum(last_login_at>=?),0) AS active FROM users`, now - 30 * DAY),
    usage(db, day, day),
    usage(db, monthStart, day),
  ]);
  return c.json({ counts, today, month });
});
admin.get("/audit", async c => {
  const { limit, offset } = page(c);
  return c.json(await c.env.db.all(`SELECT a.id,u.username,a.event,a.target,a.created_at FROM audit a
    LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.created_at DESC,a.id DESC LIMIT ? OFFSET ?`, limit, offset));
});
admin.get("/login-attempts", async c => {
  const { limit, offset } = page(c);
  return c.json(await c.env.db.all(`SELECT id,username,ip,success,created_at FROM login_attempts
    ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`, limit, offset));
});
