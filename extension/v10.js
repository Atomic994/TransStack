export const RULE_SCHEMA = "transstack.site-rules.v1";
export const RULE_VERSION = 1;
export const MAX_RULES = 50;
export const MAX_RULE_ROOTS = 20;
export const MAX_RULE_BLOCKS = 120;
export const MAX_PLATFORM_ITEMS = 60;
export const MAX_SELECTOR_LENGTH = 320;
export const MAX_RULE_IMPORT_BYTES = 100_000;
export const DEFAULT_MODIFIER_CLICK = "ctrlOrMeta";
export const PLATFORM_IDS = Object.freeze(["x", "youtube", "github", "reddit", "discord"]);

export const MODIFIER_PRESETS = Object.freeze({
  ctrlOrMeta: { ctrl: true, meta: true, alt: false, shift: false },
  alt: { ctrl: false, meta: false, alt: true, shift: false },
  ctrlOrMetaShift: { ctrl: true, meta: true, alt: false, shift: true },
  altShift: { ctrl: false, meta: false, alt: true, shift: true },
  off: { ctrl: false, meta: false, alt: false, shift: false },
});

export function modifierLabel(key, chinese = true) {
  const labels = {
    ctrlOrMeta: chinese ? "Ctrl / ⌘ + 点击" : "Ctrl / ⌘ + click",
    alt: chinese ? "Alt + 点击" : "Alt + click",
    ctrlOrMetaShift: chinese ? "Ctrl / ⌘ + Shift + 点击" : "Ctrl / ⌘ + Shift + click",
    altShift: chinese ? "Alt + Shift + 点击" : "Alt + Shift + click",
    off: chinese ? "关闭" : "Off",
  };
  return labels[key] ?? labels[DEFAULT_MODIFIER_CLICK];
}

export function normalizeGeneral(value = {}) {
  const platforms = {};
  for (const id of PLATFORM_IDS) {
    const source = value?.platforms && typeof value.platforms === "object" && !Array.isArray(value.platforms)
      ? value.platforms[id] ?? {} : {};
    const sourceLanguage = typeof source.sourceLanguage === "string" &&
      (source.sourceLanguage === "auto" || /^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/.test(source.sourceLanguage))
      ? source.sourceLanguage : "auto";
    const targetLanguage = typeof source.targetLanguage === "string" &&
      /^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/.test(source.targetLanguage) ? source.targetLanguage : "";
    platforms[id] = {
      enabled: source.enabled !== false,
      sourceLanguage,
      targetLanguage,
      displayMode: ["bilingual", "translation"].includes(source.displayMode) ? source.displayMode : "bilingual",
      confirmBeforeTranslate: source.confirmBeforeTranslate !== false,
      maxItems: Math.max(1, Math.min(MAX_PLATFORM_ITEMS, Math.trunc(Number(source.maxItems) || MAX_PLATFORM_ITEMS))),
      maxCharacters: Math.max(500, Math.min(50_000, Math.trunc(Number(source.maxCharacters) || 12_000))),
      includeReplies: source.includeReplies !== false,
      imageOcr: source.imageOcr === true,
      skipCode: source.skipCode !== false,
      skipQuotes: source.skipQuotes !== false,
    };
  }
  return {
    modifierClick: Object.hasOwn(MODIFIER_PRESETS, value?.modifierClick)
      ? value.modifierClick : DEFAULT_MODIFIER_CLICK,
    platforms,
  };
}

export function resolvePlatformPreferences(settings = {}, preference = {}, current = {}, directory = {}) {
  const sourceLanguage = typeof preference.sourceLanguage === "string" && preference.sourceLanguage &&
      preference.sourceLanguage !== "auto"
    ? preference.sourceLanguage
    : typeof settings.sourceLanguage === "string" && settings.sourceLanguage && settings.sourceLanguage !== "auto"
      ? settings.sourceLanguage : "auto";
  const targetLanguage = [preference.targetLanguage, settings.targetLanguage, current.language, directory.target]
    .find(value => typeof value === "string" && value) ?? "";
  const displayMode = ["original", "bilingual", "translation"].includes(preference.displayMode)
    ? preference.displayMode
    : ["bilingual", "translation"].includes(settings.displayMode) ? settings.displayMode : "bilingual";
  return { sourceLanguage, targetLanguage, displayMode };
}

