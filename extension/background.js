import { browser, l, userMessage } from "./platform.js";
import {
  clearSitePreferences, config, configure, deleteRule, disconnect, exportRules, finishPair, forgetIfDenied,
  importRules, models, replaceRules, request, rulesSnapshot, saveChoices, saveRule, saveSitePreference, serialize,
  sitePreference, snapshot, startPair, status,
} from "./connection.js";
import { LANGUAGES } from "./languages.js";
import { read as readConnection, readGeneral, updateGuide, writeGeneral } from "./state.js";
import {
  MAX_BATCH_SEGMENTS, MAX_ENTRY_CHARS, MAX_ROUND_CHARS, MAX_ROUND_SEGMENTS, charCount, classifyBatchFailure,
  packFragments, prepareEntry, taskScope,
} from "./core.js";
import {
  MAX_RULE_BLOCKS, MAX_RULE_ROOTS, contentFingerprint, detectLanguage, isSensitiveUrl, matchRules, normalizeGeneral,
  platformForUrl, preserveTechnicalTokens, resolvePlatformPreferences, selectorProblem,
} from "./v10.js";
import { development } from "./build-flags.js";

const menuId = "transstack-selection";
const paragraphMenuId = "transstack-paragraph";
const viewMenuId = "transstack-view";
const articleJobs = new Map();
const articleCaches = new Map();
const selectionSessions = new Map();
const selectionSetups = new Map();
const notices = new Map();
const selectionTools = new Map();
const ruleReselects = new Map();
let ruleWizard = null;
const trustedPages = new Set(["options.html", "popup.html", "welcome.html"].map(path => browser.runtime.getURL(path)));
const isTrustedPage = url => typeof url === "string" && trustedPages.has(url.split(/[?#]/, 1)[0]);
const openGuide = () => browser.tabs.create({ url: browser.runtime.getURL("welcome.html") });
const send = (tabId, message) => browser.tabs.sendMessage(tabId, { from: "transstack", ...message }, { frameId: 0 });
const isPage = url => /^https?:\/\//i.test(url ?? "");
const pageOrigin = url => isPage(url) ? new URL(url).origin : "";
const supports = (directory, capability) => Boolean(directory?.capabilities?.[capability]);
const clientVersion = (() => {
  try { return browser.runtime.getManifest?.().version ?? "0.0.0"; } catch { return "0.0.0"; }
})();
function siteHost(value) {
  try { return new URL(value).hostname; } catch { return ""; }
}
function requestMetadata(job, extra = {}) {
  const metadata = {
    site: job.site || siteHost(job.url),
    platform: job.platform || "",
    terminologyVersion: job.terminologyVersion || "none",
    clientVersion,
    ...extra,
  };
  if (job.supportsTaskTypes === true) metadata.taskType = job.taskType || "article";
  return metadata;
}
const initialQuick = () => ({
  status: "idle", text: "", sourceLanguage: "auto", targetLanguage: "", secondTargetLanguage: "",
  modelId: "", result: "", secondResult: "", secondStatus: "idle", secondError: "",
  detectedLanguage: "", error: "", modelName: "",
});
let quick = initialQuick();
let runtimeEpoch = 0;

function quickPublic() {
  return {
    status: quick.status, text: quick.text, sourceLanguage: quick.sourceLanguage, targetLanguage: quick.targetLanguage,
    secondTargetLanguage: quick.secondTargetLanguage, secondResult: quick.secondResult,
    secondStatus: quick.secondStatus, secondError: quick.secondError, detectedLanguage: quick.detectedLanguage,
    modelId: quick.modelId, result: quick.result, error: quick.error, modelName: quick.modelName,
    requestKey: quick.id ?? "", running: quick.status === "running" || quick.secondStatus === "running",
  };
}

function resetQuick() {
  if (quick.controller) quick.controller.abort();
  quick = initialQuick();
}

function stopQuick() {
  if (quick.controller) quick.controller.abort();
  if (quick.status === "running") quick = { ...quick, status: "cancelled", error: "cancelled", controller: undefined };
  if (quick.secondStatus === "running") quick = { ...quick, secondStatus: "cancelled", secondError: "cancelled", controller: undefined };
}

function quickIdentity(current) {
  return [current?.origin ?? "", current?.deviceId ?? "", current?.expiresAt ?? ""].join("|");
}

async function syncQuickScope() {
  if (!quick.identity) return;
  const current = await config();
  if (!current.token || current.expiresAt <= Date.now() || quick.identity !== quickIdentity(current)) resetQuick();
}

async function clearMark(tabId) {
  notices.delete(tabId);
  await browser.action.setBadgeText({ tabId, text: "" }).catch(() => {});
}

async function failTab(tabId, code) {
  notices.set(tabId, code);
  await browser.action.setBadgeText({ tabId, text: "!" }).catch(() => {});
}

function stopArticle(tabId, { notify = true, clearCache = true } = {}) {
  const job = articleJobs.get(tabId);
  if (job) {
    articleJobs.delete(tabId);
    job.controller.abort();
    job.batch?.abort();
    for (const controller of job.ocrControllers ?? []) controller.abort();
    job.ocrControllers?.clear();
    if (notify) void send(tabId, { type: "close", id: job.id }).catch(() => {});
  }
  if (clearCache) articleCaches.delete(tabId);
  return job;
}

function closeSelection(tabId, { notify = true } = {}) {
  const session = selectionSessions.get(tabId);
  const setup = selectionSetups.get(tabId);
  session?.controller?.abort();
  setup?.controller?.abort();
  selectionSessions.delete(tabId);
  selectionSetups.delete(tabId);
  const id = session?.panelId ?? setup?.id;
  if (notify && id) void send(tabId, { type: "close", id }).catch(() => {});
  return session;
}

function clearTabState(tabId, { notify = false } = {}) {
  stopArticle(tabId, { notify, clearCache: true });
  closeSelection(tabId, { notify });
  selectionTools.delete(tabId);
  notices.delete(tabId);
  articleCaches.delete(tabId);
  if (ruleWizard?.tabId === tabId) ruleWizard = null;
  for (const [token, value] of ruleReselects) {
    if (value.tabId === tabId) ruleReselects.delete(token);
  }
  if (notify) void send(tabId, { type: "selectionTools", enabled: false }).catch(() => {});
}

async function invalidateRuntime() {
  runtimeEpoch++;
  resetQuick();
  const articleMessages = [...articleJobs.entries()].map(([tabId, job]) => ({ tabId, id: job.id }));
  const selectionMessages = [...selectionSessions.entries()].map(([tabId, session]) => ({ tabId, id: session.panelId }));
  const setupMessages = [...selectionSetups.entries()].map(([tabId, setup]) => ({ tabId, id: setup.id }));
  const toolTabs = [...selectionTools.keys()];
  const pickerTabs = new Set([
    ...(ruleWizard?.tabId ? [ruleWizard.tabId] : []),
    ...[...ruleReselects.values()].map(item => item.tabId),
  ]);
  for (const job of articleJobs.values()) {
    job.controller.abort();
    job.batch?.abort();
  }
  for (const session of selectionSessions.values()) session.controller?.abort();
  for (const setup of selectionSetups.values()) setup.controller.abort();
  articleJobs.clear();
  articleCaches.clear();
  selectionSessions.clear();
  selectionSetups.clear();
  selectionTools.clear();
  ruleWizard = null;
  ruleReselects.clear();
  notices.clear();
  await Promise.allSettled([
    ...articleMessages.map(({ tabId, id }) => send(tabId, { type: "close", id })),
    ...[...selectionMessages, ...setupMessages].map(({ tabId, id }) => send(tabId, { type: "close", id })),
    ...toolTabs.map(tabId => send(tabId, { type: "selectionTools", enabled: false })),
    ...[...pickerTabs].map(tabId => send(tabId, { type: "rulePickClose" })),
  ]);
}

async function inject(tabId, script = "content.js") {
  try { await browser.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: [script] }); }
  catch { throw new Error("restricted_page"); }
}

function publicRule(rule) {
  return {
    id: rule.id, name: rule.name, host: rule.host, pathPrefix: rule.pathPrefix, selector: rule.selector,
    sourceLanguage: rule.sourceLanguage, targetLanguage: rule.targetLanguage, displayMode: rule.displayMode,
    scope: rule.scope, includeDynamic: rule.includeDynamic !== false, enabled: rule.enabled !== false,
  };
}

function ruleWizardPublic() {
  if (!ruleWizard) return { hasTarget: false, picking: false, result: null };
  let host = "", path = "";
  try {
    const url = new URL(ruleWizard.url);
    host = url.hostname;
    path = url.pathname;
  } catch { /* Invalid targets are cleared before reaching the wizard. */ }
  return {
    hasTarget: true, host, path, url: ruleWizard.url, title: ruleWizard.title,
    picking: Boolean(ruleWizard.picking), result: ruleWizard.result ?? null,
  };
}

async function currentRuleTarget() {
  if (ruleWizard?.tabId) {
    try {
      const tab = await browser.tabs.get(ruleWizard.tabId);
      if (tab) {
        if (tab.url && isPage(tab.url)) {
          ruleWizard.url = tab.url;
          ruleWizard.title = tab.title ?? ruleWizard.title;
        }
        return { ...tab, url: tab.url || ruleWizard.url, title: tab.title || ruleWizard.title };
      }
    } catch { /* The target tab was closed. */ }
    ruleWizard = null;
  }
  return null;
}

async function startRulePicker(tab, { mode = "create", ruleId = "", jobId = "" } = {}) {
  if (!tab?.id || !isPage(tab.url)) throw new Error("restricted_page");
  if (isSensitiveUrl(tab.url)) throw new Error("sensitive_page");
  const token = crypto.randomUUID();
  if (mode === "create") {
    ruleWizard = {
      token, tabId: tab.id, url: tab.url, title: tab.title ?? "", picking: true, result: null,
    };
  } else {
    ruleReselects.set(token, { token, tabId: tab.id, url: tab.url, ruleId, jobId });
  }
  try {
    await inject(tab.id, "rule-picker.js");
    await send(tab.id, { type: "rulePick", token, mode, ruleId });
  } catch (error) {
    if (mode === "create" && ruleWizard?.token === token) ruleWizard = null;
    else ruleReselects.delete(token);
    throw error;
  }
  return true;
}

function validateRulePreview(preview) {
  if (!preview || typeof preview !== "object" || !preview.valid) {
    throw new Error(typeof preview?.reason === "string" ? preview.reason : "selector_not_found");
  }
  if (preview.sensitive) throw new Error("sensitive_selector");
  const count = Number(preview.count) || 0;
  const blocks = Number(preview.blockCount) || 0;
  if (count < 1) throw new Error("selector_not_found");
  if (preview.tooMany || count > MAX_RULE_ROOTS || blocks > MAX_RULE_BLOCKS) throw new Error("too_many_matches");
  return preview;
}

async function previewRuleSelector(selector) {
  const problem = selectorProblem(selector);
  if (problem) return {
    valid: false, reason: problem, count: 0, blockCount: 0, characters: 0,
    excerpt: "", sensitive: false, tooMany: false,
  };
  const tab = (await currentRuleTarget()) ?? (await activeTab());
  if (!tab) throw new Error("no_rule_target");
  await inject(tab.id, "rule-picker.js");
  return send(tab.id, { type: "rulePreview", selector: selector.trim() });
}

async function rulePicked(message, sender) {
  if (!sender.tab?.id || sender.frameId !== 0 || !isPage(sender.url)) throw new Error("unsupported");
  const token = typeof message.token === "string" ? message.token : "";
  if (!token) throw new Error("invalid_input");
  const selector = typeof message.selector === "string" ? message.selector.trim() : "";
  const problem = selectorProblem(selector);
  if (ruleWizard?.token === token) {
    if (ruleWizard.tabId !== sender.tab.id) throw new Error("unsupported");
    ruleWizard.picking = false;
    if (problem) {
      ruleWizard.result = { ok: false, error: problem, selector, preview: message.preview ?? null };
      throw new Error(problem);
    }
    try {
      const preview = validateRulePreview(message.preview);
      ruleWizard.result = { ok: true, selector, preview };
    } catch (error) {
      ruleWizard.result = { ok: false, error: error.message, selector, preview: message.preview ?? null };
      throw error;
    }
    return { accepted: true, mode: "create" };
  }
  const reselect = ruleReselects.get(token);
  if (!reselect || reselect.tabId !== sender.tab.id || reselect.url !== sender.url) throw new Error("unsupported");
  ruleReselects.delete(token);
  try {
    if (problem) throw new Error(problem);
    validateRulePreview(message.preview);
  } catch (error) {
    await send(reselect.tabId, {
      type: "rulePickerError", id: reselect.jobId, error: error.message,
    }).catch(() => {});
    throw error;
  }
  const rules = await rulesSnapshot();
  const existing = rules.find(rule => rule.id === reselect.ruleId);
  if (!existing) throw new Error("no_matching_rule");
  const updated = await saveRule({ ...existing, selector });
  await notifyRuleChange(updated);
  return { accepted: true, mode: "reselect", rule: publicRule(updated) };
}

function rulePickCancelled(message, sender) {
  const token = typeof message.token === "string" ? message.token : "";
  if (!token) return true;
  if (ruleWizard?.token === token && ruleWizard.tabId === sender.tab?.id) {
    ruleWizard.picking = false;
    ruleWizard.result = null;
    return true;
  }
  const reselect = ruleReselects.get(token);
  if (reselect && reselect.tabId === sender.tab?.id && reselect.url === sender.url) {
    ruleReselects.delete(token);
    void send(reselect.tabId, { type: "rulePickerCancelled", id: reselect.jobId }).catch(() => {});
  }
  return true;
}

async function notifyRuleChange(rule, deleted = false) {
  for (const [tabId, job] of [...articleJobs.entries()]) {
    if (job.kind !== "rules" || job.ruleId !== rule?.id) continue;
    const stillMatches = !deleted && rule.enabled !== false && !isSensitiveUrl(job.url) &&
      matchRules([rule], job.url).length > 0;
    if (!stillMatches) {
      void send(tabId, { type: "ruleChanged", id: job.id, rule: null }).catch(() => {});
      continue;
    }
    job.rule = publicRule(rule);
    const language = rule.targetLanguage;
    const sourceLanguage = rule.sourceLanguage === "auto" ? job.siteSourceLanguage || "auto" : rule.sourceLanguage;
    if (language !== job.language || sourceLanguage !== job.sourceLanguage) {
      job.cache = new Map();
      job.fragmentCache = new Map();
      articleCaches.delete(tabId);
    }
    job.language = language;
    job.sourceLanguage = sourceLanguage;
    job.mode = rule.displayMode;
    void send(tabId, {
      type: "ruleUpdated", id: job.id, rule: job.rule, language,
      sourceLanguage: job.sourceLanguage, mode: job.mode,
    }).catch(() => {});
  }
}

async function setSelectionTool(tab, enabled) {
  if (!tab?.id || !isPage(tab.url)) throw new Error("restricted_page");
  const tabId = tab.id;
  if (!enabled) {
    selectionTools.delete(tabId);
    await send(tabId, { type: "selectionTools", enabled: false }).catch(() => {});
    return false;
  }
  await clearMark(tabId);
  await inject(tabId);
  await send(tabId, { type: "selectionTools", enabled: true });
  selectionTools.set(tabId, tab.url);
  return true;
}

async function openWorkspace() {
  const current = await config();
  if (!current.origin) return browser.runtime.openOptionsPage();
  await browser.tabs.create({ url: current.origin + "/" });
}

async function openPdf() {
  const current = await config();
  if (!current.origin || !current.token || current.expiresAt <= Date.now()) {
    await browser.runtime.openOptionsPage();
    return { opened: false, code: "not_paired" };
  }
  try {
    await status(current);
    await models(current, AbortSignal.timeout(8000));
  } catch (error) {
    if (await forgetIfDenied(current, error)) await invalidateRuntime();
    return { opened: false, code: error.message };
  }
  await browser.tabs.create({ url: current.origin + "/document" });
  return { opened: true, url: current.origin + "/document" };
}

function chooseModel(directory, selected) {
  const model = directory.models.find(item => item.id === (selected || directory.modelId));
  if (!model) throw new Error(selected ? "model_unavailable" : "no_models");
  return model;
}

async function terminal(response) {
  if (!response.headers.get("Content-Type")?.includes("text/event-stream")) throw new Error("interrupted");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("interrupted");
  let raw = "", size = 0, end, meta;
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > 1_000_000) throw new Error("interrupted");
      raw += decoder.decode(part.value, { stream: true });
    }
    raw += decoder.decode();
    for (const frame of raw.split(/\r?\n\r?\n/)) {
      const event = /^event: (.+)$/m.exec(frame)?.[1];
      if (event === "meta") {
        const data = /^data: (.+)$/m.exec(frame)?.[1];
        if (data) {
          try { meta = JSON.parse(data); } catch { meta = undefined; }
        }
        continue;
      }
      if (!["done", "error", "truncated", "cancelled"].includes(event)) continue;
      const data = /^data: (.+)$/m.exec(frame)?.[1];
      if (data) end = { event, ...JSON.parse(data) };
    }
  } catch { throw new Error("interrupted"); }
  finally { void reader.cancel().catch(() => {}); reader.releaseLock(); }
  if (end?.event !== "done") {
    const error = new Error(end?.code ?? "interrupted");
    error.terminal = Boolean(end);
    throw error;
  }
  return { ...end, detectedLanguage: typeof meta?.detectedLanguage === "string" ? meta.detectedLanguage : "" };
}

