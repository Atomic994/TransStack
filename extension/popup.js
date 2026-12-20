import { browser, l, userMessage } from "./platform.js";
import { app, rpc } from "./ui.js";
import { LANGUAGES } from "./languages.js";
import { mountV10Popup } from "./v10-popup.js";

app.insertAdjacentHTML("beforeend", `
  <header class="popup-head">
    <h1><img src="icon-32.png" alt="">${l("译桌翻译", "TransStack")}</h1>
    <p id="account" class="muted"></p>
  </header>
  <div class="tabs" role="tablist" aria-label="${l("翻译入口", "Translation modes")}">
    <button type="button" role="tab" id="tab-input" aria-controls="panel-input" aria-selected="true">${l("输入翻译", "Input translation")}</button>
    <button type="button" role="tab" id="tab-page" aria-controls="panel-page" aria-selected="false">${l("当前页", "Current page")}</button>
  </div>
  <p id="global-notice" class="notice-line" role="status"></p>

  <section id="panel-input" role="tabpanel" aria-labelledby="tab-input" class="tab-panel">
    <div class="field-grid">
      <label>${l("模型", "Model")}<select id="quick-model"></select></label>
      <label>${l("原语言", "Source language")}<select id="quick-source"></select></label>
      <label>${l("目标语言", "Target language")}<select id="quick-target"></select></label>
      <label>${l("第二目标语（可选，不自动发送）", "Second target language (optional; never sent automatically)")}<select id="quick-target-second"></select></label>
    </div>
    <label>${l("要翻译的文字", "Text to translate")}
      <textarea id="quick-text" rows="5" dir="auto" placeholder="${l("输入或粘贴文字。不会自动发送。", "Type or paste text. Nothing is sent automatically.")}"></textarea>
    </label>
    <div class="meta-row"><span id="quick-count" class="muted">0 / 0</span><span id="quick-model-note" class="muted"></span></div>
    <div class="pair-tools">
      <button type="button" id="quick-swap">${l("⇄ 交换语言", "⇄ Swap languages")}</button>
      <select id="quick-recent" aria-label="${l("最近语言对", "Recent language pairs")}"></select>
    </div>
    <div class="actions">
      <button type="button" class="primary" id="quick-run">${l("翻译", "Translate")}</button>
      <button type="button" id="quick-stop" hidden>${l("停止", "Stop")}</button>
      <button type="button" id="quick-clear">${l("清空", "Clear")}</button>
    </div>
    <div id="quick-output-wrap" class="result-card" hidden>
      <span class="field-label">${l("译文", "Translation")}</span>
      <pre id="quick-output" dir="auto"></pre>
      <button type="button" id="quick-copy">${l("复制结果", "Copy result")}</button>
    </div>
    <div id="quick-second-wrap" class="result-card" hidden>
      <span class="field-label">${l("第二目标语译文", "Second-target translation")} · <span id="quick-second-label"></span></span>
      <pre id="quick-second-output" dir="auto"></pre>
      <button type="button" id="quick-copy-second">${l("复制第二译文", "Copy second translation")}</button>
    </div>
    <p id="quick-notice" class="notice-line" role="status"></p>
    <p class="muted">${l("Ctrl/⌘ + Enter 可提交。关闭弹窗不会取消正在运行的手动翻译；重新打开可查看状态和停止。任务只保存在扩展后台内存中，浏览器重启即丢失。",
      "Ctrl/⌘ + Enter submits. Closing the popup does not cancel a running manual translation; reopen it to see status and stop. The job stays only in extension background memory and is lost on browser restart.")}</p>
  </section>

  <section id="panel-page" role="tabpanel" aria-labelledby="tab-page" class="tab-panel" hidden>
    <p id="pair-status" class="session-card"></p>
    <div class="page-card">
      <div><span class="field-label">${l("当前页", "Current page")}</span><strong id="page-origin"></strong></div>
      <p id="page-notice" class="notice-line" role="status"></p>
      <div class="actions">
        <button type="button" class="primary" id="page-selection">${l("翻译选区", "Translate selection")}</button>
        <button type="button" id="page-paragraph" disabled>${l("翻译指针/焦点段落", "Translate paragraph")}</button>
        <button type="button" id="page-article" disabled>${l("翻译正文", "Translate article")}</button>
        <button type="button" id="page-region" disabled>${l("选择正文区域…", "Choose article region…")}</button>
        <button type="button" id="page-restore" hidden>${l("恢复原文", "Restore original")}</button>
        <button type="button" id="page-tools" disabled>${l("启用划选按钮", "Enable selection button")}</button>
      </div>
      <p class="muted">${l("划选按钮只在本标签页启用后出现；选择文字不会发送。单段翻译按指针或焦点定位，纯悬停不发送；无明确正文时可用区域选择先预览再确认。",
        "The selection button appears only after you enable it for this tab. Selecting text sends nothing. Paragraph translation follows the pointer or focus and never sends on hover alone. On pages without clear article structure, choose a region to preview before confirming.")}</p>
    </div>
    <div class="result-card">
      <span class="field-label">${l("当前站点偏好（不会自动翻译）", "Preferences for this site (never auto-translate)")}</span>
      <div class="field-grid">
        <label>${l("源语言", "Source language")}<select id="site-source"></select></label>
        <label>${l("目标语言", "Target language")}<select id="site-language"></select></label>
        <label>${l("显示模式", "Display mode")}<select id="site-display">
          <option value="original">${l("只看原文", "Original only")}</option>
          <option value="bilingual">${l("双语", "Bilingual")}</option>
          <option value="translation">${l("只看译文", "Translation only")}</option>
        </select></label>
      </div>
      <label class="check"><input id="site-disable-tools" type="checkbox">${l("在此站禁用划选按钮", "Disable selection buttons on this site")}</label>
      <label class="check"><input id="site-disable-platform" type="checkbox">${l("在此站禁用平台适配翻译", "Disable platform adapters on this site")}</label>
      <div class="actions">
        <button type="button" id="site-save">${l("保存站点偏好", "Save site preferences")}</button>
        <button type="button" id="site-clear">${l("清除当前站点", "Clear this site")}</button>
        <button type="button" id="site-clear-all">${l("清除全部站点偏好", "Clear all site preferences")}</button>
      </div>
    </div>
    <div class="actions pdf-row">
      <button type="button" id="open-pdf" disabled>${l("PDF 翻译…", "PDF translation…")}</button>
      <button type="button" id="open-workspace">${l("打开译桌", "Open TransStack")}</button>
      <button type="button" id="open-settings">${l("扩展设置", "Extension settings")}</button>
      <button type="button" id="open-guide">${l("使用指南", "Getting started")}</button>
    </div>
    <p class="muted">${l("为什么要到网站选文件：浏览器扩展不能安全读取内置 PDF 阅读器。此处先核对设备配对，再只在固定 /document 页面打开文档工作台；扩展不携带当前链接、文件名或文件。带文字层的页面可直接校对，扫描页可先预览页图，再确认使用 OCR API、AI 或本机离线识别。",
      "Why choose the file on the website: browser extensions cannot safely read the built-in PDF viewer. This checks device pairing, then opens only the fixed /document workbench. The extension carries no current link, filename or file. Text-layer pages are ready to proofread; scanned pages preview page images before you confirm OCR API, AI or local offline recognition.")}</p>
    <p class="muted">${l("正文翻译会把当前视口附近的正文分批发到上面的译桌实例及其模型供应商。划词只发送你确认的文字。",
      "Article translation sends nearby text in batches to the TransStack instance above and its model provider. Selection translation sends only the text you confirm.")}</p>
  </section>
`);

