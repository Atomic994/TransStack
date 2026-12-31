import { Hono } from "hono";
import { z } from "zod";
import {
  ttsMaxInputChars, ttsPresets, ttsProviders, ttsResponseFormats, type TtsCapabilities, type TtsProviderId,
  type TtsModelDiscovery, type TtsSpeechRequest,
  unsupportedTtsFields,
} from "../../shared/tts.ts";
import { isTtsModel } from "../../shared/audioModels.ts";
import { limit } from "./auth.ts";
import { discoverAudioModels } from "./audio-model-discovery.ts";
import { audit, Fault, id, json, text, withTimeout, type App, type Ctx } from "./common.ts";
import { first } from "./db/index.ts";
import { decryptSecret, encryptSecret } from "./security.ts";
import { synthesizeTtsUpstream, type TtsServiceRow } from "./tts-adapters.ts";

type TtsSettingsRow = {
  active_id: string | null;
  enabled: number;
  daily_request_limit: number;
  daily_char_limit: number;
};
type ActiveTtsRow = TtsServiceRow & TtsSettingsRow;
type RunningTts = { controller: AbortController; userId: string; deviceId: string | null };

const running = new Map<string, RunningTts>();
const runningKey = (userId: string, requestId: string) => `${userId}:${requestId}`;
const providerSchema = z.enum(ttsProviders);
const formatSchema = z.enum(ttsResponseFormats);
const credential = z.string().trim().max(2048).regex(/^[!-~]*$/);

const serviceInput = z.object({
  revision: id.optional(),
  name: text(80),
  provider: providerSchema,
  endpoint: z.string().trim().max(600).default(""),
  model: z.string().trim().max(160).default(""),
  voice: z.string().trim().max(160).default(""),
  models: z.array(z.string().trim().min(1).max(160)).max(100).default([]),
  voices: z.array(z.string().trim().min(1).max(160)).max(100).default([]),
  languages: z.array(z.string().trim().min(2).max(20)).max(60).default([]),
  capabilities: z.object({
    streaming: z.boolean(), voices: z.boolean(), voiceClone: z.boolean(), voiceDesign: z.boolean(),
    languages: z.boolean(), instructions: z.boolean(), refAudio: z.boolean(), refText: z.boolean(),
    formats: z.array(formatSchema).min(1).max(6), maxInputChars: z.number().int().min(40).max(ttsMaxInputChars),
    estimatedCostPerMillionChars: z.number().min(0).max(100_000).optional(),
    remoteReferenceAudio: z.boolean().optional(),
  }),
  enabled: z.boolean().default(true),
  key: credential.optional(),
  clearKey: z.boolean().optional(),
});
const speechInput = z.strictObject({
  requestId: id,
  model: z.string().trim().max(160).optional(),
  input: z.string().trim().min(1).max(ttsMaxInputChars),
  language: z.string().trim().max(20).optional(),
  voice: z.string().trim().max(160).optional(),
  responseFormat: formatSchema.optional(),
  speed: z.number().min(0.5).max(2).optional(),
  instructions: z.string().trim().max(1000).optional(),
  stream: z.boolean().optional(),
  refAudio: z.string().max(256_000).optional(),
  refText: z.string().trim().max(1000).optional(),
  source: z.enum(["selection", "paragraph", "article", "dictionary", "translation", "test"]).optional(),
  clientVersion: z.string().trim().max(40).optional(),
});
const discoveryInput = z.strictObject({
  id: id.optional(), provider: providerSchema, endpoint: z.string().trim().max(600).default(""),
  key: credential.optional(),
});

