(() => {
  if (globalThis.__transstackRulePickerV10) return;
  globalThis.__transstackRulePickerV10 = true;
  const browser = globalThis.browser ?? globalThis.chrome;
  const l = (zh, en) => /^(?:zh|yue)(?:-|$)/i.test(navigator.language ?? "") ? zh : en;
  const MAX_ROOTS = 20;
  const MAX_BLOCKS = 120;
  const BLOCKS = "h1,h2,h3,h4,h5,h6,p,li,blockquote";
  const EXCLUDED = [
    "nav", "aside", "header", "footer", "form", "input", "textarea", "select", "button", "label",
    "pre", "code", "script", "style", "noscript", "template", "iframe", "svg", "canvas",
    "[contenteditable]:not([contenteditable=false])", "[role=navigation]", "[role=complementary]",
    "[role=banner]", "[role=contentinfo]", "[role=search]", "[role=dialog]", "[role=textbox]",
    "[hidden]", "[inert]", "[aria-hidden=true]", "[data-ad]", "[data-ad-slot]", "[data-captcha]",
    "[autocomplete*=cc-]", "[data-payment]", "[data-card]",
  ].join(",");
  const SENSITIVE = [
    "input[type=password]", "[autocomplete*=cc-]", "[data-payment]", "[data-card]",
    "input[name*=card i]", "input[name*=password i]", "input[name*=cvv i]",
  ].join(",");
  const styles = new CSSStyleSheet();
  styles.replaceSync(`
    :host { all:initial; color-scheme:light dark; }
    .outline { position:fixed; z-index:2147483646; pointer-events:none; box-sizing:border-box;
      border:2px solid #2f64bd; border-radius:5px; background:#2f64bd14; }
    .hint { position:fixed; z-index:2147483647; inset-inline-start:50%; top:12px; transform:translateX(-50%);
      box-sizing:border-box; width:min(680px,calc(100vw - 16px)); max-height:min(45vh,380px); overflow:auto;
      padding:10px 12px; border:1px solid #bccbe0; border-radius:11px; background:#fff; color:#243049;
      box-shadow:0 6px 24px #15284733; font:13px/1.5 system-ui,sans-serif; text-align:start; }
    :host([dir="rtl"]) .hint, .hint[dir="rtl"] { transform:translateX(50%); }
    .title { font-weight:700; }
    .preview { margin:6px 0 0; color:#4d5f7a; white-space:pre-wrap; overflow-wrap:anywhere; }
    .row { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; }
    button { font:inherit; cursor:pointer; border:1px solid #c7d8ef; background:#edf4ff; color:#244c8c;
      padding:4px 10px; min-height:32px; border-radius:7px; }
    button:disabled { opacity:.55; cursor:default; }
    @media (prefers-color-scheme:dark) {
      .outline { border-color:#8fb6ff; background:#8fb6ff18; }
      .hint { background:#172033; color:#e8eefb; border-color:#40516d; }
      .preview { color:#aebed6; }
      button { color:#d6e4ff; background:#243552; border-color:#405a80; }
    }
  `);

  let picker;
  let lastPointer;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function button(text, click) {
    const node = element("button", text);
    node.type = "button";
    node.addEventListener("click", event => { if (event.isTrusted) void click(); });
    return node;
  }
  function cssEscape(value) {
    if (globalThis.CSS?.escape) return CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, char => `\\${char}`);
  }
  function hiddenByStyle(node) {
    for (let current = node; current && current !== document.documentElement; current = current.parentElement) {
      const style = getComputedStyle(current);
      if (style.display === "none" || style.visibility !== "visible" ||
          Number(style.opacity) === 0 || style.contentVisibility === "hidden") return true;
    }
    return false;
  }
  function blockText(node, limit = 20_000) {
    if (!node || node.closest(EXCLUDED) || hiddenByStyle(node)) return "";
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    let output = "";
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const parent = text.parentElement;
      if (!parent || parent.closest(EXCLUDED) || hiddenByStyle(parent)) continue;
      const value = text.data.replace(/\s+/gu, " ");
      if (!value.trim()) {
        if (output && !output.endsWith(" ")) output += " ";
        continue;
      }
      output += value;
      if ([...output].length > limit) return "";
    }
    return output.replace(/[ \t]+/g, " ").trim();
  }
  function safeRoot(node) {
    if (!(node instanceof Element) || node === document.body || node === document.documentElement) return false;
    if (node.closest(EXCLUDED) || hiddenByStyle(node)) return false;
    if (node.matches("form,input,textarea,select,button,[contenteditable]:not([contenteditable=false]),pre,code")) return false;
    return !node.querySelector(SENSITIVE);
  }
  function candidateBlocks(root, budget = MAX_BLOCKS + 1) {
    if (!safeRoot(root)) return [];
    const found = [];
    const seen = new Set();
    const add = node => {
      if (found.length >= budget || !node || seen.has(node) || !node.isConnected) return;
      if (node.closest(EXCLUDED) || hiddenByStyle(node)) return;
      if (!blockText(node, 4000)) return;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      seen.add(node);
      found.push(node);
    };
    if (root.matches(`${BLOCKS},div`)) add(root);
    for (const node of root.querySelectorAll(`${BLOCKS},div`)) {
      if (found.length >= budget) break;
      if (node.matches("div")) {
        if (node.querySelector(`${BLOCKS},div`)) continue;
        add(node);
      } else add(node);
    }
    return found;
  }
  function elementSelector(target) {
    if (!(target instanceof Element)) return "";
    if (target.id) {
      const id = `#${cssEscape(target.id)}`;
      try { if (document.querySelectorAll(id).length === 1) return id; } catch { /* Continue with a path. */ }
    }
    for (const attribute of ["data-testid", "data-region", "data-component"]) {
      const value = target.getAttribute(attribute);
      if (!value) continue;
      const selector = `${target.tagName.toLowerCase()}[${attribute}="${String(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"]`;
      try { if (document.querySelectorAll(selector).length === 1) return selector; } catch { /* Continue. */ }
    }
    const parts = [];
    let current = target;
    while (current && current instanceof Element && current !== document.documentElement) {
      const tag = current.tagName.toLowerCase();
      if (tag === "body") {
        parts.unshift("body");
        break;
      }
      let index = 1;
      let sibling = current.previousElementSibling;
      while (sibling) {
        if (sibling.tagName === current.tagName) index++;
        sibling = sibling.previousElementSibling;
      }
      parts.unshift(`${tag}:nth-of-type(${index})`);
      const selector = parts.join(" > ");
      try {
        if (document.querySelectorAll(selector).length === 1 && selector.length <= 300) return selector;
      } catch { /* Keep climbing. */ }
      if (selector.length > 300) break;
      current = current.parentElement;
    }
    const fallback = parts.join(" > ");
    return fallback.length <= 320 ? fallback : "";
  }
  function selectorProblem(selector) {
    if (typeof selector !== "string" || !selector.trim()) return "invalid_selector";
    const value = selector.trim();
    if (value.length > 320) return "selector_too_long";
    const control = [...value].some(character => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    });
    if (control || /[{};<]/u.test(value) || /@import|url\s*\(|javascript:/i.test(value)) {
      return "invalid_selector";
    }
    if (/^(?:\*|html|body|:root)$/i.test(value) || /^[a-z][a-z0-9-]*$/i.test(value)) return "selector_too_broad";
    if (/(?:^|[\s>+~,(])(?:input|textarea|select|form)(?=$|[\s>+~.#[:])/i.test(value) ||
        /\[[^\]]*(?:type\s*=\s*["']?password|autocomplete\s*=\s*["']?cc-|data-payment|data-card|name\s*=\s*["']?cc-)/i
          .test(value)) return "sensitive_selector";
    return "";
  }
  function previewSelector(selector) {
    const problem = selectorProblem(selector);
    if (problem) return {
      valid: false, reason: problem, count: 0, blockCount: 0, characters: 0,
      excerpt: "", sensitive: false, tooMany: false,
    };
    let matches;
    try { matches = [...document.querySelectorAll(selector.trim())]; }
    catch {
      return {
        valid: false, reason: "invalid_selector", count: 0, blockCount: 0, characters: 0,
        excerpt: "", sensitive: false, tooMany: false,
      };
    }
    if (!matches.length) return {
      valid: false, reason: "selector_not_found", count: 0, blockCount: 0, characters: 0,
      excerpt: "", sensitive: false, tooMany: false,
    };
    let sensitive = matches.some(node => node.matches?.(SENSITIVE) || node.querySelector?.(SENSITIVE));
    const blocks = [];
    const seen = new Set();
    const allBlocks = [];
    for (const root of matches) {
      if (root.matches?.("form,input,textarea,select,button,pre,code,[contenteditable]:not([contenteditable=false])") ||
          root.closest?.(EXCLUDED)) {
        sensitive = true;
        continue;
      }
      for (const block of candidateBlocks(root, MAX_BLOCKS + 1)) {
        if (seen.has(block)) continue;
        seen.add(block);
        allBlocks.push(block);
        if (blocks.length < MAX_BLOCKS + 1) blocks.push(block);
      }
    }
    let characters = 0;
    const pieces = [];
    for (const block of blocks) {
      const text = blockText(block, 4000);
      if (!text) continue;
      characters += [...text].length;
      if (pieces.join(" ").length < 260) pieces.push(text.slice(0, 140));
    }
    const count = matches.length;
    const blockCount = allBlocks.length;
    const tooMany = count > MAX_ROOTS || blockCount > MAX_BLOCKS;
    const valid = blockCount > 0 && !sensitive;
    return {
      valid, reason: sensitive ? "sensitive_selector" : blockCount ? "" : "selector_not_found",
      count, blockCount, characters, excerpt: pieces.join(" ").slice(0, 260),
      sensitive, tooMany,
    };
  }
  function candidateAt(x, y) {
    const under = document.elementsFromPoint?.(x, y) ?? [document.elementFromPoint(x, y)];
    for (const target of under) {
      if (!(target instanceof Element) || target.closest("[data-transstack-overlay]") || target.closest(EXCLUDED)) continue;
      if (!safeRoot(target) && !target.closest(BLOCKS)) continue;
      const block = target.closest(BLOCKS);
      let current = block?.parentElement ?? target;
      let fallback = null;
      for (let depth = 0; current && current !== document.body && current !== document.documentElement && depth < 14;
        current = current.parentElement, depth++) {
        if (!safeRoot(current)) continue;
        const blocks = candidateBlocks(current, MAX_BLOCKS + 2);
        if (!blocks.length || blocks.length > MAX_BLOCKS) continue;
        const selector = elementSelector(current);
        if (!selector) continue;
        const preview = previewSelector(selector);
        if (!preview.valid || preview.sensitive || preview.tooMany) continue;
        const candidate = { element: current, selector, preview };
        if (preview.blockCount >= 2) return candidate;
        fallback ??= candidate;
      }
      if (fallback) return fallback;
      if (block) {
        const selector = elementSelector(block);
        const preview = previewSelector(selector);
        if (preview.valid && !preview.sensitive && !preview.tooMany) return { element: block, selector, preview };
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
  function startPicker(message) {
    closePicker();
    const controller = new AbortController();
    const host = element("div");
    host.dataset.transstackOverlay = "rule-picker";
    const shadow = host.attachShadow({ mode: "closed" });
    shadow.adoptedStyleSheets = [styles];
    const outline = element("div", "", "outline");
    outline.hidden = true;
    const hint = element("aside", "", "hint");
    hint.setAttribute("role", "dialog");
    hint.setAttribute("aria-label", l("选择网站规则区域", "Choose site rule region"));
    const title = element("div", l(message.mode === "reselect" ? "重新选择规则区域" : "选择要保存的正文区域",
      message.mode === "reselect" ? "Choose a new region for this rule" : "Choose the content region to save"), "title");
    const status = element("p", "", "preview");
    status.setAttribute("role", "status");
    const preview = element("p", "", "preview");
    preview.dir = "auto";
    const row = element("div", "", "row");
    const confirm = button(l("保存此区域", "Use this region"), () => confirmSelection());
    const cancel = button(l("取消", "Cancel"), cancelPicker);
    confirm.disabled = true;
    row.append(confirm, cancel);
    hint.append(title, status, preview, row);
    shadow.append(outline, hint);
    document.body.append(host);
    picker = {
      host, outline, status, preview, confirm, cancel, selected: null, hover: null, controller,
      token: message.token, mode: message.mode === "reselect" ? "reselect" : "create",
      url: location.href, timer: undefined,
    };
    function expose(state) {
      host.dataset.previewState = state;
      host.dataset.previewCount = String(picker?.selected?.preview.count ?? picker?.hover?.preview.count ?? 0);
      host.dataset.previewBlocks = String(picker?.selected?.preview.blockCount ?? picker?.hover?.preview.blockCount ?? 0);
      host.dataset.controls = JSON.stringify([["confirm", confirm], ["cancel", cancel]].map(([key, node]) => {
        const rect = node.getBoundingClientRect();
        return {
          key, hidden: rect.width === 0 || rect.height === 0, disabled: node.disabled,
          x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2),
        };
      }));
    }
    function paint() {
      if (!picker) return;
      const active = picker.selected ?? picker.hover;
      if (!active?.element?.isConnected) {
        outline.hidden = true;
        confirm.disabled = true;
        expose("idle");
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
        ? l(`已锁定：匹配 ${data.count} 个区域、${data.blockCount} 个文本块，约 ${data.characters} 字。确认后只保存规则，不发送内容。`,
          `Locked: ${data.count} regions, ${data.blockCount} text blocks, about ${data.characters} characters. Confirming only saves the rule; nothing is sent.`)
        : l(`预览：匹配 ${data.count} 个区域、${data.blockCount} 个文本块。点击页面区域锁定，再确认保存。`,
          `Preview: ${data.count} regions, ${data.blockCount} text blocks. Click a page region to lock it, then confirm.`);
      preview.textContent = data.excerpt;
      preview.hidden = !data.excerpt;
      confirm.disabled = !picker.selected || !data.valid || data.sensitive || data.tooMany;
      expose(picker.selected ? "locked" : "preview");
    }
    function updateHover(x, y) {
      if (!picker || picker.selected) return;
      picker.hover = candidateAt(x, y);
      if (!picker.hover) {
        status.textContent = l("这里不是可安全保存的正文区域，请移到文章或说明文字上。",
          "This is not a safe content region. Move over article or help text.");
        preview.hidden = true;
        outline.hidden = true;
        confirm.disabled = true;
        expose("invalid");
        return;
      }
      paint();
    }
    function selectAt(x, y) {
      const candidate = candidateAt(x, y);
      if (!candidate) return;
      picker.selected = candidate;
      picker.hover = candidate;
      paint();
    }
    async function confirmSelection() {
      if (!picker?.selected || picker.confirm.disabled) return;
      const current = picker;
      confirm.disabled = true;
      status.textContent = l("正在保存规则…", "Saving rule…");
      try {
        const reply = await browser.runtime.sendMessage({
          type: "rulePicked", token: current.token, selector: current.selected.selector,
          preview: current.selected.preview,
        });
        if (!reply?.ok) throw new Error(reply?.code ?? "invalid_rule");
        closePicker();
      } catch (error) {
        if (picker === current) {
          confirm.disabled = false;
          status.textContent = l("无法保存：", "Could not save: ") + (error.message || "invalid_rule");
        }
      }
    }
    function cancelPicker() {
      const current = picker;
      closePicker();
      if (current) void browser.runtime.sendMessage({ type: "rulePickCancelled", token: current.token }).catch(() => {});
    }
    window.addEventListener("pointermove", event => {
      if (!event.isTrusted || !picker) return;
      lastPointer = { x: event.clientX, y: event.clientY };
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
        cancelPicker();
      } else if (event.key === "Enter" && picker.selected && !confirm.disabled) {
        event.preventDefault();
        event.stopImmediatePropagation();
        void confirmSelection();
      }
    }, { capture: true, signal: controller.signal });
    window.addEventListener("scroll", paint, { capture: true, passive: true, signal: controller.signal });
    window.addEventListener("resize", paint, { passive: true, signal: controller.signal });
    picker.timer = setInterval(() => {
      if (!picker) return;
      if (picker.url !== location.href) cancelPicker();
      else paint();
    }, 300);
    const x = lastPointer?.x ?? Math.round(innerWidth / 2);
    const y = lastPointer?.y ?? Math.round(innerHeight / 2);
    picker.hover = candidateAt(x, y);
    paint();
    if (!picker.hover) updateHover(x, y);
    confirm.focus({ preventScroll: true });
  }
  window.addEventListener("pointermove", event => {
    if (event.isTrusted) lastPointer = { x: event.clientX, y: event.clientY };
  }, { passive: true, capture: true });
  window.addEventListener("pagehide", closePicker);
  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id || message?.from !== "transstack") return false;
    if (message.type === "rulePreview") {
      respond(previewSelector(message.selector));
      return false;
    }
    if (message.type === "rulePick") {
      startPicker(message);
      respond(true);
      return false;
    }
    if (message.type === "rulePickClose") {
      closePicker();
      respond(true);
      return false;
    }
    return false;
  });
})();
