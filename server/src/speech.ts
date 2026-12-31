import { Hono } from "hono";
import { z } from "zod";
import {
  speechMaxBytes, speechMime, speechPresets, type SpeechAdminProfile, type SpeechDestination,
  type SpeechModelDiscovery, type SpeechProfile, type SpeechProvider,
} from "../../shared/speech.ts";
import { isSpeechRecognitionModel } from "../../shared/audioModels.ts";
import { authenticate, limit } from "./auth.ts";
import { discoverAudioModels } from "./audio-model-discovery.ts";
import { audit, Fault, id, json, source, text, withTimeout, type App, type Ctx } from "./common.ts";
import { first } from "./db/index.ts";
import { decryptSecret, encryptSecret } from "./security.ts";
import {
  compatibleEndpoint, speechNetworkUrl, speechProviderCapabilities, speechProviderEndpoint, transcribeSpeech,
} from "./speech-adapters.ts";
import { inspectSpeech, readSpeechBytes } from "./speech-audio.ts";

type Options = {
  models?: string[];
  languageHints: boolean; cantoneseHint: boolean; disableVendorLogging: boolean; wavOnly?: boolean;
  appId?: string; resourceId?: string;
};
type Row = {
  id: string; revision: string; name: string; provider: SpeechProvider; endpoint: string; model: string;
  destination: SpeechDestination; processor: string; options: string; secret: string | null;
  secret_secondary: string | null; tested_at: number | null; selectable: number; activation?: string;
};
const credential = z.string().trim().max(2048).regex(/^[!-~]*$/);
const profileInput = z.strictObject({
  revision: id.optional(), name: text(80), provider: z.enum([
    "compatible", "openai", "mistral", "elevenlabs", "tencent", "doubao", "deepgram", "alibaba", "baidu", "azure",
    "iflytek", "google", "amazon", "assemblyai", "speechmatics", "soniox", "revai",
  ]),
  endpoint: z.string().trim().max(500).default(""), model: z.string().trim().max(160).default(""),
  models: z.array(text(160)).max(500).optional(),
  destination: z.enum(["self_hosted", "gateway", "cloud"]).default("self_hosted"), processor: z.string().trim().max(120).default(""),
  languageHints: z.boolean().default(false), cantoneseHint: z.boolean().default(false),
  wavOnly: z.boolean().optional(),
  appId: z.string().trim().max(128).optional(),
  resourceId: z.string().trim().max(128).optional(),
  disableVendorLogging: z.boolean().default(false), key: credential.optional(), secondaryKey: credential.optional(),
  selectable: z.boolean().optional(),
});
const renameInput = z.strictObject({ name: text(80), revision: id.optional() });
const cloneInput = z.strictObject({ name: text(80).optional(), copyKey: z.boolean().optional() });
const discoveryInput = z.strictObject({
  id: id.optional(), provider: z.enum([
    "compatible", "openai", "mistral", "elevenlabs", "tencent", "doubao", "deepgram", "alibaba", "baidu", "azure",
    "iflytek", "google", "amazon", "assemblyai", "speechmatics", "soniox", "revai",
  ]),
  endpoint: z.string().trim().max(500).default(""), key: credential.optional(),
});

export const speech = new Hono<App>();
export const adminSpeech = new Hono<App>();

function publicProfile(row: Row): SpeechProfile {
  const { languageHints, cantoneseHint, wavOnly, models } = JSON.parse(row.options) as Options;
  const capabilities = speechProviderCapabilities(row.provider);
  const useWav = row.provider === "compatible" && (wavOnly ?? row.destination === "gateway");
  return {
    id: row.id, revision: row.activation ? row.activation + "." + row.revision : row.revision,
    name: row.name, provider: row.provider, model: row.model, origin: new URL(row.endpoint).origin,
    models: [...new Set([row.model, ...(models ?? [])])],
    destination: row.destination, processor: row.processor, languageHints, cantoneseHint,
    ...capabilities, formats: useWav ? ["audio/wav"] : capabilities.formats,
  };
}

function adminProfile(row: Row): SpeechAdminProfile {
  const options = JSON.parse(row.options) as Options;
  return {
    ...publicProfile(row), endpoint: row.endpoint, hasKey: !!row.secret, hasSecondaryKey: !!row.secret_secondary,
    disableVendorLogging: options.disableVendorLogging, testedAt: row.tested_at,
    ...(options.appId ? { appId: options.appId } : {}),
    ...(options.resourceId ? { resourceId: options.resourceId } : {}),
    selectable: !!row.selectable,
  };
}

