export function mountV10Popup({ rpc, l, userMessage, browser }) {
  const panel = document.getElementById("panel-page");
  panel.insertAdjacentHTML("beforeend", `
    <div id="v10-platform-card" class="page-card" hidden>
      <div><span class="field-label">${l("平台适配翻译", "Platform adapter translation")}</span><strong id="v10-platform-label"></strong></div>
      <p id="v10-platform-note" class="notice-line" role="status"></p>
      <div class="actions">
        <button type="button" class="primary" id="v10-platform-visible">${l("翻译当前视图", "Translate current view")}</button>
        <button type="button" id="v10-platform-all">${l("翻译全部可见内容", "Translate all available")}</button>
        <button type="button" id="v10-platform-captions" hidden>${l("翻译已显示字幕", "Translate displayed captions")}</button>
      </div>
    </div>
    <div id="v10-rules-card" class="page-card">
      <div><span class="field-label">${l("自定义网站规则", "Custom site rules")}</span><strong id="v10-rule-count"></strong></div>
      <p id="v10-rule-note" class="notice-line" role="status"></p>
      <div id="v10-rule-list" class="v10-rule-list"></div>
      <div class="actions">
        <button type="button" id="v10-rule-new">${l("在当前页新建规则…", "New rule on this page…")}</button>
        <button type="button" id="v10-rule-manage">${l("管理网站规则…", "Manage site rules…")}</button>
      </div>
    </div>
  `);

  const byId = id => document.getElementById(id);
  let currentTab;

  function setNote(id, code) {
    byId(id).textContent = code ? userMessage(code) : "";
  }

  async function confirmAndStart(view) {
    if (!currentTab?.platform) return;
    const settings = currentTab.general?.platforms?.[currentTab.platform.id] ?? {};
    try {
      const preview = await rpc("previewPlatform", { view });
      if (!preview?.count) {
        setNote("v10-platform-note", "nothing_to_translate");
        return;
      }
      if (settings.confirmBeforeTranslate !== false) {
        const message = l(
          `将在当前视图翻译约 ${preview.count} 条、${preview.characters} 个字符。选中的可见文本会发送到所配置的译桌实例及其模型服务；社交内容可能含个人信息。继续吗？`,
          `Translate about ${preview.count} items and ${preview.characters} characters in the current view. Selected visible text is sent to the configured TransStack instance and its model provider; social content may contain personal information. Continue?`);
        if (!window.confirm(message)) return;
      }
      await rpc("startPlatform", { view, confirmed: true });
      window.close();
    } catch (failure) {
      setNote("v10-platform-note", failure.message);
    }
  }

  async function startRule(rule) {
    try {
      const preview = await rpc("previewRuleSelector", { selector: rule.selector });
      if (!preview?.valid) {
        setNote("v10-rule-note", preview?.reason || "selector_not_found");
        return;
      }
      const message = l(
        `规则“${rule.name}”匹配 ${preview.count} 个区域、${preview.blockCount} 个文本块、约 ${preview.characters} 个字符。请先确认选择器范围；匹配文本会发送到所配置的译桌实例及其模型服务。继续吗？`,
        `Rule "${rule.name}" matches ${preview.count} regions, ${preview.blockCount} text blocks and about ${preview.characters} characters. Review the selector first; matched text is sent to the configured TransStack instance and its model provider. Continue?`);
      if (!window.confirm(message)) return;
      await rpc("startRules", { ruleId: rule.id });
      window.close();
    } catch (failure) {
      setNote("v10-rule-note", failure.message);
    }
  }

  function renderPlatform(tab, state) {
    const card = byId("v10-platform-card");
    const adapter = tab?.platform;
    card.hidden = !adapter && !tab?.platformPrivate;
    if (!adapter) {
      if (tab?.platformPrivate) {
        byId("v10-platform-label").textContent = l("私密页面", "Private page");
        setNote("v10-platform-note", "platform_private_unavailable");
      }
      return;
    }
    const settings = tab.general?.platforms?.[adapter.id] ?? {};
    byId("v10-platform-label").textContent = adapter.label;
    const disabled = settings.enabled === false || tab?.sitePreference?.disablePlatform === true;
    byId("v10-platform-visible").disabled = disabled || !state.paired || Boolean(tab.article);
    byId("v10-platform-all").disabled = disabled || !state.paired || Boolean(tab.article);
    byId("v10-platform-captions").hidden = adapter.id !== "youtube";
    byId("v10-platform-captions").disabled = disabled || !state.paired || Boolean(tab.article);
    if (tab.sensitive) setNote("v10-platform-note", "sensitive_page");
    else if (disabled) setNote("v10-platform-note", "platform_disabled");
    else if (!state.paired) setNote("v10-platform-note", "not_paired");
    else if (tab.article && tab.jobKind === "platform") {
      byId("v10-platform-note").textContent = l("平台翻译正在此标签页运行，可用下方“恢复原文”停止。", "Platform translation is running in this tab. Use Restore original below to stop.");
    } else setNote("v10-platform-note", "");
  }

  function renderRules(tab, state) {
    const rules = Array.isArray(tab?.rules) ? tab.rules : [];
    byId("v10-rule-count").textContent = rules.length
      ? l(`${rules.length} 条匹配规则`, `${rules.length} matching rule${rules.length === 1 ? "" : "s"}`)
      : l("当前页没有匹配规则", "No matching rule on this page");
    const list = byId("v10-rule-list");
    list.replaceChildren();
    for (const rule of rules) {
      const row = document.createElement("div");
      row.className = "v10-rule-row";
      const label = document.createElement("span");
      label.textContent = `${rule.name} · ${rule.host}${rule.pathPrefix === "/" ? "" : rule.pathPrefix}`;
      const start = document.createElement("button");
      start.type = "button";
      start.textContent = l("翻译", "Translate");
      start.disabled = !state.paired || Boolean(tab.article) || Boolean(tab.sensitive);
      start.addEventListener("click", () => void startRule(rule));
      row.append(label, start);
      list.append(row);
    }
    if (tab.sensitive) setNote("v10-rule-note", "sensitive_page");
    else if (rules.length && !state.paired) setNote("v10-rule-note", "not_paired");
    else if (tab.article && tab.jobKind === "rules") {
      byId("v10-rule-note").textContent = l("自定义规则任务正在运行，可在页面工具栏停止或恢复原文。", "A custom rule task is running. Stop or restore it from the page toolbar.");
    } else setNote("v10-rule-note", "");
  }

  byId("v10-platform-visible").addEventListener("click", () => void confirmAndStart("visible"));
  byId("v10-platform-all").addEventListener("click", () => void confirmAndStart("all"));
  byId("v10-platform-captions").addEventListener("click", () => void confirmAndStart("captions"));
  byId("v10-rule-new").addEventListener("click", async () => {
    try {
      await rpc("openRuleWizard");
      window.close();
    } catch (failure) { setNote("v10-rule-note", failure.message); }
  });
  byId("v10-rule-manage").addEventListener("click", async () => {
    await browser.tabs.create({ url: browser.runtime.getURL("options.html#rules") });
    window.close();
  });

  return {
    render(tab, state) {
      currentTab = tab;
      renderPlatform(tab, state);
      renderRules(tab, state);
    },
  };
}
