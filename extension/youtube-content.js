(() => {
  if (globalThis.__transstackYoutubeV10) return;
  globalThis.__transstackYoutubeV10 = true;
  const browser = globalThis.browser ?? globalThis.chrome;
  const l = (zh, en) => /^(?:zh|yue)(?:-|$)/i.test(navigator.language ?? "") ? zh : en;
  const CAPTION_SELECTOR = ".ytp-caption-window-container .ytp-caption-segment";
  const ITEM_EXCLUDE = [
    "nav", "form", "input", "textarea", "select", "button", "pre", "code", "script", "style",
    "noscript", "template", "iframe", "svg", "canvas", "#chat", "ytd-live-chat-frame", "[hidden]", "[inert]",
    '[aria-hidden="true"]', '[role="dialog"]', '[role="navigation"]', ".ytp-caption-window-container",
    "[data-transstack-overlay]",
  ].join(",");
  const TRADITIONAL_HAN = /[這們說國學開車書語漢門見東時實經對現後從與體發電認]/u;
  const SIMPLIFIED_HAN = /[这为个说国学开车书语汉门见东时实经对现后从与体发电认]/u;

  const rpc = async message => {
    const reply = await browser.runtime.sendMessage(message);
    if (!reply?.ok) {
      const error = new Error(reply?.code ?? "interrupted");
      if (reply?.terminal) error.terminal = true;
      if (reply?.httpStatus) error.httpStatus = reply.httpStatus;
      throw error;
    }
    return reply.value;
  };
  const styles = new CSSStyleSheet();
  styles.replaceSync(`
    :host { all:initial; position:absolute; inset:0; pointer-events:none; color-scheme:dark; }
    .layer { position:absolute; inset:0; z-index:2147483640; pointer-events:none;
      font:13px/1.5 system-ui,sans-serif; text-align:start; unicode-bidi:isolate; }
    .toolbar { position:absolute; inset-block-start:14px; inset-inline-end:14px; pointer-events:auto;
      box-sizing:border-box; width:min(370px,calc(100% - 28px)); max-height:56%; overflow:auto; padding:10px;
      border:1px solid #405677; border-radius:11px; background:#111a2bea; color:#ecf2ff;
      box-shadow:0 6px 24px #0008; }
    .caption-card { position:absolute; inset-inline:8%; inset-block-end:16%; pointer-events:auto;
      box-sizing:border-box; padding:10px 12px; border:1px solid #496388; border-radius:10px;
      background:#0f1729e8; color:#f4f7ff; box-shadow:0 4px 20px #0009; unicode-bidi:isolate; }
    .caption-card[hidden], .toolbar [hidden] { display:none !important; }
    .caption-original { margin:0; color:#c9d6ec; white-space:pre-wrap; overflow-wrap:anywhere; }
    .caption-translation { margin:5px 0 0; color:#fff; font-size:15px; font-weight:600;
      white-space:pre-wrap; overflow-wrap:anywhere; }
    .meta { color:#b2c3df; font-size:11px; margin:4px 0 0; overflow-wrap:anywhere; }
    .status { color:#c3d4ee; font-size:12px; margin:6px 0 0; white-space:pre-wrap; overflow-wrap:anywhere; }
    .row { display:flex; flex-wrap:wrap; gap:4px; margin-top:6px; }
    button { font:inherit; font-size:12px; cursor:pointer; min-height:28px; padding:2px 7px; border-radius:6px;
      border:1px solid #466390; background:#233554; color:#e2ecff; }
    button[aria-pressed="true"] { background:#a9c8ff; border-color:#a9c8ff; color:#0d192c; }
    button:disabled { opacity:.55; cursor:default; }
    .item-card { box-sizing:border-box; margin:8px 0; padding:9px 11px; border:1px solid #c8d8ef;
      border-radius:9px; background:#f8fbff; color:#24334d; box-shadow:0 2px 8px #1d3c6314; }
    .item-card .translation { margin:6px 0 0; white-space:pre-wrap; overflow-wrap:anywhere; color:#1f4278; }
    .item-card .meta { color:#53678a; }
    .item-card button { color:#244c8c; background:#edf4ff; border-color:#c7d8ef; }
    .item-card button[aria-pressed="true"] { background:#2f64bd; border-color:#2f64bd; color:#fff; }
    @media (max-width:620px) {
      .toolbar { inset-block-start:8px; inset-inline-end:8px; width:min(300px,calc(100% - 16px)); }
      .caption-card { inset-inline:4%; inset-block-end:18%; }
    }
  `);
  const itemStyles = new CSSStyleSheet();
  itemStyles.replaceSync(`
    :host { all:initial; color-scheme:light dark; }
    .card { box-sizing:border-box; display:block; margin:8px 0; padding:9px 11px; border:1px solid #c8d8ef;
      border-radius:9px; background:#f8fbff; color:#24334d; font:13px/1.5 system-ui,sans-serif;
      text-align:start; unicode-bidi:isolate; }
    :host([hidden]) { display:none !important; }
    .head { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
    .meta { color:#53678a; font-size:11px; }
    .translation { margin:6px 0 0; white-space:pre-wrap; overflow-wrap:anywhere; color:#1f4278; }
    .row { display:flex; flex-wrap:wrap; gap:4px; margin-top:6px; }
    button { font:inherit; font-size:12px; cursor:pointer; min-height:28px; padding:2px 7px; border-radius:6px;
      border:1px solid #c7d8ef; background:#edf4ff; color:#244c8c; }
    button[aria-pressed="true"] { background:#2f64bd; border-color:#2f64bd; color:#fff; }
    button:disabled { opacity:.55; cursor:default; }
    button[hidden] { display:none !important; }
    @media (prefers-color-scheme:dark) {
      .card { background:#182338; color:#e6eefc; border-color:#405677; }
      .meta { color:#aebfd8; } .translation { color:#cfe0ff; }
      button { color:#d8e6ff; background:#243650; border-color:#43638e; }
      button[aria-pressed="true"] { color:#0d192c; background:#a9c8ff; border-color:#a9c8ff; }
    }
  `);

  let task;

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function button(text, click) {
    const node = el("button", text);
    node.type = "button";
    node.addEventListener("click", event => { if (event.isTrusted) void click(event); });
    return node;
  }
  function hostElement(kind, content, sheet = styles) {
    const host = el("div");
    host.dataset.transstackOverlay = kind;
    const shadow = host.attachShadow({ mode: "closed" });
    shadow.adoptedStyleSheets = [sheet];
    shadow.append(content);
    return { host, shadow };
  }
  function normalizeCueText(value) {
    const clean = String(value ?? "").replace(/\s+/gu, " ").trim();
    const chars = Array.from(clean);
    return chars.length > 4000 ? chars.slice(0, 4000).join("").trim() : clean;
  }
  function contentFingerprint(value) {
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
  function normalizeItemId(value) {
    return String(value ?? "").trim().replace(/[^A-Za-z0-9:_-]/gu, "").slice(0, 160);
  }
  function stableItemId(node) {
    for (const attribute of ["data-comment-id", "data-item-id", "data-post-id", "data-id"]) {
      const value = node.getAttribute?.(attribute);
      if (value) return normalizeItemId(value);
    }
    const holder = node.closest?.('[id^="comment-"],[id^="content-"],[data-comment-id]');
    return normalizeItemId(holder?.id ?? node.id ?? "");
  }
  function itemIdentity(current, node, text) {
    const contentHash = contentFingerprint(text);
    const itemId = stableItemId(node) || `content-${contentHash}`;
    const itemKey = `youtube:${itemId}`;
    const signature = [
      "youtube", itemId, current.sourceLanguage || "auto", current.languageCode || current.language || "",
      contentHash, current.terminologyVersion || "",
    ].join("|");
    return { itemId, itemKey, contentHash, signature };
  }
  function detectLanguageLocal(original) {
    const value = String(original ?? "").normalize("NFKC")
      .replace(/https?:\/\/\S+/g, " ").replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, " ").slice(0, 4000);
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value)) return "ja";
    if (/\p{Script=Hangul}/u.test(value)) return "ko";
    const han = value.match(/\p{Script=Han}/gu)?.length ?? 0;
    const letters = value.match(/\p{L}/gu)?.length ?? 0;
    if (han >= 2 && han / Math.max(letters, 1) >= 0.2) {
      return TRADITIONAL_HAN.test(value) && !SIMPLIFIED_HAN.test(value) ? "zh-TW" : "zh-CN";
    }
    const lower = value.toLowerCase();
    const words = lower.match(/\p{L}+/gu) ?? [];
    if (words.length < 3) return "";
    const tokens = new Set(words);
    const scores = { en: 0, fr: 0, de: 0 };
    const sets = {
      en: ["the", "and", "is", "are", "of", "to", "in", "that", "for", "with", "this", "you", "it", "as", "be", "on", "have", "not", "but", "from"],
      fr: ["le", "la", "les", "des", "une", "est", "dans", "pour", "que", "qui", "avec", "pas", "sur", "ce", "cette", "sont", "du", "au", "et", "ne", "se", "un"],
      de: ["der", "die", "das", "und", "ist", "nicht", "ein", "eine", "mit", "für", "auf", "den", "dem", "des", "sich", "werden", "wird", "von", "zu", "im", "bei", "als", "auch"],
    };
    for (const [language, list] of Object.entries(sets)) {
      for (const word of list) if (tokens.has(word)) scores[language] += word.length >= 4 ? 2 : 1;
    }
    if (/[àâçéèêëîïôùûüÿœ]/u.test(lower)) scores.fr += 4;
    if (/[äöüß]/u.test(lower)) scores.de += 4;
    const ranked = Object.entries(scores).sort((left, right) => right[1] - left[1]);
    return ranked[0][1] && ranked[0][1] > ranked[1][1] ? ranked[0][0] : "";
  }
  function visible(node) {
    if (!node?.isConnected) return false;
    for (let current = node; current && current !== document.documentElement; current = current.parentElement) {
      if (current.matches?.('[aria-hidden="true"],[hidden],[inert]')) return false;
      const style = getComputedStyle(current);
      if (style.display === "none" || style.visibility !== "visible" ||
          Number(style.opacity) === 0 || style.contentVisibility === "hidden") return false;
    }
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }
  function nearViewport(node, margin = 320) {
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom >= -margin && rect.top <= innerHeight + margin &&
      rect.right > 0 && rect.left < innerWidth;
  }
  function inViewport(node) {
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight &&
      rect.right > 0 && rect.left < innerWidth;
  }
  function formatTime(seconds) {
    const value = Math.max(0, Number(seconds) || 0);
    const minutes = Math.floor(value / 60);
    const rest = Math.floor(value % 60).toString().padStart(2, "0");
    return `${minutes}:${rest}`;
  }
  function updateTimeline(timeline, observation) {
    const base = timeline?.entries ? timeline : { sequence: 0, activeId: "", entries: {} };
    const entries = { ...base.entries };
    const text = normalizeCueText(observation?.text);
    const rawTime = Number(observation?.currentTime);
    const time = Number.isFinite(rawTime) ? Math.max(0, rawTime) : 0;
    const active = base.activeId ? entries[base.activeId] : null;
    if (!text) {
      if (active) entries[active.id] = { ...active, endTime: Math.max(active.startTime, active.lastSeenTime ?? time) };
      return { timeline: { ...base, entries, activeId: "" }, active: null, changed: false, reused: false };
    }
    const key = text.toLocaleLowerCase();
    if (active && active.key === key) {
      const updated = { ...active, lastSeenTime: time };
      entries[active.id] = updated;
      return { timeline: { ...base, entries, activeId: active.id }, active: updated, changed: false, reused: false };
    }
    if (active) {
      const end = time >= (active.lastSeenTime ?? active.startTime) ? time : (active.lastSeenTime ?? active.startTime);
      entries[active.id] = { ...active, endTime: Math.max(active.startTime, end) };
    }
    const existing = Object.values(entries).find(entry => entry.key === key);
    if (existing) {
      const updated = { ...existing, lastSeenTime: time };
      entries[existing.id] = updated;
      return { timeline: { ...base, entries, activeId: existing.id }, active: updated, changed: false, reused: true };
    }
    const sequence = (base.sequence ?? 0) + 1;
    const id = `t${sequence}`;
    const entry = {
      id, key, text, contentHash: contentFingerprint(text), startTime: time, endTime: null, lastSeenTime: time,
    };
    entries[id] = entry;
    return { timeline: { sequence, activeId: id, entries }, active: entry, changed: true, reused: false };
  }
  function active(current) {
    return task === current && current.url === location.href && current.host.isConnected;
  }
  function playerVisible(player) {
    return Boolean(document.fullscreenElement) || inViewport(player) || nearViewport(player, 80);
  }
  function captionTrackLanguage(current) {
    try {
      const track = [...(current.video?.textTracks ?? [])].find(item =>
        item.mode === "showing" && (item.language || item.label));
      return String(track?.language || track?.label || "").trim().slice(0, 64);
    } catch {
      return "";
    }
  }
  function captionObservation(current) {
    if (!current.player?.isConnected || !playerVisible(current.player)) {
      return { text: "", on: false, currentTime: Number(current.video?.currentTime) || 0, language: "" };
    }
    const nodes = [...current.player.querySelectorAll(CAPTION_SELECTOR)];
    const pieces = [];
    for (const node of nodes) {
      if (!visible(node) || node.closest('[aria-hidden="true"]')) continue;
      const text = normalizeCueText(node.textContent);
      if (text && !pieces.includes(text)) pieces.push(text);
    }
    const subtitleButton = current.player.querySelector(".ytp-subtitles-button");
    const buttonOn = subtitleButton?.getAttribute("aria-pressed") === "true";
    return {
      text: normalizeCueText(pieces.join(" ")),
      on: Boolean(pieces.length) || buttonOn,
      currentTime: Number(current.video?.currentTime) || 0,
      language: captionTrackLanguage(current),
    };
  }
  function ensureHostParent(current) {
    const fullscreen = document.fullscreenElement;
    let target = current.player || document.body;
    if (fullscreen) {
      if (fullscreen.matches?.(".html5-video-player")) target = fullscreen;
      else {
        const nested = fullscreen.querySelector?.(".html5-video-player");
        if (nested) target = nested;
      }
    }
    if (current.host.parentElement !== target) target.append(current.host);
  }
  function counts(current) {
    const result = { pending: 0, sending: 0, done: 0, failed: 0, unknown: 0, paused: 0 };
    for (const unit of current.units.values()) {
      if (unit.undone) continue;
      if (result[unit.state] !== undefined) result[unit.state]++;
    }
    return result;
  }
  function syncToolbarControls(current) {
    const map = new Map([
      ["captions", current.captionsButton], ["items", current.itemsButton],
      ["original", current.modeButtons.get("original")], ["bilingual", current.modeButtons.get("bilingual")],
      ["translation", current.modeButtons.get("translation")], ["stop", current.stopButton],
      ["continue", current.continueButton], ["retry", current.retryButton],
      ["restore", current.restoreButton],
    ]);
    current.host.dataset.controls = JSON.stringify([...map.entries()].map(([key, node]) => {
      const rect = node.getBoundingClientRect();
      return {
        key, hidden: node.hidden || rect.width === 0 || rect.height === 0, disabled: Boolean(node.disabled),
        x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2),
      };
    }));
    if (current.captionMap) {
      current.host.dataset.captionControls = JSON.stringify([...current.captionMap.entries()].map(([key, node]) => {
        const rect = node.getBoundingClientRect();
        return {
          key, hidden: node.hidden || rect.width === 0 || rect.height === 0, disabled: Boolean(node.disabled),
          x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2),
        };
      }));
    }
  }
  function playbackSummary(current) {
    const video = current.video;
    if (!video) return "";
    const paused = video.paused ? l("暂停", "paused") : l("播放", "playing");
    const rate = Number(video.playbackRate || 1);
    return `${formatTime(video.currentTime)} · ${paused} · ${rate}x`;
  }
  function updateCaptionStatus(current) {
    const state = current.captionState;
    const language = current.sourceLanguage !== "auto" ? current.sourceLanguage
      : current.captionTrackLanguage || current.detected || "";
    current.host.dataset.captionStatus = state;
    current.host.dataset.captionLanguage = language;
    current.host.dataset.demo = "v10";
    const label = state === "displayed" ? l("已显示的字幕", "Displayed captions")
      : state === "enabled-waiting" ? l("字幕已开启，等待显示", "Captions enabled; waiting for a cue")
        : l("未显示字幕", "Captions not displayed");
    current.captionStatus.textContent = `${label}${language ? l(` · 语言：${language}`, ` · language: ${language}`) : ""}${playbackSummary(current) ? ` · ${playbackSummary(current)}` : ""}`;
    current.captionStateLine.textContent = current.captionStatus.textContent;
  }
  function updateToolbar(current) {
    if (!active(current)) return;
    const value = counts(current);
    let text = l(`已译 ${value.done} · 待译 ${value.pending + value.sending} · 失败 ${value.failed}`,
      `${value.done} translated · ${value.pending + value.sending} pending · ${value.failed} failed`);
    if (value.unknown) text += l(` · 未知 ${value.unknown}`, ` · unknown ${value.unknown}`);
    if (current.phase === "paused") text += l("。已停止，结果未知的批次不会自动重发。", ". Paused; unknown batches are not resubmitted automatically.");
    if (current.phase === "limit") text += l("。本轮达到上限，可继续。", ". This round reached its limit. Continue when ready.");
    if (current.error) text += " " + current.error;
    current.status.textContent = text;
    current.stopButton.hidden = !["running", "retry"].includes(current.phase);
    current.continueButton.hidden = !["paused", "limit"].includes(current.phase);
    current.retryButton.hidden = !(value.failed + value.unknown);
    current.captionsButton.setAttribute("aria-pressed", String(current.captionsMode));
    current.itemsButton.setAttribute("aria-pressed", String(current.itemsMode));
    for (const [key, control] of current.modeButtons) control.setAttribute("aria-pressed", String(current.mode === key));
    current.meta.textContent = [current.origin, current.model, current.language,
      current.sourceLanguage === "auto" ? l("源语言：自动检测", "Source: auto-detect")
        : l(`源语言：${current.sourceLanguage}（手动）`, `Source: ${current.sourceLanguage} (manual)`)].filter(Boolean).join(" · ");
    current.host.dataset.phase = current.phase;
    current.host.dataset.mode = current.mode;
    current.host.dataset.counts = JSON.stringify(value);
    current.host.dataset.videoRate = String(current.video?.playbackRate ?? 1);
    current.host.dataset.videoPaused = String(Boolean(current.video?.paused));
    current.host.dataset.videoTime = String(current.video?.currentTime ?? 0);
    syncToolbarControls(current);
  }
  function applyCaptionMode(current) {
    const unit = current.activeUnit;
    if (!unit || unit.undone || !current.captionsMode) {
      current.captionCard.hidden = true;
      delete current.host.dataset.activeCue;
      delete current.host.dataset.cueTranslation;
      return;
    }
    const entry = current.timeline.entries[current.timeline.activeId];
    current.captionCard.hidden = false;
    current.captionOriginal.textContent = unit.text;
    current.captionOriginal.hidden = current.mode === "translation" && Boolean(unit.output);
    current.captionTranslation.textContent = unit.output || (["pending", "sending"].includes(unit.state)
      ? l("正在翻译字幕…", "Translating caption…") : unit.state === "failed" || unit.state === "unknown"
        ? l("字幕翻译失败，可重试。", "Caption translation failed; retry is available.") : "");
    current.captionTranslation.hidden = current.mode === "original" || !current.captionTranslation.textContent;
    current.captionMeta.textContent = [
      entry ? `${formatTime(entry.startTime)}${entry.endTime != null ? `–${formatTime(entry.endTime)}` : "–"}`
        : "", unit.detectedLanguage || "", unit.state,
    ].filter(Boolean).join(" · ");
    current.captionCopy.hidden = !unit.output;
    current.captionRetranslate.hidden = ["pending", "sending"].includes(unit.state);
    current.captionRetranslate.disabled = ["pending", "sending"].includes(unit.state);
    current.captionStop.hidden = !["pending", "sending"].includes(unit.state);
    current.captionContinue.hidden = !["paused", "failed"].includes(unit.state);
    current.captionUndo.hidden = false;
    current.host.dataset.activeCue = unit.text;
    current.host.dataset.cueTranslation = unit.output || "";
    current.host.dataset.cueState = unit.state;
    current.host.dataset.cueStart = entry ? String(entry.startTime) : "";
    current.host.dataset.cueEnd = entry?.endTime != null ? String(entry.endTime) : "";
  }
  function restoreItemRoots(unit) {
    for (const [node, saved] of unit.savedStyles) {
      if (node.style.getPropertyValue("display") === "none" &&
          node.style.getPropertyPriority("display") === "important") {
        if (saved.value) node.style.setProperty("display", saved.value, saved.priority);
        else node.style.removeProperty("display");
      }
    }
    unit.savedStyles.clear();
  }
  function canHideRoot(root) {
    return !root.matches?.("form,input,textarea,select,button,[contenteditable]:not([contenteditable=false])") &&
      !root.querySelector?.("form,input,textarea,select,button,[contenteditable]:not([contenteditable=false])");
  }
  function applyItemMode(current, unit) {
    const card = unit.card;
    if (!card) return;
    card.host.hidden = unit.mode === "original" || unit.undone;
    restoreItemRoots(unit);
    if (unit.mode === "translation" && unit.state === "done" && unit.output && unit.roots.every(canHideRoot)) {
      for (const root of unit.roots) {
        unit.savedStyles.set(root, {
          value: root.style.getPropertyValue("display"),
          priority: root.style.getPropertyPriority("display"),
        });
        root.style.setProperty("display", "none", "important");
      }
    }
    for (const [key, control] of card.modeButtons) control.setAttribute("aria-pressed", String(unit.mode === key));
    card.translation.textContent = unit.output || (["pending", "sending"].includes(unit.state)
      ? l("正在翻译…", "Translating…") : "");
    card.translation.hidden = !card.translation.textContent || unit.mode === "original";
    card.status.textContent = unit.state === "done" ? (unit.detectedLanguage || l("译文", "Translation"))
      : unit.state === "failed" ? l("翻译失败", "Failed")
        : unit.state === "unknown" ? l("结果未知", "Outcome unknown")
          : unit.state === "paused" ? l("已暂停", "Paused")
            : l("正在翻译…", "Translating…");
    card.copy.hidden = !unit.output;
    card.retranslate.hidden = ["pending", "sending"].includes(unit.state);
    card.stop.hidden = !["pending", "sending"].includes(unit.state);
    card.continue.hidden = !["paused", "failed"].includes(unit.state);
    card.undo.hidden = false;
    card.host.dataset.controls = JSON.stringify([...card.controls.entries()].map(([key, node]) => {
      const rect = node.getBoundingClientRect();
      return {
        key, hidden: node.hidden || rect.width === 0 || rect.height === 0, disabled: Boolean(node.disabled),
        x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2),
      };
    }));
  }
  function applyAllModes(current, notify = true) {
    applyCaptionMode(current);
    for (const unit of current.units.values()) {
      if (unit.kind !== "item") continue;
      unit.mode = current.mode;
      applyItemMode(current, unit);
    }
    if (notify) void rpc({ type: "articleMode", id: current.id, mode: current.mode }).catch(() => {});
  }
  function queueUnit(current, unit) {
    if (unit.state !== "pending" || unit.undone) return;
    schedulePump(current, 15);
  }
  function itemTextRoots(current, item) {
    const selector = typeof current.adapter.textSelector === "string" ? current.adapter.textSelector.trim() : "";
    if (!selector) return [item];
    const roots = [...item.querySelectorAll(selector)].filter(node => {
      if (node.closest(ITEM_EXCLUDE)) return false;
      const owner = node.closest(current.adapter.itemSelector);
      return !owner || owner === item;
    });
    return roots.length ? roots : item.matches?.(selector) ? [item] : [];
  }
  function extractItemText(roots) {
    let output = "";
    for (const root of roots) {
      if (!root || root.closest(ITEM_EXCLUDE) || !visible(root)) continue;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const parent = text.parentElement;
        if (!parent || parent.closest(ITEM_EXCLUDE) || !visible(parent)) continue;
        const value = text.data.replace(/\s+/gu, " ");
        if (!value.trim()) {
          if (output && !output.endsWith(" ")) output += " ";
          continue;
        }
        const display = getComputedStyle(parent).display;
        if (output && !output.endsWith(" ") && /^(?:block|flex|grid|list-item|table-cell)$/.test(display)) output += "\n";
        output += value;
        if ([...output].length > 20_000) return "";
      }
    }
    return output.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();
  }
  function findItems(current, mode) {
    let nodes = [];
    try { nodes = [...document.querySelectorAll(current.adapter.itemSelector)]; } catch { return []; }
    const found = [];
    const seen = new Set();
    let characters = 0;
    current.limitReached = false;
    for (const item of nodes) {
      if (seen.has(item) || item.closest(ITEM_EXCLUDE)) continue;
      if (current.includeReplies === false &&
          (item.matches?.('[data-reply="true"]') ||
            item.closest('shreddit-comment, [data-testid="comment"], [data-testid="reply"], [data-reply="true"]'))) continue;
      if (!visible(item)) continue;
      if (mode === "visible" && !nearViewport(item, 200)) continue;
      const roots = itemTextRoots(current, item).filter(root => root.isConnected && !root.closest(ITEM_EXCLUDE));
      if (!roots.length) continue;
      const text = extractItemText(roots);
      if (!text || text.length > 20_000 || [...text].length < 2) continue;
      const length = [...text].length;
      const identity = itemIdentity(current, item, text);
      const existing = current.bySignature?.get(identity.signature) ?? current.byItemId?.get(identity.itemKey)
        ?? unitForNode(current, item);
      if (existing) {
        if (existing.itemNode === item && existing.signature === identity.signature && !existing.undone) continue;
        if (existing.itemNode === item && existing.undone) continue;
        if (existing.itemNode !== item && existing.itemNode?.isConnected) continue;
      } else if (unitNodeRecorded(current, item)) continue;
      if (found.length >= current.maxItems ||
          (found.length > 0 && characters + length > current.maxCharacters)) {
        current.limitReached = true;
        break;
      }
      seen.add(item);
      characters += length;
      found.push({ item, roots, text, ...identity, existing });
    }
    return found;
  }
  function previewContent(message) {
    const player = document.querySelector(".html5-video-player");
    const video = player?.querySelector("video.html5-main-video, video") ?? document.querySelector("video");
    const view = message.view;
    let count = 0, characters = 0, limited = false;
    if (["captions", "all", "auto"].includes(view)) {
      const observation = captionObservation({ player, video });
      if (observation.text) {
        count += 1;
        characters += [...observation.text].length;
      }
    }
    if (["visible", "all"].includes(view) && message.adapter?.itemSelector) {
      const current = {
        adapter: message.adapter, maxItems: Math.max(1, Math.min(60, Number(message.maxItems) || 60)),
        maxCharacters: Math.max(500, Number(message.maxCharacters) || 12_000),
        includeReplies: message.includeReplies !== false,
        units: message.units instanceof Map ? message.units : new Map(), limitReached: false,
      };
      const items = findItems(current, view === "all" ? "all" : "visible");
      count += items.length;
      characters += items.reduce((total, item) => total + [...item.text].length, 0);
      limited = Boolean(current.limitReached);
    }
    return { count, characters, limited };
  }
  function previewCurrent(current, view) {
    return previewContent({
      view, adapter: current.adapter, maxItems: current.maxItems, maxCharacters: current.maxCharacters,
      includeReplies: current.includeReplies, units: current.units,
    });
  }
  function confirmView(current, view) {
    if (!current.confirmBeforeTranslate) return true;
    const preview = previewCurrent(current, view);
    if (!preview.count) {
      current.error = l("当前视图没有可翻译内容。", "There is nothing to translate in the current view.");
      updateToolbar(current);
      return false;
    }
    const limit = preview.limited ? l("（达到本次上限）", " (limited to this run)") : "";
    return window.confirm(l(
      `将在当前视图翻译约 ${preview.count} 条、${preview.characters} 个字符${limit}。选中的可见文本会发送到所配置的译桌实例及其模型服务；字幕和页面内容可能含个人信息。继续吗？`,
      `Translate about ${preview.count} items and ${preview.characters} characters in the current view${limit}. Selected visible text is sent to the configured TransStack instance and its model provider; captions and page content may contain personal information. Continue?`));
  }
  function createItemUnit(current, candidate) {
    const cardEl = el("div", "", "card");
    const head = el("div", "", "head");
    const title = el("span", "", "meta");
    title.textContent = `${l("译桌", "TransStack")} · YouTube`;
    const status = el("span", "", "meta");
    head.append(title, status);
    const translation = el("p", "", "translation");
    translation.dir = "auto";
    const row = el("div", "", "row");
    const modeButtons = new Map();
    let unit;
    for (const [mode, label] of [
      ["original", l("原文", "Original")], ["bilingual", l("双语", "Bilingual")],
      ["translation", l("译文", "Translation")],
    ]) {
      const control = button(label, () => {
        if (!active(current) || !unit) return;
        unit.mode = mode;
        applyItemMode(current, unit);
      });
      modeButtons.set(mode, control);
      row.append(control);
    }
    const copy = button(l("复制", "Copy"), async () => {
      if (!unit?.output) return;
      try {
        await navigator.clipboard.writeText(unit.output);
        copy.textContent = l("已复制", "Copied");
      } catch { copy.textContent = l("请手动复制", "Copy manually"); }
    });
    const retranslate = button(l("重译", "Retranslate"), () => {
      if (!unit || ["pending", "sending"].includes(unit.state)) return;
      unit.force = true;
      unit.state = "pending";
      current.phase = "running";
      current.error = "";
      applyItemMode(current, unit);
      updateToolbar(current);
      schedulePump(current, 15);
    });
    const stop = button(l("停止", "Stop"), () => {
      if (!unit) return;
      unit.state = unit.state === "sending" ? "unknown" : "paused";
      applyItemMode(current, unit);
      updateToolbar(current);
    });
    const continueButton = button(l("继续", "Continue"), () => {
      if (!unit || !["paused", "failed", "unknown"].includes(unit.state)) return;
      unit.state = "pending";
      current.phase = "running";
      current.error = "";
      applyItemMode(current, unit);
      updateToolbar(current);
      schedulePump(current, 15);
    });
    let undo;
    undo = button(l("撤销", "Undo"), () => {
      if (!unit) return;
      unit.undone = true;
      restoreItemRoots(unit);
      applyItemMode(current, unit);
      updateToolbar(current);
    });
    const controls = new Map([
      ["original", modeButtons.get("original")], ["bilingual", modeButtons.get("bilingual")],
      ["translation", modeButtons.get("translation")], ["copy", copy], ["retranslate", retranslate],
      ["stop", stop], ["continue", continueButton], ["undo", undo],
    ]);
    row.append(copy, retranslate, stop, continueButton, undo);
    cardEl.append(head, translation, row);
    const card = hostElement("platform-item", cardEl, itemStyles);
    const lastRoot = candidate.roots[candidate.roots.length - 1];
    lastRoot.after(card.host);
    unit = {
      id: `i${++current.sequence}`, kind: "item", text: candidate.text, roots: candidate.roots,
      itemId: candidate.itemId, itemKey: candidate.itemKey, contentHash: candidate.contentHash,
      signature: candidate.signature, revision: 0, itemNode: candidate.item,
      state: "pending", output: "", detectedLanguage: "", force: false, mode: current.mode,
      undone: false, savedStyles: new Map(), card: {
        host: card.host, shadow: card.shadow, translation, status, modeButtons, copy, retranslate,
        stop, continue: continueButton, undo, controls,
      },
    };
    const cached = current.translated.get(unit.signature);
    if (cached) {
      unit.state = "done";
      unit.output = cached.output;
      unit.detectedLanguage = cached.detectedLanguage || "";
    }
    current.units.set(unit.id, unit);
    current.bySignature.set(unit.signature, unit);
    current.byItemId.set(unit.itemKey, unit);
    applyItemMode(current, unit);
    return unit;
  }
  function adoptItemUnit(current, unit, candidate) {
    const changed = unit.signature !== candidate.signature;
    restoreItemRoots(unit);
    unit.card?.host.remove();
    if (current.bySignature.get(unit.signature) === unit) current.bySignature.delete(unit.signature);
    if (current.byItemId.get(unit.itemKey) === unit) current.byItemId.delete(unit.itemKey);
    unit.itemNode = candidate.item;
    unit.roots = candidate.roots;
    unit.text = candidate.text;
    unit.itemId = candidate.itemId;
    unit.itemKey = candidate.itemKey;
    unit.contentHash = candidate.contentHash;
    unit.signature = candidate.signature;
    const lastRoot = candidate.roots[candidate.roots.length - 1];
    lastRoot.after(unit.card.host);
    current.bySignature.set(unit.signature, unit);
    current.byItemId.set(unit.itemKey, unit);
    if (changed) {
      unit.revision++;
      unit.output = "";
      unit.detectedLanguage = "";
      unit.force = false;
      unit.state = "pending";
      if (["done", "running", "retry"].includes(current.phase)) current.phase = "running";
    }
    applyItemMode(current, unit);
    return unit;
  }
  function reconcileItems(current) {
    if (!active(current) || !current.itemsMode || !current.adapter?.itemSelector) return;
    let nodes;
    try { nodes = [...document.querySelectorAll(current.adapter.itemSelector)]; } catch { return; }
    let changed = false;
    for (const item of nodes) {
      if (item.closest(ITEM_EXCLUDE)) continue;
      const roots = itemTextRoots(current, item).filter(root => root.isConnected && !root.closest(ITEM_EXCLUDE));
      if (!roots.length) continue;
      const text = extractItemText(roots);
      if (!text || text.length > 20_000) continue;
      const candidate = { item, roots, text, ...itemIdentity(current, item, text) };
      const unit = current.byItemId.get(candidate.itemKey) ?? unitForNode(current, item);
      if (!unit || unit.kind !== "item" || unit.undone) continue;
      if (unit.itemNode !== item) {
        if (unit.itemNode?.isConnected) continue;
        adoptItemUnit(current, unit, candidate);
        changed = true;
      } else if (unit.signature !== candidate.signature) {
        adoptItemUnit(current, unit, candidate);
        changed = true;
      }
    }
    if (changed) {
      updateToolbar(current);
      if (current.phase === "running") schedulePump(current, 15);
    }
  }
  function enqueueItems(current, mode) {
    if (!active(current) || !current.adapter?.itemSelector) return;
    current.viewMode = mode === "all" ? "all" : "visible";
    current.limitReached = false;
    for (const unit of current.units.values()) {
      if (unit.kind === "item" && unit.undone &&
          (mode === "all" || (visible(unit.itemNode) && nearViewport(unit.itemNode, 200)))) {
        unit.undone = false;
        applyItemMode(current, unit);
        if (unit.state === "pending") queueUnit(current, unit);
      }
    }
    for (const candidate of findItems(current, mode)) {
      if (candidate.existing) {
        adoptItemUnit(current, candidate.existing, candidate);
        if (candidate.existing.state === "pending") queueUnit(current, candidate.existing);
      } else {
        if ([...current.units.values()].some(unit => unit.kind === "item" && unit.itemNode === candidate.item)) continue;
        if (unitNodeRecorded(current, candidate.item)) continue;
        const unit = createItemUnit(current, candidate);
        queueUnit(current, unit);
      }
    }
    current.phase = "running";
    current.error = current.limitReached
      ? l("已达到本次条数或字符上限，完成当前批次后可继续。", "The per-run item or character limit was reached; continue after this batch.")
      : "";
    updateToolbar(current);
    schedulePump(current, 15);
  }
  function unitNodeRecorded(current, node) {
    for (const unit of current.units.values()) {
      if (unit.kind === "item" && unit.itemNode === node && !unit.undone) return true;
    }
    return false;
  }
  function unitForNode(current, node) {
    for (const unit of current.units.values()) {
      if (unit.kind === "item" && unit.itemNode === node) return unit;
    }
    return null;
  }
  function schedulePump(current, delay = 20) {
    if (!active(current) || current.timer) return;
    current.timer = setTimeout(() => {
      current.timer = undefined;
      void pump(current).catch(() => {
        if (!active(current)) return;
        current.phase = "paused";
        current.error = l("页面变化导致 YouTube 翻译中断，可重试或恢复。",
          "A page change interrupted YouTube translation. Retry or restore.");
        updateToolbar(current);
      });
    }, delay);
  }
  async function pump(current) {
    if (!active(current)) {
      if (task === current) restore(false);
      return;
    }
    if (!["running", "retry"].includes(current.phase) || current.inFlight) return;
    const pending = [...current.units.values()].filter(unit => unit.state === "pending" && !unit.undone);
    if (!pending.length) {
      const hasFailed = [...current.units.values()].some(unit =>
        ["failed", "unknown", "paused"].includes(unit.state));
      current.phase = hasFailed ? "paused" : current.limitReached ? "limit" : "done";
      updateToolbar(current);
      return;
    }
    const forced = pending.filter(unit => unit.force);
    const selected = (forced.length ? forced : pending).slice(0, 8);
    const snapshots = new Map(selected.map(unit => [unit, {
      signature: unit.signature || "", contentHash: unit.contentHash || contentFingerprint(unit.text),
      revision: unit.revision || 0,
    }]));
    for (const unit of selected) unit.state = "sending";
    current.inFlight = selected;
    current.marker++;
    const marker = current.marker;
    const force = selected.every(unit => unit.force);
    for (const unit of selected) {
      if (unit.kind === "caption") applyCaptionMode(current);
      else applyItemMode(current, unit);
    }
    updateToolbar(current);
    try {
      const items = await rpc({
        type: "articleBatch", id: current.id, force,
        segments: selected.map(unit => ({
          id: unit.id, text: unit.text,
          ...(unit.itemId ? { itemId: unit.itemId } : {}),
          contentHash: unit.contentHash || contentFingerprint(unit.text),
        })),
      });
      if (!active(current) || current.marker !== marker) return;
      const results = new Map();
      for (const item of Array.isArray(items) ? items : []) {
        if (item && typeof item.id === "string" && !results.has(item.id)) results.set(item.id, item);
      }
      let unknown = false, failed = false, limit = false;
      for (const unit of selected) {
        if (unit.state !== "sending") continue;
        const snapshot = snapshots.get(unit);
        if (!snapshot || snapshot.signature !== (unit.signature || "") ||
            snapshot.contentHash !== (unit.contentHash || contentFingerprint(unit.text)) ||
            snapshot.revision !== (unit.revision || 0)) {
          unit.state = "pending";
          unit.force = false;
          if (unit.kind === "caption") {
            if (unit === current.activeUnit) applyCaptionMode(current);
          } else applyItemMode(current, unit);
          continue;
        }
        unit.force = false;
        const result = results.get(unit.id);
        const state = ["done", "failed", "unknown", "unsent"].includes(result?.state) ? result.state : "unknown";
        if (state === "done" && typeof result?.text === "string" && result.text.trim()) {
          unit.output = result.text;
          unit.detectedLanguage = typeof result.detectedLanguage === "string" ? result.detectedLanguage : "";
          if (unit.detectedLanguage) current.detected = unit.detectedLanguage;
          unit.state = "done";
          current.translated.set(unit.signature || contentFingerprint(unit.text), {
            output: unit.output, detectedLanguage: unit.detectedLanguage,
          });
        } else if (state === "unsent") {
          unit.state = "pending";
          limit = true;
        } else if (state === "failed") {
          unit.state = "failed";
          failed = true;
        } else {
          unit.state = "unknown";
          unknown = true;
        }
        if (unit.kind === "caption") {
          if (unit === current.activeUnit) applyCaptionMode(current);
        } else applyItemMode(current, unit);
      }
      if (unknown) {
        current.phase = "paused";
        current.error = l("部分请求状态未知，不会自动重发；重试前请确认可能再次计费。",
          "Some requests have an unknown outcome and are not retried automatically. Retrying may use quota again.");
      } else if (failed) {
        current.phase = "paused";
        current.error = l("部分字幕或页面内容失败，可显式重试。", "Some captions or page items failed; retry explicitly.");
      } else if (limit) current.phase = "limit";
    } catch (error) {
      if (!active(current) || current.marker !== marker) return;
      if (["device_unauthorized", "extensions_disabled"].includes(error.message)) {
        restore(false);
        return;
      }
      if (error.message === "round_limit") {
        for (const unit of selected) if (unit.state === "sending") unit.state = "pending";
        current.phase = "limit";
        return;
      }
      const knownFailure = ["input_too_large", "quota_exceeded", "rate_limited", "model_unavailable",
        "server_update_required", "no_models", "invalid_input", "invalid_language"].includes(error.message) ||
        (error.httpStatus >= 400 && error.httpStatus < 500 && error.message !== "duplicate_request");
      for (const unit of selected) {
        if (unit.state !== "sending") continue;
        unit.state = knownFailure ? "failed" : "unknown";
        if (unit.kind === "caption" && unit === current.activeUnit) applyCaptionMode(current);
        else if (unit.kind === "item") applyItemMode(current, unit);
      }
      current.phase = "paused";
      current.error = knownFailure
        ? l("请求未被服务端接受，请检查后重试。", "The request was not accepted by the server. Check and retry.")
        : l("请求状态未知，不会自动重发；重试前请确认可能再次计费。",
          "The request outcome is unknown and is not retried automatically. Retrying may use quota again.");
    } finally {
      if (active(current) && current.marker === marker) {
        current.inFlight = undefined;
        const remaining = [...current.units.values()].some(unit => unit.state === "pending" && !unit.undone);
        if (!remaining && current.phase === "running") {
          const hasFailed = [...current.units.values()].some(unit =>
            ["failed", "unknown", "paused"].includes(unit.state));
          current.phase = hasFailed ? "paused" : current.limitReached ? "limit" : "done";
        }
        updateToolbar(current);
        if (current.phase === "running" && remaining) {
          schedulePump(current);
        }
      }
    }
  }
  function capture(current) {
    if (!active(current) || !current.captionsMode) return;
    const observation = captionObservation(current);
    current.captionsOn = observation.on;
    if (observation.language) current.captionTrackLanguage = observation.language;
    if (!observation.text) {
      current.captionState = observation.on ? "enabled-waiting" : "hidden";
      const step = updateTimeline(current.timeline, observation);
      if (step.changed || step.timeline.activeId === "") {
        current.timeline = step.timeline;
        current.activeUnit = null;
        applyCaptionMode(current);
      }
      updateCaptionStatus(current);
      updateToolbar(current);
      return;
    }
    current.captionState = "displayed";
    const previousActive = current.activeUnit;
    const step = updateTimeline(current.timeline, observation);
    current.timeline = step.timeline;
    const entry = step.active;
    let unit = entry ? [...current.units.values()].find(item => item.kind === "caption" && item.cueId === entry.id) : null;
    if (entry && !unit) {
      unit = {
        id: `c${++current.sequence}`, kind: "caption", cueId: entry.id, text: entry.text,
        itemId: entry.id, contentHash: entry.contentHash || contentFingerprint(entry.text),
        signature: [
          "youtube-caption", entry.id, current.sourceLanguage || "auto",
          current.languageCode || current.language || "", entry.contentHash || contentFingerprint(entry.text),
          current.terminologyVersion || "",
        ].join("|"),
        revision: 0,
        state: "pending", output: "", detectedLanguage: "", force: false, undone: false,
      };
      current.units.set(unit.id, unit);
      current.detected = current.sourceLanguage !== "auto" ? current.sourceLanguage : detectLanguageLocal(entry.text);
      if (current.phase === "done") {
        current.phase = "running";
        current.error = "";
      }
      queueUnit(current, unit);
    } else if (entry && unit) {
      unit.text = entry.text;
      if (current.sourceLanguage === "auto" && !unit.detectedLanguage) current.detected = detectLanguageLocal(entry.text);
    }
    current.activeUnit = unit || null;
    if (previousActive !== current.activeUnit || step.changed || step.reused || entry) applyCaptionMode(current);
    updateCaptionStatus(current);
    updateToolbar(current);
  }
  function stopTask(current) {
    current.marker++;
    current.phase = "paused";
    for (const unit of current.inFlight ?? []) {
      if (unit.state === "sending") unit.state = "unknown";
    }
    current.inFlight = undefined;
    current.error = l("已停止并保留已完成译文。", "Stopped; completed translations stay visible.");
    void rpc({ type: "articleStop", id: current.id }).catch(() => {});
    applyCaptionMode(current);
    updateToolbar(current);
  }
  async function resumeTask(current, retry = false) {
    if (!active(current) || current.inFlight || current.resuming) return;
    const wasLimit = current.phase === "limit";
    current.resuming = true;
    try {
      await rpc({ type: "articleResume", id: current.id, nextRound: !retry && wasLimit });
      if (!active(current)) return;
      if (retry) {
        for (const unit of current.units.values()) {
          if (["failed", "unknown"].includes(unit.state)) {
            unit.state = "pending";
            unit.force = true;
          }
        }
      }
      current.error = "";
      current.phase = "running";
      applyCaptionMode(current);
      if (wasLimit && current.itemsMode) {
        current.limitReached = false;
        enqueueItems(current, current.viewMode || "all");
        return;
      }
      updateToolbar(current);
      schedulePump(current, 15);
    } catch (error) {
      if (active(current) && error.message !== "cancelled") {
        current.phase = "paused";
        current.error = l("恢复失败，请稍后重试。", "Could not resume; try again.");
        updateToolbar(current);
      }
    } finally {
      current.resuming = false;
    }
  }
  function restore(notify = true) {
    const current = task;
    if (!current) return;
    task = undefined;
    clearTimeout(current.timer);
    clearInterval(current.poll);
    current.observer?.disconnect();
    for (const unit of current.units.values()) {
      if (unit.kind === "item") {
        restoreItemRoots(unit);
        unit.card?.host.remove();
      }
    }
    current.units.clear();
    current.bySignature.clear();
    current.byItemId.clear();
    current.translated.clear();
    current.host?.remove();
    current.port?.disconnect();
    if (notify) void rpc({ type: "close", id: current.id }).catch(() => {});
  }
  function createChrome(current) {
    const panel = el("aside", "", "toolbar");
    panel.setAttribute("aria-label", l("译桌 YouTube 翻译", "TransStack YouTube translation"));
    const title = el("strong");
    title.textContent = `${l("译桌", "TransStack")} · YouTube`;
    const meta = el("p", "", "meta");
    const captionStateLine = el("p", "", "meta");
    const captionCard = el("section", "", "caption-card");
    captionCard.hidden = true;
    captionCard.setAttribute("aria-label", l("译桌字幕叠加", "TransStack caption overlay"));
    const captionHead = el("div", "", "row");
    const captionLabel = el("strong");
    captionLabel.textContent = l("字幕叠加", "Caption overlay");
    const captionMeta = el("span", "", "meta");
    captionMeta.style.marginInlineStart = "auto";
    captionHead.append(captionLabel, captionMeta);
    const captionOriginal = el("p", "", "caption-original");
    captionOriginal.dir = "auto";
    const captionTranslation = el("p", "", "caption-translation");
    captionTranslation.dir = "auto";
    const captionControls = el("div", "", "row");
    const captionCopy = button(l("复制译文", "Copy translation"), async () => {
      const unit = current.activeUnit;
      if (!unit?.output) return;
      try {
        await navigator.clipboard.writeText(unit.output);
        captionCopy.textContent = l("已复制", "Copied");
      } catch { captionCopy.textContent = l("请手动复制", "Copy manually"); }
    });
    const captionRetranslate = button(l("重译", "Retranslate"), () => {
      const unit = current.activeUnit;
      if (!unit || ["pending", "sending"].includes(unit.state)) return;
      unit.force = true;
      unit.state = "pending";
      current.phase = "running";
      current.error = "";
      applyCaptionMode(current);
      updateToolbar(current);
      schedulePump(current, 15);
    });
    const captionStop = button(l("停止", "Stop"), () => stopTask(current));
    const captionContinue = button(l("继续", "Continue"), () => void resumeTask(current, false));
    const captionUndo = button(l("撤销叠加", "Hide overlay"), () => {
      if (!current.activeUnit) return;
      current.activeUnit.undone = true;
      applyCaptionMode(current);
      updateToolbar(current);
    });
    captionControls.append(captionCopy, captionRetranslate, captionStop, captionContinue, captionUndo);
    captionCard.append(captionHead, captionOriginal, captionTranslation, captionControls);
    const modes = el("div", "", "row");
    const modeButtons = new Map();
    for (const [mode, label] of [
      ["original", l("原文", "Original")], ["bilingual", l("双语", "Bilingual")],
      ["translation", l("译文", "Translation")],
    ]) {
      const control = button(label, () => {
        if (!active(current)) return;
        current.mode = mode;
        applyAllModes(current);
        updateToolbar(current);
      });
      modeButtons.set(mode, control);
      modes.append(control);
    }
    const actions = el("div", "", "row");
    const captionsButton = button(l("翻译字幕", "Translate captions"), () => {
      if (!active(current)) return;
      if (!confirmView(current, "captions")) return;
      current.captionsMode = true;
      for (const unit of current.units.values()) if (unit.kind === "caption") unit.undone = false;
      current.phase = "running";
      current.error = "";
      capture(current);
      updateToolbar(current);
    });
    const itemsButton = button(l("翻译页面内容", "Translate page content"), () => {
      if (!active(current)) return;
      if (!confirmView(current, "visible")) return;
      current.itemsMode = true;
      current.viewMode = "visible";
      current.phase = "running";
      current.error = "";
      enqueueItems(current, "visible");
      updateToolbar(current);
    });
    const stopButton = button(l("停止", "Stop"), () => stopTask(current));
    const continueButton = button(l("继续", "Continue"), () => void resumeTask(current, false));
    const retryButton = button(l("重试失败项", "Retry failed"), () => void resumeTask(current, true));
    const restoreButton = button(l("恢复原文", "Restore original"), () => restore());
    actions.append(captionsButton, itemsButton, stopButton, continueButton, retryButton, restoreButton);
    const status = el("p", "", "status");
    status.setAttribute("role", "status");
    panel.append(title, meta, captionStateLine, modes, actions, status);
    const layer = el("div", "", "layer");
    layer.append(panel, captionCard);
    const root = hostElement("youtube-toolbar", layer, styles);
    current.host = root.host;
    current.shadow = root.shadow;
    current.toolbar = panel;
    current.captionCard = captionCard;
    current.captionOriginal = captionOriginal;
    current.captionTranslation = captionTranslation;
    current.captionMeta = captionMeta;
    current.captionStatus = captionStateLine;
    current.captionStateLine = captionStateLine;
    current.captionCopy = captionCopy;
    current.captionRetranslate = captionRetranslate;
    current.captionStop = captionStop;
    current.captionContinue = captionContinue;
    current.captionUndo = captionUndo;
    current.captionMap = new Map([
      ["copy", captionCopy], ["retranslate", captionRetranslate], ["stop", captionStop],
      ["continue", captionContinue], ["undo", captionUndo],
    ]);
    current.meta = meta;
    current.status = status;
    current.modeButtons = modeButtons;
    current.captionsButton = captionsButton;
    current.itemsButton = itemsButton;
    current.stopButton = stopButton;
    current.continueButton = continueButton;
    current.retryButton = retryButton;
    current.restoreButton = restoreButton;
  }
  function start(message) {
    restore(false);
    const player = document.querySelector(".html5-video-player");
    const video = player?.querySelector("video.html5-main-video, video") ?? document.querySelector("video");
    const current = {
      id: message.id, url: location.href, origin: message.origin, adapter: message.adapter,
      view: message.view, model: message.model, modelId: message.modelId || "",
      language: message.language, languageCode: message.languageCode,
      terminologyVersion: message.terminologyVersion || "",
      sourceLanguage: message.sourceLanguage || "auto", maxInput: Number(message.maxInput) || 2000,
      mode: ["original", "bilingual", "translation"].includes(message.mode) ? message.mode : "bilingual",
      maxItems: Math.max(1, Math.min(60, Number(message.maxItems) || 60)),
      maxCharacters: Math.max(500, Number(message.maxCharacters) || 12_000),
      includeReplies: message.includeReplies !== false, viewMode: message.view === "all" ? "all" : "visible",
      confirmed: message.confirmed === true, confirmBeforeTranslate: message.confirmBeforeTranslate !== false,
      limitReached: false,
      player, video, units: new Map(), bySignature: new Map(), byItemId: new Map(), translated: new Map(),
      sequence: 0, marker: 0, phase: "running", inFlight: undefined,
      resuming: false, timer: undefined, poll: undefined, error: "", detected: "", captionState: "hidden",
      captionTrackLanguage: "",
      captionStateLine: null, captionsMode: false, itemsMode: false, activeUnit: null,
      timeline: { sequence: 0, activeId: "", entries: {} }, observer: undefined,
    };
    createChrome(current);
    current.port = browser.runtime.connect({ name: current.id });
    current.port.onDisconnect.addListener(() => { if (task === current) restore(false); });
    task = current;
    ensureHostParent(current);
    if (!player) {
      current.phase = "paused";
      current.error = l("未找到 YouTube 播放器，无法读取已显示字幕。", "No YouTube player was found; displayed captions cannot be read.");
      updateToolbar(current);
      return;
    }
    current.captionsMode = ["captions", "all", "auto"].includes(message.view);
    current.itemsMode = ["visible", "all"].includes(message.view);
    const observe = () => {
      if (!active(current)) return;
      ensureHostParent(current);
      if (current.captionsMode) capture(current);
      if (current.itemsMode) reconcileItems(current);
      updateToolbar(current);
    };
    for (const name of ["seeked", "seeking", "play", "pause", "ratechange", "timeupdate", "loadedmetadata"]) {
      current.video?.addEventListener(name, observe, { passive: true });
    }
    document.addEventListener("fullscreenchange", observe);
    window.addEventListener("resize", observe, { passive: true });
    current.observer = new MutationObserver(observe);
    current.observer.observe(player, {
      childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ["style", "class", "hidden", "aria-hidden", "aria-pressed"],
    });
    current.poll = setInterval(() => {
      if (!active(current)) return;
      if (current.url !== location.href) {
        restore();
        return;
      }
      ensureHostParent(current);
      if (current.captionsMode) capture(current);
      updateToolbar(current);
    }, 120);
    applyAllModes(current, false);
    updateCaptionStatus(current);
    updateToolbar(current);
    if (message.view === "auto") {
      setTimeout(() => {
        if (!active(current) || !current.captionsMode) return;
        const observation = captionObservation(current);
        if (observation.on || observation.text) {
          if (!current.confirmed && !confirmView(current, "captions")) {
            current.phase = "paused";
            updateToolbar(current);
            return;
          }
          capture(current);
        } else {
          current.captionsMode = false;
          current.itemsMode = true;
          if (!current.confirmed && !confirmView(current, "visible")) {
            current.phase = "paused";
            updateCaptionStatus(current);
            updateToolbar(current);
            return;
          }
          enqueueItems(current, "visible");
          updateCaptionStatus(current);
          updateToolbar(current);
        }
      }, 350);
    } else {
      if (!current.confirmed && !confirmView(current, message.view)) {
        current.phase = "paused";
        updateToolbar(current);
        return;
      }
      if (current.captionsMode) capture(current);
      if (current.itemsMode) enqueueItems(current, message.view === "all" ? "all" : "visible");
    }
  }
  window.addEventListener("pagehide", () => restore(false));
  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id || message?.from !== "transstack") return false;
    if (message.type === "platformPreview" && message.adapter?.id === "youtube") {
      respond(previewContent(message));
      return false;
    }
    if (message.type === "platform" && message.adapter?.id === "youtube") {
      start(message);
      respond(true);
      return false;
    }
    if (message.type === "close" && task?.id === message.id) {
      restore(false);
      respond(true);
      return false;
    }
    return false;
  });
})();