const $ = id => document.getElementById(id);
const quickModel = $("quick-model"), quickSource = $("quick-source"), quickTarget = $("quick-target");
const quickTargetSecond = $("quick-target-second"), quickSwap = $("quick-swap"), quickRecent = $("quick-recent");
const quickText = $("quick-text"), quickCount = $("quick-count"), quickRun = $("quick-run"), quickStop = $("quick-stop");
const quickClear = $("quick-clear"), quickCopy = $("quick-copy"), quickOutputWrap = $("quick-output-wrap"), quickOutput = $("quick-output");
const quickSecondWrap = $("quick-second-wrap"), quickSecondLabel = $("quick-second-label");
const quickSecondOutput = $("quick-second-output"), quickCopySecond = $("quick-copy-second");
const quickNotice = $("quick-notice"), globalNotice = $("global-notice");
const siteSource = $("site-source"), siteLanguage = $("site-language"), siteDisplay = $("site-display");
const siteDisable = $("site-disable-tools"), siteDisablePlatform = $("site-disable-platform");
const v10Popup = mountV10Popup({ rpc, l, userMessage, browser });
let state, quick, tab, initialized = false, lastQuickKey = "", quickPollGeneration = 0;
let quickMessage = "";
const RECENT_KEY = "transstack.recent-language-pairs.v1";