function retryableTranslationError(error) {
  if (!error || error.terminal || error.message === "cancelled" || error.message === "quota_exceeded") return false;
  if (["network_error", "offline", "interrupted", "first_timeout", "total_timeout", "upstream_disconnected"].includes(error.message)) {
    return true;
  }
  if (error.name === "TimeoutError") return true;
  return error.message === "rate_limited" || error.httpStatus === 408 || error.httpStatus >= 500;
}

function retryDelay(milliseconds, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("cancelled"));
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);
    const abort = () => {
      clearTimeout(timer);
      reject(new Error("cancelled"));
    };
    signal?.addEventListener("abort", abort, { once: true });
  });
}

async function translate(latest, body, signal, path = "/translate") {
  const cancel = () => {
    void request(latest, "/cancel", { body: { requestId: body.requestId }, signal: AbortSignal.timeout(5000) }).catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    let result;
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        result = await terminal(await request(latest, path, { body, signal }));
        break;
      } catch (error) {
        lastError = error;
        if (signal.aborted || !retryableTranslationError(error) || attempt === 2) throw error;
        await retryDelay(450 * (2 ** attempt), signal);
      }
    }
    if (!result) throw lastError ?? new Error("interrupted");
    if (Array.isArray(body.segments) && Array.isArray(result.segments)) {
      const sources = new Map(body.segments.map(segment => [segment.id, segment.text]));
      result.segments = result.segments.map(segment => {
        const source = sources.get(segment?.id);
        if (typeof source !== "string" || typeof segment?.text !== "string") return segment;
        return { ...segment, text: preserveTechnicalTokens(source, segment.text) };
      });
    } else if (body.actionId !== "builtin-dictionary" && typeof body.text === "string" &&
        typeof result.text === "string") {
      result.text = preserveTechnicalTokens(body.text, result.text);
    }
    return result;
  }
  finally { signal.removeEventListener("abort", cancel); }
}

