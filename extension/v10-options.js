import { MODIFIER_PRESETS, PLATFORM_IDS, modifierLabel } from "./v10.js";

const PLATFORM_LABELS = {
  x: "X / Twitter",
  youtube: "YouTube",
  github: "GitHub",
  reddit: "Reddit",
  discord: "Discord 网页版",
};

export function mountV10Options({ app, rpc, l, userMessage, languages }) {
  const root = document.createElement("div");
  root.id = "v10-settings";
  root.innerHTML = `
    <section id="general-section">
      <div class="section-heading">
        <strong>${l("网页段落翻译", "Page paragraph translation")}</strong>
        <details class="v10-help"><summary aria-label="${l("说明", "Details")}">?</summary>
          <p>${l("默认关闭纯悬停触发，不会拦截 Ctrl/⌘+F、Ctrl/⌘+C 或普通链接点击。", "Hover never translates. Ctrl/⌘+F, Ctrl/⌘+C and normal link clicks are not intercepted.")}</p>
        </details>
      </div>
      <label>${l("按住修饰键并点击段落", "Modifier plus click on a paragraph")}
        <select id="modifier-click"></select>
      </label>
      <div class="actions"><button type="button" id="save-general" class="primary">${l("保存交互设置", "Save interaction setting")}</button></div>
      <p id="general-note" role="status"></p>
    </section>
    <section id="platform-settings-section">
      <div class="section-heading">
        <strong>${l("平台翻译默认值", "Platform translation defaults")}</strong>
        <details class="v10-help"><summary aria-label="${l("说明", "Details")}">?</summary>
          <p>${l("仅在你从弹窗主动点击翻译时生效；不会自动翻译时间线，也不读取私信。", "These apply only after you start translation from the popup. Timelines are never translated automatically and direct messages are not read.")}</p>
        </details>
      </div>
      <div id="platform-settings" class="platform-settings"></div>
      <div class="actions">
        <button type="button" id="save-platforms" class="primary">${l("保存平台设置", "Save platform settings")}</button>
        <button type="button" id="clear-platform-cache">${l("清除翻译缓存", "Clear translation cache")}</button>
        <button type="button" id="restore-platform-originals">${l("停止并恢复原文", "Stop and restore originals")}</button>
      </div>
      <p id="platform-note" role="status"></p>
    </section>
    <section id="rules-section">
      <div class="section-heading">
        <strong id="rules-heading">${l("自定义网站规则", "Custom site rules")}</strong>
        <details class="v10-help"><summary aria-label="${l("说明", "Details")}">?</summary>
          <p>${l("规则只保存域名、路径和选择器，不保存页面内容。代码、表单、密码和支付区域会被排除。", "Rules store only domains, paths and selectors, never page content. Code, forms, passwords and payment areas are excluded.")}</p>
        </details>
      </div>
      <div id="rule-wizard" class="rule-editor" hidden>
        <p id="rule-target" class="muted"></p>
        <div class="actions"><button type="button" id="rule-pick" class="primary">${l("在目标页选择正文区域", "Pick a content region on the target page")}</button></div>
        <p id="rule-wizard-note" class="muted" role="status"></p>
      </div>
      <div id="rule-editor" class="rule-editor" hidden>
        <div class="field-grid">
          <label>${l("名称", "Name")}<input id="rule-name" maxlength="60"></label>
          <label>${l("域名", "Domain")}<input id="rule-host" placeholder="example.com"></label>
          <label>${l("路径前缀", "Path prefix")}<input id="rule-path" placeholder="/docs"></label>
          <label>${l("作用范围", "Scope")}<select id="rule-scope">
            <option value="region">${l("当前区域全文", "Whole region")}</option>
            <option value="paragraph">${l("当前段落", "Current paragraph")}</option>
          </select></label>
          <label class="wide">${l("CSS selector", "CSS selector")}<input id="rule-selector" placeholder="main article .content"></label>
          <label>${l("源语言", "Source language")}<select id="rule-source"></select></label>
          <label>${l("目标语言", "Target language")}<select id="rule-target-language"></select></label>
          <label>${l("显示模式", "Display mode")}<select id="rule-display">
            <option value="bilingual">${l("双语", "Bilingual")}</option>
            <option value="translation">${l("只看译文", "Translation only")}</option>
          </select></label>
          <label class="check"><input id="rule-enabled" type="checkbox" checked>${l("启用此规则", "Enable this rule")}</label>
          <label class="check"><input id="rule-dynamic" type="checkbox" checked>${l("包含滚动加载的新内容", "Include newly loaded content")}</label>
        </div>
        <div class="actions">
          <button type="button" id="rule-preview">${l("预览匹配", "Preview matches")}</button>
          <button type="button" id="rule-save" class="primary">${l("保存规则", "Save rule")}</button>
          <button type="button" id="rule-cancel">${l("取消", "Cancel")}</button>
        </div>
        <p id="rule-preview-result" class="muted" role="status"></p>
      </div>
      <div class="actions">
        <button type="button" id="rule-new">${l("新建规则", "New rule")}</button>
        <button type="button" id="rule-refresh">${l("刷新规则", "Refresh rules")}</button>
        <button type="button" id="rule-export">${l("导出 JSON", "Export JSON")}</button>
        <button type="button" id="rule-reset">${l("恢复默认（清空规则）", "Reset to default (clear rules)")}</button>
      </div>
      <details id="rule-import-panel">
        <summary>${l("导入 JSON", "Import JSON")}</summary>
        <input id="rule-import-file" type="file" accept="application/json,.json">
        <textarea id="rule-import-text" rows="4" placeholder='{"schema":"transstack.site-rules.v1","version":1,"rules":[]}'></textarea>
        <div class="actions"><button type="button" id="rule-import">${l("导入并替换规则", "Import and replace rules")}</button></div>
      </details>
      <div id="rules-list" class="rules-list"></div>
      <p id="rules-note" role="status"></p>
    </section>
  `;
  app.append(root);

  const byId = id => root.querySelector(`#${id}`);
  const modifier = byId("modifier-click");
  for (const preset of Object.keys(MODIFIER_PRESETS)) {
    modifier.append(new Option(modifierLabel(preset, true), preset));
  }
  const sourceSelect = byId("rule-source");
  sourceSelect.append(new Option(l("自动检测", "Detect automatically"), "auto"));
  for (const item of languages) sourceSelect.append(new Option(item.nativeName, item.code));
  const targetSelect = byId("rule-target-language");
  for (const item of languages) targetSelect.append(new Option(item.nativeName, item.code));

  let general;
  let rules = [];
  let wizard = { hasTarget: false, picking: false, result: null };
  let wizardTimer;
  let editing = null;

  function setNote(id, text, error = false) {
    const node = byId(id);
    node.textContent = text;
    node.classList.toggle("error-text", error);
  }

  function fillLanguageSelect(select, value, { allowEmpty = false, allowAuto = false } = {}) {
    select.replaceChildren();
    if (allowEmpty) select.append(new Option(l("使用站点或账户目标", "Use site or account target"), ""));
    if (allowAuto) select.append(new Option(l("自动检测", "Detect automatically"), "auto"));
    for (const item of languages) select.append(new Option(item.nativeName, item.code));
    select.value = [...select.options].some(option => option.value === value) ? value : allowEmpty ? "" : "auto";
  }

  function platformRow(id, settings) {
    const row = document.createElement("div");
    row.className = "platform-setting-row";
    row.dataset.platform = id;
    row.innerHTML = `
      <strong>${PLATFORM_LABELS[id]}</strong>
      <div class="field-grid">
        <label class="check"><input data-field="enabled" type="checkbox">${l("启用", "Enabled")}</label>
        <label class="check"><input data-field="includeReplies" type="checkbox">${l("包含回复/评论", "Include replies/comments")}</label>
        <label class="check"><input data-field="confirmBeforeTranslate" type="checkbox">${l("开始前确认条数和字符数", "Confirm item and character counts")}</label>
        <label class="check"><input data-field="imageOcr" type="checkbox">${l("翻译可见图片中的文字（默认关闭）", "Translate text in visible images (off by default)")}</label>
        <label class="check"><input data-field="skipCode" type="checkbox">${l("跳过代码块", "Skip code blocks")}</label>
        ${id === "reddit" ? `<label class="check"><input data-field="skipQuotes" type="checkbox">${l("跳过引用块", "Skip quote blocks")}</label>` : ""}
        <label>${l("源语言", "Source language")}<select data-field="sourceLanguage"></select></label>
        <label>${l("目标语言", "Target language")}<select data-field="targetLanguage"></select></label>
        <label>${l("显示模式", "Display mode")}<select data-field="displayMode">
          <option value="bilingual">${l("双语", "Bilingual")}</option>
          <option value="translation">${l("只看译文", "Translation only")}</option>
        </select></label>
        <label>${l("最多帖子/评论数", "Max posts/comments")}<input data-field="maxItems" type="number" min="1" max="60"></label>
        <label>${l("最多字符数", "Max characters")}<input data-field="maxCharacters" type="number" min="500" max="50000"></label>
      </div>
    `;
    for (const field of row.querySelectorAll("[data-field]")) {
      if (field.tagName === "SELECT" && ["sourceLanguage", "targetLanguage"].includes(field.dataset.field)) {
        fillLanguageSelect(field, settings[field.dataset.field], {
          allowEmpty: field.dataset.field === "targetLanguage",
          allowAuto: field.dataset.field === "sourceLanguage",
        });
      } else if (field.type === "checkbox") {
        field.checked = Boolean(settings[field.dataset.field]);
      } else {
        field.value = settings[field.dataset.field];
      }
    }
    return row;
  }

  function renderPlatforms() {
    const container = byId("platform-settings");
    container.replaceChildren(...PLATFORM_IDS.map(id => platformRow(id, general.platforms[id])));
  }

  function collectPlatforms() {
    const platforms = {};
    for (const row of byId("platform-settings").querySelectorAll(".platform-setting-row")) {
      const settings = {};
      for (const field of row.querySelectorAll("[data-field]")) {
        if (field.type === "checkbox") settings[field.dataset.field] = field.checked;
        else if (field.type === "number") settings[field.dataset.field] = Number(field.value);
        else settings[field.dataset.field] = field.value;
      }
      platforms[row.dataset.platform] = settings;
    }
    return platforms;
  }

  function showEditor(rule = null) {
    editing = rule?.id ?? null;
    byId("rule-editor").hidden = false;
    byId("rule-name").value = rule?.name ?? "";
    byId("rule-host").value = rule?.host ?? wizard.host ?? "";
    byId("rule-path").value = rule?.pathPrefix ?? wizard.path ?? "/";
    byId("rule-selector").value = rule?.selector ?? wizard.result?.selector ?? "";
    byId("rule-scope").value = rule?.scope ?? "region";
    sourceSelect.value = rule?.sourceLanguage ?? "auto";
    targetSelect.value = rule?.targetLanguage ?? (languages.find(item => /^(zh|en)/.test(item.code))?.code ?? languages[0]?.code ?? "en");
    byId("rule-display").value = rule?.displayMode ?? "bilingual";
    byId("rule-enabled").checked = rule?.enabled !== false;
    byId("rule-dynamic").checked = rule?.includeDynamic !== false;
    byId("rule-preview-result").textContent = "";
    byId("rule-editor").scrollIntoView({ block: "nearest" });
  }

  function closeEditor() {
    editing = null;
    byId("rule-editor").hidden = true;
  }

  function renderWizard() {
    byId("rule-wizard").hidden = !wizard.hasTarget;
    if (!wizard.hasTarget) return;
    byId("rule-target").textContent = l(`目标网页：${wizard.host}${wizard.path}`, `Target page: ${wizard.host}${wizard.path}`);
    byId("rule-pick").disabled = wizard.picking;
    byId("rule-pick").textContent = wizard.picking
      ? l("请在目标网页点击区域…", "Click a region on the target page…")
      : l("在目标页选择正文区域", "Pick a content region on the target page");
    if (wizard.result?.ok && wizard.result.selector) {
      byId("rule-selector").value = wizard.result.selector;
      byId("rule-preview-result").textContent = l(
        `已选择：匹配 ${wizard.result.preview.count} 个区域，${wizard.result.preview.blockCount} 个文本块。`,
        `Selected: ${wizard.result.preview.count} regions, ${wizard.result.preview.blockCount} text blocks.`);
    } else if (wizard.result && !wizard.result.ok) {
      setNote("rule-wizard-note", userMessage(wizard.result.error), true);
    }
  }

  async function refreshWizard() {
    try {
      wizard = await rpc("ruleWizardState");
      renderWizard();
      if (wizard.hasTarget && wizard.picking) {
        clearTimeout(wizardTimer);
        wizardTimer = setTimeout(() => void refreshWizard(), 700);
      }
    } catch (failure) {
      setNote("rule-wizard-note", userMessage(failure.message), true);
    }
  }

  function renderRules() {
    const list = byId("rules-list");
    if (!rules.length) {
      list.replaceChildren();
      const empty = document.createElement("p");
      empty.className = "muted";
      empty.textContent = l("还没有自定义规则。", "No custom rules yet.");
      list.append(empty);
      return;
    }
    list.replaceChildren(...rules.map(rule => {
      const card = document.createElement("div");
      card.className = "rule-card";
      const heading = document.createElement("strong");
      heading.textContent = `${rule.name}${rule.enabled === false ? l("（已停用）", " (disabled)") : ""}`;
      const meta = document.createElement("p");
      meta.className = "muted";
      meta.textContent = `${rule.host}${rule.pathPrefix === "/" ? "" : rule.pathPrefix} · ${rule.selector} · ${rule.scope === "paragraph" ? l("当前段落", "current paragraph") : l("区域全文", "whole region")} · ${rule.displayMode === "translation" ? l("译文", "translation") : l("双语", "bilingual")}`;
      const actions = document.createElement("div");
      actions.className = "actions";
      const edit = document.createElement("button");
      edit.type = "button";
      edit.textContent = l("编辑", "Edit");
      edit.addEventListener("click", () => showEditor(rule));
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.textContent = rule.enabled === false ? l("启用", "Enable") : l("停用", "Disable");
      toggle.addEventListener("click", () => void saveRule({ ...rule, enabled: rule.enabled === false }));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = l("删除", "Delete");
      remove.addEventListener("click", async () => {
        if (!window.confirm(l(`删除规则“${rule.name}”？`, `Delete rule "${rule.name}"?`))) return;
        try {
          await rpc("deleteRule", { id: rule.id });
          await refreshRules();
          setNote("rules-note", l("规则已删除。", "Rule deleted."));
        } catch (failure) { setNote("rules-note", userMessage(failure.message), true); }
      });
      actions.append(edit, toggle, remove);
      card.append(heading, meta, actions);
      return card;
    }));
  }

  async function refreshRules() {
    try {
      rules = await rpc("rulesSnapshot");
      renderRules();
    } catch (failure) { setNote("rules-note", userMessage(failure.message), true); }
  }

  async function saveRule(rule) {
    try {
      await rpc("saveRule", { rule });
      await refreshRules();
      setNote("rules-note", l("规则已保存。", "Rule saved."));
      return true;
    } catch (failure) {
      setNote("rules-note", userMessage(failure.message), true);
      return false;
    }
  }

  byId("save-general").addEventListener("click", async () => {
    try {
      general = await rpc("saveGeneral", { general: { ...general, modifierClick: modifier.value } });
      setNote("general-note", l("已保存。", "Saved."));
    } catch (failure) { setNote("general-note", userMessage(failure.message), true); }
  });
  byId("save-platforms").addEventListener("click", async () => {
    try {
      general = await rpc("saveGeneral", { general: { ...general, platforms: collectPlatforms() } });
      renderPlatforms();
      setNote("platform-note", l("平台默认值已保存。", "Platform defaults saved."));
    } catch (failure) { setNote("platform-note", userMessage(failure.message), true); }
  });
  byId("clear-platform-cache").addEventListener("click", async () => {
    try {
      const count = await rpc("clearExtensionCache");
      setNote("platform-note", l(`已清除 ${count} 个标签页的翻译缓存。`, `Cleared translation cache for ${count} tabs.`));
    } catch (failure) { setNote("platform-note", userMessage(failure.message), true); }
  });
  byId("restore-platform-originals").addEventListener("click", async () => {
    try {
      const count = await rpc("restoreAllArticles");
      setNote("platform-note", l(`已停止并恢复 ${count} 个页面。`, `Stopped and restored ${count} pages.`));
    } catch (failure) { setNote("platform-note", userMessage(failure.message), true); }
  });
  byId("rule-new").addEventListener("click", async () => {
    await refreshWizard();
    if (!wizard.hasTarget) {
      setNote("rules-note", l("请先在目标网页打开扩展弹窗，再点击“在当前页新建规则”。", "Open the popup on the target page and choose New rule on this page first."), true);
      return;
    }
    showEditor();
  });
  byId("rule-pick").addEventListener("click", async () => {
    try {
      setNote("rule-wizard-note", "");
      await rpc("pickRuleRegion");
      wizard.picking = true;
      renderWizard();
      void refreshWizard();
    } catch (failure) { setNote("rule-wizard-note", userMessage(failure.message), true); }
  });
  byId("rule-preview").addEventListener("click", async () => {
    try {
      const preview = await rpc("previewRuleSelector", { selector: byId("rule-selector").value });
      if (!preview.valid) {
        setNote("rule-preview-result", userMessage(preview.reason || "selector_not_found"), true);
        return;
      }
      setNote("rule-preview-result", l(
        `匹配 ${preview.count} 个区域，${preview.blockCount} 个文本块，约 ${preview.characters} 个字符。${preview.excerpt ? `\n${preview.excerpt}` : ""}`,
        `${preview.count} regions, ${preview.blockCount} text blocks, about ${preview.characters} characters.${preview.excerpt ? `\n${preview.excerpt}` : ""}`));
    } catch (failure) { setNote("rule-preview-result", userMessage(failure.message), true); }
  });
  byId("rule-save").addEventListener("click", async () => {
    const rule = {
      ...(editing ? { id: editing } : {}),
      name: byId("rule-name").value,
      host: byId("rule-host").value,
      pathPrefix: byId("rule-path").value,
      selector: byId("rule-selector").value,
      sourceLanguage: sourceSelect.value,
      targetLanguage: targetSelect.value,
      displayMode: byId("rule-display").value,
      scope: byId("rule-scope").value,
      includeDynamic: byId("rule-dynamic").checked,
      enabled: byId("rule-enabled").checked,
    };
    if (await saveRule(rule)) {
      closeEditor();
      await rpc("resetRuleWizard").catch(() => {});
      wizard = { hasTarget: false, picking: false, result: null };
      renderWizard();
    }
  });
  byId("rule-cancel").addEventListener("click", () => closeEditor());
  byId("rule-refresh").addEventListener("click", () => void refreshRules());
  byId("rule-reset").addEventListener("click", async () => {
    if (!window.confirm(l("清空全部自定义网站规则？此操作不会删除网站设置或账户数据。",
      "Clear all custom site rules? Site preferences and account data are not removed."))) return;
    try {
      await rpc("resetRules");
      await refreshRules();
      setNote("rules-note", l("已恢复默认规则列表。", "The rule list is back to its default."));
    } catch (failure) { setNote("rules-note", userMessage(failure.message), true); }
  });
  byId("rule-export").addEventListener("click", async () => {
    try {
      const payload = await rpc("exportRules");
      const blob = new Blob([payload], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "transstack-site-rules.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNote("rules-note", l("已导出规则 JSON。", "Rule JSON exported."));
    } catch (failure) { setNote("rules-note", userMessage(failure.message), true); }
  });
  byId("rule-import-file").addEventListener("change", async event => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 100_000) {
      setNote("rules-note", l("导入文件过大。", "The import file is too large."), true);
      return;
    }
    byId("rule-import-text").value = await file.text();
  });
  byId("rule-import").addEventListener("click", async () => {
    try {
      await rpc("importRules", { payload: byId("rule-import-text").value });
      await refreshRules();
      setNote("rules-note", l("规则已导入。", "Rules imported."));
    } catch (failure) { setNote("rules-note", userMessage(failure.message), true); }
  });

  void (async () => {
    try {
      general = await rpc("generalSnapshot");
      modifier.value = general.modifierClick;
      renderPlatforms();
      await refreshRules();
      await refreshWizard();
    } catch (failure) { setNote("general-note", userMessage(failure.message), true); }
  })();

  if (location.hash === "#rules") {
    setTimeout(() => byId("rules-heading").scrollIntoView({ block: "start" }), 100);
  }
}
