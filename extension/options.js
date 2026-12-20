import { browser, hostPermission, l, parseOrigin, userMessage } from "./platform.js";
import { app, rpc } from "./ui.js";
import { LANGUAGES } from "./languages.js";
import { mountV10Options } from "./v10-options.js";

app.insertAdjacentHTML("beforeend", `
  <section>
    <label>${l("译桌站点地址", "TransStack site origin")}<input id="origin" type="url" placeholder="https://" required></label>
    <div class="actions">
      <button type="button" id="save" class="primary">${l("保存地址并授权访问", "Save origin and allow access")}</button>
      <button type="button" id="test">${l("测试连接", "Test connection")}</button>
    </div>
    <p id="note" role="status"></p>
    <p id="error" role="alert"></p>
  </section>
  <section>
    <p id="account"></p>
    <p class="muted" id="pair" hidden></p>
    <div class="actions">
      <button type="button" id="start">${l("打开译桌授权", "Open TransStack to approve")}</button>
      <button type="button" id="finish" hidden>${l("完成配对", "Finish pairing")}</button>
      <button type="button" id="disconnect" hidden>${l("解除配对", "Disconnect device")}</button>
    </div>
  </section>
  <section id="settings" hidden>
    <label>${l("公共模型", "Public model")}<select id="model"></select></label>
    <label>${l("目标语言", "Target language")}<select id="language"></select></label>
    <label class="check"><input id="glossary" type="checkbox">${l("翻译时使用我的私人术语表（仅当前账号，术语表不会发到网页）",
      "Use my private glossary when translating (current account only; the glossary never reaches the webpage)")}</label>
    <p id="glossary-note" class="muted"></p>
    <div class="actions"><button type="button" id="apply">${l("保存翻译选项", "Save translation choices")}</button></div>
  </section>
  <section>
    <strong>${l("键盘快捷键", "Keyboard shortcuts")}</strong>
    <div id="shortcuts" class="shortcut-list"></div>
    <p id="shortcut-note" class="muted">${l("快捷键由浏览器管理。若组合键与其他扩展或浏览器保留键冲突，浏览器可能不分配它；此时仍可使用右键菜单和弹窗按钮。",
      "Shortcuts are managed by the browser. If a chord conflicts with another extension or a reserved browser shortcut, the browser may leave it unassigned; the context menu and popup remain available.")}</p>
    <div class="actions"><button type="button" id="shortcuts-open">${l("打开浏览器快捷键设置", "Open browser shortcut settings")}</button></div>
  </section>
  <div class="actions"><button type="button" id="open-guide">${l("使用指南", "Getting started")}</button></div>
  <p class="muted">${l("只有主动点击翻译时，文字才会发送到所选译桌实例和该实例配置的模型。社交内容可能含个人信息；自定义规则请先核对预览范围。扩展翻译不会进入译桌历史。",
    "Text is sent to the configured TransStack instance and its model provider only when you request a translation. Social content may contain personal information; review the preview before using a custom rule. Extension translations are excluded from site history.")}</p>
`);

mountV10Options({ app, rpc, l, userMessage, languages: LANGUAGES });

const byId = id => document.getElementById(id);
byId("open-guide").addEventListener("click", () => void rpc("openGuide").catch(failure => {
  byId("error").textContent = userMessage(failure.message);
}));
const origin = byId("origin"), note = byId("note"), error = byId("error"), account = byId("account");
const pair = byId("pair"), finish = byId("finish"), start = byId("start"), unlink = byId("disconnect");
const settings = byId("settings"), model = byId("model"), language = byId("language");
const glossary = byId("glossary"), glossaryNote = byId("glossary-note"), shortcuts = byId("shortcuts"), shortcutNote = byId("shortcut-note");
let state, busy = false;

function choices(select, values, selected) {
  select.replaceChildren(...values.map(([value, label]) => new Option(label, value)));
  select.value = selected;
}