async function startQuick(message) {
  await syncQuickScope();
  if (quick.status === "running") throw new Error("quick_running");
  if (quick.secondStatus === "running") throw new Error("quick_running");
  const text = typeof message.text === "string" ? message.text : "";
  if (!text.trim()) throw new Error("empty_input");
  const current = await config();
  const epoch = runtimeEpoch;
  const directory = await models(current);
  if (epoch !== runtimeEpoch) throw new Error("cancelled");
  const model = chooseModel(directory, message.modelId || current.model);
  const sourceLanguage = message.sourceLanguage || "auto";
  const targetLanguage = message.targetLanguage || current.language || directory.target;
  if (sourceLanguage !== "auto" && !LANGUAGES.some(item => item.code === sourceLanguage)) throw new Error("invalid_language");
  if (!LANGUAGES.some(item => item.code === targetLanguage)) throw new Error("invalid_language");
  const secondTargetLanguage = typeof message.secondTargetLanguage === "string" ? message.secondTargetLanguage : "";
  if (secondTargetLanguage && (!LANGUAGES.some(item => item.code === secondTargetLanguage) ||
      secondTargetLanguage === targetLanguage)) throw new Error("invalid_language");
  const maxInput = Math.min(10_000, model.maxInput, directory.maxInput);
  if (charCount(text) > maxInput) throw new Error("input_too_large");
  await saveChoices(model.id, current.language || "", current.glossary);
  if (epoch !== runtimeEpoch) throw new Error("cancelled");
  const job = {
    id: crypto.randomUUID(), status: "running", text, sourceLanguage, targetLanguage, modelId: model.id,
    secondTargetLanguage, secondRequestId: secondTargetLanguage ? crypto.randomUUID() : "",
    modelName: model.displayName, result: "", error: "", detectedLanguage: "",
    secondResult: "", secondStatus: secondTargetLanguage ? "pending" : "idle", secondError: "",
    controller: new AbortController(), identity: quickIdentity(current), scope: taskScope(current, directory),
  };
  quick = job;
  void (async () => {
    const body = requestId => ({
      requestId, modelId: model.id, sourceLanguage, targetLanguage,
      text, actionId: "builtin-translate",
      useGlossary: Boolean(current.glossary && supports(directory, "glossary")),
      ...requestMetadata({
        taskType: "selection", terminologyVersion: directory.terminologyVersion,
        supportsTaskTypes: supports(directory, "taskTypes"),
      },
        { itemId: job.id, contentHash: contentFingerprint(text), idempotencyKey: requestId }),
    });
    const failure = async (requestId, error, part) => {
      const discard = await forgetIfDenied(current, error);
      if (discard) {
        await invalidateRuntime();
        return;
      }
      if (quick !== job) return;
      const cancelled = job.controller.signal.aborted || error.message === "cancelled";
      if (part === "primary") {
        job.status = cancelled ? "cancelled" : "error";
        job.error = cancelled ? "cancelled" : error.message;
        if (job.secondStatus === "pending") job.secondStatus = "idle";
      } else {
        job.secondStatus = cancelled ? "cancelled" : "error";
        job.secondError = cancelled ? "cancelled" : error.message;
      }
    };
    try {
      const result = await translate(current, body(job.id), job.controller.signal);
      if (quick !== job) return;
      job.status = "done";
      job.result = typeof result.text === "string" ? result.text : "";
      job.detectedLanguage = result.detectedLanguage || "";
      if (!job.secondTargetLanguage) {
        job.controller = undefined;
        return;
      }
      if (job.controller.signal.aborted) {
        job.secondStatus = "cancelled";
        return;
      }
      job.secondStatus = "running";
      try {
        const second = await translate(current, { ...body(job.secondRequestId), targetLanguage: job.secondTargetLanguage },
          job.controller.signal);
        if (quick !== job) return;
        job.secondResult = typeof second.text === "string" ? second.text : "";
        job.secondStatus = "done";
        job.controller = undefined;
      } catch (error) {
        await failure(job.secondRequestId, error, "secondary");
        if (quick === job) job.controller = undefined;
      }
    } catch (error) {
      await failure(job.id, error, "primary");
      if (quick === job) job.controller = undefined;
    }
  })();
  return quickPublic();
}

function selectionBody(session, directory, contextText) {
  const model = chooseModel(directory, session.current.model);
  const language = session.language || session.current.language || directory.target;
  const dictionary = session.actionId === "builtin-dictionary";
  const requestId = crypto.randomUUID();
  return {
    model, language,
    body: {
      requestId, modelId: model.id,
      sourceLanguage: dictionary ? "auto" : session.sourceLanguage || "auto", targetLanguage: language,
      text: session.text, actionId: session.actionId,
      ...(dictionary && contextText ? { contextText } : {}),
      useGlossary: !dictionary && Boolean(session.current.glossary && supports(directory, "glossary")),
      ...requestMetadata({
        taskType: session.taskType || "selection", site: siteHost(session.url), platform: "",
        terminologyVersion: directory.terminologyVersion,
        supportsTaskTypes: supports(directory, "taskTypes"),
      }, {
        itemId: session.targetKey || session.panelId,
        contentHash: contentFingerprint(`${session.text}\n${contextText || ""}`),
        idempotencyKey: requestId,
        context: contextText || "",
      }),
    },
  };
}

async function runSelection(tabId, session, context = false) {
  if (selectionSessions.get(tabId) !== session) return;
  session.controller?.abort();
  const controller = new AbortController();
  session.controller = controller;
  const active = () => selectionSessions.get(tabId) === session && session.controller === controller;
  try {
    session.done = false;
    const directory = await models(session.current, controller.signal);
    if (!active()) return;
    const model = chooseModel(directory, session.current.model);
    session.language = session.language || session.current.language || directory.target;
    session.directory = directory;
    const dictionary = session.actionId === "builtin-dictionary";
    if (dictionary && !supports(directory, "dictionary")) throw new Error("server_update_required");
    if (context && (!supports(directory, "dictionaryContext") || !session.context)) throw new Error("server_update_required");
    const names = new Intl.DisplayNames([navigator.language], { type: "language" });
    const allowContext = dictionary && supports(directory, "dictionaryContext") && Boolean(session.context);
    const allowSave = dictionary && supports(directory, "saveVocabulary");
    await send(tabId, { type: "selectionMeta", id: session.panelId, model: model.displayName,
      language: names.of(session.language) ?? session.language, languageCode: session.language, actionId: session.actionId,
      allowContext, allowSave });
    if (!active()) return;
    const maxInput = Math.min(model.maxInput, directory.maxInput ?? model.maxInput, 10_000);
    if (charCount(session.text) + (context ? charCount(session.context) : 0) > maxInput) throw new Error("input_too_large");
    const requestBody = selectionBody(session, directory, context ? session.context : "").body;
    const result = await translate(session.current, requestBody, controller.signal);
    if (!active()) return;
    session.done = true;
    session.contextResult = context;
    session.output = typeof result.text === "string" ? result.text : "";
    await send(tabId, { type: "selectionResult", id: session.panelId, text: session.output, context });
  } catch (error) {
    const discard = await forgetIfDenied(session.current, error);
    if (discard) {
      await invalidateRuntime();
      return;
    }
    if (active() && error.message !== "cancelled") {
      session.done = false;
      const retry = !["input_too_large", "server_update_required", "no_selection"].includes(error.message);
      await send(tabId, { type: "selectionError", id: session.panelId, text: userMessage(error.message),
        code: error.message, discard: false, retry }).catch(() => {});
    }
  } finally {
    if (session.controller === controller) session.controller = undefined;
  }
}