export function matchesModifierClick(event, preset = DEFAULT_MODIFIER_CLICK) {
  const config = MODIFIER_PRESETS[preset] ?? MODIFIER_PRESETS[DEFAULT_MODIFIER_CLICK];
  if (!event || event.button !== 0 || event.defaultPrevented || preset === "off") return false;
  const ctrl = Boolean(event.ctrlKey), meta = Boolean(event.metaKey);
  const alt = Boolean(event.altKey), shift = Boolean(event.shiftKey);
  if (config.ctrl && config.meta) {
    if ((!ctrl && !meta) || (ctrl && meta) || alt !== config.alt || shift !== config.shift) return false;
    return true;
  }
  return ctrl === config.ctrl && meta === config.meta && alt === config.alt && shift === config.shift;
}

const PLATFORM_DEFINITIONS = [
  {
    id: "x",
    label: "X / Twitter",
    hosts: ["x.com", "twitter.com", "mobile.x.com", "mobile.twitter.com"],
    privatePatterns: [/^\/(?:messages|i\/chat)(?:\/|$)/i, /^\/settings(?:\/|$)/i],
    itemSelector: 'article[data-testid="tweet"]',
    textSelector: '[data-testid="tweetText"]',
    excludeSelector: [
      "nav", "aside", "form", "input", "textarea", "select", "button", "pre", "code",
      '[role="dialog"]', '[role="navigation"]', "[hidden]", "[inert]", '[aria-hidden="true"]',
    ].join(","),
  },
  {
    id: "youtube",
    label: "YouTube",
    hosts: ["youtube.com", "www.youtube.com", "m.youtube.com"],
    privatePatterns: [/^\/(?:feed\/history|account|signin|login|premium)(?:\/|$)/i],
    itemSelector: "#title h1 yt-formatted-string, #description-inline-expander, ytd-comment-view-model, ytd-comment-thread-renderer",
    textSelector: "yt-formatted-string, #description, #content-text",
    excludeSelector: [
      "nav", "form", "input", "textarea", "select", "button", "pre", "code",
      "#chat", "ytd-live-chat-frame", "[hidden]", "[inert]", '[aria-hidden="true"]',
      '[role="dialog"]', '[role="navigation"]', ".ytp-caption-window-container",
    ].join(","),
  },
  {
    id: "github",
    label: "GitHub",
    hosts: ["github.com", "gist.github.com"],
    privatePatterns: [/^\/(?:settings|notifications|messages|login|signup|session|account)(?:\/|$)/i],
    itemSelector: '.markdown-body, .comment-body, [data-testid="issue-body"], .js-comment-body',
    textSelector: "",
    excludeSelector: [
      "nav", "aside", "header", "footer", "form", "input", "textarea", "select", "button",
      "pre", "code", "kbd", "samp", "table", "script", "style", "noscript", "template", "iframe",
      "svg", "canvas", "[hidden]", "[inert]", '[aria-hidden="true"]', '[role="dialog"]',
      '[role="navigation"]', '[contenteditable]:not([contenteditable="false"])',
    ].join(","),
  },
  {
    id: "reddit",
    label: "Reddit",
    hosts: ["reddit.com", "www.reddit.com", "old.reddit.com", "new.reddit.com", "sh.reddit.com"],
    privatePatterns: [/^\/(?:message|chat|settings|account|login|register)(?:\/|$)/i],
    itemSelector: 'shreddit-post, shreddit-comment, [data-testid="post-container"], [data-testid="comment"]',
    textSelector: 'h1[slot="title"], [slot="text-body"], [data-testid="post-content"], .md',
    excludeSelector: [
      "nav", "aside", "form", "input", "textarea", "select", "button", "pre", "code",
      "script", "style", "noscript", "template", "iframe", "svg", "canvas",
      "blockquote", "[hidden]", "[inert]", '[aria-hidden="true"]', '[role="dialog"]', '[role="navigation"]',
      "faceplate-tracker[data-testid='comment_controls']",
    ].join(","),
  },
  {
    id: "discord",
    label: "Discord",
    hosts: ["discord.com", "ptb.discord.com", "canary.discord.com"],
    privatePatterns: [/^\/channels\/@me(?:\/|$)/i, /^\/(?:login|register|developers|settings)(?:\/|$)/i],
    itemSelector: 'li[id^="chat-messages-"], [id^="chat-messages-"]',
    textSelector: '[id^="message-content-"]',
    excludeSelector: [
      "nav", "aside", "form", "input", "textarea", "select", "button", "pre", "code",
      "[hidden]", "[inert]", '[aria-hidden="true"]', '[role="dialog"]', '[role="navigation"]',
      '[aria-label*="Direct Message"]',
    ].join(","),
  },
];