async function refresh() {
  state = await rpc("snapshot");
  if (document.activeElement !== origin) origin.value = state.origin;
  account.textContent = state.account ? `${state.account.username} · ${state.origin} · ${state.deviceId.slice(0, 8).toUpperCase()}`
    : state.error ? userMessage(state.error) : l("设备尚未配对", "Device is not paired");
  pair.hidden = finish.hidden = !state.pair;
  pair.textContent = state.pair ? l(`配对编号 ${state.pair.id.slice(0, 8).toUpperCase()}，在译桌确认后回来点击完成。`,
    `Pairing code ${state.pair.id.slice(0, 8).toUpperCase()}. Approve it on TransStack and return here to finish.`) : "";
  start.disabled = !state.origin;
  start.hidden = state.paired;
  unlink.hidden = !(state.paired || state.pair || state.error);
  settings.hidden = !state.paired;
  if (state.paired) {
    const options = state.models.map(item => [item.id, item.displayName]);
    if (state.model && !state.models.some(item => item.id === state.model)) options.unshift([state.model, l("已停用的模型", "Unavailable model")]);
    choices(model, [["", l("账户或站点默认", "Account or site default")], ...options], state.model);
    choices(language, [["", l("使用账户目标语言", "Use account target language")],
      ...LANGUAGES.map(item => [item.code, item.nativeName])], state.language);
    glossary.checked = Boolean(state.glossary);
    glossary.disabled = !state.capabilities?.glossary;
    glossaryNote.textContent = state.capabilities?.glossary
      ? l("只匹配当前账号、源语言、目标语和原文中出现的术语；由译桌服务器选择性注入。", "Only matching terms for this account, language pair and source text are selected by the TransStack server.")
      : l("当前实例尚未提供此能力。基础翻译仍可使用。", "This instance does not offer this capability yet. Basic translation still works.");
  }
}
async function showShortcuts() {
  if (!browser.commands?.getAll) return;
  try {
    const all = await browser.commands.getAll();
    const names = {
      "translate-selection": l("翻译选区", "Translate selection"),
      "translate-paragraph": l("翻译指针/焦点段落", "Translate paragraph at pointer or focus"),
      "toggle-article": l("正文模式 / 恢复原文", "Article mode / restore original"),
    };
    shortcuts.replaceChildren(...all.filter(item => names[item.name]).map(item => {
      const row = document.createElement("div");
      const label = document.createElement("span"), key = document.createElement("kbd");
      label.textContent = names[item.name];
      key.textContent = item.shortcut || l("未分配", "Unassigned");
      row.append(label, key);
      return row;
    }));
  } catch { /* Browser shortcut settings still open separately. */ }
}

async function work(run, message) {
  if (busy) return;
  busy = true;
  note.textContent = "";
  error.textContent = "";
  try {
    const result = await run();
    await refresh();
    note.textContent = typeof message === "function" ? message(result) : message;
  } catch (failure) { error.textContent = userMessage(failure.message); }
  finally { busy = false; }
}

byId("save").addEventListener("click", () => void work(async () => {
  const value = parseOrigin(origin.value);
  const pattern = hostPermission(value);
  const origins = { origins: [pattern] };
  if (!await browser.permissions.request(origins)) throw new Error("host_permission");
  try { await rpc("configure", { origin: value }); }
  catch (failure) {
    if (!state?.origin || hostPermission(state.origin) !== pattern) await browser.permissions.remove(origins).catch(() => {});
    throw failure;
  }
  origin.value = value;
}, l("已连接到此实例。", "Connected to this instance.")));
byId("test").addEventListener("click", () => void work(() => rpc("test"), l("连接成功。", "Connection verified.")));
start.addEventListener("click", () => void work(() => rpc("startPair"), l("已在新标签页打开授权。", "Approval opened in a new tab.")));
finish.addEventListener("click", () => void work(() => rpc("finishPair"), l("配对成功。", "Paired successfully.")));
unlink.addEventListener("click", () => void work(() => rpc("disconnect"), revoked => revoked
  ? l("已解除本机配对。", "This device is disconnected.")
  : l("已清除本机配对。请在译桌网页撤销该设备。", "Local pairing was cleared. Revoke the device on the TransStack website.")));
byId("apply").addEventListener("click", () => void work(() => rpc("choices", {
  model: model.value, language: language.value, glossary: glossary.checked,
}), l("已保存。", "Saved.")));
byId("shortcuts-open").addEventListener("click", async () => {
  try {
    if (!browser.commands?.openShortcutSettings) throw new Error("unsupported");
    await browser.commands.openShortcutSettings();
  } catch {
    shortcutNote.textContent = l("请打开 chrome://extensions/shortcuts（Chrome/Edge）或 about:addons → 管理扩展快捷键（Firefox）。若无法分配，请使用右键菜单或弹窗按钮。",
      "Open chrome://extensions/shortcuts (Chrome/Edge) or about:addons → Manage extension shortcuts (Firefox). If a chord is unavailable, use the context menu or popup buttons.");
  }
});
void refresh().catch(failure => { error.textContent = userMessage(failure.message); });
void showShortcuts();