function loadRecent() {
  try {
    const values = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    if (!Array.isArray(values)) return [];
    return values.filter(pair => Array.isArray(pair) && pair.length === 2 && pair[0] !== "auto" &&
      pair[0] !== pair[1] && LANGUAGES.some(item => item.code === pair[0]) &&
      LANGUAGES.some(item => item.code === pair[1])).slice(0, 4);
  } catch { return []; }
}
let recentPairs = loadRecent();
function rememberPair(source, target) {
  if (!source || source === "auto" || source === target ||
      !LANGUAGES.some(item => item.code === source) || !LANGUAGES.some(item => item.code === target)) return;
  recentPairs = [[source, target], ...recentPairs.filter(pair => pair[0] !== source || pair[1] !== target)].slice(0, 4);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(recentPairs)); } catch { /* Session-only fallback. */ }
}
function languageName(code) {
  return LANGUAGES.find(item => item.code === code)?.nativeName ?? code;
}
function renderRecent() {
  const current = `${quickSource.value}|${quickTarget.value}`;
  options(quickRecent, [["", l("最近语言对", "Recent language pairs")],
    ...recentPairs.map(pair => [`${pair[0]}|${pair[1]}`, `${languageName(pair[0])} → ${languageName(pair[1])}`])], current);
}

function options(select, values, selected) {
  select.replaceChildren(...values.map(([value, label]) => new Option(label, value)));
  if (values.some(([value]) => value === selected)) select.value = selected;
  else select.value = values[0]?.[0] ?? "";
}
function populateState(force = false) {
  const modelOptions = [["", l("账户或站点默认", "Account or site default")],
    ...state.models.map(item => [item.id, item.displayName])];
  if (state.model && !state.models.some(item => item.id === state.model)) {
    modelOptions.push([state.model, l("已停用的模型", "Unavailable model")]);
  }
  if (force) quickModel.replaceChildren();
  if (force || !quickModel.options.length) options(quickModel, modelOptions, state.model || state.targetModel || "");
  const languageOptions = LANGUAGES.map(item => [item.code, item.nativeName]);
  const target = state.language || state.target || languageOptions[0]?.[0] || "en";
  if (force || !quickSource.options.length) {
    options(quickSource, [["auto", l("自动检测", "Detect automatically")], ...languageOptions], "auto");
    options(quickTarget, languageOptions, target);
    options(quickTargetSecond, [["", l("不使用第二目标语", "No second target")], ...languageOptions], "");
    options(siteSource, [["auto", l("自动检测", "Detect automatically")], ...languageOptions],
      tab?.sitePreference?.sourceLanguage || "auto");
    options(siteLanguage, [["", l("使用账户目标语言", "Use account target language")], ...languageOptions], tab?.sitePreference?.targetLanguage ?? "");
  }
  quickSwap.disabled = quickRecent.disabled = quick?.running;
}
function quickMaxInput() {
  const selected = state.models.find(item => item.id === quickModel.value);
  if (!selected) return 0;
  return Math.min(10_000, selected.maxInput, state.maxInput ?? selected.maxInput);
}
function renderQuick() {
  quick = quick ?? { status: "idle", text: "", result: "", error: "", running: false };
  const key = quick.requestKey ?? "";
  if (key !== lastQuickKey) {
    lastQuickKey = key;
    if (key) {
      quickText.value = quick.text || "";
      if (quick.modelId && state.models.some(item => item.id === quick.modelId)) quickModel.value = quick.modelId;
      if (quick.sourceLanguage) quickSource.value = quick.sourceLanguage;
      if (quick.targetLanguage) quickTarget.value = quick.targetLanguage;
      quickTargetSecond.value = quick.secondTargetLanguage || "";
    } else {
      quickText.value = "";
      quickTargetSecond.value = "";
      quickMessage = "";
    }
  }
  renderRecent();
  const count = [...quickText.value].length, limit = quickMaxInput();
  quickCount.textContent = `${count} / ${limit || "—"}${count > limit && limit ? l("（超出模型上限）", " (over the model limit)") : ""}`;
  quickCount.classList.toggle("error-text", Boolean(limit && count > limit));
  $("quick-model-note").textContent = state.paired
    ? [state.account?.username, state.capabilities?.glossary && state.glossary ? l("私人术语表已启用", "Private glossary on") : ""].filter(Boolean).join(" · ")
    : l("尚未配对", "Not paired");
  const running = Boolean(quick.running);
  quickModel.disabled = running || !state.paired;
  quickSource.disabled = quickTarget.disabled = quickTargetSecond.disabled = running;
  quickRun.disabled = !state.paired || !quickModel.value || !quickText.value.trim() || !limit || count > limit || running;
  quickStop.hidden = !quick.running;
  quickClear.disabled = running;
  quickCopy.hidden = !quick.result;
  quickOutputWrap.hidden = quick.status === "idle" && !quick.result && !quick.error;
  quickOutput.textContent = quick.result || (quick.status === "running" ? l("正在翻译…", "Translating…")
    : quick.error ? userMessage(quick.error) : "");
  quickSecondWrap.hidden = !quick.secondTargetLanguage;
  if (quick.secondTargetLanguage) {
    quickSecondLabel.textContent = languageName(quick.secondTargetLanguage);
    quickSecondOutput.textContent = quick.secondResult ||
      (["pending", "running"].includes(quick.secondStatus) ? l("等待翻译…", "Waiting to translate…")
        : quick.secondError ? userMessage(quick.secondError) : "");
    quickCopySecond.hidden = !quick.secondResult;
  }
  quickSwap.disabled = quickRecent.disabled = running || !state.paired;
  const persistentNotice = !state.paired
    ? (state.error ? userMessage(state.error) : l("先在扩展设置填写译桌地址并完成设备配对，才能发送手动输入。", "Enter a TransStack origin and pair this device in extension settings before sending manual input."))
    : state.paired && !state.models.length ? l("当前没有可用模型，请联系实例管理员。", "No model is available. Contact the instance administrator.") : "";
  quickNotice.textContent = persistentNotice || quickMessage;
}
function renderPage() {
  const paired = state.paired, reachable = Boolean(tab?.reachable);
  const languageOptions = LANGUAGES.map(item => [item.code, item.nativeName]);
  if (siteLanguage.options.length <= 1) {
    options(siteLanguage, [["", l("使用账户目标语言", "Use account target language")], ...languageOptions],
      tab?.sitePreference?.targetLanguage ?? "");
  }
  if (document.activeElement !== siteLanguage) siteLanguage.value = tab?.sitePreference?.targetLanguage ?? "";
  if (document.activeElement !== siteSource) siteSource.value = tab?.sitePreference?.sourceLanguage || "auto";
  if (document.activeElement !== siteDisplay) siteDisplay.value = tab?.sitePreference?.displayMode ?? "bilingual";
  siteDisable.checked = Boolean(tab?.sitePreference?.disableSelection);
  siteDisablePlatform.checked = Boolean(tab?.sitePreference?.disablePlatform);
  $("page-origin").textContent = reachable ? tab.pageOrigin : l("不可访问的浏览器页面", "Restricted browser page");
  $("page-selection").disabled = !paired || !reachable;
  $("page-paragraph").disabled = !paired || !reachable;
  $("page-article").disabled = !paired || !reachable || Boolean(tab?.article);
  $("page-region").disabled = !paired || !reachable || Boolean(tab?.article);
  $("page-restore").hidden = !tab?.article;
  $("page-tools").disabled = !paired || !reachable;
  $("page-tools").textContent = tab?.selectionEnabled ? l("停用划选按钮", "Disable selection button") : l("启用划选按钮", "Enable selection button");
  const code = tab?.notice ?? (!reachable ? "restricted_page" : "");
  $("page-notice").textContent = code ? userMessage(code) : tab?.article
    ? l("正文任务正在此标签页运行；仍可划词或翻译单段。可继续滚动，或恢复/停止正文。",
      "The article task is running in this tab; selection lookup and single-paragraph translation still work. Scroll as needed, or restore/stop the article.")
    : reachable ? l("尚未翻译。使用上方按钮显式开始。", "Not translating yet. Use the buttons above to start explicitly.")
    : l("浏览器内置页或 PDF 阅读器无法注入。请用输入翻译，或打开译桌文档页选择本地 PDF。", "Browser-internal and built-in PDF pages cannot be injected. Use input translation or open the TransStack document page and choose a local PDF.");
  $("site-save").disabled = !reachable;
  $("site-clear").disabled = !reachable || !tab?.sitePreference || !Object.keys(tab.sitePreference).length;
  $("open-pdf").disabled = !paired;
}
function renderAccount() {
  if (!state.paired) {
    $("account").textContent = state.origin ? `${state.origin} · ${l("设备未配对", "Not paired")}` : l("尚未配置译桌实例", "No TransStack instance configured");
    $("pair-status").textContent = l("尚未配对。请打开扩展设置，连接 Server 实例并完成授权。", "Not paired. Open extension settings, connect a Server instance and approve this device.");
    return;
  }
  const expires = state.deviceExpiresAt ? new Date(state.deviceExpiresAt).toLocaleDateString() : "";
  $("account").textContent = `${state.account?.username ?? ""} · ${state.origin}`;
  $("pair-status").textContent = l(`${state.account?.username ?? ""} · ${state.origin} · 有效至 ${expires}。撤销后请重新配对；可在译桌网页或扩展设置撤销。`,
    `${state.account?.username ?? ""} · ${state.origin} · valid until ${expires}. Pair again after revocation; revoke on the TransStack site or in extension settings.`);
}
function renderGlobal() {
  if (state.error && !state.paired) globalNotice.textContent = userMessage(state.error);
  else if (!state.capabilities?.dictionary && state.paired) globalNotice.textContent = l("此实例为旧版本：基础翻译可用，查词、生词本和私人术语表会自动降级或不可用。",
    "This is an older instance: basic translation works; lookup, vocabulary and private glossary are unavailable or safely degraded.");
  else globalNotice.textContent = "";
}
function render() {
  renderAccount();
  populateState(false);
  renderQuick();
  renderPage();
  v10Popup.render(tab, state);
  renderGlobal();
}
async function refresh(force = false) {
  const results = await Promise.all([rpc("snapshot"), rpc("quickSnapshot"), rpc("tabStatus")]);
  let [nextState, nextQuick, nextTab] = results;
  if (["device_unauthorized", "extensions_disabled"].includes(nextState.error) &&
      (nextQuick.requestKey || nextQuick.status !== "idle" || nextQuick.text || nextQuick.result)) {
    try { nextQuick = await rpc("quickClear"); }
    catch {
      try {
        await rpc("quickStop");
        nextQuick = await rpc("quickClear");
      } catch { nextQuick = { status: "idle", text: "", result: "", error: "", running: false }; }
    }
  }
  state = nextState;
  quick = nextQuick;
  tab = nextTab;
  if (!initialized || force) {
    populateState(true);
    initialized = true;
  }
  render();
}
async function runQuick() {
  if (quickRun.disabled) return;
  quickPollGeneration++;
  quickMessage = "";
  quickRun.disabled = true;
  try {
    quick = await rpc("quickStart", { text: quickText.value, sourceLanguage: quickSource.value,
      targetLanguage: quickTarget.value, secondTargetLanguage: quickTargetSecond.value || "", modelId: quickModel.value });
    lastQuickKey = quick.requestKey ?? lastQuickKey;
    renderQuick();
    void pollQuick();
  } catch (error) {
    quickMessage = userMessage(error.message);
    renderQuick();
  }
}
let recordedRequest = "";
function rememberQuickPairs() {
  if (quick?.status !== "done" || !quick.requestKey || quick.requestKey === recordedRequest) return;
  recordedRequest = quick.requestKey;
  const detected = quick.sourceLanguage === "auto" ? quick.detectedLanguage : quick.sourceLanguage;
  if (detected && detected !== "auto") rememberPair(detected, quick.targetLanguage);
  if (quick.secondStatus === "done" && detected && detected !== "auto") {
    rememberPair(detected, quick.secondTargetLanguage);
  }
}
async function pollQuick() {
  const generation = ++quickPollGeneration;
  const key = quick?.requestKey;
  for (;;) {
    let next;
    try {
      next = await rpc("quickSnapshot");
    } catch (error) {
      if (generation === quickPollGeneration) {
        quickMessage = userMessage(error.message);
        renderQuick();
      }
      return;
    }
    if (generation !== quickPollGeneration) return;
    quick = next;
    renderQuick();
    if (!quick.running || quick.requestKey !== key) break;
    await new Promise(resolve => setTimeout(resolve, 250));
    if (generation !== quickPollGeneration) return;
  }
  if (generation !== quickPollGeneration) return;
  rememberQuickPairs();
  renderQuick();
}
function activate(name) {
  for (const item of ["input", "page"]) {
    const selected = item === name;
    $(`tab-${item}`).setAttribute("aria-selected", String(selected));
    $(`tab-${item}`).tabIndex = selected ? 0 : -1;
    $(`panel-${item}`).hidden = !selected;
  }
}
$("tab-input").addEventListener("click", () => activate("input"));
$("tab-page").addEventListener("click", () => activate("page"));
for (const tabButton of document.querySelectorAll('[role="tab"]')) {
  tabButton.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? "input" : event.key === "End" ? "page"
      : tabButton.id === "tab-input" ? "page" : "input";
    activate(next);
    $(`tab-${next}`).focus();
  });
}
quickText.addEventListener("input", renderQuick);
quickModel.addEventListener("change", renderQuick);
for (const select of [quickSource, quickTarget, quickTargetSecond]) {
  select.addEventListener("change", () => {
    if (select === quickTarget && quickTargetSecond.value === quickTarget.value) quickTargetSecond.value = "";
    quickMessage = "";
    renderQuick();
  });
}
quickRecent.addEventListener("change", () => {
  const [source, target] = quickRecent.value.split("|");
  if (!source || !target || !LANGUAGES.some(item => item.code === source) ||
      !LANGUAGES.some(item => item.code === target)) return;
  quickSource.value = source;
  quickTarget.value = target;
  if (quickTargetSecond.value === target) quickTargetSecond.value = "";
  quickMessage = "";
  renderQuick();
});
quickSwap.addEventListener("click", () => {
  if (quick?.running) return;
  const source = quickSource.value, target = quickTarget.value;
  let nextSource = target, nextTarget = source;
  if (source === "auto") {
    const detected = quick?.detectedLanguage;
    if (!detected || detected === "auto" || detected === target) {
      quickMessage = l("自动检测在完成一次翻译后可交换；也可先手动选择原语言。",
        "After one translation, detected source can be swapped. You can also select the source language manually.");
      renderQuick();
      return;
    }
    nextTarget = detected;
  }
  quickSource.value = nextSource;
  quickTarget.value = nextTarget;
  if (quickTargetSecond.value === nextTarget) quickTargetSecond.value = "";
  quickMessage = "";
  renderQuick();
});
quickText.addEventListener("keydown", event => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    void runQuick();
  }
});
quickRun.addEventListener("click", () => void runQuick());
quickStop.addEventListener("click", async () => {
  quickPollGeneration++;
  quickMessage = "";
  try { quick = await rpc("quickStop"); renderQuick(); }
  catch (error) { quickMessage = userMessage(error.message); renderQuick(); }
});
quickClear.addEventListener("click", async () => {
  if (quick.running) return;
  quickPollGeneration++;
  quickMessage = "";
  try {
    quick = await rpc("quickClear");
    quickText.value = "";
    lastQuickKey = "";
    renderQuick();
    quickText.focus();
  } catch (error) { quickMessage = userMessage(error.message); renderQuick(); }
});
quickCopy.addEventListener("click", async () => {
  if (!quick.result) return;
  try {
    await navigator.clipboard.writeText(quick.result);
    quickCopy.textContent = l("已复制", "Copied");
  } catch { quickMessage = l("无法访问剪贴板，请手动选择译文复制。", "Clipboard unavailable. Select the result and copy it manually."); renderQuick(); }
});
quickCopySecond.addEventListener("click", async () => {
  if (!quick.secondResult) return;
  try {
    await navigator.clipboard.writeText(quick.secondResult);
    quickCopySecond.textContent = l("已复制", "Copied");
  } catch { quickMessage = l("无法访问剪贴板，请手动选择第二译文复制。", "Clipboard unavailable. Select the second result and copy it manually."); renderQuick(); }
});
$("page-selection").addEventListener("click", () => {
  void rpc("translateSelection").then(() => window.close()).catch(error => { $("page-notice").textContent = userMessage(error.message); });
});
$("page-paragraph").addEventListener("click", () => {
  void rpc("translateParagraph").then(() => window.close()).catch(error => { $("page-notice").textContent = userMessage(error.message); });
});
$("page-article").addEventListener("click", () => {
  $("page-article").disabled = true;
  void rpc("startArticle").then(() => window.close()).catch(error => {
    $("page-notice").textContent = userMessage(error.message);
    $("page-article").disabled = false;
  });
});
$("page-region").addEventListener("click", () => {
  $("page-region").disabled = true;
  void rpc("pickArticleRegion").then(() => window.close()).catch(error => {
    $("page-notice").textContent = userMessage(error.message);
    $("page-region").disabled = false;
  });
});
$("page-restore").addEventListener("click", () => {
  void rpc("restoreArticle").then(() => window.close()).catch(error => { $("page-notice").textContent = userMessage(error.message); });
});
$("page-tools").addEventListener("click", async () => {
  try {
    await rpc("toggleSelectionTool");
    await refresh();
  } catch (error) { $("page-notice").textContent = userMessage(error.message); }
});
$("site-save").addEventListener("click", async () => {
  try {
    await rpc("saveSitePreference", { origin: tab.pageOrigin, preference: {
      sourceLanguage: siteSource.value, targetLanguage: siteLanguage.value, displayMode: siteDisplay.value,
      disableSelection: siteDisable.checked, disablePlatform: siteDisablePlatform.checked,
    } });
    await refresh();
    globalNotice.textContent = l("已保存此站偏好。下一次仍需手动开始翻译。", "Site preferences saved. Translation still starts only when you ask.");
  } catch (error) { globalNotice.textContent = userMessage(error.message); }
});
$("site-clear").addEventListener("click", async () => {
  try { await rpc("clearSitePreference", { origin: tab.pageOrigin }); await refresh(); globalNotice.textContent = l("已清除此站偏好。", "Site preferences cleared."); }
  catch (error) { globalNotice.textContent = userMessage(error.message); }
});
$("site-clear-all").addEventListener("click", async () => {
  try { await rpc("clearSitePreference", {}); await refresh(); globalNotice.textContent = l("已清除全部站点偏好。", "All site preferences cleared."); }
  catch (error) { globalNotice.textContent = userMessage(error.message); }
});
for (const id of ["open-pdf", "open-workspace", "open-settings", "open-guide"]) {
  $(id).addEventListener("click", () => {
    const message = { "open-pdf": "openPdf", "open-workspace": "open", "open-guide": "openGuide" }[id];
    if (message) void rpc(message).then(result => {
      if (result?.opened === false) {
        globalNotice.textContent = userMessage(result.code);
        $("open-pdf").disabled = !state.paired;
      } else window.close();
    }).catch(error => { globalNotice.textContent = userMessage(error.message); });
    else void browser.runtime.openOptionsPage();
  });
}
void refresh(true).then(() => {
  rememberQuickPairs();
  renderQuick();
  if (quick?.running) void pollQuick();
}).catch(error => {
  globalNotice.textContent = userMessage(error.message);
});