function parsed<T>(value: string, fallback: T): T {
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function settingsRow(c: Ctx) {
  return first<TtsSettingsRow>(c.env.db, "SELECT active_id,enabled,daily_request_limit,daily_char_limit FROM tts_settings WHERE id=1");
}

function activeRow(c: Ctx) {
  return first<ActiveTtsRow>(c.env.db, `SELECT s.*,t.active_id,t.enabled,t.daily_request_limit,t.daily_char_limit
    FROM tts_settings t JOIN tts_services s ON s.id=t.active_id WHERE t.id=1 AND t.enabled=1 AND s.enabled=1`);
}

function savedRow(c: Ctx, serviceId: string) {
  if (!id.safeParse(serviceId).success) throw new Fault(400, "invalid_input");
  return first<TtsServiceRow>(c.env.db, "SELECT * FROM tts_services WHERE id=?", serviceId);
}

function publicProfile(row: TtsServiceRow) {
  const capabilities = parsed<TtsCapabilities>(row.capabilities, ttsPresets[row.provider].capabilities);
  return {
    id: row.id,
    revision: row.revision,
    name: row.name,
    provider: row.provider,
    model: row.model,
    voice: capabilities.voices ? row.voice : "",
    models: parsed<string[]>(row.models, []),
    voices: capabilities.voices ? parsed<string[]>(row.voices, []) : [],
    languages: parsed<string[]>(row.languages, []),
    capabilities,
    enabled: Boolean(row.enabled),
    testedAt: row.tested_at,
  };
}

function adminProfile(row: TtsServiceRow) {
  return { ...publicProfile(row), endpoint: row.endpoint, hasKey: Boolean(row.secret) };
}

function normalizeEndpoint(c: Ctx, provider: TtsProviderId, value: string) {
  const preset = ttsPresets[provider];
  let url: URL;
  try { url = new URL(value.trim() || preset.endpoint); } catch { throw new Fault(400, "invalid_upstream"); }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash || url.search) {
    throw new Fault(400, "invalid_upstream");
  }
  if (provider === "compatible" || provider === "openai") {
    const path = url.pathname.replace(/\/+$/, "");
    url.pathname = path.endsWith("/audio/speech") ? path : path.endsWith("/v1") ? `${path}/audio/speech` : `${path || ""}/v1/audio/speech`;
  } else {
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  }
  (c.env.validateSpeechUpstream ?? c.env.validateUpstream)(url);
  return url.href.replace(/\/$/, "");
}

function sameCredentialScope(previous: TtsServiceRow | undefined, provider: TtsProviderId, endpoint: string) {
  return previous?.provider === provider && previous.endpoint === endpoint;
}