function activeRow(c: Ctx) {
  return first<Row>(c.env.db, "SELECT s.*, a.activation FROM speech_settings a JOIN speech_services s ON a.active_id=s.id WHERE a.id=1");
}
function savedRow(c: Ctx, serviceId: string) {
  if (!id.safeParse(serviceId).success) throw new Fault(400, "invalid_input");
  return first<Row>(c.env.db, "SELECT * FROM speech_services WHERE id=?", serviceId);
}

function requireCredentials(row: Row) {
  const options = JSON.parse(row.options) as Options;
  if ((row.provider !== "compatible" && !row.secret) ||
      ((row.provider === "tencent" || row.provider === "iflytek" || row.provider === "amazon") && !row.secret_secondary) ||
      (row.provider === "iflytek" && !options.appId)) {
    throw new Fault(503, "speech_key_missing");
  }
}

function validateSpeechUpstream(c: Ctx, url: URL) {
  (c.env.validateSpeechUpstream ?? c.env.validateUpstream)(url);
}

async function saveProfile(c: Ctx, serviceId?: string) {
  const input = await json(c, profileInput, 512 * 1024);
  const previous = serviceId ? await savedRow(c, serviceId) : undefined;
  if (serviceId && !previous) throw new Fault(404, "speech_missing");
  if (previous && input.revision !== previous.revision) throw new Fault(409, "speech_changed");
  const profileId = serviceId ?? crypto.randomUUID();
  const revision = crypto.randomUUID();
  const compatible = input.provider === "compatible";
  const preset = speechPresets[input.provider];
  const endpoint = compatible ? compatibleEndpoint(input.endpoint) : speechProviderEndpoint(input.provider, input.endpoint);
  validateSpeechUpstream(c, speechNetworkUrl(endpoint));
  if (compatible && !input.model) throw new Fault(400, "speech_model_missing");
  const model = compatible ? input.model : preset.model;
  const destination = compatible ? input.destination : "cloud";
  const processor = compatible ? input.processor : preset.name;
  const languageHints = compatible ? input.languageHints : true;
  const selectable = input.selectable ?? previous?.selectable ?? false;
  const previousOptions = previous ? JSON.parse(previous.options) as Options : undefined;
  const models = input.models ?? (previous?.provider === input.provider && previous.endpoint === endpoint.href
    ? previousOptions?.models : undefined) ?? [];
  if (new Set([model, ...models]).size > 500) throw new Fault(400, "invalid_input");
  const appId = input.provider === "iflytek" ? input.appId || previousOptions?.appId : undefined;
  if (input.provider === "iflytek" && !appId) throw new Fault(400, "invalid_input");
  const resourceId = input.provider === "doubao"
    ? input.resourceId || previousOptions?.resourceId || "volc.seedasr.sauc.duration" : undefined;
  if (resourceId && !/^volc\.(?:seedasr|bigasr)\.sauc\.(?:duration|concurrent)$/.test(resourceId)) {
    throw new Fault(400, "invalid_input");
  }
  const options: Options = {
    languageHints,
    cantoneseHint: input.provider === "tencent" || input.provider === "elevenlabs" || input.provider === "doubao" ||
      input.provider === "google" || input.provider === "amazon" ||
      input.provider === "assemblyai" || input.provider === "speechmatics" || input.provider === "soniox" || input.provider === "revai" ||
      (compatible && languageHints && input.cantoneseHint),
    disableVendorLogging: input.provider === "elevenlabs" && input.disableVendorLogging,
    wavOnly: compatible && (input.wavOnly ?? destination === "gateway"),
    ...(compatible ? { models: [...new Set(models)].filter(value => value !== model) } : {}),
    ...(appId ? { appId } : {}),
    ...(resourceId ? { resourceId } : {}),
  };

  const sameCredentialsScope = previous?.provider === input.provider && previous.endpoint === endpoint.href;
  if (previous?.secret && !sameCredentialsScope && input.key === undefined) {
    throw new Fault(400, "provider_missing_or_key_required");
  }
  if (input.provider === "tencent" && input.key && !/^[A-Za-z0-9]+$/.test(input.key)) throw new Fault(400, "invalid_key");
  const protect = (key: string, secondary = false) => encryptSecret(c.env.masterKey, "speech:" + profileId + (secondary ? ":secondary" : ""), key);
  const secret = input.key ? await protect(input.key) : input.key === "" ? null : previous?.secret ?? null;
  const requiresSecondary = input.provider === "tencent" || input.provider === "iflytek" || input.provider === "amazon";
  const secondary = !requiresSecondary ? null : input.secondaryKey ? await protect(input.secondaryKey)
    : input.secondaryKey === "" || !sameCredentialsScope ? null : previous?.secret_secondary ?? null;
  const values = [revision, input.name, input.provider, endpoint.href, model, destination, processor, JSON.stringify(options),
    secret, secondary, selectable ? 1 : 0] as const;
  if (previous) {
    const updated = await c.env.db.run(`UPDATE speech_services SET revision=?,name=?,provider=?,endpoint=?,model=?,destination=?,
      processor=?,options=?,secret=?,secret_secondary=?,selectable=?,tested_at=NULL WHERE id=? AND revision=?
      AND NOT EXISTS (SELECT 1 FROM speech_settings WHERE active_id=?)`, ...values, profileId, previous.revision, profileId);
    if (!updated) throw new Fault(409, "speech_disable_to_edit");
  } else {
    await c.env.db.run(`INSERT INTO speech_services
      (id,revision,name,provider,endpoint,model,destination,processor,options,secret,secret_secondary,selectable) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    profileId, ...values);
  }
  return c.json(adminProfile((await savedRow(c, profileId))!), previous ? 200 : 201);
}

async function reserveSpeech(c: Ctx) {
  const now = Date.now();
  const requestId = crypto.randomUUID();
  const userId = c.get("user").id;
  const { db } = c.env;
  const [, inserted] = await db.batch([
    ["DELETE FROM speech_attempts WHERE started_at<? AND lease_until<?", now - 120_000, now],
    [`INSERT INTO speech_attempts (id,user_id,started_at,lease_until)
      SELECT ?,?,?,? WHERE (SELECT count(*) FROM speech_attempts WHERE user_id=? AND started_at>?) < 8
      AND NOT EXISTS (SELECT 1 FROM speech_attempts WHERE user_id=? AND lease_until>?)
      AND (SELECT count(*) FROM speech_attempts WHERE lease_until>?) < 4
      AND (SELECT count(*) FROM speech_attempts WHERE started_at>?) < 120`,
    requestId, userId, now, now + 80_000, userId, now - 60_000, userId, now, now, now - 60_000],
  ]);
  if (!inserted) throw new Fault(429, "rate_limited");
  return requestId;
}

async function runSpeech(c: Ctx, row: Row, verify: () => Promise<void>) {
  const profile = publicProfile(row);
  requireCredentials(row);
  const mime = speechMime(c.req.header("Content-Type") ?? "");
  if (!mime || !profile.formats.includes(mime)) throw new Fault(400, "speech_format");
  if (Number(c.req.header("Content-Length")) > speechMaxBytes) throw new Fault(413, "speech_too_large");
  const language = source.safeParse(c.req.header("X-Speech-Language") ?? "auto");
  if (!language.success) throw new Fault(400, "invalid_input");
  const requestId = await reserveSpeech(c);
  const budget = withTimeout(c.req.raw.signal, 65_000);
  try {
    const upload = withTimeout(budget.signal, 12_000);
    const bytes = await readSpeechBytes(c.req.raw.body, speechMaxBytes, upload.signal, new Fault(413, "speech_too_large"))
      .catch(error => { if (upload.signal.aborted && !budget.signal.aborted) throw new Fault(503, "speech_upload_timeout"); throw error; })
      .finally(upload.done);
    const audio = await inspectSpeech(bytes, mime, budget.signal);
    const options = JSON.parse(row.options) as Options;
    const unprotect = (secret: string | null, secondary = false) => secret
      ? decryptSecret(c.env.masterKey, "speech:" + row.id + (secondary ? ":secondary" : ""), secret) : Promise.resolve(null);
    const [key, secondary] = await Promise.all([unprotect(row.secret), unprotect(row.secret_secondary, true)])
      .catch(() => { throw new Fault(503, "speech_key_unavailable"); });
    await verify();
    const upstream = withTimeout(budget.signal, 50_000);
    try {
      const result = await transcribeSpeech(c.env, { ...row, ...options, key, secondary }, audio, language.data, upstream.signal);
      await verify();
      upstream.signal.throwIfAborted();
      return { result, audio };
    } catch (error) {
      if (upstream.signal.aborted && !c.req.raw.signal.aborted) throw new Fault(503, "speech_timeout");
      if (error instanceof Fault) throw error;
      throw new Fault(502, "speech_upstream_failed");
    } finally {
      upstream.done();
    }
  } finally {
    budget.done();
    // A failed release is bounded by the lease, including across Worker isolates.
    await c.env.db.run("UPDATE speech_attempts SET lease_until=0 WHERE id=?", requestId).catch(() => {});
  }
}

adminSpeech.get("/", async c => {
  const [services, active] = await Promise.all([
    c.env.db.all<Row>("SELECT * FROM speech_services ORDER BY name,id"), activeRow(c),
  ]);
  return c.json({ activeId: active?.id ?? null, services: services.map(adminProfile) });
});
adminSpeech.post("/discover-models", async c => {
  await limit(c, [[`speech-model-discovery:${c.get("user").id}`, 20]]);
  const input = await json(c, discoveryInput);
  if (input.provider !== "compatible") throw new Fault(400, "speech_model_discovery_unsupported");
  const previous = input.id ? await savedRow(c, input.id) : undefined;
  if (input.id && !previous) throw new Fault(404, "speech_missing");
  const endpoint = compatibleEndpoint(input.endpoint);
  validateSpeechUpstream(c, speechNetworkUrl(endpoint));
  let key = input.key || null;
  if (!key && previous?.secret && previous.provider === input.provider && previous.endpoint === endpoint.href) {
    try { key = await decryptSecret(c.env.masterKey, "speech:" + previous.id, previous.secret); }
    catch { throw new Fault(503, "speech_key_unavailable"); }
  }
  const modelsUrl = new URL(endpoint.href);
  modelsUrl.pathname = modelsUrl.pathname.replace(/\/audio\/transcriptions$/, "") + "/models";
  modelsUrl.search = "";
  modelsUrl.hash = "";
  validateSpeechUpstream(c, modelsUrl);
  const timeout = withTimeout(c.req.raw.signal, 12_000);
  let models: string[];
  try {
    models = await discoverAudioModels(
      c.env,
      modelsUrl,
      key ? { Authorization: `Bearer ${key}` } : {},
      timeout.signal,
      status => status === 401 || status === 403 ? new Fault(502, "speech_upstream_auth")
        : status === 429 ? new Fault(429, "speech_upstream_limit")
          : new Fault(502, "speech_upstream_failed"),
    );
  } catch (error) {
    if (error instanceof Fault) throw error;
    if (timeout.signal.aborted && !c.req.raw.signal.aborted) throw new Fault(503, "speech_timeout");
    throw new Fault(502, "speech_upstream_failed");
  } finally {
    timeout.done();
  }
  const asrModels = models.filter(isSpeechRecognitionModel);
  const discovery: SpeechModelDiscovery = {
    models, asrModels, otherModels: models.filter(model => !asrModels.includes(model)),
  };
  return c.json(discovery);
});
adminSpeech.post("/", c => saveProfile(c));
adminSpeech.patch("/:id/name", async c => {
  const input = await json(c, renameInput);
  const row = await savedRow(c, c.req.param("id"));
  if (!row) throw new Fault(404, "speech_missing");
  if (input.revision && input.revision !== row.revision) throw new Fault(409, "speech_changed");
  const updated = await c.env.db.run("UPDATE speech_services SET name=? WHERE id=? AND revision=?", input.name, row.id, row.revision);
  if (!updated) throw new Fault(409, "speech_changed");
  return c.json(adminProfile((await savedRow(c, row.id))!));
});
adminSpeech.patch("/:id", c => saveProfile(c, c.req.param("id")));
adminSpeech.post("/:id/clone", async c => {
  const input = await json(c, cloneInput);
  const row = await savedRow(c, c.req.param("id"));
  if (!row) throw new Fault(404, "speech_missing");
  const profileId = crypto.randomUUID();
  const revision = crypto.randomUUID();
  const suffix = " copy";
  const fallback = row.name.slice(0, 80 - suffix.length).trimEnd() + suffix;
  const name = input.name ?? fallback;
  let secret: string | null = null;
  let secondary: string | null = null;
  if (input.copyKey) {
    try {
      if (row.secret) {
        const plain = await decryptSecret(c.env.masterKey, "speech:" + row.id, row.secret);
        secret = await encryptSecret(c.env.masterKey, "speech:" + profileId, plain);
      }
      if (row.secret_secondary) {
        const plain = await decryptSecret(c.env.masterKey, "speech:" + row.id + ":secondary", row.secret_secondary);
        secondary = await encryptSecret(c.env.masterKey, "speech:" + profileId + ":secondary", plain);
      }
    } catch {
      throw new Fault(503, "speech_key_unavailable");
    }
  }
  await c.env.db.run(`INSERT INTO speech_services
    (id,revision,name,provider,endpoint,model,destination,processor,options,secret,secret_secondary,selectable)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
  profileId, revision, name, row.provider, row.endpoint, row.model, row.destination, row.processor, row.options,
  secret, secondary, 0);
  return c.json(adminProfile((await savedRow(c, profileId))!), 201);
});
adminSpeech.put("/active", async c => {
  const { serviceId, revision } = await json(c, z.strictObject({ serviceId: id.nullable(), revision: id.optional() }));
  const activation = crypto.randomUUID();
  if (serviceId === null) {
    await c.env.db.batch([
      ["UPDATE speech_settings SET active_id=NULL,activation=? WHERE id=1", activation],
      audit(c.get("user").id, "speech.disable"),
    ]);
  } else {
    const row = await savedRow(c, serviceId);
    if (!row) throw new Fault(404, "speech_missing");
    if (revision !== row.revision) throw new Fault(409, "speech_changed");
    requireCredentials(row);
    validateSpeechUpstream(c, speechNetworkUrl(new URL(row.endpoint)));
    const updated = await c.env.db.run(`UPDATE speech_settings SET active_id=?,activation=? WHERE id=1
      AND EXISTS (SELECT 1 FROM speech_services WHERE id=? AND revision=?)`, row.id, activation, row.id, row.revision);
    if (!updated) throw new Fault(409, "speech_changed");
  }
  return c.body(null, 204);
});
adminSpeech.post("/:id/test", async c => {
  const row = await savedRow(c, c.req.param("id"));
  if (!row) throw new Fault(404, "speech_missing");
  const verify = async () => {
    await authenticate(c);
    if (c.get("user").role !== "admin") throw new Fault(403, "administrator_required");
    if (c.req.header("X-Speech-Revision") !== row.revision ||
        (await savedRow(c, row.id))?.revision !== row.revision) throw new Fault(409, "speech_changed");
  };
  await verify();
  const started = Date.now();
  const { result, audio } = await runSpeech(c, row, verify);
  const testedAt = Date.now();
  await c.env.db.run("UPDATE speech_services SET tested_at=? WHERE id=? AND revision=?", testedAt, row.id, row.revision);
  return c.json({ ...result, elapsedMs: testedAt - started, mime: audio.mime, seconds: audio.seconds });
});

