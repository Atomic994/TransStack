(() => {
  if (globalThis.__transstackPageV2) return;
  globalThis.__transstackPageV2 = true;
  const browser = globalThis.browser ?? globalThis.chrome;
  const l = (zh, en) => /^(?:zh|yue)(?:-|$)/i.test(navigator.language ?? "") ? zh : en;
  const send = (message) => browser.runtime.sendMessage(message).catch(() => {});
  const rpc = async message => {
    const reply = await browser.runtime.sendMessage(message);
    if (!reply?.ok) throw new Error(reply?.code ?? "interrupted");
    return reply.value;
  };
  const blocked = "input,textarea,select,button,form,[contenteditable]:not([contenteditable=false]),[role=textbox]";
  const interactiveClick = [
    "a[href]", "button", "input", "textarea", "select", "option", "label", "summary",
    "[contenteditable]:not([contenteditable=false])", "[role=button]", "[role=link]",
    "[role=checkbox]", "[role=radio]", "[role=switch]", "[role=textbox]",
  ].join(",");
  const roots = "main,article,[role=main]";
  const blocks = "h1,h2,h3,h4,h5,h6,p,li,blockquote";
  const excluded = [
    "nav", "aside", "header", "footer", "form", "pre", "code", "table", "script", "style", "noscript", "template",
    "iframe", "svg", "canvas", "[hidden]", "[inert]", "[aria-hidden=true]", "[data-ad]", "[data-ad-slot]", "[data-captcha]",
  ].join(",");
  const styles = new CSSStyleSheet();
  styles.replaceSync(`
    :host { all: initial; color-scheme: light dark; }
    .box {
      position:fixed; inset:auto 16px 16px auto; z-index:2147483647;
      width:min(380px,calc(100vw - 32px)); max-height:min(62vh,620px); overflow:auto;
      overscroll-behavior:contain; box-sizing:border-box; padding:14px; border:1px solid #c8d4e8;
      border-radius:12px; background:#fff; color:#243049; box-shadow:0 6px 24px #1528472e;
      font:14px/1.5 system-ui,sans-serif; text-align:start; unicode-bidi:isolate;
    }
    header, footer, .row, .context-tools, .save-tools { display:flex; align-items:center; flex-wrap:wrap; gap:6px; }
    header { justify-content:space-between; }
    strong { font-size:15px; }
    p { margin:8px 0; white-space:pre-wrap; overflow-wrap:anywhere; }
    .meta, .disclosure, .context-preview { color:#50617e; font-size:12px; }
    .disclosure { margin-top:10px; }
    .context-tools, .save-tools, .edit-tools { border-top:1px solid #dce4f0; margin-top:8px; padding-top:8px; }
    .edit-tools { display:grid; gap:6px; }
    .query-edit { box-sizing:border-box; width:100%; min-height:58px; resize:vertical; font:inherit; padding:6px 8px;
      border:1px solid #cfdbf0; border-radius:7px; background:#fff; color:inherit; }
    .context-preview { display:block; box-sizing:border-box; width:100%; margin:4px 0; padding:6px 8px; border-radius:6px; background:#f3f6fb; }
    .checks { display:grid; gap:4px; width:100%; }
    .checks label { display:flex; gap:6px; align-items:flex-start; }
    .checks input { margin-top:4px; }
    label[hidden], .context-preview[hidden], .context-tools[hidden], .save-tools[hidden] { display:none !important; }
    .translation { border-block-start:1px solid #dce4f0; padding-block-start:8px; }
    button { font:inherit; cursor:pointer; color:#2a4f91; background:#f0f4fb; border:1px solid #cfdbf0; border-radius:7px; min-height:34px; padding:3px 9px; }
    button:focus-visible, input:focus-visible { outline:2px solid #284fa2; outline-offset:2px; }
    button[hidden], p[hidden] { display:none; }
    .toolbar { position:fixed; z-index:2147483647; display:flex; gap:4px; box-sizing:border-box; max-width:calc(100vw - 16px);
      padding:4px; border:1px solid #c7d6eb; border-radius:9px; background:#fff; color:#243049;
      box-shadow:0 4px 18px #15284733; font:13px/1.2 system-ui,sans-serif; }
    .toolbar button { min-height:32px; padding:4px 9px; white-space:nowrap; }
    @media (max-width:480px) {
      .box { inset:auto 8px 8px 8px; width:auto; max-height:min(68vh,560px); }
    }
    @media (prefers-color-scheme:dark) {
      .box, .toolbar { background:#172033; color:#e8eefb; border-color:#40516d; box-shadow:0 6px 24px #0008; }
      button { color:#d6e4ff; background:#243552; border-color:#405a80; }
      .translation, .context-tools, .save-tools { border-color:#35445e; }
      .edit-tools { border-color:#35445e; }
      .query-edit { background:#111b2c; border-color:#405a80; color:#e8eefb; }
      .meta, .disclosure, .context-preview { color:#aebed6; }
      .context-preview { background:#202e46; }
      button:focus-visible, input:focus-visible { outline-color:#8fb6ff; }
    }
    .region-outline { position:fixed; z-index:2147483646; pointer-events:none; box-sizing:border-box;
      border:2px solid #2a64bd; border-radius:5px; background:#2a64bd12; }
    .region-hint { position:fixed; z-index:2147483647; left:50%; top:12px; transform:translateX(-50%);
      box-sizing:border-box; width:min(680px,calc(100vw - 16px)); max-height:min(42vh,360px); overflow:auto;
      padding:10px 12px; border:1px solid #bccbe0; border-radius:11px; background:#fff; color:#243049;
      box-shadow:0 6px 24px #15284733; font:13px/1.5 system-ui,sans-serif; text-align:start; }
    .region-hint .row { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; }
    .region-hint .preview { margin:6px 0 0; color:#4d5f7a; white-space:pre-wrap; overflow-wrap:anywhere; }
    @media (prefers-color-scheme:dark) {
      .region-outline { border-color:#8fb6ff; background:#8fb6ff18; }
      .region-hint { background:#172033; color:#e8eefb; border-color:#40516d; box-shadow:0 6px 24px #0008; }
      .region-hint .preview { color:#aebed6; }
    }
  `);

  let panel;
  let toolsEnabled = false;
  let toolsUrl = "";
  let mini;
  let picker;
  let lastPointer;
  let selectionTimer;
  let modifierClick = "ctrlOrMeta";
  const paragraphIds = new WeakMap();
  let paragraphSequence = 0;
  const speechSupported = Boolean(window.speechSynthesis && typeof window.speechSynthesis.speak === "function" &&
    typeof window.SpeechSynthesisUtterance === "function");

  function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function button(text, handler) {
    const node = el("button", text);
    node.type = "button";
    node.addEventListener("click", event => { if (event.isTrusted) handler(event); });
    return node;
  }
  function hiddenByStyle(node) {
    for (let current = node; current; current = current.parentElement) {
      const style = getComputedStyle(current);
      if (style.display === "none" || style.visibility !== "visible" || style.opacity === "0" ||
          style.contentVisibility === "hidden") return true;
    }
    return false;
  }
  function collectBlock(node, limit = 10_000) {
    if (!node || node.closest(excluded) || hiddenByStyle(node)) return null;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const pieces = [];
    let output = "";
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const parent = text.parentElement;
      if (!parent || parent.closest(blocks) !== node || parent.closest(excluded) || hiddenByStyle(parent)) continue;
      const raw = text.data;
      const rawToGlobal = new Array(raw.length + 1);
      let index = 0;
      while (index < raw.length) {
        if (/\s/u.test(raw[index])) {
          const start = index;
          while (index < raw.length && /\s/u.test(raw[index])) index++;
          rawToGlobal[start] = output.length;
          if (output && !output.endsWith(" ")) output += " ";
          for (let cursor = start + 1; cursor <= index; cursor++) rawToGlobal[cursor] = output.length;
        } else {
          rawToGlobal[index] = output.length;
          output += raw[index];
          index++;
          rawToGlobal[index] = output.length;
        }
      }
      if (raw.length) pieces.push({ node: text, rawToGlobal });
      if (output.length > limit * 2 + 100) return null;
    }
    const leading = output.length - output.trimStart().length;
    const text = output.trim();
    if ([...text].length > limit) return null;
    return { text, leading, pieces };
  }
  function blockText(node, limit = 10_000) {
    return collectBlock(node, limit)?.text ?? "";
  }
  function rangeOffsets(range, text) {
    if (!range.intersectsNode(text)) return null;
    const compare = offset => {
      try { return range.comparePoint(text, offset); }
      catch { return 0; }
    };
    let low = 0, high = text.length + 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (middle <= text.length && compare(middle) >= 0) high = middle;
      else low = middle + 1;
    }
    const start = low;
    if (start > text.length) return null;
    low = start;
    high = text.length + 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (middle > text.length || compare(middle) > 0) high = middle;
      else low = middle + 1;
    }
    const end = Math.min(text.length, low - 1);
    return start < end ? [start, end] : null;
  }
  function mappedSelection(collected, range) {
    let start = collected.text.length, end = 0, found = false;
    for (const piece of collected.pieces) {
      const offsets = rangeOffsets(range, piece.node);
      if (!offsets) continue;
      const from = Math.max(0, Math.min(collected.text.length, piece.rawToGlobal[offsets[0]] - collected.leading));
      const to = Math.max(0, Math.min(collected.text.length, piece.rawToGlobal[offsets[1]] - collected.leading));
      if (to <= from) continue;
      found = true;
      start = Math.min(start, from);
      end = Math.max(end, to);
    }
    return found && end > start ? { start, end } : null;
  }
  function sentenceContext(collected, start, end) {
    const block = collected.text;
    let left = start, right = end;
    while (left > 0 && right - left < 2000 && !/[.!?。！？\n]/u.test(block[left - 1])) left--;
    while (right < block.length && right - left < 2000 && !/[.!?。！？\n]/u.test(block[right])) right++;
    if (right < block.length && /[.!?。！？]/u.test(block[right])) right++;
    return block.slice(left, right).trim().slice(0, 2000);
  }
  function visibleRange(range) {
    const root = range.commonAncestorContainer;
    const container = root instanceof Element ? root : root.parentElement;
    if (!container) return { text: "", tooLarge: false };
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let output = "", visited = 0;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (++visited > 5000) return { text: "", tooLarge: true };
      if (!range.intersectsNode(text)) continue;
      const parent = text.parentElement;
      if (!parent || parent.closest(blocked) || parent.closest(excluded) || hiddenByStyle(parent)) continue;
      const offsets = rangeOffsets(range, text);
      if (!offsets) continue;
      let part = text.data.slice(offsets[0], offsets[1]).replace(/\s+/gu, " ");
      if (!part) continue;
      if (output.endsWith(" ") && part.startsWith(" ")) part = part.slice(1);
      output += part;
      if (output.length > 20_000 || [...output].length > 10_000) return { text: "", tooLarge: true };
    }
    return { text: output.trim(), tooLarge: false };
  }
  function selectionInfo() {
    const selection = getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    const first = selection.getRangeAt(0);
    const firstEntry = first.startContainer instanceof Element ? first.startContainer : first.startContainer.parentElement;
    if (!firstEntry || firstEntry.closest(blocked)) return null;
    const parts = [];
    for (let index = 0; index < selection.rangeCount; index++) {
      const range = selection.getRangeAt(index);
      if (range.collapsed) continue;
      const visible = visibleRange(range);
      if (visible.tooLarge) return { text: "", tooLarge: true, context: "", paragraph: "", rect: first.getBoundingClientRect() };
      if (visible.text) parts.push(visible.text);
    }
    let text = parts.join(" ").trim();
    if (!text) return null;
    if (text.length > 20_000 || [...text].length > 10_000) {
      return { text: "", tooLarge: true, context: "", paragraph: "", rect: first.getBoundingClientRect() };
    }
    const candidate = firstEntry.closest(blocks);
    const paragraph = selection.rangeCount === 1 && candidate && candidate.closest(roots) &&
      !candidate.closest(excluded) && candidate.contains(first.startContainer) && candidate.contains(first.endContainer)
      ? candidate : null;
    const collected = paragraph ? collectBlock(paragraph, 20_000) : null;
    let context = "";
    if (collected) {
      const mapped = mappedSelection(collected, first);
      if (mapped && mapped.end - mapped.start <= 20_000) {
        const mappedText = collected.text.slice(mapped.start, mapped.end).trim();
        if (mappedText) text = mappedText;
        context = sentenceContext(collected, mapped.start, mapped.end);
      }
    }
    return {
      text, context, paragraph: collected?.text ?? "", rect: first.getBoundingClientRect(),
    };
  }
  function shortWord(value) {
    const length = [...value.trim()].length;
    return length > 0 && length <= 120 && /^[\p{L}\p{M}][\p{L}\p{M}'’ -]*$/u.test(value.trim()) &&
      value.trim().split(/\s+/u).length <= 5;
  }
  function paragraphKey(node) {
    if (!paragraphIds.has(node)) paragraphIds.set(node, `g${++paragraphSequence}`);
    return paragraphIds.get(node);
  }
  function safeParagraph(node) {
    const candidate = node?.closest?.(blocks);
    if (!candidate || candidate.closest(excluded) || hiddenByStyle(candidate) ||
        candidate.matches(blocked) || candidate.querySelector(blocked)) return null;
    const text = blockText(candidate, 20_000);
    if (!text) return null;
    if ([...text].length > 10_000) return { error: "input_too_large" };
    return { node: candidate, text, key: paragraphKey(candidate) };
  }
  function paragraphAtPoint(x, y) {
    const under = document.elementsFromPoint?.(x, y) ?? [];
    for (const element of under) {
      if (element.closest?.("[data-transstack-overlay]")) continue;
      const target = safeParagraph(element);
      if (target) return target;
    }
    return { error: "no_paragraph" };
  }
  function paragraphAtPointer() {
    if (lastPointer) {
      const under = document.elementsFromPoint?.(lastPointer.x, lastPointer.y) ?? [];
      for (const element of under) {
        if (element.closest?.("[data-transstack-overlay]")) continue;
        const target = safeParagraph(element);
        if (target) return target;
      }
    }
    const hovered = Array.from(document.querySelectorAll(":hover"));
    for (let index = hovered.length - 1; index >= 0; index--) {
      const target = safeParagraph(hovered[index]);
      if (target) return target;
    }
    const focused = safeParagraph(document.activeElement);
    return focused ?? { error: "no_paragraph" };
  }
  function modifierMatches(event) {
    if (modifierClick === "off" || event.button !== 0 || event.defaultPrevented) return false;
    const ctrl = Boolean(event.ctrlKey), meta = Boolean(event.metaKey);
    const alt = Boolean(event.altKey), shift = Boolean(event.shiftKey);
    if (modifierClick === "alt") return alt && !ctrl && !meta && !shift;
    if (modifierClick === "altShift") return alt && shift && !ctrl && !meta;
    if (modifierClick === "ctrlOrMetaShift") {
      return ((ctrl && !meta) || (meta && !ctrl)) && shift && !alt;
    }
    if (modifierClick === "ctrlOrMeta") {
      return ((ctrl && !meta) || (meta && !ctrl)) && !alt && !shift;
    }
    return false;
  }

  const regionExcluded = [
    "nav", "aside", "header", "footer", "form", "script", "style", "noscript", "template", "iframe",
    "svg", "canvas", "input", "textarea", "select", "button", "label", "pre",
    "[contenteditable]:not([contenteditable=false])", "[role=navigation]", "[role=complementary]",
    "[role=banner]", "[role=contentinfo]", "[role=search]", "[role=dialog]", "[role=textbox]",
    "[hidden]", "[inert]", "[aria-hidden=true]", "[data-ad]", "[data-ad-slot]", "[data-captcha]",
  ].join(",");
  function regionDirectText(node) {
    if (!node || node.closest(regionExcluded) || hiddenByStyle(node)) return "";
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const parts = [];
    let length = 0;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const parent = text.parentElement;
      if (!parent || parent.closest(regionExcluded) || hiddenByStyle(parent)) continue;
      if (parent.closest(blocks) !== node && parent.closest("div") !== node) continue;
      const value = text.data.replace(/\s+/gu, " ");
      length += [...value].length;
      if (length > 20_000) return "";
      parts.push(value);
    }
    return parts.join("").trim();
  }
  function regionBlocks(root) {
    if (!root || root === document.body || root === document.documentElement || root.closest(regionExcluded)) return [];
    const found = [];
    const seen = new Set();
    const add = node => {
      if (!node || seen.has(node) || node.closest(regionExcluded) || hiddenByStyle(node)) return;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      if (!regionDirectText(node)) return;
      seen.add(node);
      found.push(node);
    };
    if (root.matches(`${blocks},div`)) add(root);
    for (const node of root.querySelectorAll(`${blocks},div`)) {
      if (node.matches("div")) {
        if (node.querySelector(`${blocks},div`)) continue;
        add(node);
      } else add(node);
    }
    return found.slice(0, 500);
  }
  function regionPreview(root) {
    const nodes = regionBlocks(root);
    let characters = 0;
    const pieces = [];
    for (const node of nodes) {
      const text = regionDirectText(node);
      if (!text) continue;
      characters += [...text].length;
      if (pieces.join(" ").length < 260) pieces.push(text.slice(0, 120));
    }
    return { count: nodes.length, characters, excerpt: pieces.join(" ").slice(0, 260) };
  }
  function regionCandidateAt(x, y) {
    const under = document.elementsFromPoint?.(x, y) ?? [document.elementFromPoint(x, y)];
    for (const target of under) {
      if (!(target instanceof Element) || target.closest("[data-transstack-overlay]") || target.closest(regionExcluded)) continue;
      const block = target.closest(blocks);
      const interactive = target.closest("a[href],button,summary,label,input,select,textarea,[contenteditable]");
      let start = block?.parentElement ?? (interactive?.parentElement ?? target);
      let fallback = null;
      for (let current = start; current && current !== document.body && current !== document.documentElement;
        current = current.parentElement) {
        if (current.closest(regionExcluded)) break;
        const blocksFound = regionBlocks(current);
        if (blocksFound.length) {
          const candidate = { element: current, preview: regionPreview(current) };
          if (!current.matches("div") || blocksFound.length > 1 || blocksFound[0] !== current) return candidate;
          fallback ??= candidate;
        }
      }
      if (fallback) return fallback;
      if (block && !block.closest(regionExcluded)) {
        const preview = regionPreview(block);
        if (preview.count) return { element: block, preview };
      }
    }
    return null;
  }
  function closePicker() {
    if (!picker) return;
    picker.controller.abort();
    clearInterval(picker.timer);
    picker.host.remove();
    picker = undefined;
  }
  function startRegionPicker() {
    close(false);
    hideMini();
    closePicker();
    const controller = new AbortController();
    const host = el("div");
    host.dataset.transstackOverlay = "region-picker";
    const shadow = host.attachShadow({ mode: "closed" });
    shadow.adoptedStyleSheets = [styles];
    const outline = el("div", "", "region-outline");
    outline.hidden = true;
    const hint = el("aside", "", "region-hint");
    hint.setAttribute("role", "dialog");
    hint.setAttribute("aria-label", l("选择正文区域", "Choose article region"));
    const title = el("strong", l("选择要翻译的正文区域", "Choose the article region to translate"));
    const status = el("p", "", "preview");
    status.setAttribute("role", "status");
    const preview = el("p", "", "preview");
    preview.dir = "auto";
    const row = el("div", "", "row");
    const confirm = button(l("翻译此区域", "Translate this region"), () => confirmPicker());
    confirm.disabled = true;
    const cancel = button(l("取消", "Cancel"), closePicker);
    row.append(confirm, cancel);
    hint.append(title, status, preview, row);
    shadow.append(outline, hint);
    document.body.append(host);
    picker = {
      host, outline, hint, status, preview, confirm, selected: null, controller,
      url: location.href, timer: undefined,
    };
    function exposePickerState(state, count) {
      host.dataset.previewState = state;
      host.dataset.previewCount = String(count);
      host.dataset.controls = JSON.stringify([["confirm", confirm], ["cancel", cancel]].map(([key, node]) => {
        const rect = node.getBoundingClientRect();
        return {
          key, hidden: rect.width === 0 || rect.height === 0, disabled: node.disabled,
          x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2),
        };
      }));
    }
    function paintPicker() {
      if (!picker) return;
      const active = picker.selected ?? picker.hover;
      if (!active?.element?.isConnected) {
        outline.hidden = true;
        confirm.disabled = !picker.selected;
        exposePickerState("idle", 0);
        return;
      }
      const rect = active.element.getBoundingClientRect();
      outline.hidden = false;
      outline.style.left = `${Math.max(0, rect.left)}px`;
      outline.style.top = `${Math.max(0, rect.top)}px`;
      outline.style.width = `${Math.max(0, Math.min(innerWidth, rect.right) - Math.max(0, rect.left))}px`;
      outline.style.height = `${Math.max(0, Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top))}px`;
      const data = active.preview;
      status.textContent = picker.selected
        ? l(`已锁定区域：${data.count} 段，约 ${data.characters} 字。点击「翻译此区域」后才会发送。`,
          `Region locked: ${data.count} sections, about ${data.characters} characters. Nothing is sent until you click Translate this region.`)
        : l(`预览：${data.count} 段，约 ${data.characters} 字。点击页面中的区域锁定，再确认翻译。`,
          `Preview: ${data.count} sections, about ${data.characters} characters. Click a region on the page to lock it, then confirm.`);
      preview.textContent = data.excerpt;
      preview.hidden = !data.excerpt;
      confirm.disabled = !picker.selected;
      exposePickerState(picker.selected ? "locked" : "preview", data.count);
    }
    function updateHover(x, y) {
      if (!picker || picker.selected) return;
      picker.hover = regionCandidateAt(x, y);
      if (!picker.hover) {
        status.textContent = l("此处不是可安全翻译的正文区域，请移到文章或说明文字上。",
          "This is not a safe article region. Move over article or help text.");
        preview.hidden = true;
        picker.outline.hidden = true;
        exposePickerState("invalid", 0);
        return;
      }
      paintPicker();
    }
    function selectAt(x, y) {
      const candidate = regionCandidateAt(x, y);
      if (!candidate) return;
      picker.selected = candidate;
      picker.hover = candidate;
      paintPicker();
    }
    function confirmPicker() {
      if (!picker?.selected?.element?.isConnected) return;
      const element = picker.selected.element;
      const previewData = picker.selected.preview;
      const regionKey = (crypto.randomUUID?.() ?? `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`)
        .replace(/[^a-zA-Z0-9_-]/g, "");
      for (const old of document.querySelectorAll("[data-transstack-region]")) old.removeAttribute("data-transstack-region");
      element.setAttribute("data-transstack-region", regionKey);
      closePicker();
      void browser.runtime.sendMessage({ type: "regionSelected", regionKey, preview: previewData })
        .then(reply => { if (!reply?.ok) element.removeAttribute("data-transstack-region"); })
        .catch(() => element.removeAttribute("data-transstack-region"));
    }
    window.addEventListener("pointermove", event => {
      if (!event.isTrusted || !picker) return;
      updateHover(event.clientX, event.clientY);
    }, { capture: true, passive: true, signal: controller.signal });
    window.addEventListener("click", event => {
      if (!event.isTrusted || !picker) return;
      const path = event.composedPath?.() ?? [];
      if (path.includes(picker.host)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      selectAt(event.clientX, event.clientY);
    }, { capture: true, signal: controller.signal });
    window.addEventListener("mousedown", event => {
      if (!event.isTrusted || !picker) return;
      const path = event.composedPath?.() ?? [];
      if (path.includes(picker.host)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, { capture: true, signal: controller.signal });
    window.addEventListener("keydown", event => {
      if (!picker) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        closePicker();
      } else if (event.key === "Enter" && picker.selected) {
        event.preventDefault();
        event.stopImmediatePropagation();
        confirmPicker();
      }
    }, { capture: true, signal: controller.signal });
    window.addEventListener("scroll", paintPicker, { capture: true, passive: true, signal: controller.signal });
    window.addEventListener("resize", paintPicker, { passive: true, signal: controller.signal });
    picker.timer = setInterval(() => {
      if (!picker) return;
      if (picker.url !== location.href) closePicker();
      else paintPicker();
    }, 250);
    const x = lastPointer?.x ?? Math.round(innerWidth / 2);
    const y = lastPointer?.y ?? Math.round(innerHeight / 2);
    picker.hover = regionCandidateAt(x, y);
    paintPicker();
    if (!picker.hover) updateHover(x, y);
    confirm.focus({ preventScroll: true });
  }
  function hideMini() {
    clearTimeout(selectionTimer);
    mini?.host.remove();
    mini = undefined;
  }
  function triggerSelection(mode, info) {
    hideMini();
    void send({ type: "selectionButton", mode, text: mode === "paragraph" ? info.paragraph : info.text,
      context: mode === "dictionary" ? info.context : "" });
  }
  function showMini() {
    if (!toolsEnabled || panel) return;
    if (toolsUrl !== location.href) {
      toolsEnabled = false;
      toolsUrl = "";
      return hideMini();
    }
    const info = selectionInfo();
    if (!info || info.tooLarge || !info.rect || (!info.rect.width && !info.rect.height)) return hideMini();
    hideMini();
    const host = el("div");
    host.dataset.transstackOverlay = "selection-tools";
    const shadow = host.attachShadow({ mode: "closed" });
    shadow.adoptedStyleSheets = [styles];
    const toolbar = el("div", "", "toolbar");
    toolbar.setAttribute("role", "toolbar");
    toolbar.setAttribute("aria-label", l("译桌本地选区按钮，点击后才发送", "TransStack local selection tools; nothing is sent until clicked"));
    const translate = button(l("翻译选区", "Translate selection"), () => triggerSelection("translate", info));
    toolbar.append(translate);
    if (info.paragraph && info.paragraph !== info.text) {
      toolbar.append(button(l("翻译此段", "Translate paragraph"), () => triggerSelection("paragraph", info)));
    }
    if (shortWord(info.text)) toolbar.append(button(l("查词", "Look up"), () => triggerSelection("dictionary", info)));
    for (const control of toolbar.querySelectorAll("button")) {
      control.addEventListener("pointerdown", event => event.preventDefault());
      control.addEventListener("click", () => {
        for (const item of toolbar.querySelectorAll("button")) item.disabled = true;
      }, { once: true });
    }
    shadow.append(toolbar);
    document.body.append(host);
    const rect = toolbar.getBoundingClientRect();
    const left = Math.max(8, Math.min(info.rect.left, innerWidth - rect.width - 8));
    const below = info.rect.bottom + 8;
    const top = below + rect.height <= innerHeight - 8 ? below : Math.max(8, info.rect.top - rect.height - 8);
    toolbar.style.left = `${Math.round(left)}px`;
    toolbar.style.top = `${Math.round(top)}px`;
    mini = { host, toolbar };
  }
  function scheduleMini() {
    if (!toolsEnabled) return;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(showMini, 120);
  }

  function close(notify = true) {
    if (!panel) return;
    const { id, host, timer, previousFocus, port, savedRanges } = panel;
    panel.controlsObserver?.disconnect();
    panel = undefined;
    if (speechSupported) window.speechSynthesis.cancel();
    clearInterval(timer);
    port.disconnect();
    host.remove();
    const selection = getSelection();
    if (selection && savedRanges?.length && savedRanges.every(range => range.startContainer.isConnected && range.endContainer.isConnected)) {
      selection.removeAllRanges();
      for (const range of savedRanges) selection.addRange(range);
    }
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus({ preventScroll: true });
    if (notify) void send({ type: "close", id });
  }

  function box(message) {
    const info = selectionInfo();
    if (!message.retry && !message.presetText && info?.tooLarge) return { error: "input_too_large" };
    const text = message.retry ? panel?.sample ?? "" : (message.presetText || info?.text || "");
    const context = typeof message.presetContext === "string" && message.presetContext
      ? message.presetContext.slice(0, 2000) : info?.context?.slice(0, 2000) ?? "";
    const dictionary = message.actionId === "builtin-dictionary";
    close();
    hideMini();
    const sample = text.length <= 20_000 && [...text].length <= 10_000 ? text : "";
    const origin = message.origin ?? "";
    const previousFocus = document.activeElement;
    const savedRanges = Array.from({ length: getSelection()?.rangeCount ?? 0 }, (_, index) => getSelection().getRangeAt(index).cloneRange());
    const host = el("div");
    host.dataset.transstackOverlay = "selection";
    host.dataset.state = "loading";
    const shadow = host.attachShadow({ mode: "closed" });
    shadow.adoptedStyleSheets = [styles];
    const content = el("aside", "", "box");
    content.setAttribute("aria-label", l("译桌划词面板", "TransStack selection panel"));
    const heading = el("header");
    const title = el("strong", l(dictionary ? "译桌 · 查词" : "译桌 · 网页翻译", dictionary ? "TransStack · Lookup" : "TransStack · Web translation"));
    const closeButton = button(l("关闭", "Close"), close);
    heading.append(title, closeButton);
    const meta = el("p", origin, "meta");
    const input = el("p", sample);
    input.dir = "auto";
    const result = el("p", l("正在准备翻译…", "Preparing translation…"), "translation");
    result.dir = "auto";
    result.setAttribute("role", "status");
    const tools = el("footer");
    const stop = button(l("停止", "Stop"), () => {
      if (panel?.id !== message.id) return;
      stop.hidden = true;
      result.textContent = l("已停止。", "Stopped.");
      retry.hidden = !sample;
      if (dictionary) {
        panel.saveTools.hidden = true;
        panel.editTools.hidden = true;
      }
      if (speakButton) speakButton.hidden = true;
      void send({ type: "stop", id: message.id });
    });
    const retry = button(l("重试", "Retry"), () => {
      if (panel?.id !== message.id) return;
      retry.hidden = true;
      copy.hidden = true;
      stop.hidden = false;
      editTools.hidden = true;
      if (speakButton) speakButton.hidden = true;
      result.textContent = l("正在重新请求…", "Retrying…");
      void send({ type: "retry", id: message.id });
    });
    const copy = button(l("复制结果", "Copy result"), async () => {
      const value = panel?.id === message.id ? panel.output : "";
      if (!value) return;
      try {
        await navigator.clipboard.writeText(value);
        copy.textContent = l("已复制", "Copied");
      } catch {
        const selection = getSelection();
        const original = Array.from({ length: selection?.rangeCount ?? 0 }, (_, index) => selection.getRangeAt(index).cloneRange());
        if (!selection) return;
        const range = document.createRange();
        range.selectNodeContents(result);
        selection.removeAllRanges();
        selection.addRange(range);
        const copied = document.execCommand("copy");
        selection.removeAllRanges();
        for (const saved of original) selection.addRange(saved);
        copy.textContent = copied ? l("已复制", "Copied") : l("请手动复制", "Copy manually");
      }
    });
    retry.hidden = copy.hidden = true;
    tools.append(stop, retry, copy, button(l("打开译桌", "Open TransStack"), () => void send({ type: "open", id: message.id })));

    const contextTools = el("div", "", "context-tools");
    contextTools.hidden = true;
    const contextChecks = el("div", "", "checks");
    const contextLabel = el("label");
    const contextCheck = el("input");
    contextCheck.type = "checkbox";
    contextCheck.checked = false;
    contextLabel.append(contextCheck, el("span", l("附带所在原句（默认不发送）", "Include the surrounding sentence (off by default)")));
    const contextPreview = el("span", context, "context-preview");
    contextPreview.dir = "auto";
    contextPreview.hidden = true;
    const contextButton = button(l("结合原句重查", "Look up with sentence"), () => {
      if (panel?.id !== message.id || !panel.contextChecked()) return;
      contextButton.disabled = true;
      saveTools.hidden = true;
      copy.hidden = true;
      retry.hidden = true;
      stop.hidden = false;
      editTools.hidden = true;
      if (speakButton) speakButton.hidden = true;
      result.textContent = l("正在结合原句查询…", "Looking up with the sentence…");
      void send({ type: "dictionaryContext", id: message.id });
    });
    contextButton.disabled = true;
    contextCheck.addEventListener("change", () => {
      contextPreview.hidden = !contextCheck.checked;
      contextButton.disabled = !contextCheck.checked;
    });
    contextChecks.append(contextLabel, contextPreview);
    contextTools.append(el("span", l("只发送被选中的词，或另行确认后附带原句。", "Only the selected term is sent unless you also confirm its sentence."), "meta"),
      contextChecks, contextButton);

    const saveTools = el("div", "", "save-tools");
    saveTools.hidden = true;
    const saveChecks = el("div", "", "checks");
    const definitionLabel = el("label");
    const definitionCheck = el("input");
    definitionCheck.type = "checkbox";
    definitionCheck.checked = true;
    definitionLabel.append(definitionCheck, el("span", l("保存释义", "Save definition")));
    const saveContextLabel = el("label");
    const saveContextCheck = el("input");
    saveContextCheck.type = "checkbox";
    saveContextCheck.checked = false;
    const saveContextPreview = el("span", context, "context-preview");
    saveContextPreview.dir = "auto";
    saveContextPreview.hidden = true;
    saveContextCheck.addEventListener("change", () => {
      saveContextPreview.hidden = !saveContextCheck.checked || !context;
      saveContextPreview.textContent = context;
    });
    saveContextLabel.append(saveContextCheck, el("span", l("附加上下文原句到生词本", "Also save the source sentence")));
    saveChecks.append(definitionLabel, saveContextLabel, saveContextPreview);
    const saveButton = button(l("保存到生词本", "Save to vocabulary"), async () => {
      if (panel?.id !== message.id) return;
      const value = panel.output;
      saveButton.disabled = true;
      saveButton.textContent = l("正在保存…", "Saving…");
      try {
        const save = { type: "saveVocabulary", id: message.id, word: panel.sample };
        if (definitionCheck.checked && value) save.definition = value;
        if (saveContextCheck.checked && panel.context) save.context = panel.context;
        await rpc(save);
        if (panel?.id === message.id) {
          saveButton.textContent = l("已保存到生词本", "Saved to vocabulary");
          definitionCheck.disabled = saveContextCheck.disabled = true;
        }
      } catch {
        if (panel?.id === message.id) {
          saveButton.disabled = false;
          saveButton.textContent = l("保存失败，重试", "Save failed; retry");
          saveTools.querySelector(".meta").textContent = l("请检查账号状态后再试。", "Check your account status and try again.");
        }
      }
    });
    saveButton.disabled = true;
    saveTools.append(saveChecks, saveButton, el("p", "", "meta"));
    const editTools = el("div", "", "edit-tools");
    editTools.hidden = true;
    const editInput = el("textarea", "", "query-edit");
    editInput.rows = 2;
    editInput.dir = "auto";
    editInput.hidden = true;
    editInput.setAttribute("aria-label", l("修改要查的词句", "Edit the lookup text"));
    const editHint = el("p", "", "meta");
    const editButton = button(l("编辑后重查", "Edit and resend"), () => {
      if (panel?.id !== message.id) return;
      if (editInput.hidden) {
        editInput.hidden = false;
        editInput.value = panel.sample;
        editButton.textContent = l("发送修改", "Send edited query");
        editHint.textContent = l("只有点击发送才会请求，不会自动提交。", "Nothing is sent until you click Send.");
        editInput.focus();
        editInput.select();
        return;
      }
      const value = editInput.value.trim();
      if (!value || [...value].length > 120) {
        editHint.textContent = l("请输入 1–120 个字符。", "Enter between 1 and 120 characters.");
        editInput.focus();
        return;
      }
      panel.sample = value;
      panel.input.textContent = value;
      panel.context = "";
      panel.output = "";
      panel.done = false;
      editButton.disabled = true;
      editInput.hidden = true;
      editButton.textContent = l("正在重查…", "Looking up…");
      stop.hidden = false;
      retry.hidden = true;
      copy.hidden = true;
      if (speakButton) speakButton.hidden = true;
      contextTools.hidden = true;
      saveTools.hidden = true;
      result.textContent = l("正在查词…", "Looking up the term…");
      void send({ type: "editQuery", id: message.id, text: value });
    });
    editTools.append(editInput, editButton, editHint);
    const speakButton = speechSupported ? button(l("本机朗读", "Speak locally"), () => {
      if (panel?.id !== message.id || !panel.output) return;
      const synth = window.speechSynthesis;
      synth.cancel();
      const utterance = new window.SpeechSynthesisUtterance(panel.output);
      utterance.lang = panel.languageCode || navigator.language || "en";
      const voices = synth.getVoices?.() ?? [];
      const base = utterance.lang.toLowerCase().split("-")[0];
      const voice = voices.find(item => item.lang?.toLowerCase() === utterance.lang.toLowerCase()) ??
        voices.find(item => item.lang?.toLowerCase().split("-")[0] === base);
      if (voice) utterance.voice = voice;
      utterance.onerror = () => {
        if (panel?.id === message.id) panel.meta.textContent = l("本机暂无可用语音。", "No local voice is available.");
      };
      synth.speak(utterance);
    }) : null;
    if (speakButton) {
      speakButton.hidden = true;
    }
    const panelControls = [
      ["close", closeButton], ["stop", stop], ["retry", retry], ["copy", copy],
      ["context", contextButton], ["save", saveButton], ["edit", editButton],
      ...(speakButton ? [["speak", speakButton]] : []),
    ];
    const syncPanelControls = () => {
      host.dataset.controls = JSON.stringify(panelControls.map(([key, node]) => {
        const rect = node.getBoundingClientRect();
        return {
          key, hidden: rect.width === 0 || rect.height === 0, disabled: node.disabled,
          x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2),
        };
      }));
    };
    const controlsObserver = new MutationObserver(syncPanelControls);
    controlsObserver.observe(content, {
      subtree: true, attributes: true, childList: true, characterData: true,
      attributeFilter: ["hidden", "disabled", "aria-hidden", "style", "class"],
    });
    content.addEventListener("scroll", syncPanelControls, { passive: true });
    const disclosure = el("p", l("所选文字会发送到译桌实例及管理员配置的模型供应商。只有你点击相应按钮才会发送。",
      "Selected text goes to the TransStack instance and its administrator-configured model provider only when you click the relevant button."), "disclosure");
    content.append(heading, meta, input, result, tools);
    if (dictionary) content.append(disclosure, contextTools, editTools, saveTools);
    else content.append(disclosure);
    if (speakButton) content.append(speakButton);
    shadow.append(content);
    const url = location.href;
    const port = browser.runtime.connect({ name: message.id });
    port.onDisconnect.addListener(() => { if (panel?.id === message.id) close(false); });
    panel = {
      id: message.id, host, shadow, previousFocus, savedRanges, sample, context, meta, input, result, copy, stop, retry,
      origin, url, port, dictionary, contextTools, contextCheck, contextButton, contextPreview, saveTools,
      editTools, editInput, editButton, editHint, speakButton, definitionCheck, allowSave: false, languageCode: "",
      targetKey: typeof message.presetTargetKey === "string" ? message.presetTargetKey : "",
      controlsObserver,
      contextChecked: () => contextCheck.checked && Boolean(context),
      timer: setInterval(() => { if (panel?.url !== location.href || !host.isConnected) close(); }, 250),
    };
    document.body.append(host);
    syncPanelControls();
    closeButton.focus({ preventScroll: true });
    return sample ? { text: sample, context } : { error: text ? "input_too_large" : "no_selection" };
  }

  window.addEventListener("pointermove", event => {
    if (event.isTrusted) lastPointer = { x: event.clientX, y: event.clientY };
  }, { passive: true, capture: true });
  window.addEventListener("pointerdown", event => {
    if (event.isTrusted) lastPointer = { x: event.clientX, y: event.clientY };
  }, { passive: true, capture: true });
  window.addEventListener("click", event => {
    if (!event.isTrusted || !modifierMatches(event)) return;
    if (event.target?.closest?.("[data-transstack-overlay]")) return;
    if (event.target?.closest?.(interactiveClick)) return;
    const selection = getSelection();
    if (selection && !selection.isCollapsed) return;
    const target = paragraphAtPoint(event.clientX, event.clientY);
    if (!target || target.error) return;
    event.preventDefault();
    event.stopPropagation();
    if (panel?.targetKey === target.key) {
      close();
      return;
    }
    void send({ type: "paragraphClick", text: target.text, key: target.key });
  }, true);
  window.addEventListener("selectionchange", scheduleMini, true);
  window.addEventListener("mouseup", scheduleMini, { passive: true, capture: true });
  window.addEventListener("keyup", event => {
    if (!["Shift", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    scheduleMini();
  }, true);
  window.addEventListener("scroll", hideMini, { passive: true, capture: true });
  window.addEventListener("resize", hideMini, { passive: true });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !event.isTrusted) return;
    if (panel) {
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    } else if (mini) {
      event.preventDefault();
      event.stopImmediatePropagation();
      hideMini();
    }
  }, true);
  window.addEventListener("pagehide", () => { close(); closePicker(); });
  void browser.runtime.sendMessage({ type: "pageBoot" }).then(reply => {
    if (reply?.ok && typeof reply.value?.modifierClick === "string") modifierClick = reply.value.modifierClick;
  }).catch(() => {});
  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id || message?.from !== "transstack") return false;
    if (message.type === "modifierConfig") {
      modifierClick = typeof message.modifierClick === "string" ? message.modifierClick : "ctrlOrMeta";
      respond(true);
      return false;
    }
    if (message.type === "regionPick") {
      startRegionPicker();
      respond(true);
      return false;
    }
    if (message.type === "selectionTools") {
      toolsEnabled = Boolean(message.enabled);
      toolsUrl = toolsEnabled ? location.href : "";
      if (!toolsEnabled) hideMini();
      respond(true);
      return false;
    }
    if (message.type === "selection") {
      respond(box(message));
      return false;
    }
    if (message.type === "paragraphTarget") {
      const target = paragraphAtPointer();
      if (target.error) respond({ error: target.error });
      else if (panel?.targetKey === target.key) {
        close();
        respond({ closed: true, key: target.key });
      } else respond({ text: target.text, key: target.key });
      return false;
    }
    if (panel && panel.id === message.id && panel.url === location.href) {
      if (message.type === "close") {
        close(false);
        respond(true);
        return false;
      }
      if (message.type === "selectionMeta") {
        delete panel.host.dataset.errorCode;
        panel.host.dataset.state = "loading";
        panel.allowSave = Boolean(message.allowSave);
        panel.languageCode = typeof message.languageCode === "string" ? message.languageCode : "";
        panel.meta.textContent = [panel.origin, message.language, message.model,
          panel.dictionary ? l("查词", "Lookup") : ""].filter(Boolean).join(" · ");
        panel.result.textContent = panel.dictionary ? l("正在查词…", "Looking up the term…") : l("正在等待译文…", "Waiting for the translation…");
        panel.stop.hidden = false;
        panel.copy.hidden = true;
        panel.retry.hidden = true;
        panel.saveTools.hidden = true;
        if (panel.speakButton) panel.speakButton.hidden = true;
        if (panel.dictionary) {
          panel.editTools.hidden = true;
          panel.editInput.hidden = true;
          panel.editButton.disabled = true;
          panel.editButton.textContent = l("正在重查…", "Looking up…");
          panel.contextTools.hidden = !message.allowContext || !panel.context;
          panel.contextButton.disabled = !panel.contextCheck.checked;
          panel.contextButton.hidden = false;
        }
      }
      if (message.type === "selectionResult") {
        delete panel.host.dataset.errorCode;
        panel.host.dataset.state = "result";
        panel.output = typeof message.text === "string" ? message.text : "";
        panel.result.textContent = panel.output;
        panel.stop.hidden = true;
        panel.copy.hidden = !panel.output;
        panel.retry.hidden = true;
        panel.contextButton.disabled = !panel.contextCheck.checked;
        if (message.context) {
          panel.contextButton.hidden = true;
          panel.contextCheck.disabled = true;
        }
        if (panel.dictionary) {
          panel.saveTools.hidden = !panel.output || !panel.allowSave;
          panel.saveTools.querySelector("button").disabled = false;
          panel.saveTools.querySelector("button").textContent = l("保存到生词本", "Save to vocabulary");
          panel.saveTools.querySelector(".meta").textContent = l("只保存你勾选的词条字段。", "Only the fields you check are saved.");
          panel.editTools.hidden = !panel.sample;
          panel.editInput.hidden = true;
          panel.editButton.disabled = !panel.sample;
          panel.editButton.textContent = l("编辑后重查", "Edit and resend");
          panel.editHint.textContent = l("可修改查询词后显式重发；不会自动发送。",
            "Edit the lookup text and resend explicitly; nothing is sent automatically.");
          if (panel.speakButton) panel.speakButton.hidden = !panel.output;
        }
      }
      if (message.type === "selectionError") {
        panel.host.dataset.errorCode = typeof message.code === "string" ? message.code : "";
        panel.host.dataset.state = "error";
        panel.result.textContent = message.text;
        panel.stop.hidden = true;
        panel.retry.hidden = !message.retry;
        panel.contextButton.disabled = !panel.contextCheck.checked;
        panel.contextButton.hidden = false;
        panel.saveTools.hidden = true;
        if (panel.speakButton) panel.speakButton.hidden = true;
        if (panel.dictionary && panel.sample) {
          panel.editTools.hidden = false;
          panel.editInput.hidden = true;
          panel.editButton.disabled = false;
          panel.editButton.textContent = l("编辑后重查", "Edit and resend");
        }
        if (message.discard) {
          panel.sample = "";
          panel.input.textContent = "";
          panel.contextTools.hidden = true;
          panel.editTools.hidden = true;
        }
      }
      respond(true);
      return false;
    }
    return false;
  });
})();