async function selection(tab, retry, preset = {}) {
  if (!tab?.id || !isPage(tab.url)) throw new Error("restricted_page");
  const tabId = tab.id;
  closeSelection(tabId);
  const id = preset.panelId ?? crypto.randomUUID();
  const controller = new AbortController();
  const setup = { id, url: tab.url, controller };
  selectionSetups.set(tabId, setup);
  let current;
  let sample;
  try {
    await clearMark(tabId);
    current = await config();
    await inject(tabId);
    if (selectionSetups.get(tabId) !== setup) return;
    const preference = await sitePreference(tab.url);
    sample = await send(tabId, { type: "selection", id, origin: current.origin, retry,
      actionId: preset.actionId ?? "builtin-translate", presetText: preset.text ?? "", presetContext: preset.context ?? "",
      presetTargetKey: preset.targetKey ?? "" });
    if (selectionSetups.get(tabId) !== setup) return;
    if (sample?.error) throw new Error(sample.error);
    const actionId = preset.actionId === "builtin-dictionary" ? "builtin-dictionary" : "builtin-translate";
    const session = {
      panelId: id, url: tab.url, text: sample.text,
      context: actionId === "builtin-dictionary" ? String(sample.context ?? preset.context ?? "").slice(0, 2000) : "",
      actionId, current, language: preference.targetLanguage || current.language || "",
      sourceLanguage: preference.sourceLanguage || "auto", done: false, output: "",
      taskType: preset.taskType === "paragraph" ? "paragraph" : "selection",
      targetKey: typeof preset.targetKey === "string" ? preset.targetKey : "",
    };
    selectionSetups.delete(tabId);
    selectionSessions.set(tabId, session);
    await runSelection(tabId, session, false);
  } catch (error) {
    if (selectionSetups.get(tabId) === setup) selectionSetups.delete(tabId);
    const discard = current ? await forgetIfDenied(current, error) : false;
    if (discard) {
      await invalidateRuntime();
      return;
    }
    if (error.message === "restricted_page") await failTab(tabId, error.message);
    else await send(tabId, { type: "selectionError", id, text: userMessage(error.message),
      code: error.message, discard: false,
      retry: Boolean(sample?.text) && !["input_too_large", "no_selection"].includes(error.message) }).catch(() => {});
  }
}

async function startArticle(tab, preset = {}) {
  if (!tab?.id || !isPage(tab.url)) throw new Error("restricted_page");
  const tabId = tab.id;
  stopArticle(tabId, { notify: true, clearCache: false });
  const job = {
    id: crypto.randomUUID(), url: tab.url, controller: new AbortController(), kind: "article", article: true,
    roundSegments: 0, roundCharacters: 0, totalSegments: 0, totalCharacters: 0,
    taskType: "article", site: siteHost(tab.url),
    regionKey: typeof preset.regionKey === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(preset.regionKey)
      ? preset.regionKey : "",
  };
  articleJobs.set(tabId, job);
  try {
    await clearMark(tabId);
    const current = await config();
    job.current = current;
    const directory = await models(current, job.controller.signal);
    const model = chooseModel(directory, current.model);
    job.supportsTaskTypes = supports(directory, "taskTypes");
    const preference = await sitePreference(tab.url);
    const language = preference.targetLanguage || current.language || directory.target;
    job.model = model.id;
    job.language = language;
    job.sourceLanguage = preference.sourceLanguage || "auto";
    job.useGlossary = Boolean(current.glossary && supports(directory, "glossary"));
    job.terminologyVersion = directory.terminologyVersion || "none";
    job.maxInput = Math.max(1, Math.min(2000, model.maxInput, directory.maxInput ?? 2000));
    job.mode = preference.displayMode ?? "bilingual";
    await inject(tabId, "article-content.js");
    if (articleJobs.get(tabId) !== job) return;
    const cacheKey = JSON.stringify([
      tab.url, current.origin, current.deviceId, model.id, language, job.sourceLanguage,
      job.useGlossary, job.terminologyVersion,
    ]);
    const previous = articleCaches.get(tabId);
    job.cache = previous?.key === cacheKey ? previous.value : new Map();
    job.fragmentCache = previous?.key === cacheKey ? previous.fragments : new Map();
    articleCaches.delete(tabId);
    articleCaches.set(tabId, { key: cacheKey, value: job.cache, fragments: job.fragmentCache });
    if (articleCaches.size > 8) articleCaches.delete(articleCaches.keys().next().value);
    const names = new Intl.DisplayNames([navigator.language], { type: "language" });
    await send(tabId, { type: "article", id: job.id, origin: current.origin,
      model: model.displayName, language: names.of(language) ?? language, languageCode: language,
      sourceLanguage: job.sourceLanguage, maxInput: job.maxInput, mode: job.mode, regionKey: job.regionKey });
  } catch (error) {
    if (articleJobs.get(tabId) === job) stopArticle(tabId, { notify: true, clearCache: true });
    if (job.current && await forgetIfDenied(job.current, error)) await invalidateRuntime();
    throw error;
  }
}

async function translateParagraph(tab) {
  if (!tab?.id || !isPage(tab.url)) throw new Error("restricted_page");
  const tabId = tab.id;
  await inject(tabId, "content.js");
  const target = await send(tabId, { type: "paragraphTarget" });
  if (target?.closed) return true;
  if (target?.error) throw new Error(target.error);
  const text = typeof target?.text === "string" ? target.text.trim() : "";
  if (!text) throw new Error("no_paragraph");
  if (charCount(text) > 10_000) throw new Error("input_too_large");
  await selection(tab, false, {
    panelId: crypto.randomUUID(), text, actionId: "builtin-translate",
    targetKey: typeof target.key === "string" ? target.key : "", taskType: "paragraph",
  });
  return true;
}

async function startRegionPicker(tab) {
  if (!tab?.id || !isPage(tab.url)) throw new Error("restricted_page");
  const tabId = tab.id;
  if (articleJobs.get(tabId)?.article) stopArticle(tabId, { notify: true, clearCache: true });
  await inject(tabId, "content.js");
  await send(tabId, { type: "regionPick" });
  return true;
}

async function startPlatform(tab, preset = {}) {
  if (!tab?.id || !isPage(tab.url)) throw new Error("restricted_page");
  const adapter = platformForUrl(tab.url, { allowFixture: development });
  if (!adapter) throw new Error("platform_unsupported");
  if (isSensitiveUrl(tab.url)) throw new Error("sensitive_page");
  const general = normalizeGeneral(await readGeneral());
  const settings = general.platforms[adapter.id];
  if (!settings?.enabled) throw new Error("platform_disabled");
  const preference = await sitePreference(tab.url);
  if (preference.disablePlatform) throw new Error("platform_disabled");
  const tabId = tab.id;
  const requestedView = ["visible", "all", "captions", "auto"].includes(preset.view) ? preset.view : "visible";
  const view = adapter.id === "youtube" ? requestedView : ["visible", "all", "auto"].includes(requestedView)
    ? requestedView : "visible";
  stopArticle(tabId, { notify: true, clearCache: false });
  const job = {
    id: crypto.randomUUID(), url: tab.url, controller: new AbortController(), kind: "platform",
    platform: adapter.id, view, roundSegments: 0, roundCharacters: 0, totalSegments: 0, totalCharacters: 0,
    taskType: adapter.id === "youtube" && view === "captions" ? "caption_batch"
      : adapter.id === "youtube" ? "article" : "social_post",
    site: siteHost(tab.url),
  };
  articleJobs.set(tabId, job);
  try {
    await clearMark(tabId);
    const current = await config();
    job.current = current;
    const directory = await models(current, job.controller.signal);
    job.supportsTaskTypes = supports(directory, "taskTypes");
    const model = chooseModel(directory, current.model);
    const resolved = resolvePlatformPreferences(settings, preference, current, directory);
    const language = resolved.targetLanguage;
    if (!LANGUAGES.some(item => item.code === language)) throw new Error("invalid_language");
    job.model = model.id;
    job.language = language;
    job.siteSourceLanguage = preference.sourceLanguage || "auto";
    job.sourceLanguage = resolved.sourceLanguage === "auto" ||
      LANGUAGES.some(item => item.code === resolved.sourceLanguage) ? resolved.sourceLanguage : "auto";
    job.useGlossary = Boolean(current.glossary && supports(directory, "glossary"));
    job.terminologyVersion = directory.terminologyVersion || "none";
    job.maxInput = Math.max(1, Math.min(2000, model.maxInput, directory.maxInput ?? 2000));
    job.mode = resolved.displayMode;
    job.maxItems = settings.maxItems;
    job.maxCharacters = settings.maxCharacters;
    job.includeReplies = settings.includeReplies;
    job.imageOcr = settings.imageOcr === true;
    job.skipCode = settings.skipCode !== false;
    job.skipQuotes = settings.skipQuotes !== false;
    job.visionModelId = directory.models.find(model => model.id === current.model && model.capabilities?.vision)?.id
      ?? directory.models.find(model => model.capabilities?.vision)?.id ?? "";
    const script = adapter.id === "youtube" && ["captions", "all", "auto"].includes(view)
      ? "youtube-content.js" : "platform-content.js";
    await inject(tabId, script);
    if (articleJobs.get(tabId) !== job) return;
    const cacheKey = JSON.stringify([
      "platform", tab.url, current.origin, current.deviceId, model.id, language, job.sourceLanguage, adapter.id,
      job.useGlossary, job.terminologyVersion,
    ]);
    const previous = articleCaches.get(tabId);
    job.cache = previous?.key === cacheKey ? previous.value : new Map();
    job.fragmentCache = previous?.key === cacheKey ? previous.fragments : new Map();
    articleCaches.delete(tabId);
    articleCaches.set(tabId, { key: cacheKey, value: job.cache, fragments: job.fragmentCache });
    if (articleCaches.size > 8) articleCaches.delete(articleCaches.keys().next().value);
    const names = new Intl.DisplayNames([navigator.language], { type: "language" });
    await send(tabId, {
      type: "platform", id: job.id, origin: current.origin, platform: adapter.id, adapter,
      model: model.displayName, modelId: model.id, language: names.of(language) ?? language, languageCode: language,
      terminologyVersion: job.terminologyVersion,
      sourceLanguage: job.sourceLanguage, maxInput: job.maxInput, mode: job.mode, view,
      maxItems: job.maxItems, maxCharacters: job.maxCharacters, includeReplies: job.includeReplies,
      imageOcr: job.imageOcr, skipCode: job.skipCode, skipQuotes: job.skipQuotes,
      confirmed: preset.confirmed === true, confirmBeforeTranslate: settings.confirmBeforeTranslate !== false,
    });
  } catch (error) {
    if (articleJobs.get(tabId) === job) stopArticle(tabId, { notify: true, clearCache: true });
    if (job.current && await forgetIfDenied(job.current, error)) await invalidateRuntime();
    throw error;
  }
}

