import { browser, hostPermission, parseOrigin } from "./platform.js";
import { read, write } from "./state.js";
import { LANGUAGES } from "./languages.js";
import { applySitePreferencePatch, normalizeSitePreferencePatch } from "./core.js";
import { normalizeRule, normalizeRules, parseRuleImport, serializeRules } from "./v10.js";

const base64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const endpoint = "/api/extension/v1";
const sign = async value => base64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
const denied = error => ["device_unauthorized", "extensions_disabled"].includes(error.message);
let mutations = Promise.resolve();

export function serialize(run) {
  const result = mutations.then(run);
  mutations = result.catch(() => {});
  return result;
}

export async function config() {
  await mutations;
  return read();
}

export async function request(current, path, { body, signal, auth = true } = {}) {
  if (!current.origin) throw new Error("not_configured");
  const origin = parseOrigin(current.origin);
  if (!await browser.permissions.contains({ origins: [hostPermission(origin)] })) throw new Error("host_permission");
  if (signal?.aborted) throw new Error("cancelled");
  if (auth && (!current.token || current.expiresAt <= Date.now())) throw new Error("device_unauthorized");
  const headers = new Headers();
  if (auth) headers.set("Authorization", `Bearer ${current.token}`);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  try {
    const response = await fetch(origin + endpoint + path, {
      method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body),
      signal, credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
    });
    if (!response.ok) {
      const error = await response.json().catch(() => undefined);
      if (!auth && path === "/status" && response.status === 404) throw new Error("backend_required");
      const failure = new Error(error?.error?.code ?? "network_error");
      failure.httpStatus = response.status;
      throw failure;
    }
    return response;
  } catch (error) {
    if (signal?.aborted) throw new Error("cancelled");
    if (error instanceof TypeError) throw new Error(navigator.onLine === false ? "offline" : "network_error");
    throw error;
  }
}

export async function status(current) {
  let response;
  try {
    response = await request(current, "/status", { auth: false, signal: AbortSignal.timeout(8000) });
  } catch (error) {
    if (error.message === "backend_required") throw await diagnoseServer(current.origin);
    if (error.message === "cancelled") throw new Error(navigator.onLine === false ? "offline" : "network_error");
    throw error;
  }
  const site = await response.json().catch(() => null);
  if (!site) throw await diagnoseServer(current.origin);
  if (site.origin !== current.origin || site.version !== 1) throw new Error("wrong_instance");
  if (!site.enabled) throw new Error("extensions_disabled");
  return site;
}

async function diagnoseServer(origin) {
  const signal = AbortSignal.timeout(4000);
  async function get(path) {
    try {
      const response = await fetch(origin + path, { credentials: "omit", cache: "no-store", redirect: "error", signal });
      return response.ok && response.headers.get("Content-Type")?.includes("application/json") ? await response.json() : null;
    } catch { return null; }
  }
  const [edition, site] = await Promise.all([get("/transstack-local.json"), get("/api/site")]);
  if (edition?.edition === "transstack-local") return new Error("local_edition");
  if (typeof site?.name === "string" && typeof site.registration === "boolean") return new Error("pairing_server_update");
  return new Error("backend_required");
}

export async function models(current, signal) {
  const response = await request(current, "/models", { signal: signal ?? AbortSignal.timeout(8000) });
  return response.json();
}

function publicSettings(current, directory, error) {
  return {
    origin: current.origin ?? "", paired: Boolean(directory),
    pair: current.pair && current.pair.expiresAt > Date.now() ? { id: current.pair.id, expiresAt: current.pair.expiresAt } : null,
    account: directory?.account, deviceId: directory ? current.deviceId : undefined,
    deviceExpiresAt: directory ? current.expiresAt : undefined,
    models: directory?.models ?? [], model: current.model ?? "", language: current.language ?? "",
    target: directory?.target, targetModel: directory?.modelId, maxInput: directory?.maxInput,
    error, glossary: Boolean(current.glossary),
    capabilities: directory?.capabilities ?? {}, sitePreferences: current.sites ?? {},
    rules: Array.isArray(current.rules) ? current.rules : [],
  };
}

export async function snapshot() {
  const current = await config();
  if (!current.token) return publicSettings(current);
  try { return publicSettings(current, await models(current)); }
  catch (error) {
    const cleared = await forgetIfDenied(current, error);
    return publicSettings(cleared ? { origin: current.origin } : current, undefined, error.message);
  }
}

export async function forgetIfDenied(current, error) {
  if (!denied(error) || !current.token) return false;
  return serialize(async () => {
    const actual = await read();
    if (actual.token !== current.token || actual.origin !== current.origin) return false;
    await write({ origin: actual.origin });
    return true;
  });
}

export async function configure(origin) {
  const previous = await read();
  const current = { origin: parseOrigin(origin) };
  if (previous.origin === current.origin) {
    await status(current);
    return;
  }
  await status(current);
  if (previous.token) await request(previous, "/disconnect", { body: {}, signal: AbortSignal.timeout(4000) }).catch(() => {});
  await write(current);
  if (previous.origin && hostPermission(previous.origin) !== hostPermission(current.origin)) {
    await browser.permissions.remove({ origins: [hostPermission(previous.origin)] });
  }
}