const PLATFORM_BY_ID = new Map(PLATFORM_DEFINITIONS.map(item => [item.id, item]));

function publicPlatform(definition) {
  return {
    id: definition.id,
    label: definition.label,
    itemSelector: definition.itemSelector,
    textSelector: definition.textSelector,
    excludeSelector: definition.excludeSelector,
  };
}

export function platformForUrl(value, { allowFixture = false } = {}) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!["https:", "http:"].includes(url.protocol)) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (allowFixture && ["localhost", "127.0.0.1"].includes(host)) {
    const fixture = /^\/__fixtures\/v10-([a-z]+)\.html$/.exec(url.pathname)?.[1];
    const definition = fixture ? PLATFORM_BY_ID.get(fixture) : null;
    return definition ? publicPlatform(definition) : null;
  }
  for (const definition of PLATFORM_DEFINITIONS) {
    const hosts = definition.hosts.map(item => item.replace(/^www\./, ""));
    if (!hosts.includes(host)) continue;
    const candidate = url.pathname + url.search;
    if (definition.privatePatterns.some(pattern => pattern.test(candidate))) return null;
    return publicPlatform(definition);
  }
  return null;
}

const SENSITIVE_SEGMENTS = new Set([
  "checkout", "payment", "payments", "pay", "billing", "wallet", "purchase", "subscribe",
  "login", "signin", "sign-in", "signup", "sign-up", "register", "oauth", "authorize",
  "mfa", "2fa", "password", "reset-password", "forgot-password", "verify",
]);

export function isSensitiveUrl(value) {
  let url;
  try { url = new URL(value); } catch { return true; }
  if (!["https:", "http:"].includes(url.protocol)) return true;
  const segments = url.pathname.split("/").filter(Boolean).map(part => {
    try { return decodeURIComponent(part).toLowerCase(); } catch { return part.toLowerCase(); }
  });
  if (segments.some(segment => SENSITIVE_SEGMENTS.has(segment) || segment.startsWith("password-"))) return true;
  return /(?:^|[/_-])(?:checkout|payment|password|credit-card|card-number)(?:$|[/_-])/i.test(url.pathname);
}