speech.get("/status", async c => {
  const row = await activeRow(c);
  return c.json({ service: row ? publicProfile(row) : null });
});
speech.get("/options", c => speechOptions(c));
speech.post("/transcribe", c => speechTranscription(c, () => authenticate(c)));

export async function speechOptions(c: Ctx) {
  const active = await activeRow(c);
  if (!active) return c.json({ defaultServiceId: null, services: [] });
  const rows = await c.env.db.all<Row>(
    "SELECT * FROM speech_services WHERE id=? OR selectable=1 ORDER BY name,id", active.id,
  );
  return c.json({
    defaultServiceId: active.id,
    services: [active, ...rows.filter(row => row.id !== active.id)].map(publicProfile),
  });
}

export async function speechTranscription(c: Ctx, reauthenticate: () => Promise<unknown>) {
  const active = await activeRow(c);
  if (!active) throw new Fault(404, "speech_not_configured");
  const requested = c.req.header("X-Speech-Service-Id");
  let row = active;
  if (requested !== undefined) {
    if (!id.safeParse(requested).success) throw new Fault(400, "invalid_input");
    if (requested !== active.id) {
      const selected = await savedRow(c, requested);
      if (!selected || !selected.selectable) throw new Fault(404, "speech_missing");
      row = selected;
    }
  }
  const revision = c.req.header("X-Speech-Revision");
  const verify = async () => {
    await reauthenticate();
    const currentActive = await activeRow(c);
    if (!currentActive) throw new Fault(409, "speech_changed");
    const current = row.id === currentActive.id ? currentActive : await savedRow(c, row.id);
    if (!current || (current.id !== currentActive.id && !current.selectable) ||
        publicProfile(current).revision !== revision) throw new Fault(409, "speech_changed");
  };
  if (publicProfile(row).revision !== revision) throw new Fault(409, "speech_changed");
  const requestedModel = c.req.header("X-Speech-Model-Id");
  let model = row.model;
  if (requestedModel !== undefined) {
    try { model = decodeURIComponent(requestedModel); }
    catch { throw new Fault(400, "invalid_input"); }
    if (!publicProfile(row).models?.includes(model)) throw new Fault(400, "model_unavailable");
  }
  const { result } = await runSpeech(c, { ...row, model }, verify);
  return c.json(result);
}