async function previewPlatform(tab, preset = {}) {
  if (!tab?.id || !isPage(tab.url)) throw new Error("restricted_page");
  const adapter = platformForUrl(tab.url, { allowFixture: development });
  if (!adapter) throw new Error("platform_unsupported");
  if (isSensitiveUrl(tab.url)) throw new Error("sensitive_page");
  const general = normalizeGeneral(await readGeneral());
  const settings = general.platforms[adapter.id];
  if (!settings?.enabled) throw new Error("platform_disabled");
  const preference = await sitePreference(tab.url);
  if (preference.disablePlatform) throw new Error("platform_disabled");
  const requestedView = ["visible", "all", "captions", "auto"].includes(preset.view) ? preset.view : "visible";
  const view = adapter.id === "youtube" ? requestedView
    : ["visible", "all", "auto"].includes(requestedView) ? requestedView : "visible";
  const script = adapter.id === "youtube" && ["captions", "all", "auto"].includes(view)
    ? "youtube-content.js" : "platform-content.js";
  await inject(tab.id, script);
  return send(tab.id, {
    type: "platformPreview", adapter, view, maxItems: settings.maxItems,
    maxCharacters: settings.maxCharacters, includeReplies: settings.includeReplies,
    imageOcr: settings.imageOcr === true, skipCode: settings.skipCode !== false,
    skipQuotes: settings.skipQuotes !== false,
  });
}

function ocrLanguageCode(language) {
  if (/^(?:zh|yue)(?:-|$)/i.test(language ?? "")) return "chn_eng";
  if (/^en(?:-|$)/i.test(language ?? "")) return "eng";
  if (/^de(?:-|$)/i.test(language ?? "")) return "deu";
  if (/^fr(?:-|$)/i.test(language ?? "")) return "fra";
  return "auto";
}

async function recognizePlatformImage(job, message) {
  if (job.kind !== "platform" || !job.imageOcr) throw new Error("ocr_not_configured");
  const dataUrl = typeof message.dataUrl === "string" ? message.dataUrl : "";
  if (!/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(dataUrl) || dataUrl.length > 6_000_000) {
    throw new Error("ocr_input_invalid");
  }
  const current = await config();
  if (!current.token || current.expiresAt <= Date.now()) throw new Error("device_unauthorized");
  if (job.current && (job.current.origin !== current.origin || job.current.deviceId !== current.deviceId)) {
    throw new Error("cancelled");
  }
  const controller = new AbortController();
  const abort = () => controller.abort(job.controller.signal.reason);
  if (job.controller.signal.aborted) abort();
  else job.controller.signal.addEventListener("abort", abort, { once: true });
  job.ocrControllers ??= new Set();
  job.ocrControllers.add(controller);
  try {
    const response = await request(current, "/ocr", {
      body: {
        requestId: crypto.randomUUID(), language: ocrLanguageCode(job.sourceLanguage),
        images: [{ pageNumber: 1, dataUrl }],
        ...(job.visionModelId ? { modelId: job.visionModelId } : {}),
      },
      signal: controller.signal,
    });
    const result = await response.json();
    const paragraphs = Array.isArray(result?.results)
      ? result.results.flatMap(item => Array.isArray(item?.paragraphs) ? item.paragraphs : [])
      : [];
    const text = paragraphs.map(item => typeof item?.text === "string" ? item.text.trim() : "")
      .filter(Boolean).join("\n\n").trim();
    if (!text) throw new Error(result?.errors?.[0]?.code || "ocr_empty");
    return {
      text, warning: typeof result?.warning === "string" ? result.warning : "",
      uncertain: paragraphs.some(item => item?.uncertain === true),
      usedAi: result?.usedAi === true, provider: typeof result?.provider === "string" ? result.provider : "",
    };
  } catch (error) {
    if (controller.signal.aborted) throw new Error("cancelled");
    if (await forgetIfDenied(current, error)) await invalidateRuntime();
    throw error;
  } finally {
    job.ocrControllers.delete(controller);
    job.controller.signal.removeEventListener("abort", abort);
  }
}

async function startRules(tab, preset = {}) {
  if (!tab?.id || !isPage(tab.url)) throw new Error("restricted_page");
  if (isSensitiveUrl(tab.url)) throw new Error("sensitive_page");
  const current = await config();
  if (!current.token || current.expiresAt <= Date.now()) throw new Error("device_unauthorized");
  const matching = matchRules(await rulesSnapshot(), tab.url);
  const rule = preset.ruleId ? matching.find(item => item.id === preset.ruleId) : matching[0];
  if (!rule) throw new Error("no_matching_rule");
  const tabId = tab.id;
  stopArticle(tabId, { notify: true, clearCache: false });
  const job = {
    id: crypto.randomUUID(), url: tab.url, controller: new AbortController(), kind: "rules",
    ruleId: rule.id, roundSegments: 0, roundCharacters: 0, totalSegments: 0, totalCharacters: 0,
    taskType: "custom_region", site: siteHost(tab.url),
  };
  articleJobs.set(tabId, job);
  try {
    await clearMark(tabId);
    job.current = current;
    const directory = await models(current, job.controller.signal);
    job.supportsTaskTypes = supports(directory, "taskTypes");
    const model = chooseModel(directory, current.model);
    const preference = await sitePreference(tab.url);
    const language = rule.targetLanguage || preference.targetLanguage || current.language || directory.target;
    if (!LANGUAGES.some(item => item.code === language)) throw new Error("invalid_language");
    job.model = model.id;
    job.language = language;
    job.siteSourceLanguage = preference.sourceLanguage || "auto";
    job.sourceLanguage = rule.sourceLanguage !== "auto" ? rule.sourceLanguage : job.siteSourceLanguage;
    job.useGlossary = Boolean(current.glossary && supports(directory, "glossary"));
    job.terminologyVersion = directory.terminologyVersion || "none";
    job.maxInput = Math.max(1, Math.min(2000, model.maxInput, directory.maxInput ?? 2000));
    job.mode = ["bilingual", "translation", "original"].includes(rule.displayMode)
      ? rule.displayMode : preference.displayMode ?? "bilingual";
    job.rule = publicRule(rule);
    await inject(tabId, "rules-content.js");
    if (articleJobs.get(tabId) !== job) return;
    const cacheKey = JSON.stringify([
      "rules", tab.url, current.origin, current.deviceId, model.id, language, job.sourceLanguage,
      rule.id, rule.selector, job.useGlossary, job.terminologyVersion,
    ]);
    const previous = articleCaches.get(tabId);
    job.cache = previous?.key === cacheKey ? previous.value : new Map();
    job.fragmentCache = previous?.key === cacheKey ? previous.fragments : new Map();
    articleCaches.delete(tabId);
    articleCaches.set(tabId, { key: cacheKey, value: job.cache, fragments: job.fragmentCache });
    if (articleCaches.size > 8) articleCaches.delete(articleCaches.keys().next().value);
    const names = new Intl.DisplayNames([navigator.language], { type: "language" });
    await send(tabId, {
      type: "rules", id: job.id, origin: current.origin, rule: job.rule,
      model: model.displayName, modelId: model.id, language: names.of(language) ?? language, languageCode: language,
      terminologyVersion: job.terminologyVersion,
      sourceLanguage: job.sourceLanguage, maxInput: job.maxInput, mode: job.mode,
      limits: { roots: MAX_RULE_ROOTS, blocks: MAX_RULE_BLOCKS },
    });
  } catch (error) {
    if (articleJobs.get(tabId) === job) stopArticle(tabId, { notify: true, clearCache: true });
    if (job.current && await forgetIfDenied(job.current, error)) await invalidateRuntime();
    throw error;
  }
}