export async function startPair() {
  const current = await read();
  await status(current);
  if (current.token) throw new Error("already_paired");
  const verifier = base64(crypto.getRandomValues(new Uint8Array(32)));
  const response = await request(current, "/pairings", {
    body: { challenge: await sign(verifier) }, auth: false, signal: AbortSignal.timeout(8000),
  });
  const result = await response.json();
  if (typeof result.id !== "string" || !/^[a-f0-9-]{36}$/i.test(result.id)) throw new Error("wrong_instance");
  await write({ origin: current.origin, pair: { id: result.id, verifier, expiresAt: result.expiresAt } });
  await browser.tabs.create({ url: `${current.origin}/extensions#pair=${result.id}` });
}

export async function finishPair() {
  const current = await read();
  if (!current.pair || current.pair.expiresAt <= Date.now()) throw new Error("pairing_unavailable");
  const response = await request(current, `/pairings/${current.pair.id}/redeem`, {
    body: { verifier: current.pair.verifier }, auth: false, signal: AbortSignal.timeout(8000),
  });
  const result = await response.json();
  if (typeof result.token !== "string" || !/^[\w-]{43}$/.test(result.token)) throw new Error("wrong_instance");
  await write({ origin: current.origin, token: result.token, expiresAt: result.expiresAt, deviceId: result.deviceId });
}

export async function disconnect() {
  const current = await read();
  let remoteRevoked = true;
  if (current.token) {
    await request(current, "/disconnect", { body: {}, signal: AbortSignal.timeout(5000) })
      .catch(error => { remoteRevoked = error.message === "device_unauthorized"; });
  }
  await write({ origin: current.origin });
  return remoteRevoked;
}

export async function saveChoices(model, language, glossary) {
  const current = await read();
  const directory = await models(current);
  if (model && !directory.models.some(item => item.id === model)) throw new Error("model_unavailable");
  if (language !== "" && !LANGUAGES.some(item => item.code === language)) throw new Error("invalid_language");
  await write({ ...current, model, language, ...(typeof glossary === "boolean" ? { glossary } : {}) });
}

export async function saveGlossary(enabled) {
  await serialize(async () => {
    const current = await read();
    await write({ ...current, glossary: Boolean(enabled) });
  });
}

function siteKey(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("restricted_page"); }
  if (!["https:", "http:"].includes(url.protocol) || url.origin === "null") throw new Error("restricted_page");
  return url.origin;
}

function normalizeSitePreference(value = {}) {
  if (Object.hasOwn(value, "targetLanguage") && value.targetLanguage !== "" && value.targetLanguage !== null &&
      value.targetLanguage !== undefined) {
    if (typeof value.targetLanguage !== "string") throw new Error("invalid_language");
    if (!LANGUAGES.some(item => item.code === value.targetLanguage)) throw new Error("invalid_language");
  }
  if (Object.hasOwn(value, "sourceLanguage") && value.sourceLanguage !== "" && value.sourceLanguage !== "auto" &&
      value.sourceLanguage !== null && value.sourceLanguage !== undefined) {
    if (typeof value.sourceLanguage !== "string" ||
        !LANGUAGES.some(item => item.code === value.sourceLanguage)) throw new Error("invalid_language");
  }
  return normalizeSitePreferencePatch(value);
}

export async function sitePreference(origin) {
  const current = await config();
  return current.sites?.[siteKey(origin)] ?? {};
}

export async function saveSitePreference(origin, value) {
  return serialize(async () => {
    const key = siteKey(origin);
    const current = await read();
    const preference = applySitePreferencePatch(current.sites?.[key] ?? {}, normalizeSitePreference(value));
    const sites = { ...(current.sites ?? {}), [key]: preference };
    await write({ ...current, sites });
    return preference;
  });
}

export async function clearSitePreferences(origin) {
  return serialize(async () => {
    const current = await read();
    if (!current.sites) return;
    if (origin) {
      const sites = { ...current.sites };
      delete sites[siteKey(origin)];
      await write({ ...current, sites });
    } else await write({ ...current, sites: {} });
  });
}

const languageCodes = LANGUAGES.map(item => item.code);

export async function rulesSnapshot() {
  const current = await config();
  return Array.isArray(current.rules) ? current.rules : [];
}

export async function saveRule(input) {
  return serialize(async () => {
    const current = await read();
    const rules = Array.isArray(current.rules) ? current.rules : [];
    const existing = rules.find(rule => rule.id === input?.id);
    const rule = normalizeRule(input, {
      languages: languageCodes, existing, idFactory: () => crypto.randomUUID(),
    });
    const next = existing ? rules.map(item => item.id === rule.id ? rule : item) : [...rules, rule];
    if (next.length > 50) throw new Error("too_many_rules");
    await write({ ...current, rules: next });
    return rule;
  });
}

export async function deleteRule(id) {
  return serialize(async () => {
    const current = await read();
    const rules = Array.isArray(current.rules) ? current.rules : [];
    await write({ ...current, rules: rules.filter(rule => rule.id !== id) });
    return true;
  });
}

export async function replaceRules(input) {
  return serialize(async () => {
    const current = await read();
    const rules = normalizeRules(input, { languages: languageCodes, idFactory: () => crypto.randomUUID() });
    await write({ ...current, rules });
    return rules;
  });
}

export async function importRules(payload) {
  return serialize(async () => {
    const current = await read();
    const rules = parseRuleImport(payload, { languages: languageCodes, idFactory: () => crypto.randomUUID() });
    await write({ ...current, rules });
    return rules;
  });
}

export async function exportRules() {
  return serialize(async () => {
    const current = await read();
    return serializeRules(Array.isArray(current.rules) ? current.rules : []);
  });
}
