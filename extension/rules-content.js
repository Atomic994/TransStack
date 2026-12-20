(() => {
  if (globalThis.__transstackRulesV10) return;
  globalThis.__transstackRulesV10 = true;
  const browser = globalThis.browser ?? globalThis.chrome;
  const l = (zh, en) => /^(?:zh|yue)(?:-|$)/i.test(navigator.language ?? "") ? zh : en;
  const BLOCKS = "h1,h2,h3,h4,h5,h6,p,li,blockquote";
  const EXCLUDED = [
    "nav", "aside", "header", "footer", "form", "input", "textarea", "select", "button", "label",
    "pre", "code", "kbd", "samp", "script", "style", "noscript", "template", "iframe", "svg", "canvas",
    "[contenteditable]:not([contenteditable=false])", "[role=navigation]", "[role=complementary]",
    "[role=banner]", "[role=contentinfo]", "[role=search]", "[role=dialog]", "[role=textbox]",
    "[hidden]", "[inert]", "[aria-hidden=true]", "[data-ad]", "[data-ad-slot]", "[data-captcha]",
    "[autocomplete*=cc-]", "[data-payment]", "[data-card]",
  ].join(",");
  const SENSITIVE = [
    "input[type=password]", "[autocomplete*=cc-]", "[data-payment]", "[data-card]",
    "input[name*=card i]", "input[name*=password i]", "input[name*=cvv i]",
  ].join(",");
  const INTERACTIVE = [
    "a[href]", "button", "input", "select", "textarea", "summary", "label", "[tabindex]",
    "[contenteditable]:not([contenteditable=false])", "[role=button]", "[role=link]", "[role=checkbox]",
    "[role=radio]", "[role=switch]",
  ].join(",");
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
    .toolbar { position:fixed; inset:auto 16px 16px auto; z-index:2147483647; box-sizing:border-box;
      width:min(390px,calc(100vw - 32px)); max-height:min(60vh,640px); overflow:auto; padding:11px;
      border:1px solid #bccce3; border-radius:12px; background:#fff; color:#24334d;
      box-shadow:0 6px 24px #13294a2e; font:13px/1.5 system-ui,sans-serif; text-align:start; }
    .meta { color:#53678a; font-size:11px; margin:4px 0 0; overflow-wrap:anywhere; }
    .status { color:#405574; font-size:12px; margin:7px 0 0; white-space:pre-wrap; overflow-wrap:anywhere; }
    .row { display:flex; flex-wrap:wrap; gap:4px; margin-top:7px; }
    button { font:inherit; font-size:12px; cursor:pointer; min-height:29px; padding:2px 7px; border-radius:6px;
      border:1px solid #c7d8ef; background:#edf4ff; color:#244c8c; }
    button[aria-pressed="true"] { background:#2f64bd; border-color:#2f64bd; color:#fff; }
    button:disabled { opacity:.55; cursor:default; }
    button[hidden] { display:none !important; }
    .translation { box-sizing:border-box; display:block; margin:4px 0 12px; padding:5px 9px;
      border-inline-start:2px solid #5480c4; color:#244779; background:#eef4fc; font:inherit;
      text-align:start; unicode-bidi:isolate; white-space:pre-wrap; overflow-wrap:anywhere; }
    @media (max-width:480px) { .toolbar { inset:auto 8px 8px 8px; width:auto; } }
    @media (prefers-color-scheme:dark) {
      .toolbar { background:#182338; color:#e6eefc; border-color:#405677; }
      .meta, .status { color:#aebfd8; }
      button { color:#d8e6ff; background:#243650; border-color:#43638e; }
      button[aria-pressed="true"] { color:#0d192c; background:#a9c8ff; border-color:#a9c8ff; }
      .translation { color:#d8e6ff; background:#21314b; border-color:#79a5ee; }
    }
  `);

  let task;
  let lastPointer;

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
  function host(kind, content) {
    const node = el("div");
    node.dataset.transstackOverlay = kind;
    const shadow = node.attachShadow({ mode: "closed" });
    shadow.adoptedStyleSheets = [styles];
    shadow.append(content);
    return { host: node, shadow };
  }
  function active(current) {
    return task === current && current.url === location.href && current.host.isConnected;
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
      const display = getComputedStyle(parent).display;
      if (output && !output.endsWith(" ") && /^(?:block|flex|grid|list-item|table-cell)$/.test(display)) {
        output += "\n";
      }
      output += value;
      if ([...output].length > limit) return "";
    }
    return output.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim();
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
  function validateSelector(current) {
    let roots;
    try { roots = [...document.querySelectorAll(current.rule.selector)]; }
    catch { return { ok: false, code: "invalid_selector", count: 0, blocks: [] }; }
    if (!roots.length) return { ok: false, code: "selector_not_found", count: 0, blocks: [] };
    if (roots.length > current.limits.roots) {
      return { ok: false, code: "too_many_matches", count: roots.length, blocks: [] };
    }
    if (roots.some(root => root.closest?.(EXCLUDED) || root.matches?.(SENSITIVE) || root.querySelector?.(SENSITIVE) ||
        root.matches?.("form,input,textarea,select,button,pre,code,[contenteditable]:not([contenteditable=false])"))) {
      return { ok: false, code: "sensitive_selector", count: roots.length, blocks: [] };
    }
    const blocks = [];
    const seen = new Set();
    const add = node => {
      if (!node || seen.has(node) || !node.isConnected || node.closest(EXCLUDED) || hiddenByStyle(node)) return;
      if (!blockText(node, 20_000)) return;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      seen.add(node);
      blocks.push(node);
    };
    for (const root of roots) {
      if (root.matches(`${BLOCKS},div`)) add(root);
      for (const node of root.querySelectorAll(`${BLOCKS},div`)) {
        if (node.matches("div")) {
          if (node.querySelector(`${BLOCKS},div`)) continue;
          add(node);
        } else add(node);
      }
    }
    if (blocks.length > current.limits.blocks) {
      return { ok: false, code: "too_many_matches", count: roots.length, blocks: blocks.slice(0, current.limits.blocks + 1) };
    }
    if (!blocks.length) return { ok: false, code: "selector_not_found", count: roots.length, blocks: [] };
    return { ok: true, code: "", count: roots.length, blocks };
  }
  function blockKey(node) {
    if (!task) return "";
    if (!task.nodeIds.has(node)) task.nodeIds.set(node, `r${++task.sequence}`);
    return task.nodeIds.get(node);
  }
  function canHideBlock(node) {
    return !node.matches?.(INTERACTIVE) && !node.querySelector?.(INTERACTIVE);
  }
  function restoreBlockStyles(record) {
    for (const [node, saved] of record.savedStyles) {
      if (node.style.getPropertyValue("display") === "none" &&
          node.style.getPropertyPriority("display") === "important") {
        if (saved.value) node.style.setProperty("display", saved.value, saved.priority);
        else node.style.removeProperty("display");
      }
    }
    record.savedStyles.clear();
  }
  function applyRecordMode(current, record) {
    if (!record.translation) return;
    restoreBlockStyles(record);
    const showTranslation = record.state === "done" && Boolean(record.output) && current.mode !== "original";
    record.host.hidden = !showTranslation;
    record.translation.textContent = record.output;
    record.translation.dir = "auto";
    if (current.mode === "translation" && showTranslation && canHideBlock(record.node)) {
      record.savedStyles.set(record.node, {
        value: record.node.style.getPropertyValue("display"),
        priority: record.node.style.getPropertyPriority("display"),
      });
      record.node.style.setProperty("display", "none", "important");
    }
  }
  function applyMode(current, notify = true) {
    for (const record of current.records.values()) applyRecordMode(current, record);
    for (const [key, control] of current.modeButtons) {
      control.setAttribute("aria-pressed", String(current.mode === key));
    }
    current.host.dataset.mode = current.mode;
    if (notify) void rpc({ type: "articleMode", id: current.id, mode: current.mode }).catch(() => {});
  }
  function counts(current) {
    const result = { pending: 0, sending: 0, done: 0, failed: 0, unknown: 0, oversized: 0 };
    for (const record of current.records.values()) {
      if (result[record.state] !== undefined) result[record.state]++;
    }
    return result;
  }
  function syncControls(current) {
    const controls = new Map([
      ["paragraph", current.paragraphButton], ["region", current.regionButton],
      ["original", current.modeButtons.get("original")], ["bilingual", current.modeButtons.get("bilingual")],
      ["translation", current.modeButtons.get("translation")], ["stop", current.stopButton],
      ["continue", current.continueButton], ["retry", current.retryButton],
      ["reselect", current.reselectButton], ["restore", current.restoreButton],
    ]);
    current.host.dataset.controls = JSON.stringify([...controls.entries()].map(([key, node]) => {
      const rect = node.getBoundingClientRect();
      return {
        key, hidden: node.hidden || rect.width === 0 || rect.height === 0, disabled: Boolean(node.disabled),
        x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2),
      };
    }));
  }
  function updateToolbar(current) {
    if (!active(current) || !current.host?.isConnected) return;
    const value = counts(current);
    let message = l(`规则「${current.rule.name}」：匹配 ${current.matchCount} 个区域 / ${current.blockCount} 个文本块。`,
      `Rule "${current.rule.name}": ${current.matchCount} regions / ${current.blockCount} text blocks.`);
    message += l(` 已译 ${value.done} · 待译 ${value.pending + value.sending} · 失败 ${value.failed}`,
      ` ${value.done} translated · ${value.pending + value.sending} pending · ${value.failed} failed`);
    if (value.unknown) message += l(` · 未知 ${value.unknown}`, ` · unknown ${value.unknown}`);
    if (value.oversized) message += l(` · 超长未处理 ${value.oversized}`, ` · oversized ${value.oversized}`);
    if (current.issue) {
      const messages = {
        selector_not_found: l("。规则已失效：当前页面找不到匹配区域，请重新选择。",
          ". Rule is stale: no matching region exists on this page. Choose a new one."),
        too_many_matches: l("。匹配区域过多，已暂停并阻止发送；请重新选择更具体的区域。",
          ". Too many regions match; paused before sending. Choose a narrower region."),
        sensitive_selector: l("。规则命中表单、密码、支付或代码等敏感区域，已暂停。",
          ". The rule matches sensitive form, password, payment or code content and was paused."),
        invalid_selector: l("。规则选择器无效，请重新选择。", ". The rule selector is invalid; choose it again."),
      };
      message += messages[current.issue] ?? l("。规则已暂停，请重新选择区域。", ". Rule paused; choose a region again.");
    }
    if (current.phase === "paused" && !current.issue) {
      message += l("。已停止，结果未知的批次不会自动重发。", ". Paused; unknown batches are not resubmitted automatically.");
    }
    if (current.phase === "limit") message += l("。本轮达到上限，可继续。", ". This round reached its limit. Continue when ready.");
    if (current.error) message += " " + current.error;
    current.status.textContent = message;
    current.stopButton.hidden = !["running", "retry"].includes(current.phase);
    current.continueButton.hidden = !["paused", "limit"].includes(current.phase) || Boolean(current.issue);
    current.retryButton.hidden = !(value.failed + value.unknown);
    current.reselectButton.hidden = !current.issue;
    current.continueButton.disabled = current.resuming;
    current.retryButton.disabled = current.inFlight || current.resuming;
    current.paragraphButton.setAttribute("aria-pressed", String(current.scope === "paragraph"));
    current.regionButton.setAttribute("aria-pressed", String(current.scope === "region"));
    current.titleEl.textContent = `${l("译桌", "TransStack")} · ${current.rule.name}`;
    current.meta.textContent = `${current.origin} · ${current.model} · ${current.language} · ${current.rule.host}${current.rule.pathPrefix === "/" ? "" : current.rule.pathPrefix}`;
    current.host.dataset.phase = current.phase;
    current.host.dataset.mode = current.mode;
    current.host.dataset.issue = current.issue || "";
    current.host.dataset.counts = JSON.stringify(value);
    current.host.dataset.preview = JSON.stringify({ count: current.matchCount, blocks: current.blockCount });
    syncControls(current);
  }
  function ensureRecord(current, node) {
    if (current.records.has(node)) return current.records.get(node);
    const text = blockText(node, 20_000);
    if (!text) return null;
    const translation = el("p", "", "translation");
    translation.dir = "auto";
    translation.setAttribute("aria-label", l("译文", "Translation"));
    const { host: translationHost } = host("rule-translation", translation);
    node.after(translationHost);
    translationHost.hidden = true;
    const record = {
      id: blockKey(node), node, text, contentHash: contentFingerprint(text), translation, host: translationHost,
      state: text.length > 20_000 ? "oversized" : "pending", output: "", savedStyles: new Map(), force: false,
      revision: 0,
    };
    current.records.set(node, record);
    return record;
  }
  function enqueueBlocks(current, nodes, { force = false } = {}) {
    for (const node of nodes) {
      const existing = current.records.get(node);
      if (existing) {
        if (force && existing.state === "done") {
          existing.state = "pending";
          existing.force = true;
        }
        continue;
      }
      const record = ensureRecord(current, node);
      if (record && force) record.force = true;
    }
  }
  function refreshChangedBlocks(current, nodes) {
    let changed = false;
    for (const node of nodes) {
      const record = current.records.get(node);
      if (!record || !node.isConnected) continue;
      const text = blockText(node, 20_000);
      if (!text) continue;
      const contentHash = contentFingerprint(text);
      if (contentHash === record.contentHash) continue;
      record.text = text;
      record.contentHash = contentHash;
      record.revision++;
      if (record.state === "sending") {
        record.force = false;
        continue;
      }
      record.output = "";
      record.error = "";
      record.force = false;
      record.state = "pending";
      applyRecordMode(current, record);
      changed = true;
    }
    if (changed && ["done", "running", "retry"].includes(current.phase)) {
      current.phase = "running";
      current.error = "";
      schedulePump(current, 15);
    }
  }
  function pruneDisconnectedRecords(current) {
    let changed = false;
    for (const [node, record] of [...current.records.entries()]) {
      if (node.isConnected) continue;
      record.host.remove();
      restoreBlockStyles(record);
      current.records.delete(node);
      changed = true;
    }
    return changed;
  }
  function currentParagraphNode(current, blocks) {
    if (lastPointer) {
      const under = document.elementsFromPoint?.(lastPointer.x, lastPointer.y) ?? [];
      for (const element of under) {
        if (!(element instanceof Element) || element.closest("[data-transstack-overlay]")) continue;
        const block = element.closest(BLOCKS);
        if (block && blocks.includes(block) && !block.closest(EXCLUDED)) return block;
      }
    }
    const focused = document.activeElement?.closest?.(BLOCKS);
    if (focused && blocks.includes(focused)) return focused;
    let best = blocks[0] ?? null, bestDistance = Infinity;
    const middle = innerHeight / 2;
    for (const block of blocks) {
      const rect = block.getBoundingClientRect();
      const center = rect.top + rect.height / 2;
      const distance = Math.abs(center - middle);
      if (distance < bestDistance) {
        best = block;
        bestDistance = distance;
      }
    }
    return best;
  }
  function schedulePump(current, delay = 25) {
    if (!active(current) || current.timer || current.issue) return;
    current.timer = setTimeout(() => {
      current.timer = undefined;
      void pump(current).catch(() => {
        if (!active(current)) return;
        current.phase = "paused";
        current.error = l("页面变化导致规则翻译中断，可重试或恢复原文。",
          "A page change interrupted rule translation. Retry or restore the original.");
        updateToolbar(current);
      });
    }, delay);
  }
  async function pump(current) {
    if (!active(current)) {
      if (task === current) restore(false);
      return;
    }
    if (!["running", "retry"].includes(current.phase) || current.inFlight || current.issue) return;
    let pending = [...current.records.values()].filter(record => record.state === "pending" && record.node.isConnected);
    if (!pending.length) {
      const hasFailed = [...current.records.values()].some(record =>
        ["failed", "unknown", "paused"].includes(record.state));
      current.phase = hasFailed ? "paused" : "done";
      updateToolbar(current);
      return;
    }
    const forced = pending.filter(record => record.force);
    const selected = (forced.length ? forced : pending).slice(0, 8);
    const snapshots = new Map(selected.map(record => [record, {
      contentHash: record.contentHash, revision: record.revision,
    }]));
    for (const record of selected) record.state = "sending";
    current.inFlight = selected;
    current.marker++;
    const marker = current.marker;
    const force = selected.every(record => record.force);
    updateToolbar(current);
    try {
      const items = await rpc({
        type: "articleBatch", id: current.id, force,
        segments: selected.map(record => ({
          id: record.id, text: record.text, itemId: record.id, contentHash: record.contentHash,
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
        if (!snapshot || snapshot.contentHash !== record.contentHash || snapshot.revision !== record.revision) {
          record.state = "pending";
          record.force = false;
          applyRecordMode(current, record);
          continue;
        }
        record.force = false;
        const result = results.get(record.id);
        const state = ["done", "failed", "unknown", "unsent"].includes(result?.state) ? result.state : "unknown";
        if (state === "done" && typeof result?.text === "string" && result.text.trim()) {
          record.output = result.text;
          record.state = "done";
        } else if (state === "unsent") {
          record.state = "pending";
          limit = true;
        } else if (state === "failed") {
          record.state = "failed";
          failed = true;
        } else {
          record.state = "unknown";
          unknown = true;
        }
        applyRecordMode(current, record);
      }
      if (unknown) {
        current.phase = "paused";
        current.error = l("部分请求状态未知，不会自动重发；重试前请确认可能再次计费。",
          "Some requests have an unknown outcome and are not retried automatically. Retrying may use quota again.");
      } else if (failed) {
        current.phase = "paused";
        current.error = l("部分文本块翻译失败，可显式重试。", "Some text blocks failed; retry them explicitly.");
      } else if (limit) {
        current.phase = "limit";
      }
    } catch (error) {
      if (!active(current) || current.marker !== marker) return;
      if (["device_unauthorized", "extensions_disabled"].includes(error.message)) {
        restore(false);
        return;
      }
      if (error.message === "round_limit") {
        for (const record of selected) if (record.state === "sending") record.state = "pending";
        current.phase = "limit";
        return;
      }
      const knownFailure = ["input_too_large", "quota_exceeded", "rate_limited", "model_unavailable",
        "server_update_required", "no_models", "invalid_input", "invalid_language"].includes(error.message) ||
        (error.httpStatus >= 400 && error.httpStatus < 500 && error.message !== "duplicate_request");
      for (const record of selected) {
        if (record.state !== "sending") continue;
        record.state = knownFailure ? "failed" : "unknown";
        applyRecordMode(current, record);
      }
      current.phase = "paused";
      current.error = knownFailure
        ? l("请求未被服务端接受，请检查后重试。", "The request was not accepted by the server. Check and retry.")
        : l("请求状态未知，不会自动重发；重试前请确认可能再次计费。",
          "The request outcome is unknown and is not retried automatically. Retrying may use quota again.");
    } finally {
      if (active(current) && current.marker === marker) {
        current.inFlight = undefined;
        const remaining = [...current.records.values()].some(record => record.state === "pending" &&
          record.node.isConnected);
        if (!remaining && current.phase === "running") {
          const hasFailed = [...current.records.values()].some(record =>
            ["failed", "unknown", "paused"].includes(record.state));
          current.phase = hasFailed ? "paused" : "done";
        }
        updateToolbar(current);
        if (current.phase === "running" && remaining) {
          schedulePump(current);
        }
      }
    }
  }
  function stopTask(current) {
    if (!active(current)) return;
    current.marker++;
    current.phase = "paused";
    for (const record of current.inFlight ?? []) {
      if (record.state === "sending") record.state = "unknown";
    }
    current.inFlight = undefined;
    current.error = l("已停止并保留已完成译文。", "Stopped; completed translations stay visible.");
    void rpc({ type: "articleStop", id: current.id }).catch(() => {});
    updateToolbar(current);
  }
  async function resumeTask(current, retry = false) {
    if (!active(current) || current.resuming || current.issue) return;
    current.resuming = true;
    try {
      await rpc({ type: "articleResume", id: current.id, nextRound: !retry && current.phase === "limit" });
      if (!active(current)) return;
      if (retry) {
        for (const record of current.records.values()) {
          if (["failed", "unknown"].includes(record.state)) {
            record.state = "pending";
            record.force = true;
            applyRecordMode(current, record);
          }
        }
      }
      current.error = "";
      current.phase = "running";
      schedulePump(current, 15);
    } catch (error) {
      if (active(current) && error.message !== "cancelled") {
        current.phase = "paused";
        current.error = l("恢复失败，请稍后重试。", "Could not resume; try again.");
      }
    } finally {
      current.resuming = false;
      updateToolbar(current);
    }
  }
  function restore(notify = true) {
    const current = task;
    if (!current) return;
    task = undefined;
    clearTimeout(current.timer);
    clearInterval(current.validationTimer);
    for (const record of current.records.values()) {
      record.host.remove();
      restoreBlockStyles(record);
    }
    current.records.clear();
    current.host?.remove();
    current.port?.disconnect();
    if (notify) void rpc({ type: "close", id: current.id }).catch(() => {});
  }
  function pauseForIssue(current, issue) {
    current.issue = issue;
    current.phase = "paused";
    current.marker++;
    for (const record of current.inFlight ?? []) {
      if (record.state === "sending") record.state = "unknown";
    }
    current.inFlight = undefined;
    void rpc({ type: "articleStop", id: current.id }).catch(() => {});
    updateToolbar(current);
  }
  function validateAndScan(current, initialScope = null) {
    const validation = validateSelector(current);
    current.matchCount = validation.count;
    current.blockCount = validation.blocks.length;
    if (!validation.ok) {
      current.issue = validation.code;
      current.phase = "paused";
      updateToolbar(current);
      return false;
    }
    current.issue = "";
    current.availableBlocks = validation.blocks;
    let scope = initialScope ?? current.scope;
    if (initialScope) current.scope = initialScope;
    if (scope === "paragraph") {
      const paragraph = currentParagraphNode(current, validation.blocks);
      current.orderedBlocks = paragraph ? [paragraph] : [];
      enqueueBlocks(current, current.orderedBlocks);
    } else {
      current.orderedBlocks = validation.blocks;
      enqueueBlocks(current, validation.blocks);
    }
    current.phase = "running";
    current.error = "";
    updateToolbar(current);
    schedulePump(current, 15);
    return true;
  }
  async function restartWithRule(current, message) {
    for (const record of current.records.values()) {
      record.host.remove();
      restoreBlockStyles(record);
    }
    current.records.clear();
    current.nodeIds = new WeakMap();
    current.sequence = 0;
    current.rule = message.rule;
    current.mode = ["original", "bilingual", "translation"].includes(message.mode) ? message.mode : "bilingual";
    current.scope = message.rule.scope === "paragraph" ? "paragraph" : "region";
    current.language = message.language || current.language;
    current.sourceLanguage = message.sourceLanguage || current.sourceLanguage;
    current.issue = "";
    current.error = "";
    current.inFlight = undefined;
    current.marker++;
    current.phase = "running";
    applyMode(current, false);
    await rpc({ type: "articleResume", id: current.id, nextRound: true }).catch(() => {});
    if (!active(current)) return;
    validateAndScan(current, current.rule.scope);
  }
  function createToolbar(current) {
    const panel = el("aside", "", "toolbar");
    panel.setAttribute("aria-label", l("译桌网站规则翻译", "TransStack site rule translation"));
    const title = el("strong");
    title.textContent = `${l("译桌", "TransStack")} · ${current.rule.name}`;
    const meta = el("p", "", "meta");
    const modes = el("div", "", "row");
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
    const scopeRow = el("div", "", "row");
    const paragraphButton = button(l("当前段落", "Current paragraph"), () => {
      if (!active(current)) return;
      current.scope = "paragraph";
      const validation = validateSelector(current);
      if (!validation.ok) {
        pauseForIssue(current, validation.code);
        return;
      }
      const paragraph = currentParagraphNode(current, validation.blocks);
      if (!paragraph) {
        pauseForIssue(current, "selector_not_found");
        return;
      }
      current.matchCount = validation.count;
      current.blockCount = validation.blocks.length;
      current.orderedBlocks = [paragraph];
      enqueueBlocks(current, [paragraph]);
      current.issue = "";
      current.phase = "running";
      updateToolbar(current);
      schedulePump(current, 15);
    });
    const regionButton = button(l("整个区域", "Whole region"), () => {
      if (!active(current)) return;
      current.scope = "region";
      const validation = validateSelector(current);
      if (!validation.ok) {
        pauseForIssue(current, validation.code);
        return;
      }
      current.matchCount = validation.count;
      current.blockCount = validation.blocks.length;
      current.orderedBlocks = validation.blocks;
      enqueueBlocks(current, validation.blocks);
      current.issue = "";
      current.phase = "running";
      updateToolbar(current);
      schedulePump(current, 15);
    });
    scopeRow.append(paragraphButton, regionButton);
    const actions = el("div", "", "row");
    const stopButton = button(l("停止", "Stop"), () => stopTask(current));
    const continueButton = button(l("继续", "Continue"), () => void resumeTask(current, false));
    const retryButton = button(l("重试失败块", "Retry failed"), () => void resumeTask(current, true));
    const reselectButton = button(l("重新选择区域", "Choose a new region"), () => {
      if (!active(current)) return;
      current.error = l("请在页面上点击新的正文区域。", "Click a new content region on the page.");
      updateToolbar(current);
      void rpc({ type: "ruleReselect", id: current.id }).catch(error => {
        if (active(current)) {
          current.error = l("无法打开区域选择器：", "Could not open region picker: ") + error.message;
          updateToolbar(current);
        }
      });
    });
    const restoreButton = button(l("恢复原文", "Restore original"), () => restore());
    actions.append(stopButton, continueButton, retryButton, reselectButton, restoreButton);
    const status = el("p", "", "status");
    status.setAttribute("role", "status");
    panel.append(title, meta, modes, scopeRow, actions, status);
    const { host: toolbarHost } = host("rules-toolbar", panel);
    document.body.append(toolbarHost);
    current.host = toolbarHost;
    current.titleEl = title;
    current.status = status;
    current.meta = meta;
    current.modeButtons = modeButtons;
    current.paragraphButton = paragraphButton;
    current.regionButton = regionButton;
    current.stopButton = stopButton;
    current.continueButton = continueButton;
    current.retryButton = retryButton;
    current.reselectButton = reselectButton;
    current.restoreButton = restoreButton;
  }
  function start(message) {
    restore(false);
    const current = {
      id: message.id, url: location.href, origin: message.origin, rule: message.rule,
      limits: { roots: Math.max(1, Number(message.limits?.roots) || 20), blocks: Math.max(1, Number(message.limits?.blocks) || 120) },
      model: message.model, language: message.language, languageCode: message.languageCode,
      sourceLanguage: message.sourceLanguage || "auto", maxInput: Number(message.maxInput) || 2000,
      mode: ["original", "bilingual", "translation"].includes(message.mode) ? message.mode : "bilingual",
      scope: message.rule.scope === "paragraph" ? "paragraph" : "region",
      includeDynamic: message.rule.includeDynamic !== false,
      records: new Map(), nodeIds: new WeakMap(), sequence: 0, marker: 0, phase: "running",
      inFlight: undefined, timer: undefined, resuming: false, issue: "", error: "",
      matchCount: 0, blockCount: 0, availableBlocks: [], orderedBlocks: [], modeButtons: new Map(),
      validationTimer: undefined,
    };
    createToolbar(current);
    applyMode(current, false);
    task = current;
    current.port = browser.runtime.connect({ name: current.id });
    current.port.onDisconnect.addListener(() => { if (task === current) restore(false); });
    current.validationTimer = setInterval(() => {
      if (!active(current) || current.url !== location.href) {
        if (task === current) restore();
        return;
      }
      if (current.issue) return;
      const pruned = pruneDisconnectedRecords(current);
      const validation = validateSelector(current);
      const wasValid = validation.ok && validation.count <= current.limits.roots &&
        validation.blocks.length <= current.limits.blocks;
      if (!wasValid) pauseForIssue(current, validation.code || "invalid_selector");
      else {
        current.matchCount = validation.count;
        current.blockCount = validation.blocks.length;
        current.availableBlocks = validation.blocks;
        if (current.includeDynamic && !current.issue) {
          refreshChangedBlocks(current, validation.blocks);
          if (["running", "retry", "done"].includes(current.phase) && !current.inFlight) {
            enqueueBlocks(current, validation.blocks);
            if ([...current.records.values()].some(record => record.state === "pending")) {
              current.phase = "running";
              schedulePump(current, 25);
            }
          }
        }
        if (pruned) updateToolbar(current);
      }
    }, 900);
    validateAndScan(current, current.scope);
  }
  window.addEventListener("pointermove", event => {
    if (event.isTrusted) lastPointer = { x: event.clientX, y: event.clientY };
  }, { passive: true, capture: true });
  window.addEventListener("pagehide", () => restore(false));
  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== browser.runtime.id || message?.from !== "transstack") return false;
    if (message.type === "rules" && message.rule?.selector) {
      start(message);
      respond(true);
      return false;
    }
    if (task && message.id === task.id) {
      if (message.type === "close") {
        restore(false);
        respond(true);
        return false;
      }
      if (message.type === "ruleUpdated" && message.rule?.selector) {
        void restartWithRule(task, message);
        respond(true);
        return false;
      }
      if (message.type === "ruleChanged" && !message.rule) {
        restore(true);
        respond(true);
        return false;
      }
      if (message.type === "rulePickerError") {
        task.error = l("新区域不可用：", "New region unavailable: ") + message.error;
        updateToolbar(task);
        respond(true);
        return false;
      }
      if (message.type === "rulePickerCancelled") {
        task.error = l("已取消重新选择区域。", "Region selection was cancelled.");
        updateToolbar(task);
        respond(true);
        return false;
      }
    }
    return false;
  });
})();