async function segmentKey(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return btoa(String.fromCharCode(...bytes));
}

function cacheSet(map, key, value, limit) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > limit) map.delete(map.keys().next().value);
}

function aggregateFragments(group, read) {
  let output = "";
  for (const fragment of group.fragments) {
    const value = read(fragment);
    if (typeof value !== "string") return null;
    output += (output && fragment.joiner ? fragment.joiner : "") + value;
  }
  return output.trim();
}

async function articleBatch(tabId, job, segments, force = false) {
  if (articleJobs.get(tabId) !== job || job.paused || job.batch || job.controller.signal.aborted) {
    throw new Error("cancelled");
  }
  if (!Array.isArray(segments) || !segments.length || segments.length > MAX_BATCH_SEGMENTS ||
      segments.some(segment => !segment || typeof segment.id !== "string" || !/^[a-zA-Z0-9_-]{1,24}$/.test(segment.id) ||
        typeof segment.text !== "string" || !segment.text.trim()) ||
      new Set(segments.map(segment => segment.id)).size !== segments.length) throw new Error("input_too_large");

  const results = new Map();
  const prepared = [];
  for (const segment of segments) {
    if (charCount(segment.text) > MAX_ENTRY_CHARS) {
      results.set(segment.id, { id: segment.id, text: null, state: "failed", error: "input_too_large" });
      continue;
    }
    const entry = prepareEntry(segment, job.maxInput);
    if (!entry) results.set(segment.id, { id: segment.id, text: null, state: "failed", error: "input_too_large" });
    else {
      entry.itemId = typeof segment.itemId === "string"
        ? segment.itemId.replace(/[^A-Za-z0-9:_-]/gu, "").slice(0, 160) : "";
      entry.contentHash = typeof segment.contentHash === "string" && /^[a-f0-9]{8,64}$/i.test(segment.contentHash)
        ? segment.contentHash.toLowerCase() : contentFingerprint(entry.text);
      entry.context = typeof segment.context === "string" ? segment.context.slice(0, 2000) : "";
      prepared.push(entry);
    }
  }
  if (!prepared.length) return segments.map(({ id }) => results.get(id));

  const groups = new Map();
  for (const entry of prepared) {
    const key = await segmentKey(entry.text);
    entry.key = key;
    if (!groups.has(key)) {
      groups.set(key, {
        key, text: entry.text, entries: [], itemId: entry.itemId, context: entry.context,
        fragments: entry.fragments.map((fragment, index) => ({
          ...fragment, index, cacheKey: `${key}:${index}`, itemId: entry.itemId,
          contentHash: contentFingerprint(fragment.text), context: entry.context,
        })),
      });
    }
    groups.get(key).entries.push(entry);
  }

  const accepted = [];
  const unsent = [];
  const languageFor = text => job.sourceLanguage && job.sourceLanguage !== "auto"
    ? job.sourceLanguage : detectLanguage(text) ?? "";
  for (const group of groups.values()) {
    if (!force && job.cache.has(group.key)) {
      for (const entry of group.entries) {
        results.set(entry.id, {
          id: entry.id, text: job.cache.get(group.key), state: "done",
          detectedLanguage: languageFor(entry.text), cacheHit: true,
        });
      }
      continue;
    }
    group.missing = force ? group.fragments
      : group.fragments.filter(fragment => !job.fragmentCache.has(fragment.cacheKey));
    if (!force && !group.missing.length) {
      const text = aggregateFragments(group, fragment => job.fragmentCache.get(fragment.cacheKey));
      cacheSet(job.cache, group.key, text, 160);
      for (const entry of group.entries) {
        results.set(entry.id, {
          id: entry.id, text, state: "done", detectedLanguage: languageFor(entry.text), cacheHit: true,
        });
      }
      continue;
    }
    const chars = group.missing.reduce((total, fragment) => total + charCount(fragment.text), 0);
    if (job.roundSegments + group.missing.length > MAX_ROUND_SEGMENTS ||
        job.roundCharacters + chars > MAX_ROUND_CHARS) {
      unsent.push(group);
      continue;
    }
    accepted.push(group);
  }
  if (!accepted.length && unsent.length) throw new Error("round_limit");

  const queue = [];
  for (const group of accepted) {
    for (const fragment of group.missing) queue.push({ fragment, group });
  }
  const batches = packFragments(queue.map(item => item.fragment), job.maxInput);
  const batchResults = new Map();
  const controller = new AbortController();
  job.batch = controller;
  let stopSending = false;
  try {
    outer: for (const batch of batches) {
      if (stopSending || controller.signal.aborted) {
        for (const fragment of batch.fragments) batchResults.set(fragment.id, { state: "unsent" });
        continue;
      }
      if (job.roundSegments + batch.fragments.length > MAX_ROUND_SEGMENTS ||
          job.roundCharacters + batch.characters > MAX_ROUND_CHARS) {
        for (const fragment of batch.fragments) batchResults.set(fragment.id, { state: "unsent", error: "round_limit" });
        stopSending = true;
        continue;
      }
      job.roundSegments += batch.fragments.length;
      job.roundCharacters += batch.characters;
      job.totalSegments += batch.fragments.length;
      job.totalCharacters += batch.characters;
      try {
        const requestId = crypto.randomUUID();
        const result = await translate(job.current, {
          requestId, modelId: job.model, sourceLanguage: job.sourceLanguage || "auto",
          targetLanguage: job.language,
          segments: batch.fragments.map(({ id, text, itemId, contentHash, context }) => ({
            id, text, ...(itemId ? { itemId } : {}), contentHash, ...(context ? { context } : {}),
          })),
          useGlossary: Boolean(job.useGlossary),
          ...requestMetadata(job, { idempotencyKey: requestId }),
        }, controller.signal, "/batch");
        if (articleJobs.get(tabId) !== job || controller.signal.aborted) throw new Error("cancelled");
        const received = new Map();
        for (const item of Array.isArray(result?.segments) ? result.segments : []) {
          if (!item || typeof item.id !== "string") continue;
          received.set(item.id, !received.has(item.id) && typeof item.text === "string" && item.text.length <= 20_000 &&
            item.text.trim() ? item.text : null);
        }
        for (const fragment of batch.fragments) {
          const text = received.get(fragment.id);
          if (text) {
            batchResults.set(fragment.id, { state: "done", text });
            cacheSet(job.fragmentCache, fragment.cacheKey, text, 400);
          } else batchResults.set(fragment.id, { state: "failed", error: "upstream_empty" });
        }
      } catch (error) {
        if (await forgetIfDenied(job.current, error)) {
          await invalidateRuntime();
          throw error;
        }
        const state = classifyBatchFailure(error);
        for (const fragment of batch.fragments) batchResults.set(fragment.id, { state, error: error.message });
        stopSending = true;
        continue outer;
      }
    }

    for (const group of accepted) {
      let state = "done", error = "";
      const outputs = new Map();
      for (const fragment of group.fragments) {
        if (!force && job.fragmentCache.has(fragment.cacheKey)) {
          outputs.set(fragment.id, job.fragmentCache.get(fragment.cacheKey));
          continue;
        }
        const result = batchResults.get(fragment.id) ?? { state: "unsent", error: "round_limit" };
        if (result.state === "done") outputs.set(fragment.id, result.text);
        else {
          if (state === "done" || (state === "unsent" && result.state === "unknown") ||
              (state === "unsent" && result.state === "failed")) {
            state = result.state;
            error = result.error ?? "";
          }
        }
      }
      for (const entry of group.entries) {
        if (state === "done") {
          const text = aggregateFragments(group, fragment => outputs.get(fragment.id));
          if (!text) {
            results.set(entry.id, { id: entry.id, text: null, state: "failed", error: "upstream_empty" });
            continue;
          }
          cacheSet(job.cache, group.key, text, 160);
          results.set(entry.id, {
            id: entry.id, text, state: "done", detectedLanguage: languageFor(entry.text), cacheHit: false,
          });
        } else {
          results.set(entry.id, { id: entry.id, text: null, state, error });
        }
      }
    }
    for (const group of unsent) {
      for (const entry of group.entries) {
        results.set(entry.id, { id: entry.id, text: null, state: "unsent", error: "round_limit" });
      }
    }
    if (job.article && !job.regionKey && articleJobs.get(tabId) === job && !controller.signal.aborted &&
        accepted.some(group => group.entries.some(entry => results.get(entry.id)?.state === "done") &&
          group.fragments.some(fragment => batchResults.get(fragment.id)?.state === "done"))) {
      // Store only a completion flag. The guide never receives the page or the translation.
      void updateGuide("completed", true).catch(() => {});
    }
    return segments.map(({ id }) => results.get(id) ?? { id, text: null, state: "failed", error: "interrupted" });
  } finally {
    if (job.batch === controller) delete job.batch;
  }
}