async function saveService(c: Ctx, serviceId?: string) {
  const input = await json(c, serviceInput);
  const previous = serviceId ? await savedRow(c, serviceId) : undefined;
  if (serviceId && !previous) throw new Fault(404, "tts_not_configured");
  if (previous && input.revision !== previous.revision) throw new Fault(409, "tts_provider_disabled");
  if (input.key && input.clearKey) throw new Fault(400, "invalid_key_change");
  const preset = ttsPresets[input.provider];
  const endpoint = normalizeEndpoint(c, input.provider, input.endpoint);
  const models = input.models.length ? [...new Set(input.models)] : preset.models;
  const voices = input.capabilities.voices
    ? input.voices.length ? [...new Set(input.voices)] : [...preset.voices]
    : [];
  const model = input.model || models[0] || "";
  if (model && !models.includes(model)) models.unshift(model);
  if (input.provider === "compatible" && !model) throw new Fault(400, "tts_model_not_found");
  const voice = input.capabilities.voices ? input.voice || voices[0] || "" : "";
  if (!model) throw new Fault(400, "tts_model_not_found");
  if (voice && voices.length && !voices.includes(voice)) voices.unshift(voice);
  const serviceIdValue = serviceId ?? crypto.randomUUID();
  const revision = crypto.randomUUID();
  const sameScope = sameCredentialScope(previous, input.provider, endpoint);
  if (previous?.secret && !sameScope && input.key === undefined && !input.clearKey) {
    throw new Fault(400, "provider_missing_or_key_required");
  }
  const secret = input.clearKey ? null : input.key
    ? await encryptSecret(c.env.masterKey, "tts:" + serviceIdValue, input.key)
    : previous?.secret ?? null;
  const values = [
    revision, input.name, input.provider, endpoint, model, voice, JSON.stringify(models), JSON.stringify(voices),
    JSON.stringify(input.languages), JSON.stringify(input.capabilities), secret, input.enabled ? 1 : 0,
  ] as const;
  if (previous) {
    const updated = await c.env.db.run(`UPDATE tts_services SET revision=?,name=?,provider=?,endpoint=?,model=?,voice=?,
      models=?,voices=?,languages=?,capabilities=?,secret=?,enabled=?,tested_at=NULL WHERE id=? AND revision=?
      AND NOT EXISTS (SELECT 1 FROM tts_settings WHERE active_id=?)`, ...values, serviceIdValue, previous.revision, serviceIdValue);
    if (!updated) throw new Fault(409, "tts_provider_disabled");
  } else {
    await c.env.db.run(`INSERT INTO tts_services
      (id,revision,name,provider,endpoint,model,voice,models,voices,languages,capabilities,secret,enabled)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, serviceIdValue, ...values);
  }
  return c.json(adminProfile((await savedRow(c, serviceIdValue))!), previous ? 200 : 201);
}

function dayStart() {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function estimateCost(capabilities: TtsCapabilities, characters: number) {
  return typeof capabilities.estimatedCostPerMillionChars === "number"
    ? characters / 1_000_000 * capabilities.estimatedCostPerMillionChars : null;
}

async function reserveUsage(c: Ctx, row: ActiveTtsRow, input: TtsSpeechRequest, deviceId: string | null) {
  const now = Date.now();
  const userId = c.get("user").id;
  const capabilities = parsed<TtsCapabilities>(row.capabilities, ttsPresets[row.provider].capabilities);
  const format = input.responseFormat ?? capabilities.formats[0] ?? "wav";
  const inserted = await c.env.db.run(`INSERT INTO tts_usage
    (request_id,user_id,device_id,provider,model,characters,response_format,status,estimated_cost,estimated,created_at,updated_at)
    SELECT ?,?,?,?,?,?,?,'running',?,1,?,?
    WHERE (SELECT COALESCE(SUM(characters),0) FROM tts_usage WHERE user_id=? AND created_at>=? AND status IN ('running','success'))
      + ? <= ?
      AND (SELECT count(*) FROM tts_usage WHERE user_id=? AND created_at>=? AND status IN ('running','success'))
      < ?
      AND (SELECT count(*) FROM tts_usage WHERE user_id=? AND status='running') < 2`,
  input.requestId, userId, deviceId, row.provider, input.model || row.model, [...input.input].length, format,
  estimateCost(capabilities, [...input.input].length),
  now, now, userId, dayStart(), [...input.input].length, row.daily_char_limit,
  userId, dayStart(), row.daily_request_limit, userId);
  if (!inserted) throw new Fault(429, "tts_quota_exceeded");
}

async function updateUsage(c: Ctx, requestId: string, status: string, durationMs: number | null = null) {
  await c.env.db.run("UPDATE tts_usage SET status=?,duration_ms=?,updated_at=? WHERE request_id=?",
    status, durationMs, Date.now(), requestId);
}

function validateSpeech(row: ActiveTtsRow, input: TtsSpeechRequest) {
  const capabilities = parsed<TtsCapabilities>(row.capabilities, ttsPresets[row.provider].capabilities);
  const unsupported = unsupportedTtsFields(input, capabilities);
  if (unsupported.length) throw new Fault(400, `tts_unsupported:${unsupported.join(",")}`);
  const models = parsed<string[]>(row.models, [row.model]);
  const voices = capabilities.voices ? parsed<string[]>(row.voices, row.voice ? [row.voice] : []) : [];
  const model = input.model || row.model;
  const voice = capabilities.voices ? input.voice || row.voice || voices[0] || "" : "";
  const responseFormat = input.responseFormat ?? capabilities.formats[0] ?? "wav";
  if (!model || models.length && !models.includes(model)) throw new Fault(404, "tts_model_not_found");
  if (voices.length && voice && !voices.includes(voice)) throw new Fault(404, "tts_voice_not_found");
  if (["elevenlabs", "cartesia"].includes(row.provider) && !voice) throw new Fault(404, "tts_voice_not_found");
  if (!capabilities.formats.includes(responseFormat)) throw new Fault(400, "tts_unsupported:response_format");
  if ([...input.input].length > Math.min(ttsMaxInputChars, capabilities.maxInputChars)) throw new Fault(400, "input_too_large");
  return { ...input, model, voice, responseFormat };
}

export async function synthesizeTts(c: Ctx, raw: unknown, deviceId: string | null = null, serviceId?: string) {
  const row = serviceId ? await first<ActiveTtsRow>(c.env.db,
    `SELECT s.*,t.active_id,t.daily_request_limit,t.daily_char_limit
     FROM tts_settings t JOIN tts_services active ON active.id=t.active_id AND active.enabled=1
     JOIN tts_services s ON s.id=? AND s.enabled=1 WHERE t.id=1 AND t.enabled=1`, serviceId)
    : await activeRow(c);
  if (!row) throw new Fault(404, "tts_not_configured");
  const input = validateSpeech(row, speechInput.parse(raw));
  await reserveUsage(c, row, input, deviceId);
  const controller = new AbortController();
  const operationKey = runningKey(c.get("user").id, input.requestId);
  running.set(operationKey, { controller, userId: c.get("user").id, deviceId });
  const onAbort = () => controller.abort(c.req.raw.signal.reason);
  if (c.req.raw.signal.aborted) onAbort();
  else c.req.raw.signal.addEventListener("abort", onAbort, { once: true });
  const timeout = withTimeout(controller.signal, 60_000);
  try {
    let key: string | null = null;
    if (row.secret) {
      try { key = await decryptSecret(c.env.masterKey, "tts:" + row.id, row.secret); }
      catch { throw new Fault(503, "tts_not_configured"); }
    }
    const audio = await synthesizeTtsUpstream(c.env, row, key, input, timeout.signal);
    await updateUsage(c, input.requestId, "success", audio.durationMs);
    const capabilities = parsed<TtsCapabilities>(row.capabilities, ttsPresets[row.provider].capabilities);
    const characters = [...input.input].length;
    const estimatedCost = estimateCost(capabilities, characters);
    return {
      requestId: input.requestId,
      bytes: audio.bytes,
      mimeType: audio.mimeType,
      format: audio.format,
      durationMs: audio.durationMs,
      sampleRate: audio.sampleRate,
      voice: input.voice || "",
      model: input.model || row.model,
      provider: row.provider,
      usage: { characters, estimatedCost, estimated: true },
      cacheHit: false,
      warnings: [],
    };
  } catch (error) {
    const cancelled = controller.signal.aborted && !timeout.signal.aborted ||
      running.get(operationKey)?.controller.signal.aborted;
    await updateUsage(c, input.requestId, cancelled ? "cancelled" : "failed").catch(() => {});
    if (cancelled) throw new Fault(409, "tts_cancelled");
    if (timeout.signal.aborted && !controller.signal.aborted) throw new Fault(503, "tts_upstream_timeout");
    throw error;
  } finally {
    timeout.done();
    c.req.raw.signal.removeEventListener("abort", onAbort);
    if (running.get(operationKey)?.controller === controller) running.delete(operationKey);
  }
}

export function cancelTts(c: Ctx, requestId: string, deviceId: string | null = null) {
  const userId = c.get("user").id;
  const active = running.get(runningKey(userId, requestId));
  if (active && active.userId === userId && active.deviceId === deviceId) {
    active.controller.abort(new DOMException("Cancelled", "AbortError"));
  }
  return c.env.db.run(`UPDATE tts_usage SET status='cancelled',updated_at=?
    WHERE request_id=? AND user_id=? AND (? IS NULL OR device_id=?) AND status='running'`,
  Date.now(), requestId, userId, deviceId, deviceId).then(changes => changes > 0 || Boolean(active));
}

function audioResponse(c: Ctx, result: Awaited<ReturnType<typeof synthesizeTts>>) {
  const bytes = result.bytes.buffer.slice(result.bytes.byteOffset, result.bytes.byteOffset + result.bytes.byteLength);
  return c.body(bytes, 200, {
    "Content-Type": result.mimeType,
    "Content-Length": String(result.bytes.byteLength),
    "Cache-Control": "no-store",
    "X-TTS-Request-Id": result.requestId,
    "X-TTS-Provider": result.provider,
    "X-TTS-Model": result.model,
    "X-TTS-Voice": result.voice,
    "X-TTS-Format": result.format,
    "X-TTS-Duration-Ms": result.durationMs === null ? "" : String(result.durationMs),
    "X-TTS-Sample-Rate": result.sampleRate === null ? "" : String(result.sampleRate),
    "X-TTS-Cache-Hit": "false",
    "X-TTS-Characters": String(result.usage.characters),
  });
}

function publicCatalog(row: TtsServiceRow | undefined) {
  if (!row) return { enabled: false, providers: [] };
  const profile = publicProfile(row);
  return { enabled: Boolean(row.enabled), providers: [profile] };
}

export const tts = new Hono<App>();
tts.get("/options", async c => c.json(publicCatalog(await activeRow(c))));
tts.get("/models", async c => {
  const row = await activeRow(c);
  return c.json({ models: row ? parsed<string[]>(row.models, [row.model]) : [] });
});
tts.get("/voices", async c => {
  const row = await activeRow(c);
  if (!row) return c.json({ voices: [] });
  const capabilities = parsed<TtsCapabilities>(row.capabilities, ttsPresets[row.provider].capabilities);
  return c.json({ voices: capabilities.voices ? parsed<string[]>(row.voices, row.voice ? [row.voice] : []) : [] });
});
tts.post("/speech", async c => {
  const input = await json(c, speechInput, 512 * 1024);
  return audioResponse(c, await synthesizeTts(c, input));
});
tts.post("/cancel", async c => {
  const input = await json(c, z.strictObject({ requestId: id }), 1024);
  await cancelTts(c, input.requestId);
  return c.body(null, 204);
});

export const adminTts = new Hono<App>();
adminTts.get("/", async c => {
  const [settings, services] = await Promise.all([
    settingsRow(c),
    c.env.db.all<TtsServiceRow>("SELECT * FROM tts_services ORDER BY name,id"),
  ]);
  return c.json({
    settings: settings ? {
      activeId: settings.active_id,
      enabled: Boolean(settings.enabled),
      dailyRequestLimit: settings.daily_request_limit,
      dailyCharLimit: settings.daily_char_limit,
    } : null,
    services: services.map(adminProfile),
  });
});
adminTts.post("/discover-models", async c => {
  await limit(c, [[`tts-model-discovery:${c.get("user").id}`, 20]]);
  const input = await json(c, discoveryInput);
  const previous = input.id ? await savedRow(c, input.id) : undefined;
  if (input.id && !previous) throw new Fault(404, "tts_not_configured");
  if (input.provider === "cartesia") {
    const models = [...ttsPresets.cartesia.models];
    return c.json({ models, ttsModels: models, otherModels: [] } satisfies TtsModelDiscovery);
  }
  const endpoint = normalizeEndpoint(c, input.provider, input.endpoint);
  let key = input.key || null;
  if (!key && previous?.secret && sameCredentialScope(previous, input.provider, endpoint)) {
    try { key = await decryptSecret(c.env.masterKey, "tts:" + previous.id, previous.secret); }
    catch { throw new Fault(503, "tts_not_configured"); }
  }
  if (input.provider !== "compatible" && !key) throw new Fault(503, "tts_not_configured");
  const modelsUrl = new URL(endpoint);
  if (input.provider === "elevenlabs") {
    const path = modelsUrl.pathname.replace(/\/+$/, "");
    modelsUrl.pathname = path.endsWith("/v1") ? path + "/models" : path + "/v1/models";
  } else {
    modelsUrl.pathname = modelsUrl.pathname.replace(/\/audio\/speech$/, "") + "/models";
  }
  modelsUrl.search = "";
  modelsUrl.hash = "";
  (c.env.validateSpeechUpstream ?? c.env.validateUpstream)(modelsUrl);
  const authorization: Record<string, string> = input.provider === "elevenlabs" ? { "xi-api-key": key! }
    : key ? { Authorization: `Bearer ${key}` } : {};
  const timeout = withTimeout(c.req.raw.signal, 12_000);
  let models: string[];
  try {
    models = await discoverAudioModels(c.env, modelsUrl, authorization, timeout.signal, status => {
      if (status === 401 || status === 403) return new Fault(502, "tts_upstream_auth_failed");
      if (status === 404) return new Fault(502, "tts_upstream_not_found");
      if (status === 429) return new Fault(429, "tts_upstream_rate_limited");
      if (status === 408 || status === 504) return new Fault(503, "tts_upstream_timeout");
      if (status === 413) return new Fault(413, "tts_upstream_response_too_large");
      if (status >= 500) return new Fault(502, "tts_upstream_unreachable");
      return new Fault(502, "tts_unsupported");
    });
  } catch (error) {
    if (error instanceof Fault) throw error;
    if (timeout.signal.aborted && !c.req.raw.signal.aborted) throw new Fault(503, "tts_upstream_timeout");
    throw new Fault(502, "tts_upstream_unreachable");
  } finally {
    timeout.done();
  }
  const ttsModels = models.filter(isTtsModel);
  const discovery: TtsModelDiscovery = {
    models, ttsModels, otherModels: models.filter(model => !ttsModels.includes(model)),
  };
  return c.json(discovery);
});
adminTts.post("/services", c => saveService(c));
adminTts.patch("/services/:id", c => saveService(c, c.req.param("id")));
adminTts.post("/services/:id/activate", async c => {
  const serviceId = c.req.param("id");
  const row = await savedRow(c, serviceId);
  const input = await json(c, z.strictObject({ revision: id }), 1024);
  if (!row || row.revision !== input.revision) throw new Fault(409, "tts_provider_disabled");
  if (!row.enabled) throw new Fault(409, "tts_provider_disabled");
  await c.env.db.batch([
    ["UPDATE tts_settings SET active_id=?,enabled=1 WHERE id=1", serviceId],
    audit(c.get("user").id, "tts_activate", serviceId),
  ]);
  return c.body(null, 204);
});
adminTts.post("/disable", async c => {
  await c.env.db.run("UPDATE tts_settings SET enabled=0 WHERE id=1");
  return c.body(null, 204);
});
adminTts.patch("/settings", async c => {
  const input = await json(c, z.strictObject({
    enabled: z.boolean(),
    dailyRequestLimit: z.number().int().min(1).max(1_000_000),
    dailyCharLimit: z.number().int().min(100).max(1_000_000_000),
  }));
  await c.env.db.run("UPDATE tts_settings SET enabled=?,daily_request_limit=?,daily_char_limit=? WHERE id=1",
    input.enabled ? 1 : 0, input.dailyRequestLimit, input.dailyCharLimit);
  return c.body(null, 204);
});
adminTts.post("/services/:id/test", async c => {
  const row = await savedRow(c, c.req.param("id"));
  if (!row) throw new Fault(404, "tts_not_configured");
  const input = await json(c, z.strictObject({
    text: z.string().trim().min(1).max(500).default("Connection test."),
    model: z.string().trim().max(160).optional(),
    voice: z.string().trim().max(160).optional(),
    responseFormat: formatSchema.optional(),
  }), 2048);
  const capabilities = parsed<TtsCapabilities>(row.capabilities, ttsPresets[row.provider].capabilities);
  const request: TtsSpeechRequest = {
    requestId: crypto.randomUUID(),
    input: input.text,
    model: input.model || row.model,
    voice: capabilities.voices ? input.voice || row.voice : input.voice,
    responseFormat: input.responseFormat ?? capabilities.formats[0] ?? "wav",
    speed: 1,
  };
  let key: string | null = null;
  if (row.secret) {
    try { key = await decryptSecret(c.env.masterKey, "tts:" + row.id, row.secret); }
    catch { throw new Fault(503, "tts_not_configured"); }
  }
  const started = Date.now();
  const timeout = withTimeout(c.req.raw.signal, 60_000);
  try {
    const audio = await synthesizeTtsUpstream(c.env, row, key, request, timeout.signal);
    await c.env.db.run("UPDATE tts_services SET tested_at=? WHERE id=?", Date.now(), row.id);
    return c.json({
      ok: true, statusCode: 200, contentType: audio.mimeType, bytes: audio.bytes.byteLength,
      elapsedMs: Date.now() - started, durationMs: audio.durationMs, format: audio.format,
    });
  } catch (error) {
    if (error instanceof Fault) {
      return c.json({ ok: false, code: error.code, statusCode: error.status, elapsedMs: Date.now() - started });
    }
    throw error;
  } finally {
    timeout.done();
  }
});

export async function extensionTtsCapabilities(c: Ctx) {
  const row = await activeRow(c);
  const capabilities = row ? parsed<TtsCapabilities>(row.capabilities, ttsPresets[row.provider].capabilities) : null;
  return {
    tts: Boolean(row),
    ttsStreaming: Boolean(capabilities?.streaming),
    ttsVoices: Boolean(capabilities?.voices),
    ttsFormats: capabilities?.formats ?? [],
    ttsProvider: row ? publicProfile(row) : null,
  };
}

export async function extensionTtsCatalog(c: Ctx) {
  const row = await activeRow(c);
  const others = row ? await c.env.db.all<TtsServiceRow>(
    "SELECT * FROM tts_services WHERE enabled=1 AND id<>? ORDER BY name,id", row.id) : [];
  const capabilities = row ? parsed<TtsCapabilities>(row.capabilities, ttsPresets[row.provider].capabilities) : null;
  return {
    capabilities: await extensionTtsCapabilities(c),
    providers: row ? [row, ...others].map(publicProfile) : [],
    models: row ? parsed<string[]>(row.models, [row.model]) : [],
    voices: row && capabilities?.voices ? parsed<string[]>(row.voices, row.voice ? [row.voice] : []) : [],
    languages: row ? parsed<string[]>(row.languages, []) : [],
    provider: row ? publicProfile(row) : null,
  };
}

export async function extensionTtsSpeech(c: Ctx, deviceId: string) {
  const { serviceId, ...input } = await json(c, speechInput.extend({ serviceId: id.optional() }), 512 * 1024);
  return audioResponse(c, await synthesizeTts(c, input, deviceId, serviceId));
}
