(() => {
  if (globalThis.__transstackPlatformV10) return;
  globalThis.__transstackPlatformV10 = true;
  const browser = globalThis.browser ?? globalThis.chrome;
  const l = (zh, en) => /^(?:zh|yue)(?:-|$)/i.test(navigator.language ?? "") ? zh : en;
  const MAX_IMAGE_OCR_PER_RUN = 8;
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
    :host { all:initial; color-scheme:light dark; }
    [hidden] { display:none !important; }
    .card { box-sizing:border-box; display:block; margin:8px 0; padding:9px 11px; border:1px solid #c8d8ef;
      border-radius:9px; background:#f8fbff; color:#24334d; font:13px/1.5 system-ui,sans-serif;
      text-align:start; unicode-bidi:isolate; box-shadow:0 2px 8px #1d3c6314; }
    .head { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
    .meta { color:#53678a; font-size:11px; }
    .source { margin:6px 0 0; color:#4b607f; white-space:pre-wrap; overflow-wrap:anywhere; }
    .translation { margin:6px 0 0; white-space:pre-wrap; overflow-wrap:anywhere; color:#1f4278; }
    .controls { display:flex; flex-wrap:wrap; gap:4px; margin-top:7px; }
    button { font:inherit; font-size:12px; cursor:pointer; min-height:28px; padding:2px 7px; border-radius:6px;
      border:1px solid #c7d8ef; background:#edf4ff; color:#244c8c; }
    button[aria-pressed="true"] { background:#2f64bd; border-color:#2f64bd; color:#fff; }
    button:disabled { opacity:.55; cursor:default; }
    button[hidden] { display:none !important; }
    .toolbar { position:fixed; inset:auto 16px 16px auto; z-index:2147483647; box-sizing:border-box;
      width:min(390px,calc(100vw - 32px)); max-height:min(60vh,640px); overflow:auto; padding:11px;
      border:1px solid #bccce3; border-radius:12px; background:#fff; color:#24334d;
      box-shadow:0 6px 24px #13294a2e; font:13px/1.5 system-ui,sans-serif; text-align:start; }
    .toolbar .modes { display:flex; flex-wrap:wrap; gap:4px; margin-top:7px; }
    .toolbar .actions { display:flex; flex-wrap:wrap; gap:5px; margin-top:7px; }
    .toolbar .status { margin:7px 0 0; color:#4a5f80; font-size:12px; white-space:pre-wrap; }
    .spinner { display:inline-block; width:10px; height:10px; border:2px solid #9bb8e6;
      border-top-color:transparent; border-radius:50%; animation:spin 1s linear infinite; }
    @keyframes spin { to { transform:rotate(360deg); } }
    @media (max-width:480px) { .toolbar { inset:auto 8px 8px 8px; width:auto; } }
    @media (prefers-color-scheme:dark) {
      .card, .toolbar { background:#182338; color:#e6eefc; border-color:#405677; }
      .meta, .toolbar .status { color:#aebfd8; }
      .source { color:#bfd0e8; }
      .translation { color:#cfe0ff; }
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
  function hostElement(kind, content) {
    const host = el("div");
    host.dataset.transstackOverlay = kind;
    const shadow = host.attachShadow({ mode: "closed" });
    shadow.adoptedStyleSheets = [styles];
    if (content) shadow.append(content);
    return { host, shadow };
  }
  function visible(node) {
    if (!node?.isConnected) return false;
    for (let current = node; current && current !== document.documentElement; current = current.parentElement) {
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
  function ocrImageCandidates(current, node) {
    if (!current.imageOcr) return [];
    const exclude = exclusionSelector(current);
    const selector = current.adapter.itemSelector;
    const images = [];
    const candidates = [...(node.matches?.("img") ? [node] : []), ...(node.querySelectorAll?.("img") ?? [])];
    for (const image of candidates) {
      if (!(image instanceof HTMLImageElement) || !visible(image)) continue;
      if (image.closest(exclude) || image.closest("[data-transstack-overlay]")) continue;
      const owner = image.closest(selector);
      if (owner && owner !== node) continue;
      const hint = `${image.className ?? ""} ${image.alt ?? ""} ${image.getAttribute("aria-label") ?? ""}`;
      if (/(?:avatar|emoji|icon|logo|profile|badge|sprite)/iu.test(hint)) continue;
      if (image.closest('a[href*="/profile"], a[href*="/user/"], [role="button"], button')) continue;
      const rect = image.getBoundingClientRect();
      if ((rect.width < 96 || rect.height < 64) && (image.naturalWidth < 160 || image.naturalHeight < 100)) continue;
      const source = image.currentSrc || image.src || "";
      if (!/^(?:https?:|data:image\/(?:png|jpeg|webp);base64,)/iu.test(source)) continue;
      if (!images.includes(image)) images.push(image);
    }
    return images;
  }
  async function ocrImageDataUrl(image) {
    const source = image.currentSrc || image.src || "";
    let response;
    try {
      response = await fetch(source, {
        credentials: "omit", cache: "force-cache", referrerPolicy: "no-referrer",
      });
    } catch { throw new Error("ocr_image_rejected"); }
    if (!response.ok) throw new Error("ocr_image_rejected");
    const blob = await response.blob();
    if (!blob.type.startsWith("image/") || blob.size > 8 * 1024 * 1024) throw new Error("ocr_image_too_large");
    let bitmap;
    try { bitmap = await createImageBitmap(blob); }
    catch { throw new Error("ocr_input_invalid"); }
    try {
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height), Math.sqrt(4_000_000 / (bitmap.width * bitmap.height)));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("ocr_input_invalid");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingQuality = "high";
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.9, 0.8, 0.68, 0.55]) {
        const dataUrl = canvas.toDataURL("image/jpeg", quality);
        if (dataUrl.length <= 5_500_000) return dataUrl;
      }
      throw new Error("ocr_image_too_large");
    } finally {
      bitmap.close?.();
    }
  }
  function active(current) {
    return task === current && current.url === location.href && current.host.isConnected;
  }
  function safeSelector(selector, fallback = "*") {
    return typeof selector === "string" && selector.trim() ? selector : fallback;
  }
  function exclusionSelector(current) {
    const tokens = safeSelector(current.adapter.excludeSelector, "script,style")
      .split(",").map(token => token.trim()).filter(Boolean);
    return tokens.filter(token => {
      const lower = token.toLowerCase();
      if (current.skipCode === false && ["pre", "code", "kbd", "samp"].includes(lower)) return false;
      if (current.skipQuotes === false && lower === "blockquote") return false;
      return true;
    }).join(",") || "script,style";
  }
  function textRoots(current, item) {
    const exclude = exclusionSelector(current);
    const selector = typeof current.adapter.textSelector === "string" ? current.adapter.textSelector.trim() : "";
    if (!selector) return [item];
    const itemSelector = current.adapter.itemSelector;
    const roots = [...item.querySelectorAll(selector)].filter(node => {
      if (node.closest(exclude) || node.closest("[data-transstack-overlay]")) return false;
      const owner = node.closest(itemSelector);
      return !owner || owner === item;
    });
    return roots.length ? roots : item.matches?.(selector) ? [item] : [];
  }
  function itemText(current, roots) {
    const exclude = `${exclusionSelector(current)},script,style,noscript,template,[data-transstack-overlay]`;
    let output = "";
    for (const root of roots) {
      if (!root || root.closest(exclude) || !visible(root)) continue;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const parent = text.parentElement;
        if (!parent || parent.closest(exclude) || !visible(parent)) continue;
        const value = text.data.replace(/\s+/gu, " ");
        if (!value.trim()) {
          if (output && !output.endsWith(" ")) output += " ";
          continue;
        }
        const display = getComputedStyle(parent).display;
        if (output && !output.endsWith(" ") && /^(?:block|flex|grid|list-item|table-cell)$/.test(display)) {
          output += "\n";
        }
        output += value;
        if ([...output].length > 20_000) return "";
      }
    }
    return output.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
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
  function stableItemId(node, platform) {
    let value = "";
    for (const attribute of [
      "data-item-id", "data-post-id", "data-comment-id", "data-message-id", "data-id", "data-fullname", "thing-id",
    ]) {
      const candidate = node.getAttribute?.(attribute);
      if (candidate) {
        value = candidate;
        break;
      }
    }
    if (!value && platform === "x") {
      const link = node.querySelector?.('a[href*="/status/"]');
      value = /\/status\/(\d+)/.exec(link?.getAttribute("href") ?? "")?.[1] ?? "";
    }
    if (!value && platform === "reddit") {
      const link = node.querySelector?.('a[href*="/comments/"]');
      value = /\/comments\/([a-z0-9]+)(?:\/[^/]*\/comment\/([a-z0-9]+))?/i.exec(
        link?.getAttribute("href") ?? "")?.slice(1).filter(Boolean).join("-") ?? "";
    }
    if (!value && platform === "github") {
      const holder = node.closest?.(
        '[id^="issuecomment-"],[id^="pullrequestreview-"],[id^="discussioncomment-"],[id^="discussion-"]');
      value = holder?.id ?? node.id ?? "";
    }
    if (!value && platform === "discord") {
      const holder = node.closest?.('[id^="chat-messages-"]');
      value = holder?.id ?? node.id ?? "";
    }
    if (!value) value = node.id ?? "";
    return normalizeItemId(value);
  }
  function candidateIdentity(current, node, text, images = []) {
    const imageSources = images.map(image => image.currentSrc || image.src || "").filter(Boolean);
    const contentHash = contentFingerprint(text || imageSources.join("|"));
    const imageHash = imageSources.length ? contentFingerprint(imageSources.join("|")) : "";
    const explicitId = stableItemId(node, current.platform);
    const itemId = explicitId || `content-${contentHash}`;
    const itemKey = `${current.platform}:${itemId}`;
    const targetLanguage = current.languageCode || current.language || "";
    const signature = [
      current.platform, itemId, current.sourceLanguage || "auto", targetLanguage, contentHash, imageHash,
      current.terminologyVersion || "",
    ].join("|");
    return { itemId, itemKey, contentHash, signature };
  }
  function recordCacheKey(record) {
    return `${record.signature}|ocr:${record.ocrText ? contentFingerprint(record.ocrText) : ""}`;
  }
  function findCandidates(current, mode) {
    const selector = current.adapter.itemSelector;
    const exclude = exclusionSelector(current);
    let nodes;
    try { nodes = [...document.querySelectorAll(selector)]; } catch { nodes = []; }
    const found = [];
    const seen = new Set();
    const records = current.records ?? new Map();
    const undone = current.undone ?? new Set();
    let characters = 0;
    current.limitReached = false;
    for (const node of nodes) {
      if (seen.has(node) || node.closest("[data-transstack-overlay]") || node.closest(exclude)) continue;
      if (current.includeReplies === false &&
          (node.matches?.('[data-reply="true"]') ||
            node.closest('shreddit-comment, [data-testid="comment"], [data-testid="reply"], [data-reply="true"]'))) continue;
      if (!visible(node)) continue;
      if (mode === "visible" && !nearViewport(node, 200)) continue;
      if (mode === "visible" && !inViewport(node) && !nearViewport(node, 120)) continue;
      const roots = textRoots(current, node).filter(root => root.isConnected && !root.closest(exclude));
      const images = ocrImageCandidates(current, node);
      if (!roots.length && !images.length) continue;
      const text = roots.length ? itemText(current, roots) : "";
      const length = [...text].length;
      if ((!text && !images.length) || (text && (length < 2 || length > 20_000))) continue;
      const identity = candidateIdentity(current, node, text, images);
      if (undone.has(identity.signature) || current.undoneSignatures?.has(identity.signature)) continue;
      const existing = current.bySignature?.get(identity.signature) ?? current.byItemId?.get(identity.itemKey)
        ?? records.get(node);
      if (existing) {
        if (existing.node === node && existing.signature === identity.signature && !existing.undone) continue;
        if (existing.node !== node && existing.node?.isConnected) continue;
      } else if (records.has(node)) continue;
      if (found.length >= current.maxItems ||
          (found.length > 0 && characters + length > current.maxCharacters)) {
        current.limitReached = true;
        break;
      }
      seen.add(node);
      characters += length;
      found.push({ node, roots, text, images, ...identity, existing });
    }
    return found;
  }
  function previewCandidates(adapter, view, maxItems, maxCharacters, includeReplies, imageOcr = false,
    skipCode = true, skipQuotes = true) {
    const current = {
      adapter, maxItems: Math.max(1, Math.min(60, Number(maxItems) || 60)),
      maxCharacters: Math.max(500, Number(maxCharacters) || 12_000),
      includeReplies: includeReplies !== false, imageOcr: imageOcr === true,
      skipCode: skipCode !== false, skipQuotes: skipQuotes !== false,
      records: new Map(), undone: new Set(), limitReached: false,
    };
    const candidates = findCandidates(current, view === "all" ? "all" : "visible");
    return {
      count: candidates.length,
      characters: candidates.reduce((total, item) => total + [...item.text].length, 0),
      images: candidates.reduce((total, item) => total + (item.images?.length ?? 0), 0),
      limited: Boolean(current.limitReached),
    };
  }
  function previewCurrent(current, mode) {
    const probe = {
      adapter: current.adapter, maxItems: current.maxItems, maxCharacters: current.maxCharacters,
      includeReplies: current.includeReplies, imageOcr: current.imageOcr,
      skipCode: current.skipCode, skipQuotes: current.skipQuotes,
      records: current.records, undone: current.undone, limitReached: false,
    };
    const candidates = findCandidates(probe, mode === "all" ? "all" : "visible");
    return {
      count: candidates.length,
      characters: candidates.reduce((total, item) => total + [...item.text].length, 0),
      images: candidates.reduce((total, item) => total + (item.images?.length ?? 0), 0),
      limited: Boolean(probe.limitReached),
    };
  }
  function confirmCandidates(current, mode) {
    if (!current.confirmBeforeTranslate) return true;
    const preview = previewCurrent(current, mode);
    if (!preview.count) {
      current.error = l("当前视图没有可翻译内容。", "There is nothing to translate in the current view.");
      updateToolbar(current);
      return false;
    }
    const limit = preview.limited ? l("（达到本次上限）", " (limited to this run)") : "";
    const images = preview.images ? l(`，另含 ${preview.images} 张可见图片`, `, including ${preview.images} visible image(s)`) : "";
    return window.confirm(l(
      `将在当前视图翻译约 ${preview.count} 条、${preview.characters} 个字符${images}${limit}。选中的可见文本会发送到所配置的译桌实例及其模型服务；社交内容可能含个人信息。继续吗？`,
      `Translate about ${preview.count} items and ${preview.characters} characters in the current view${images}${limit}. Selected visible text is sent to the configured TransStack instance and its model provider; social content may contain personal information. Continue?`));
  }
  function syncItemControls(record) {
    const controls = record.controlMap;
    record.host.dataset.controls = JSON.stringify([...controls.entries()].map(([key, element]) => {
      const rect = element.getBoundingClientRect();
      return {
        key, hidden: element.hidden || rect.width === 0 || rect.height === 0, disabled: Boolean(element.disabled),
        x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2),
      };
    }));
  }
  function restoreRoots(record) {
    for (const [node, saved] of record.savedStyles) {
      if (node.style.getPropertyValue("display") === "none" &&
          node.style.getPropertyPriority("display") === "important") {
        if (saved.value) node.style.setProperty("display", saved.value, saved.priority);
        else node.style.removeProperty("display");
      }
    }
    record.savedStyles.clear();
  }
  function canHideRoot(root) {
    return !root.matches?.("form,input,textarea,select,button,[contenteditable]:not([contenteditable=false])") &&
      !root.querySelector?.("form,input,textarea,select,button,[contenteditable]:not([contenteditable=false])");
  }
  function applyItemMode(record) {
    const mode = record.mode;
    record.host.hidden = mode === "original";
    restoreRoots(record);
    if (mode === "translation" && record.roots.every(canHideRoot)) {
      for (const root of record.roots) {
        record.savedStyles.set(root, {
          value: root.style.getPropertyValue("display"),
          priority: root.style.getPropertyPriority("display"),
        });
        root.style.setProperty("display", "none", "important");
      }
    }
    for (const [key, control] of record.modeButtons) {
      control.setAttribute("aria-pressed", String(key === mode));
    }
    record.source.textContent = record.ocrText
      ? `${l("图片文字", "Image text")} · ${record.ocrText}` : "";
    record.source.hidden = !record.ocrText || mode === "translation";
    record.translation.hidden = record.state !== "done" && !record.output;
    record.spinner.hidden = !["pending", "sending"].includes(record.state);
    record.resultStatus.textContent = record.state === "done"
      ? `${record.detectedLanguage || ""}${record.detectedLanguage ? " · " : ""}${l("译文", "Translation")}`
      : record.state === "failed" ? l("翻译失败", "Translation failed")
        : record.state === "unknown" ? l("结果未知", "Outcome unknown")
          : record.state === "paused" ? l("已暂停", "Paused")
            : record.state === "sending" ? l("正在翻译…", "Translating…")
              : l("等待翻译…", "Waiting to translate…");
    record.copyButton.hidden = !record.output;
    record.stopButton.hidden = !["pending", "sending"].includes(record.state);
    record.continueButton.hidden = !["paused", "failed"].includes(record.state);
    record.retranslateButton.hidden = record.state === "pending" || record.state === "sending";
    record.undoButton.hidden = false;
    record.translation.textContent = record.output || (["sending", "pending"].includes(record.state)
      ? l("正在翻译这段内容…", "Translating this content…") : "");
    record.translation.hidden = !record.translation.textContent;
    record.errorEl.hidden = !record.error;
    record.errorEl.textContent = record.error || "";
    syncItemControls(record);
  }
  function applyMode(current, notify = true) {
    for (const record of current.records.values()) {
      record.mode = current.mode;
      applyItemMode(record);
    }
    for (const [key, control] of current.modeButtons) {
      control.setAttribute("aria-pressed", String(key === current.mode));
    }
    current.host.dataset.mode = current.mode;
    if (notify) void rpc({ type: "articleMode", id: current.id, mode: current.mode }).catch(() => {});
  }
  function setItemMode(current, record, mode) {
    if (!active(current) || !["original", "bilingual", "translation"].includes(mode)) return;
    record.mode = mode;
    applyItemMode(record);
  }
  function prepareImageOcr(current, record, candidate) {
    if (!current.imageOcr || !candidate.images?.length) return;
    const revision = ++record.ocrRevision;
    record.ocrPending = true;
    record.state = "pending";
    record.output = "";
    record.detectedLanguage = "";
    record.error = "";
    void (async () => {
      const parts = [];
      let warning = "";
      for (const image of candidate.images) {
        if (!active(current) || record.ocrRevision !== revision || current.records.get(record.node) !== record) return;
        if (current.imageOcrCount >= MAX_IMAGE_OCR_PER_RUN) {
          warning = "ocr_run_limit";
          break;
        }
        current.imageOcrCount++;
        try {
          const dataUrl = await ocrImageDataUrl(image);
          if (!active(current) || record.ocrRevision !== revision) return;
          const result = await rpc({ type: "platformOcr", id: current.id, dataUrl });
          if (typeof result?.text === "string" && result.text.trim()) parts.push(result.text.trim());
          if (typeof result?.warning === "string" && result.warning) warning = result.warning;
        } catch (error) {
          if (!active(current) || error.message === "cancelled") return;
          warning = error.message || "ocr_upstream_error";
        }
      }
      if (!active(current) || record.ocrRevision !== revision || current.records.get(record.node) !== record) return;
      record.ocrPending = false;
      record.ocrText = parts.join("\n\n").trim();
      record.text = [record.baseText, record.ocrText].filter(Boolean).join("\n\n");
      record.contentHash = contentFingerprint(record.text || record.ocrText);
      if (record.ocrText) {
        record.error = warning
          ? l("部分图片未能识别，已继续翻译可见文字。", "Some images could not be read; visible text was translated.")
          : "";
      } else if (!record.baseText) {
        record.state = "failed";
        record.error = l("图片 OCR 未识别到文字。", "Image OCR found no text.");
      } else if (warning) {
        record.error = l("图片 OCR 失败，已继续翻译可见文字。", "Image OCR failed; visible text was translated.");
      }
      if (["done", "running", "retry"].includes(current.phase)) current.phase = "running";
      applyItemMode(record);
      updateToolbar(current);
      schedulePump(current, 15);
    })();
  }
  function createItem(current, candidate) {
    const card = el("div", "", "card");
    const head = el("div", "", "head");
    const title = el("span", "", "meta");
    title.textContent = `${l("译桌", "TransStack")} · ${current.adapter.label}`;
    const spinner = el("span", "", "spinner");
    spinner.setAttribute("aria-hidden", "true");
    const resultStatus = el("span", "", "meta");
    head.append(title, spinner, resultStatus);
    const source = el("p", "", "source");
    source.dir = "auto";
    source.hidden = true;
    const translation = el("p", "", "translation");
    translation.dir = "auto";
    const error = el("p", "", "meta");
    error.hidden = true;
    const controls = el("div", "", "controls");
    const modeButtons = new Map();
    for (const [mode, label] of [
      ["original", l("原文", "Original")],
      ["bilingual", l("双语", "Bilingual")],
      ["translation", l("译文", "Translation")],
    ]) {
      const control = button(label, () => setItemMode(current, record, mode));
      control.setAttribute("aria-pressed", String(current.mode === mode));
      modeButtons.set(mode, control);
    }
    const copyButton = button(l("复制", "Copy"), async () => {
      if (!record.output) return;
      try {
        await navigator.clipboard.writeText(record.output);
        copyButton.textContent = l("已复制", "Copied");
      } catch {
        copyButton.textContent = l("请手动复制", "Copy manually");
      }
    });
    const retranslateButton = button(l("重译", "Retranslate"), () => {
      if (!record.output && !record.text) return;
      record.force = true;
      record.state = "pending";
      record.error = "";
      current.phase = "running";
      current.error = "";
      applyItemMode(record);
      updateToolbar(current);
      schedulePump(current, 15);
    });
    const stopButton = button(l("停止", "Stop"), () => {
      if (record.state === "sending") record.state = "unknown";
      else record.state = "paused";
      applyItemMode(record);
      updateToolbar(current);
    });
    const continueButton = button(l("继续", "Continue"), () => {
      if (!["paused", "failed", "unknown"].includes(record.state)) return;
      record.state = "pending";
      record.error = "";
      current.phase = "running";
      current.error = "";
      applyItemMode(record);
      updateToolbar(current);
      schedulePump(current, 15);
    });
    const undoButton = button(l("撤销", "Undo"), () => {
      record.host.remove();
      restoreRoots(record);
      current.records.delete(record.node);
      current.undone.add(record.node);
      current.undoneSignatures.add(record.signature);
      if (current.bySignature.get(record.signature) === record) current.bySignature.delete(record.signature);
      if (current.byItemId.get(record.itemKey) === record) current.byItemId.delete(record.itemKey);
      updateToolbar(current);
    });
    const controlMap = new Map([
      ["original", modeButtons.get("original")], ["bilingual", modeButtons.get("bilingual")],
      ["translation", modeButtons.get("translation")], ["copy", copyButton],
      ["retranslate", retranslateButton], ["stop", stopButton], ["continue", continueButton],
      ["undo", undoButton],
    ]);
    for (const control of controlMap.values()) controls.append(control);
    card.append(head, source, translation, error, controls);
    const { host, shadow } = hostElement("platform-item", card);
    const lastRoot = candidate.roots[candidate.roots.length - 1] ?? candidate.node;
    lastRoot.after(host);
    const record = {
      id: `i${++current.sequence}`, node: candidate.node, roots: candidate.roots,
      baseText: candidate.text, text: candidate.text, ocrText: "", ocrPending: false,
      images: candidate.images ?? [],
      itemId: candidate.itemId, itemKey: candidate.itemKey, contentHash: candidate.contentHash,
      signature: candidate.signature, revision: 0,
      host, shadow, source, translation, spinner, resultStatus, errorEl: error, error: "", mode: current.mode,
      modeButtons, copyButton, retranslateButton, stopButton, continueButton, undoButton,
      controlMap, savedStyles: new Map(), state: "pending", output: "", detectedLanguage: "", force: false,
      ocrRevision: 0,
    };
    const cached = candidate.images?.length ? undefined : current.translated.get(recordCacheKey(record));
    if (cached) {
      record.state = "done";
      record.output = cached.output;
      record.detectedLanguage = cached.detectedLanguage || "";
    }
    current.records.set(candidate.node, record);
    current.bySignature.set(record.signature, record);
    current.byItemId.set(record.itemKey, record);
    applyItemMode(record);
    prepareImageOcr(current, record, candidate);
    return record;
  }
  function adoptItem(current, record, candidate) {
    const changed = record.signature !== candidate.signature;
    restoreRoots(record);
    record.host.remove();
    if (record.node) current.records.delete(record.node);
    if (current.bySignature.get(record.signature) === record) current.bySignature.delete(record.signature);
    if (current.byItemId.get(record.itemKey) === record) current.byItemId.delete(record.itemKey);
    record.node = candidate.node;
    record.roots = candidate.roots;
    record.baseText = candidate.text;
    record.text = candidate.text;
    record.ocrText = "";
    record.ocrPending = false;
    record.ocrRevision++;
    record.images = candidate.images ?? [];
    record.itemId = candidate.itemId;
    record.itemKey = candidate.itemKey;
    record.contentHash = candidate.contentHash;
    record.signature = candidate.signature;
    const lastRoot = candidate.roots[candidate.roots.length - 1] ?? candidate.node;
    lastRoot.after(record.host);
    current.records.set(candidate.node, record);
    current.bySignature.set(record.signature, record);
    current.byItemId.set(record.itemKey, record);
    if (changed) {
      record.revision++;
      record.output = "";
      record.detectedLanguage = "";
      record.error = "";
      record.force = false;
      record.state = "pending";
      if (["done", "running", "retry"].includes(current.phase)) current.phase = "running";
      prepareImageOcr(current, record, candidate);
    }
    applyItemMode(record);
    return record;
  }
  function reconcileCurrent(current) {
    if (!active(current) || !current.records.size) return;
    const selector = current.adapter.itemSelector;
    const exclude = exclusionSelector(current);
    let nodes;
    try { nodes = [...document.querySelectorAll(selector)]; } catch { return; }
    let changed = false;
    for (const node of nodes) {
      if (node.closest("[data-transstack-overlay]") || node.closest(exclude)) continue;
      const roots = textRoots(current, node).filter(root => root.isConnected && !root.closest(exclude));
      const images = ocrImageCandidates(current, node);
      if (!roots.length && !images.length) continue;
      const text = roots.length ? itemText(current, roots) : "";
      if ((!text && !images.length) || text.length > 20_000) continue;
      const candidate = { node, roots, text, images, ...candidateIdentity(current, node, text, images) };
      const record = current.byItemId.get(candidate.itemKey) ?? current.records.get(node);
      if (!record || record.undone) continue;
      if (record.node !== node) {
        if (record.node?.isConnected) continue;
        adoptItem(current, record, candidate);
        changed = true;
      } else if (record.signature !== candidate.signature) {
        adoptItem(current, record, candidate);
        changed = true;
      }
    }
    if (changed) {
      updateToolbar(current);
      if (current.phase === "running") schedulePump(current, 15);
    }
  }
  function observeCurrent(current) {
    current.observer?.disconnect();
    current.observer = new MutationObserver(() => {
      if (!active(current) || current.observerTimer) return;
      current.observerTimer = setTimeout(() => {
        current.observerTimer = undefined;
        reconcileCurrent(current);
      }, 120);
    });
    current.observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  function counts(current) {
    const result = { pending: 0, done: 0, failed: 0, unknown: 0, paused: 0, sending: 0 };
    for (const record of current.records.values()) {
      if (record.state === "pending") result.pending++;
      else if (record.state === "done") result.done++;
      else if (record.state === "failed") result.failed++;
      else if (record.state === "unknown") result.unknown++;
      else if (record.state === "paused") result.paused++;
      else if (record.state === "sending") result.sending++;
    }
    return result;
  }
  function syncToolbarControls(current) {
    const map = new Map([
      ["original", current.modeButtons.get("original")], ["bilingual", current.modeButtons.get("bilingual")],
      ["translation", current.modeButtons.get("translation")], ["visible", current.visibleButton],
      ["all", current.allButton], ["stop", current.stopButton], ["continue", current.continueButton],
      ["retry", current.retryButton], ["restore", current.restoreButton],
    ]);
    current.host.dataset.controls = JSON.stringify([...map.entries()].map(([key, node]) => {
      const rect = node.getBoundingClientRect();
      return {
        key, hidden: node.hidden || rect.width === 0 || rect.height === 0, disabled: Boolean(node.disabled),
        x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2),
      };
    }));
  }
  function updateToolbar(current) {
    if (!current?.toolbarHost?.isConnected) return;
    const value = counts(current);
    let text = l(`已译 ${value.done} · 待译 ${value.pending + value.sending} · 失败 ${value.failed}`,
      `${value.done} translated · ${value.pending + value.sending} pending · ${value.failed} failed`);
    if (value.unknown) text += l(` · 未知 ${value.unknown}`, ` · unknown ${value.unknown}`);
    if (value.paused) text += l(` · 暂停 ${value.paused}`, ` · paused ${value.paused}`);
    if (current.phase === "paused") text += l("。已停止，仍在途的请求不会自动重发。", ". Paused; in-flight requests are not retried automatically.");
    if (current.phase === "limit") text += l("。本轮达到上限，可继续。", ". This round reached its limit. Continue when ready.");
    if (current.phase === "done") text += l("。当前视图没有待翻译内容。", ". No pending content in this view.");
    if (current.error) text += " " + current.error;
    current.status.textContent = text;
    current.stopButton.hidden = current.phase !== "running" || !(value.pending + value.sending);
    current.continueButton.hidden = !["paused", "limit"].includes(current.phase);
    current.retryButton.hidden = !(value.failed + value.unknown);
    current.restoreButton.hidden = false;
    current.visibleButton.disabled = current.phase === "sending";
    const languageNote = current.detected
      ? l(`自动检测：${current.detected}`, `Detected: ${current.detected}`)
      : current.sourceLanguage === "auto" ? l("源语言：自动检测", "Source: auto-detect") : l(`源语言：${current.sourceLanguage}`, `Source: ${current.sourceLanguage}`);
    current.meta.textContent = [current.origin, current.model, current.language, languageNote].filter(Boolean).join(" · ");
    current.host.dataset.phase = current.phase;
    current.host.dataset.mode = current.mode;
    current.host.dataset.counts = JSON.stringify(value);
    syncToolbarControls(current);
  }
  function schedulePump(current, delay = 25) {
    if (!active(current) || current.timer) return;
    current.timer = setTimeout(() => {
      current.timer = undefined;
      void pump(current).catch(() => {
        if (!active(current)) return;
        current.phase = "paused";
        current.error = l("页面结构变化导致平台翻译中断，可重试或恢复原文。",
          "A page change interrupted platform translation. Retry or restore the original.");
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
    let pending = [...current.records.values()].filter(record => record.state === "pending" && !record.ocrPending &&
      record.node.isConnected && record.roots.every(root => root.isConnected));
    if (!pending.length) {
      const hasFailed = [...current.records.values()].some(record =>
        ["failed", "unknown", "paused"].includes(record.state));
      current.phase = hasFailed ? "paused" : current.limitReached ? "limit" : "done";
      updateToolbar(current);
      return;
    }
    const forced = pending.filter(record => record.force);
    const selected = (forced.length ? forced : pending).slice(0, 8);
    const snapshots = new Map(selected.map(record => [record, {
      signature: record.signature, text: record.text, revision: record.revision,
    }]));
    for (const record of selected) record.state = "sending";
    current.inFlight = selected;
    current.marker++;
    const marker = current.marker;
    const force = selected.every(record => record.force);
    for (const record of selected) applyItemMode(record);
    updateToolbar(current);
    try {
      const items = await rpc({
        type: "articleBatch", id: current.id, force,
        segments: selected.map(record => ({
          id: record.id, text: record.text, itemId: record.itemId, contentHash: record.contentHash,
        })),
      });
      if (!active(current) || current.marker !== marker) return;
      const results = new Map();
      for (const item of Array.isArray(items) ? items : []) {
        if (item && typeof item.id === "string" && !results.has(item.id)) results.set(item.id, item);
      }
      let unknown = false, failed = false, limit = false;
      for (const record of selected) {
        if (!current.records.has(record.node) || record.state !== "sending") continue;
        const snapshot = snapshots.get(record);
        if (!snapshot || snapshot.signature !== record.signature || snapshot.revision !== record.revision) {
          record.state = "pending";
          record.force = false;
          applyItemMode(record);
          continue;
        }
        record.force = false;
        const result = results.get(record.id);
        const state = ["done", "failed", "unknown", "unsent"].includes(result?.state) ? result.state : "unknown";
        if (state === "done" && typeof result?.text === "string" && result.text.trim()) {
          record.output = result.text;
          record.detectedLanguage = typeof result.detectedLanguage === "string" ? result.detectedLanguage : "";
          if (record.detectedLanguage) current.detected = record.detectedLanguage;
          record.state = "done";
          record.error = "";
          current.translated.set(recordCacheKey(record), {
            output: record.output, detectedLanguage: record.detectedLanguage,
          });
        } else if (state === "unsent") {
          record.state = "pending";
          limit = true;
        } else if (state === "failed") {
          record.state = "failed";
          record.error = l("请求未发送或被服务端拒绝。", "The request was not accepted by the server.");
          failed = true;
        } else {
          record.state = "unknown";
          record.error = l("结果未知，可显式重试。", "Outcome unknown; retry explicitly if needed.");
          unknown = true;
        }
        applyItemMode(record);
      }
      if (unknown) {
        current.phase = "paused";
        current.error = l("部分请求状态未知，不会自动重发；重试前请确认可能再次计费。",
          "Some requests have an unknown outcome and are not retried automatically. Retrying may use quota again.");
      } else if (limit) current.phase = "limit";
      else if (failed) current.error = l("部分内容未翻译，可使用“重试失败项”。", "Some items failed; use Retry failed.");
    } catch (error) {
      if (!active(current) || current.marker !== marker) return;
      if (["device_unauthorized", "extensions_disabled"].includes(error.message)) {
        restore(false);
        return;
      }
      const known = error.message === "round_limit" ||
        ["input_too_large", "quota_exceeded", "rate_limited", "model_unavailable", "server_update_required",
          "no_models", "invalid_input", "invalid_language"].includes(error.message) ||
        (error.httpStatus >= 400 && error.httpStatus < 500 && error.message !== "duplicate_request");
      for (const record of selected) {
        if (record.state !== "sending") continue;
        record.state = error.message === "round_limit" ? "pending" : known ? "failed" : "unknown";
        record.error = error.message === "round_limit" ? "" :
          known ? l("服务端未接受请求。", "The server did not accept the request.")
            : l("无法确认请求结果，未自动重发。", "The request outcome is unknown and was not retried automatically.");
        applyItemMode(record);
      }
      current.phase = error.message === "round_limit" ? "limit" : "paused";
      if (error.message === "round_limit") {
        current.error = l("本轮达到用量上限，可继续。", "This round reached its limit. Continue when ready.");
      } else if (!known) {
        current.error = l("请求状态未知，不会自动重发；重试前请确认可能再次计费。",
          "The request outcome is unknown and will not be retried automatically. Retrying may use quota again.");
      }
    } finally {
      if (active(current) && current.marker === marker) {
        current.inFlight = undefined;
        const remaining = [...current.records.values()].some(record => record.state === "pending" && !record.ocrPending &&
          record.node.isConnected && record.roots.every(root => root.isConnected));
        if (!remaining && current.phase === "running") {
          const hasFailed = [...current.records.values()].some(record =>
            ["failed", "unknown", "paused"].includes(record.state));
          current.phase = hasFailed ? "paused" : current.limitReached ? "limit" : "done";
        }
        updateToolbar(current);
        if (current.phase === "running" && remaining) {
          schedulePump(current);
        }
      }
    }
  }
  function enqueueCandidates(current, mode) {
    if (!active(current)) return 0;
    current.viewMode = mode === "all" ? "all" : "visible";
    current.limitReached = false;
    current.undone.clear();
    current.undoneSignatures.clear();
    const candidates = findCandidates(current, mode);
    let added = 0;
    for (const candidate of candidates) {
      if (current.undone.has(candidate.node) || current.undoneSignatures.has(candidate.signature)) continue;
      if (candidate.existing) {
        adoptItem(current, candidate.existing, candidate);
      } else {
        if (current.records.has(candidate.node)) continue;
        createItem(current, candidate);
      }
      added++;
    }
    current.phase = "running";
    current.error = current.limitReached
      ? l("已达到本次条数或字符上限，完成当前批次后可继续。", "The per-run item or character limit was reached; continue after this batch.")
      : "";
    updateToolbar(current);
    schedulePump(current, 15);
    return added;
  }
  function stopTask(current) {
    if (!active(current)) return;
    current.marker++;
    current.phase = "paused";
    for (const record of current.inFlight ?? []) {
      if (record.state === "sending") {
        record.state = "unknown";
        record.error = l("已发送的请求结果未知，不会自动重发。", "The submitted request has an unknown outcome and is not retried automatically.");
        applyItemMode(record);
      }
    }
    current.inFlight = undefined;
    current.error = l("已停止并保留已完成的译文。", "Stopped; completed translations stay visible.");
    void rpc({ type: "articleStop", id: current.id }).catch(() => {});
    updateToolbar(current);
  }
  async function resumeTask(current, retry = false) {
    if (!active(current) || current.inFlight) return;
    const wasLimit = current.phase === "limit";
    try {
      await rpc({ type: "articleResume", id: current.id, nextRound: !retry && wasLimit });
      if (!active(current)) return;
      if (retry) {
        for (const record of current.records.values()) {
          if (["failed", "unknown"].includes(record.state)) {
            record.state = "pending";
            record.error = "";
            record.force = true;
            applyItemMode(record);
          }
        }
      }
      current.error = "";
      current.phase = "running";
      if (wasLimit) {
        current.limitReached = false;
        enqueueCandidates(current, current.viewMode || "all");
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
    }
  }
  function restore(notify = true) {
    const current = task;
    if (!current) return;
    task = undefined;
    clearTimeout(current.timer);
    clearTimeout(current.observerTimer);
    clearInterval(current.locationTimer);
    current.observer?.disconnect();
    for (const record of current.records.values()) {
      restoreRoots(record);
      record.host.remove();
    }
    current.records.clear();
    current.bySignature.clear();
    current.byItemId.clear();
    current.translated.clear();
    current.undoneSignatures.clear();
    current.toolbarHost?.remove();
    current.port?.disconnect();
    if (notify) void rpc({ type: "close", id: current.id }).catch(() => {});
  }
  function createToolbar(current) {
    const panel = el("aside", "", "toolbar");
    panel.setAttribute("aria-label", l("译桌多平台翻译", "TransStack multi-platform translation"));
    const heading = el("strong", "", "");
    heading.textContent = `${l("译桌", "TransStack")} · ${current.adapter.label}`;
    const meta = el("p", "", "meta");
    const modes = el("div", "", "modes");
    const modeButtons = new Map();
    for (const [mode, label] of [
      ["original", l("原文", "Original")],
      ["bilingual", l("双语", "Bilingual")],
      ["translation", l("译文", "Translation")],
    ]) {
      const control = button(label, () => {
        if (!active(current)) return;
        current.mode = mode;
        applyMode(current);
        updateToolbar(current);
      });
      control.setAttribute("aria-pressed", String(current.mode === mode));
      modeButtons.set(mode, control);
      modes.append(control);
    }
    const actions = el("div", "", "actions");
    const visibleButton = button(l("翻译当前视图", "Translate current view"), () => {
      if (!active(current)) return;
      if (!confirmCandidates(current, "visible")) return;
      current.viewMode = "visible";
      enqueueCandidates(current, "visible");
    });
    const allButton = button(l("翻译全部可见内容", "Translate all available"), () => {
      if (!active(current)) return;
      if (!confirmCandidates(current, "all")) return;
      current.viewMode = "all";
      enqueueCandidates(current, "all");
    });
    const stopButton = button(l("停止", "Stop"), () => stopTask(current));
    const continueButton = button(l("继续", "Continue"), () => void resumeTask(current, false));
    const retryButton = button(l("重试失败项", "Retry failed"), () => void resumeTask(current, true));
    const restoreButton = button(l("恢复原文", "Restore original"), () => restore());
    actions.append(visibleButton, allButton, stopButton, continueButton, retryButton, restoreButton);
    const status = el("p", "", "status");
    status.setAttribute("role", "status");
    panel.append(heading, meta, modes, actions, status);
    const { host } = hostElement("platform-toolbar", panel);
    document.body.append(host);
    current.host = host;
    current.toolbarHost = host;
    current.toolbar = panel;
    current.meta = meta;
    current.status = status;
    current.modeButtons = modeButtons;
    current.visibleButton = visibleButton;
    current.allButton = allButton;
    current.stopButton = stopButton;
    current.continueButton = continueButton;
    current.retryButton = retryButton;
    current.restoreButton = restoreButton;
  }
  function start(message) {
    restore(false);
    const current = {
      id: message.id, url: location.href, origin: message.origin, adapter: message.adapter,
      platform: message.platform, view: message.view, model: message.model, language: message.language,
      modelId: message.modelId || "", languageCode: message.languageCode, sourceLanguage: message.sourceLanguage || "auto",
      terminologyVersion: message.terminologyVersion || "",
      maxInput: Number(message.maxInput) || 2000, mode: ["original", "bilingual", "translation"].includes(message.mode)
        ? message.mode : "bilingual", maxItems: Math.min(60, Number(message.maxItems) || 60),
      maxCharacters: Math.max(500, Number(message.maxCharacters) || 12_000),
      includeReplies: message.includeReplies !== false, viewMode: message.view === "all" ? "all" : "visible",
      imageOcr: message.imageOcr === true, imageOcrCount: 0,
      skipCode: message.skipCode !== false, skipQuotes: message.skipQuotes !== false,
      confirmed: message.confirmed === true, confirmBeforeTranslate: message.confirmBeforeTranslate !== false,
      limitReached: false,
      records: new Map(), bySignature: new Map(), byItemId: new Map(), translated: new Map(),
      undone: new Set(), undoneSignatures: new Set(), sequence: 0, marker: 0, phase: "running",
      inFlight: undefined, timer: undefined, detected: "", error: "",
      modeButtons: new Map(), locationTimer: undefined, observer: undefined, observerTimer: undefined,
    };
    createToolbar(current);
    current.port = browser.runtime.connect({ name: current.id });
    current.port.onDisconnect.addListener(() => { if (task === current) restore(false); });
    observeCurrent(current);
    current.locationTimer = setInterval(() => {
      if (!active(current) || current.url !== location.href) restore();
    }, 300);
    task = current;
    applyMode(current, false);
    updateToolbar(current);
    const initialMode = message.view === "all" ? "all" : "visible";
    if (!current.confirmed && !confirmCandidates(current, initialMode)) {
      current.phase = "done";
      updateToolbar(current);
      return;
    }
    enqueueCandidates(current, initialMode);
  }
  window.addEventListener("pagehide", () => restore(false));
  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id || message?.from !== "transstack") return false;
    if (message.type === "platformPreview" && message.adapter?.id) {
      respond(previewCandidates(message.adapter, message.view, message.maxItems,
        message.maxCharacters, message.includeReplies, message.imageOcr === true,
        message.skipCode !== false, message.skipQuotes !== false));
      return false;
    }
    if (message.type === "platform" && message.adapter?.id) {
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