async function fromPage(message, sender) {
  if (!sender.tab?.id || sender.frameId !== 0 || !isPage(sender.url)) throw new Error("unsupported");
  const tabId = sender.tab.id;
  if (message.type === "pageBoot") {
    const general = normalizeGeneral(await readGeneral());
    return { modifierClick: general.modifierClick };
  }
  if (message.type === "paragraphClick") {
    const text = typeof message.text === "string" ? message.text.trim() : "";
    if (!text) throw new Error("no_paragraph");
    if (charCount(text) > 10_000 || text.length > 20_000) throw new Error("input_too_large");
    const targetKey = typeof message.key === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(message.key)
      ? message.key : "";
    await selection(sender.tab, false, {
      panelId: crypto.randomUUID(), text, actionId: "builtin-translate", targetKey, taskType: "paragraph",
    });
    return true;
  }
  if (message.type === "rulePicked") return rulePicked(message, sender);
  if (message.type === "rulePickCancelled") return rulePickCancelled(message, sender);
  if (message.type === "ruleReselect") {
    const job = articleJobs.get(tabId);
    if (!job || job.kind !== "rules" || job.id !== message.id || job.url !== sender.url) throw new Error("unsupported");
    await startRulePicker(sender.tab, { mode: "reselect", ruleId: job.ruleId, jobId: job.id });
    return true;
  }
  if (message.type === "selectionButton") {
    if (selectionTools.get(tabId) !== sender.url) throw new Error("selection_not_enabled");
    const mode = message.mode === "dictionary" ? "builtin-dictionary" : "builtin-translate";
    const text = typeof message.text === "string" ? message.text.trim() : "";
    if (!text) throw new Error("no_selection");
    if (charCount(text) > 20_000) throw new Error("input_too_large");
    const context = typeof message.context === "string" ? message.context.trim().slice(0, 2000) : "";
    void selection(sender.tab, false, { panelId: crypto.randomUUID(), text, context, actionId: mode })
      .catch(error => failTab(tabId, error.message));
    return true;
  }
  if (message.type === "regionSelected") {
    const regionKey = typeof message.regionKey === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(message.regionKey)
      ? message.regionKey : "";
    if (!regionKey) throw new Error("invalid_input");
    await startArticle(sender.tab, { regionKey });
    return true;
  }

  const article = articleJobs.get(tabId);
  if (article && article.id === message.id && article.url === sender.url) {
    if (message.type === "close") {
      stopArticle(tabId, { notify: false, clearCache: true });
      return true;
    }
    if (message.type === "articleStop") {
      article.paused = true;
      const batch = article.batch;
      if (batch) {
        delete article.batch;
        batch.abort();
      }
      for (const controller of article.ocrControllers ?? []) controller.abort();
      article.ocrControllers?.clear();
      return true;
    }
    if (message.type === "articleResume") {
      if (article.batch) throw new Error("cancelled");
      article.paused = false;
      if (message.nextRound === true) {
        article.roundSegments = 0;
        article.roundCharacters = 0;
      }
      return true;
    }
    if (message.type === "articleMode") {
      if (!["original", "bilingual", "translation"].includes(message.mode)) throw new Error("invalid_input");
      article.mode = message.mode;
      await saveSitePreference(sender.url, { displayMode: message.mode });
      return true;
    }
    if (message.type === "platformOcr") return recognizePlatformImage(article, message);
    if (message.type === "articleBatch") return articleBatch(tabId, article, message.segments, message.force === true);
    if (message.type === "open") { await openWorkspace(); return true; }
    throw new Error("unsupported");
  }

  const session = selectionSessions.get(tabId);
  if (session && session.panelId === message.id && session.url === sender.url) {
    if (message.type === "close") {
      closeSelection(tabId, { notify: false });
      return true;
    }
    if (message.type === "stop") {
      session.controller?.abort();
      session.done = false;
      return true;
    }
    if (message.type === "retry") {
      void runSelection(tabId, session, false);
      return true;
    }
    if (message.type === "editQuery") {
      if (session.actionId !== "builtin-dictionary") throw new Error("unsupported");
      const text = typeof message.text === "string" ? message.text.trim() : "";
      if (!text || charCount(text) > 120) throw new Error("invalid_input");
      session.text = text;
      session.context = "";
      session.done = false;
      session.output = "";
      void runSelection(tabId, session, false);
      return true;
    }
    if (message.type === "dictionaryContext") {
      if (session.actionId !== "builtin-dictionary" || !session.context) throw new Error("unsupported");
      void runSelection(tabId, session, true);
      return true;
    }
    if (message.type === "saveVocabulary") {
      if (session.actionId !== "builtin-dictionary" || !session.done || !supports(session.directory, "saveVocabulary")) {
        throw new Error("server_update_required");
      }
      const live = await config();
      if (!live.token || live.expiresAt <= Date.now() || live.origin !== session.current.origin ||
          live.deviceId !== session.current.deviceId || live.token !== session.current.token) {
        throw new Error("device_unauthorized");
      }
      const word = typeof message.word === "string" ? message.word.trim() : "";
      if (!word || word.length > 120) throw new Error("invalid_input");
      const body = { word, sourceLanguage: "auto", meaningLanguage: session.language };
      if (Object.hasOwn(message, "definition")) {
        if (typeof message.definition !== "string" || message.definition.length > 4000) throw new Error("invalid_input");
        body.definition = message.definition;
      }
      if (Object.hasOwn(message, "context")) {
        if (typeof message.context !== "string" || message.context.length > 2000) throw new Error("invalid_input");
        body.context = message.context;
      }
      try {
        const response = await request(session.current, "/vocabulary", {
          body, signal: AbortSignal.timeout(10_000),
        });
        return response.json();
      } catch (error) {
        if (await forgetIfDenied(session.current, error)) await invalidateRuntime();
        throw error;
      }
    }
    if (message.type === "open") { await openWorkspace(); return true; }
    throw new Error("unsupported");
  }

  const setup = selectionSetups.get(tabId);
  if (setup && setup.id === message.id && setup.url === sender.url) {
    if (message.type === "close" || message.type === "stop") {
      setup.controller.abort();
      selectionSetups.delete(tabId);
      return true;
    }
    throw new Error("unsupported");
  }

  if (!article && !session && message.type === "open") { await openWorkspace(); return true; }
  return false;
}