function hasControlCharacter(value) {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

export function selectorProblem(value) {
  if (typeof value !== "string" || !value.trim()) return "invalid_selector";
  const selector = value.trim();
  if (selector.length > MAX_SELECTOR_LENGTH) return "selector_too_long";
  if (hasControlCharacter(selector) || /[{};<]/u.test(selector) || /@import|url\s*\(|javascript:/i.test(selector)) {
    return "invalid_selector";
  }
  if (/^(?:\*|html|body|:root)$/i.test(selector)) return "selector_too_broad";
  if (/^[a-z][a-z0-9-]*$/i.test(selector)) return "selector_too_broad";
  if (/(?:^|[\s>+~,(])(?:input|textarea|select|form)(?=$|[\s>+~.#[:])/i.test(selector) ||
      /\[[^\]]*(?:type\s*=\s*["']?password|autocomplete\s*=\s*["']?cc-|data-payment|data-card|name\s*=\s*["']?cc-)/i
        .test(selector)) {
    return "sensitive_selector";
  }
  return "";
}

function ruleFailure(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function allowedLanguage(language, languages) {
  if (typeof language !== "string" || !language) return false;
  if (!languages) return /^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/.test(language);
  return languages instanceof Set ? languages.has(language) : languages.includes(language);
}

export function normalizeHost(value) {
  let raw = String(value ?? "").trim();
  if (!raw) throw ruleFailure("invalid_host");
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) || /[/?#]/.test(raw)) {
    try {
      const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
      raw = url.hostname;
    } catch { throw ruleFailure("invalid_host"); }
  }
  raw = raw.toLowerCase().replace(/^www\./, "").replace(/\.$/, "").replace(/^\*\./, "");
  if (!raw || raw.length > 253 || raw.includes("..") || raw.startsWith(".") || raw.endsWith(".")) {
    throw ruleFailure("invalid_host");
  }
  if (!raw.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) {
    throw ruleFailure("invalid_host");
  }
  return raw;
}

export function normalizePathPrefix(value) {
  let raw = String(value ?? "/").trim();
  if (!raw) return "/";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try { raw = new URL(raw).pathname; } catch { throw ruleFailure("invalid_path"); }
  }
  raw = raw.split(/[?#]/, 1)[0];
  if (!raw.startsWith("/")) raw = "/" + raw;
  raw = raw.replace(/\/+/g, "/");
  if (raw.length > 200 || hasControlCharacter(raw) || /[<>]/u.test(raw)) throw ruleFailure("invalid_path");
  if (raw.length > 1) raw = raw.replace(/\/$/, "");
  return raw || "/";
}

export function ruleLanguages(languages) {
  if (!languages) return null;
  return languages instanceof Set ? languages : new Set(languages);
}

export function normalizeRule(input, { languages = null, idFactory = null, now = Date.now(), existing = null } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw ruleFailure("invalid_rule");
  const allowed = ruleLanguages(languages);
  const id = typeof input.id === "string" && /^[A-Za-z0-9_-]{1,48}$/.test(input.id)
    ? input.id
    : idFactory ? String(idFactory()) : "";
  if (!/^[A-Za-z0-9_-]{1,48}$/.test(id)) throw ruleFailure("invalid_rule_id");
  const host = normalizeHost(input.host);
  const pathPrefix = normalizePathPrefix(input.pathPrefix);
  const selector = typeof input.selector === "string" ? input.selector.trim() : "";
  const problem = selectorProblem(selector);
  if (problem) throw ruleFailure(problem);
  const sourceLanguage = input.sourceLanguage === undefined ? "auto" : input.sourceLanguage;
  if (sourceLanguage !== "auto" && !allowedLanguage(sourceLanguage, allowed)) {
    throw ruleFailure("invalid_language");
  }
  const targetLanguage = input.targetLanguage;
  if (!allowedLanguage(targetLanguage, allowed) || targetLanguage === "auto") throw ruleFailure("invalid_language");
  const displayMode = ["bilingual", "translation"].includes(input.displayMode) ? input.displayMode : "bilingual";
  const scope = ["paragraph", "region"].includes(input.scope) ? input.scope : "region";
  const name = typeof input.name === "string" && input.name.trim()
    ? input.name.trim().slice(0, 60) : `${host}${pathPrefix === "/" ? "" : pathPrefix}`.slice(0, 60);
  const created = Number.isFinite(existing?.createdAt) ? existing.createdAt
    : Number.isFinite(input.createdAt) ? input.createdAt : now;
  return {
    id, name, host, pathPrefix, selector, sourceLanguage, targetLanguage,
    displayMode, scope, includeDynamic: input.includeDynamic !== false,
    enabled: input.enabled !== false, createdAt: created, updatedAt: now,
  };
}

export function normalizeRules(input, options = {}) {
  const source = Array.isArray(input) ? input : Array.isArray(input?.rules) ? input.rules : null;
  if (!source) throw ruleFailure("invalid_rules");
  if (source.length > MAX_RULES) throw ruleFailure("too_many_rules");
  const seen = new Set();
  return source.map(item => {
    const rule = normalizeRule(item, options);
    if (seen.has(rule.id)) throw ruleFailure("duplicate_rule");
    seen.add(rule.id);
    return rule;
  });
}

export function serializeRules(rules, now = Date.now()) {
  return JSON.stringify({
    schema: RULE_SCHEMA,
    version: RULE_VERSION,
    exportedAt: new Date(now).toISOString(),
    rules,
  }, null, 2);
}

export function parseRuleImport(value, options = {}) {
  const text = typeof value === "string" ? value : JSON.stringify(value ?? null);
  if (new TextEncoder().encode(text).length > MAX_RULE_IMPORT_BYTES) throw ruleFailure("import_too_large");
  let parsed;
  try { parsed = typeof value === "string" ? JSON.parse(value) : value; }
  catch { throw ruleFailure("invalid_import"); }
  if (!parsed || typeof parsed !== "object") throw ruleFailure("invalid_import");
  if (Array.isArray(parsed)) {
    if (parsed.length > MAX_RULES) throw ruleFailure("too_many_rules");
    return normalizeRules(parsed, options);
  }
  if (parsed.schema !== RULE_SCHEMA || parsed.version !== RULE_VERSION) throw ruleFailure("unsupported_import");
  return normalizeRules(parsed.rules, options);
}

export function hostMatches(ruleHost, urlHost) {
  const rule = String(ruleHost ?? "").toLowerCase().replace(/^www\./, "");
  const host = String(urlHost ?? "").toLowerCase().replace(/^www\./, "");
  return Boolean(rule && host && (host === rule || host.endsWith("." + rule)));
}

export function pathMatches(prefix, pathname) {
  const rulePath = normalizePathPrefix(prefix);
  const path = pathname || "/";
  return rulePath === "/" || path === rulePath || path.startsWith(rulePath + "/");
}

export function matchRules(rules, value) {
  if (!Array.isArray(rules) || isSensitiveUrl(value)) return [];
  let url;
  try { url = new URL(value); } catch { return []; }
  return rules.filter(rule => rule?.enabled !== false && hostMatches(rule.host, url.hostname) &&
    pathMatches(rule.pathPrefix, url.pathname)).sort((left, right) => {
    const leftPath = left.pathPrefix === "/" ? 0 : left.pathPrefix.length;
    const rightPath = right.pathPrefix === "/" ? 0 : right.pathPrefix.length;
    return rightPath - leftPath || (right.updatedAt ?? 0) - (left.updatedAt ?? 0);
  });
}

export function technicalTokens(text) {
  const value = String(text ?? "");
  const patterns = [
    /\b\d{1,4}(?:\.\d+)?\s*[–—-]\s*\d{1,4}(?:\.\d+)?\s*(?:V|W|mA|Hz|K|lm)\b/gi,
    /\b\d{1,4}(?:\.\d+)?\s*(?:V|W|mA|Hz|K|lm)\b/gi,
    /\b[A-Za-z]{1,6}[-_]?\d{1,5}[A-Za-z]?\b/g,
  ];
  const spans = [];
  for (const pattern of patterns) {
    for (const match of value.matchAll(pattern)) {
      const token = match[0].trim();
      if (!/[A-Za-z]/.test(token) || !/\d/.test(token)) continue;
      spans.push({ token, start: match.index, end: match.index + match[0].length });
    }
  }
  spans.sort((left, right) => left.start - right.start || (right.end - right.start) - (left.end - left.start));
  const selected = [];
  for (const span of spans) {
    if (selected.some(item => span.start < item.end && span.end > item.start)) continue;
    selected.push(span);
  }
  const seen = new Set();
  const output = [];
  for (const span of selected.sort((left, right) => left.start - right.start)) {
    if (seen.has(span.token)) continue;
    seen.add(span.token);
    output.push(span.token);
  }
  return output;
}

export function preserveTechnicalTokens(source, translation) {
  const result = typeof translation === "string" ? translation : "";
  if (!result.trim()) return result;
  const missing = technicalTokens(source).filter(token => !result.includes(token));
  if (!missing.length) return result;
  return `${result} ${missing.join(" · ")}`;
}

const TRADITIONAL_HAN = /[這們說國學開車書語漢門見東時實經對現後從與體發電認]/u;
const SIMPLIFIED_HAN = /[这为个说国学开车书语汉门见东时实经对现后从与体发电认]/u;

function latinLanguage(value) {
  const lower = value.toLowerCase();
  const words = lower.match(/\p{L}+/gu) ?? [];
  if (words.length < 3) return null;
  const tokens = new Set(words);
  const scores = { en: 0, fr: 0, de: 0 };
  const stop = {
    en: ["the", "and", "is", "are", "of", "to", "in", "that", "for", "with", "this", "you", "it", "as", "be", "on", "have", "not", "but", "from", "or", "an", "by", "at", "was", "were", "will"],
    fr: ["le", "la", "les", "des", "une", "est", "dans", "pour", "que", "qui", "avec", "pas", "sur", "ce", "cette", "sont", "du", "au", "aux", "et", "ne", "se", "il", "elle", "nous", "vous", "ils", "elles", "un"],
    de: ["der", "die", "das", "und", "ist", "nicht", "ein", "eine", "mit", "für", "auf", "den", "dem", "des", "sich", "werden", "wird", "von", "zu", "im", "bei", "aus", "als", "auch", "diese", "dieser", "dieses", "erklärt", "beschreibt"],
  };
  for (const [language, list] of Object.entries(stop)) {
    for (const word of list) if (tokens.has(word)) scores[language] += word.length >= 4 ? 2 : 1;
  }
  if (/[àâçéèêëîïôùûüÿœ]/u.test(lower)) scores.fr += 4;
  if (/[äöüß]/u.test(lower)) scores.de += 4;
  const ranked = Object.entries(scores).sort((left, right) => right[1] - left[1]);
  if (!ranked[0][1]) return null;
  if (ranked[0][1] === ranked[1][1]) return null;
  return ranked[0][0];
}

export function detectLanguage(original) {
  const value = String(original ?? "").normalize("NFKC")
    .replace(/https?:\/\/\S+/g, " ").replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, " ").slice(0, 4000);
  const kana = value.match(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0;
  if (kana > 0) return "ja";
  const hangul = value.match(/\p{Script=Hangul}/gu)?.length ?? 0;
  if (hangul > 0) return "ko";
  const han = value.match(/\p{Script=Han}/gu)?.length ?? 0;
  const letters = value.match(/\p{L}/gu)?.length ?? 0;
  if (han >= 2 && han / Math.max(letters, 1) >= 0.2) {
    const traditional = TRADITIONAL_HAN.test(value);
    const simplified = SIMPLIFIED_HAN.test(value);
    if (traditional && !simplified) return "zh-TW";
    return "zh-CN";
  }
  return latinLanguage(value);
}

export function normalizeCueText(value) {
  const clean = String(value ?? "").replace(/\s+/gu, " ").trim();
  const graphemes = Array.from(clean);
  return graphemes.length > 4000 ? graphemes.slice(0, 4000).join("").trim() : clean;
}

export function contentFingerprint(value) {
  const input = String(value ?? "");
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < input.length; index++) {
    const code = input.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ (code + index), 0x85ebca6b);
  }
  first = (first ^ (first >>> 16)) >>> 0;
  second = (second ^ (second >>> 13)) >>> 0;
  return `${first.toString(16).padStart(8, "0")}${second.toString(16).padStart(8, "0")}`;
}

export function normalizeItemId(value) {
  return String(value ?? "").trim().replace(/[^A-Za-z0-9:_-]/gu, "").slice(0, 160);
}

export function itemSignature({
  platform, itemId, sourceLanguage, targetLanguage, contentHash, terminologyVersion,
} = {}) {
  return [
    String(platform ?? ""), normalizeItemId(itemId), String(sourceLanguage ?? "auto"),
    String(targetLanguage ?? ""), String(contentHash ?? ""), String(terminologyVersion ?? ""),
  ].join("|");
}

export function updateCueTimeline(timeline, observation) {
  const base = timeline && typeof timeline === "object" && timeline.entries
    ? timeline : { sequence: 0, activeId: "", entries: {} };
  const entries = { ...base.entries };
  const text = normalizeCueText(observation?.text);
  const rawTime = Number(observation?.currentTime);
  const time = Number.isFinite(rawTime) ? Math.max(0, rawTime) : 0;
  const active = base.activeId ? entries[base.activeId] : null;
  if (!text) {
    if (active) {
      entries[active.id] = {
        ...active,
        endTime: Math.max(active.startTime, active.lastSeenTime ?? time),
      };
    }
    return { timeline: { ...base, entries, activeId: "" }, active: null, changed: false, reused: false };
  }
  const key = text.toLocaleLowerCase();
  if (active && active.key === key) {
    const updated = { ...active, lastSeenTime: time };
    entries[active.id] = updated;
    return { timeline: { ...base, entries, activeId: active.id }, active: updated, changed: false, reused: false };
  }
  if (active) {
    const end = time >= (active.lastSeenTime ?? active.startTime)
      ? time : (active.lastSeenTime ?? active.startTime);
    entries[active.id] = { ...active, endTime: Math.max(active.startTime, end) };
  }
  const existing = Object.values(entries).find(entry => entry.key === key);
  if (existing) {
    const updated = { ...existing, lastSeenTime: time };
    entries[existing.id] = updated;
    return { timeline: { ...base, entries, activeId: existing.id }, active: updated, changed: false, reused: true };
  }
  const sequence = (base.sequence ?? 0) + 1;
  const id = `c${sequence}`;
  const entry = {
    id, key, text, contentHash: contentFingerprint(text),
    startTime: time, endTime: null, lastSeenTime: time, state: "pending",
  };
  entries[id] = entry;
  return {
    timeline: { sequence, activeId: id, entries },
    active: entry, changed: true, reused: false,
  };
}