async function activeTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function trusted(message) {
  if (message.type === "openGuide") { await openGuide(); return true; }
  if (message.type === "skipGuide") { await updateGuide("shown", true); return true; }
  if (message.type === "guideStatus") {
    const { origin, paired, account, error } = await trusted({ type: "snapshot" });
    return { origin, paired, username: account?.username, error, completed: paired && (await updateGuide()).completed === true };
  }
  if (message.type === "openGuideExample") {
    const current = await config();
    if (!current.token || current.expiresAt <= Date.now()) throw new Error("device_unauthorized");
    try {
      const site = await status(current);
      await models(current);
      if (site.guideExample !== true || !current.origin.startsWith("https://")) return { opened: false };
      await browser.tabs.create({ url: current.origin + "/extension-demo.html" });
      return { opened: true };
    } catch (error) {
      if (await forgetIfDenied(current, error)) await invalidateRuntime();
      throw error;
    }
  }
  if (message.type === "snapshot") {
    const state = await snapshot();
    if (["device_unauthorized", "extensions_disabled"].includes(state.error)) await invalidateRuntime();
    return state;
  }
  if (message.type === "configure") return serialize(async () => {
    const previous = (await readConnection()).origin;
    await invalidateRuntime();
    await configure(message.origin);
    if (message.origin !== previous) await updateGuide("completed", false).catch(() => {});
  });
  if (message.type === "test") return status(await config());
  if (message.type === "startPair") return serialize(async () => { await invalidateRuntime(); await startPair(); });
  if (message.type === "finishPair") return serialize(async () => {
    await finishPair();
    await updateGuide("completed", false).catch(() => {});
    await invalidateRuntime();
  });
  if (message.type === "disconnect") return serialize(async () => {
    await invalidateRuntime();
    return disconnect();
  });
  if (message.type === "choices") return serialize(async () => {
    await invalidateRuntime();
    await saveChoices(message.model, message.language, message.glossary);
  });
  if (message.type === "open") return openWorkspace();
  if (message.type === "openPdf") return openPdf();
  if (message.type === "quickSnapshot") { await syncQuickScope(); return quickPublic(); }
  if (message.type === "quickStart") return startQuick(message);
  if (message.type === "quickStop") {
    await syncQuickScope();
    stopQuick();
    return quickPublic();
  }
  if (message.type === "quickClear") {
    if (quick.status === "running" || quick.secondStatus === "running") throw new Error("quick_running");
    resetQuick();
    return quickPublic();
  }
  if (message.type === "generalSnapshot") return normalizeGeneral(await readGeneral());
  if (message.type === "saveGeneral") {
    const general = normalizeGeneral(message.general ?? message);
    await writeGeneral(general);
    const active = await activeTab();
    if (active?.id && isPage(active.url)) {
      await send(active.id, { type: "modifierConfig", modifierClick: general.modifierClick }).catch(() => {});
    }
    return general;
  }
  if (message.type === "rulesSnapshot") return rulesSnapshot();
  if (message.type === "saveRule") {
    const rule = await saveRule(message.rule);
    await notifyRuleChange(rule);
    return rule;
  }
  if (message.type === "deleteRule") {
    const id = typeof message.id === "string" ? message.id : "";
    if (!id) throw new Error("invalid_input");
    await deleteRule(id);
    await notifyRuleChange({ id }, true);
    return true;
  }
  if (message.type === "importRules") {
    const rules = await importRules(message.payload);
    for (const [tabId, job] of [...articleJobs.entries()]) {
      if (job.kind === "rules") void send(tabId, { type: "ruleChanged", id: job.id, rule: null }).catch(() => {});
    }
    return rules;
  }
  if (message.type === "resetRules") {
    const rules = await replaceRules([]);
    for (const [tabId, job] of [...articleJobs.entries()]) {
      if (job.kind === "rules") void send(tabId, { type: "ruleChanged", id: job.id, rule: null }).catch(() => {});
    }
    return rules;
  }
  if (message.type === "exportRules") return exportRules();
  if (message.type === "openRuleWizard") {
    const tab = await activeTab();
    if (!tab?.id || !isPage(tab.url)) throw new Error("restricted_page");
    if (isSensitiveUrl(tab.url)) throw new Error("sensitive_page");
    ruleWizard = {
      token: crypto.randomUUID(), tabId: tab.id, url: tab.url, title: tab.title ?? "",
      picking: false, result: null,
    };
    await browser.tabs.create({ url: browser.runtime.getURL("options.html") + "#rules" });
    return ruleWizardPublic();
  }
  if (message.type === "ruleWizardState") {
    await currentRuleTarget();
    return ruleWizardPublic();
  }
  if (message.type === "pickRuleRegion") {
    const target = await currentRuleTarget();
    if (!target) throw new Error("no_rule_target");
    if (ruleWizard) ruleWizard.result = null;
    return startRulePicker(target, { mode: "create" });
  }
  if (message.type === "previewRuleSelector") return previewRuleSelector(message.selector);
  if (message.type === "resetRuleWizard") {
    ruleWizard = null;
    return true;
  }
  if (message.type === "previewPlatform") return previewPlatform(await activeTab(), { view: message.view });
  const tab = await activeTab();
  if (message.type === "tabStatus") {
    const origin = pageOrigin(tab?.url);
    const job = tab?.id ? articleJobs.get(tab.id) : null;
    const article = Boolean(job && job.url === tab.url);
    const adapter = origin ? platformForUrl(tab.url, { allowFixture: development }) : null;
    const matchingRules = origin ? matchRules(await rulesSnapshot(), tab.url) : [];
    return {
      notice: notices.get(tab?.id), reachable: Boolean(origin), article,
      jobKind: article ? job.kind : "",
      pageOrigin: origin, selectionEnabled: Boolean(tab?.id && selectionTools.get(tab.id) === tab.url),
      sitePreference: origin ? await sitePreference(origin) : {},
      platform: adapter,
      platformPrivate: origin && !adapter && /^https?:/i.test(tab.url) &&
        ["x.com", "twitter.com", "youtube.com", "github.com", "reddit.com", "discord.com"].some(host =>
          tab.url.includes(host)) ? true : false,
      rules: matchingRules.map(publicRule),
      general: normalizeGeneral(await readGeneral()),
      sensitive: Boolean(origin && isSensitiveUrl(tab.url)),
    };
  }
  if (message.type === "toggleSelectionTool") {
    const enabled = Boolean(tab?.id && selectionTools.get(tab.id) === tab.url);
    return { enabled: await setSelectionTool(tab, !enabled) };
  }
  if (message.type === "startArticle") return startArticle(tab);
  if (message.type === "startPlatform") return startPlatform(tab, {
    view: message.view, confirmed: message.confirmed === true,
  });
  if (message.type === "startRules") return startRules(tab, { ruleId: message.ruleId });
  if (message.type === "pickArticleRegion") return startRegionPicker(tab);
  if (message.type === "restoreArticle") {
    if (tab?.id) stopArticle(tab.id, { notify: true, clearCache: true });
    return;
  }
  if (message.type === "clearExtensionCache") {
    const count = articleCaches.size;
    articleCaches.clear();
    return count;
  }
  if (message.type === "restoreAllArticles") {
    const tabIds = [...articleJobs.keys()];
    for (const tabId of tabIds) stopArticle(tabId, { notify: true, clearCache: true });
    return tabIds.length;
  }
  if (message.type === "translateParagraph") return translateParagraph(tab);
  if (message.type === "translateSelection") {
    if (!tab?.id || !isPage(tab.url)) throw new Error("restricted_page");
    void selection(tab, false).catch(error => failTab(tab.id, error.message));
    return true;
  }
  if (message.type === "saveSitePreference") {
    const preference = await saveSitePreference(message.origin, message.preference ?? {});
    if (tab?.id && tab.url && pageOrigin(tab.url) === pageOrigin(message.origin) &&
        message.preference?.disableSelection === true && selectionTools.get(tab.id) === tab.url) {
      await setSelectionTool(tab, false).catch(() => {});
    }
    return preference;
  }
  if (message.type === "clearSitePreference") {
    if (message.origin) {
      await clearSitePreferences(message.origin);
      if (tab?.id && pageOrigin(tab.url) === pageOrigin(message.origin)) await setSelectionTool(tab, false).catch(() => {});
    } else await clearSitePreferences();
    return true;
  }
  throw new Error("unsupported");
}

browser.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") {
    void updateGuide("shown", true).then(alreadyShown => alreadyShown || openGuide()).catch(() => {});
  }
  void browser.contextMenus.removeAll().then(() => {
    browser.contextMenus.create({
      id: menuId, title: l("用译桌翻译", "Translate with TransStack"), contexts: ["selection"],
    });
    browser.contextMenus.create({
      id: paragraphMenuId, title: l("翻译指针处段落", "Translate paragraph at pointer"), contexts: ["page"],
    });
    browser.contextMenus.create({
      id: viewMenuId, title: l("翻译当前视图", "Translate current view"), contexts: ["page"],
    });
  });
});
browser.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab?.id) return;
  if (info.frameId) { void failTab(tab.id, "restricted_page"); return; }
  if (info.menuItemId === menuId) {
    void selection(tab, false, { actionId: "builtin-translate" }).catch(error => failTab(tab.id, error.message));
  } else if (info.menuItemId === paragraphMenuId) {
    void translateParagraph(tab).catch(error => failTab(tab.id, error.message));
  } else if (info.menuItemId === viewMenuId) {
    const action = platformForUrl(tab.url, { allowFixture: development })
      ? startPlatform(tab, { view: "auto" }) : startArticle(tab);
    void action.catch(error => failTab(tab.id, error.message));
  }
});
browser.commands.onCommand.addListener(async command => {
  const tab = await activeTab();
  if (!tab?.id) return;
  try {
    if (command === "translate-selection") await selection(tab, false, { actionId: "builtin-translate" });
    if (command === "translate-paragraph") await translateParagraph(tab);
    if (command === "toggle-article") {
      if (articleJobs.get(tab.id)?.article) stopArticle(tab.id, { notify: true, clearCache: true });
      else await startArticle(tab);
    }
  } catch (error) { await failTab(tab.id, error.message); }
});
browser.tabs.onRemoved.addListener(tabId => {
  clearTabState(tabId);
});
browser.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === "loading" || change.url) {
    clearTabState(tabId, { notify: true });
    void clearMark(tabId);
  }
});
browser.runtime.onConnect.addListener(port => {
  const { sender } = port;
  const tabId = sender?.tab?.id;
  if (sender?.id !== browser.runtime.id || sender.frameId !== 0 || !isPage(sender.url) || !tabId) return;
  const article = articleJobs.get(tabId);
  if (article?.id === port.name) {
    port.onDisconnect.addListener(() => {
      if (articleJobs.get(tabId) === article) stopArticle(tabId, { notify: false, clearCache: true });
    });
    return;
  }
  const session = selectionSessions.get(tabId);
  const setup = selectionSetups.get(tabId);
  if (session?.panelId === port.name || setup?.id === port.name) {
    port.onDisconnect.addListener(() => {
      if (selectionSessions.get(tabId) === session || selectionSetups.get(tabId) === setup) {
        closeSelection(tabId, { notify: false });
      }
    });
  }
});

browser.runtime.onMessage.addListener((message, sender, reply) => {
  if (!message || sender.id !== browser.runtime.id) return false;
  const result = isTrustedPage(sender.url) ? trusted(message) : fromPage(message, sender);
  Promise.resolve(result).then(value => reply({ ok: true, value }), error => reply({
    ok: false, code: error.message, ...(error.terminal ? { terminal: true } : {}),
    ...(error.httpStatus ? { httpStatus: error.httpStatus } : {}),
  }));
  return true;
});
