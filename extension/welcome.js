import { browser, l, userMessage } from "./platform.js";
import { app, rpc } from "./ui.js";

const title = l("译桌网页翻译已安装", "TransStack Web Translation is installed");
app.querySelector("h1").lastChild.textContent = title;
document.title = title;
const cards = [
  l(["正文双语", "逐段阅读原文与译文，随时恢复原文。"], ["Bilingual articles", "Read each original paragraph with its translation and restore the original at any time."]),
  l(["划词翻译与查词", "开启当前页的划词按钮，再选中你想了解的内容。"], ["Selection and dictionary", "Enable the selection button on the current page, then select text to translate or look up."]),
  l(["平台与网站规则", "在 X、YouTube、GitHub、Reddit 或 Discord 主动翻译当前视图；也可以为其他网站选择正文区域并保存规则。"],
    ["Platforms and site rules", "Translate the current view on X, YouTube, GitHub, Reddit or Discord when you ask; or pick a content region and save a rule for another site."]),
  l(["YouTube 已显示字幕", "打开字幕后主动开始。只读取当前显示的字幕并同步叠加，不下载字幕文件，也不上传视频或音频。"],
    ["Displayed YouTube captions", "Start after captions are visible. Only displayed cues are read and overlaid; no subtitle files are downloaded and no video or audio is uploaded."]),
  l(["PDF 工作台", "在译桌网站手动选文件。内置 PDF 阅读器无法使用正文翻译。"], ["PDF workbench", "Choose the file on your TransStack website. Article translation is unavailable in the built-in PDF viewer."]),
];
const article = [
  ["The old library opens its garden every Saturday. Neighbours bring books and share a table under the trees.", "老图书馆每周六开放花园。邻居们带着书来，在树下一起用一张桌子。"],
  ["At noon, a volunteer rings a small bell. Readers trade a book before heading home.", "中午，志愿者摇响小铃铛。读者们交换一本书，然后回家。"],
];
const instructions = l("打开普通网页，在扩展弹窗选择要翻译的正文、当前视图或字幕。所有翻译都需要你主动开始；默认不启用悬停触发，也不会拦截 Ctrl/⌘+F 或 Ctrl/⌘+C。",
  "Open an ordinary webpage and choose the article, current view or captions to translate from the extension popup. Nothing starts by itself; hover translation is off and Ctrl/⌘+F or Ctrl/⌘+C is never intercepted.");

app.insertAdjacentHTML("beforeend", `
  <p>${l("保留网页原文，在每段下面显示译文。", "Keep the original webpage and show its translation beneath each paragraph.")}</p>
  <div class="actions">
    <button type="button" class="primary" id="connect">${l("连接我的译桌", "Connect my TransStack")}</button>
    <button type="button" id="show-demo" aria-controls="demo" aria-expanded="false">${l("先看双语示例", "Preview bilingual reading")}</button>
    <button type="button" id="skip">${l("稍后设置", "Set up later")}</button>
  </div>
  <div class="features">${cards.map(([heading, text]) => `<section><h2>${heading}</h2><p>${text}</p></section>`).join("")}</div>
  <section id="demo" hidden>
    <h2 tabindex="-1">${l("本地双语示例", "Offline bilingual example")}</h2>
    <p><strong>${l("预置示例，不调用模型、不消耗额度。", "Prewritten example. No model calls or quota use.")}</strong></p>
    <div class="actions" role="group" aria-label="${l("示例显示模式", "Example display mode")}">
      <button type="button" data-mode="original" aria-pressed="false">${l("原文", "Original")}</button>
      <button type="button" data-mode="bilingual" aria-pressed="true">${l("双语", "Bilingual")}</button>
      <button type="button" data-mode="translation" aria-pressed="false">${l("译文", "Translation")}</button>
    </div>
    <article>${article.map(([en, zh]) => `<p lang="en" data-original>${en}</p><p lang="zh-CN" data-translation>${zh}</p>`).join("")}</article>
    <button type="button" id="word" aria-controls="definition" aria-expanded="false">${l("试试划词 · volunteer", "Try a lookup · volunteer")}</button>
    <p id="definition" hidden>${l("volunteer · 志愿者，自愿提供帮助的人。", "volunteer · Someone who offers to help.")}</p>
  </section>
  <section>
    <h2>${l("连接 Server 版", "Connect the Server edition")}</h2>
    <p>${l("在扩展设置填写你或团队的完整 HTTPS 地址，保存并授权访问。在网站登录并核对账号和配对编号，再返回扩展设置完成配对。",
      "Enter your or your team's full HTTPS origin in extension settings, then save and allow access. Sign in to the site, check the account and pairing code, and return to extension settings to finish pairing.")}</p>
    <p>${l("Local 个人版不支持设备配对。", "The Local edition cannot pair devices.")}
      <a href="https://github.com/Atomic994/TransStack/blob/main/docs/DEPLOYMENT.md" target="_blank" rel="noreferrer">${l("Server 部署说明", "Server deployment guide")}</a>
    </p>
    <p id="connection" role="status"></p>
    <div id="paired-actions" class="actions" hidden>
      <button type="button" id="try" class="primary">${l("试一次网页双语翻译", "Try bilingual webpage translation")}</button>
      <button type="button" id="done">${l("我知道了", "Done")}</button>
    </div>
    <p id="try-help" hidden>${l("示例会在普通 HTTPS 标签页打开，只有你主动开启正文翻译才会调用模型。",
      "The example opens in an ordinary HTTPS tab. The model runs only after you turn on article translation.")}</p>
    <p id="shortcut" class="muted"></p>
    <p id="completion" role="status"></p>
    <p id="result" role="status"></p>
  </section>
  <section><h2>${l("放在工具栏", "Keep it on the toolbar")}</h2><p id="pin"></p></section>
`);

const byId = id => document.getElementById(id);
const pin = /Firefox\//i.test(navigator.userAgent)
  ? l("打开 Firefox 的扩展菜单，在译桌旁选择「固定到工具栏」。", "Open Firefox's Extensions menu and choose Pin to Toolbar next to TransStack.")
  : /Edg\//i.test(navigator.userAgent)
    ? l("打开 Edge 的扩展菜单，选择在工具栏中显示译桌。", "Open Edge's Extensions menu and choose Show in toolbar for TransStack.")
    : l("打开 Chrome 的扩展菜单，点击译桌旁的图钉。", "Open Chrome's Extensions menu and select the pin next to TransStack.");
byId("pin").textContent = pin;
const feedback = byId("result");

byId("show-demo").addEventListener("click", () => {
  byId("demo").hidden = false;
  byId("show-demo").setAttribute("aria-expanded", "true");
  byId("demo").querySelector("h2").focus();
});
for (const button of app.querySelectorAll("[data-mode]")) {
  button.addEventListener("click", () => {
    const mode = button.dataset.mode;
    for (const option of app.querySelectorAll("[data-mode]")) option.setAttribute("aria-pressed", String(option === button));
    for (const paragraph of app.querySelectorAll("[data-original]")) paragraph.hidden = mode === "translation";
    for (const paragraph of app.querySelectorAll("[data-translation]")) paragraph.hidden = mode === "original";
  });
}
byId("word").addEventListener("click", () => {
  const definition = byId("definition");
  definition.hidden = !definition.hidden;
  byId("word").setAttribute("aria-expanded", String(!definition.hidden));
});
byId("connect").addEventListener("click", () => void browser.runtime.openOptionsPage().catch(() => {
  feedback.textContent = l("请从扩展弹窗打开「扩展设置」。", "Open Extension settings from the extension popup.");
}));
for (const id of ["skip", "done"]) {
  byId(id).addEventListener("click", () => void rpc("skipGuide").catch(() => {}).finally(() => window.close()));
}

let refreshId = 0;
let trying = false;
async function refresh() {
  const id = ++refreshId;
  try {
    const state = await rpc("guideStatus");
    if (id !== refreshId) return;
    byId("paired-actions").hidden = byId("try-help").hidden = !state.paired;
    byId("connection").textContent = state.paired
      ? l(`已配对 · ${state.username} · ${state.origin}`, `Paired · ${state.username} · ${state.origin}`)
      : state.error ? userMessage(state.error) : l("尚未配对", "Not paired yet");
    byId("shortcut").hidden = !state.paired;
    byId("completion").textContent = state.completed ? l("首次双语翻译成功。", "First bilingual translation completed.") : "";
  } catch (error) {
    if (id === refreshId) {
      byId("paired-actions").hidden = byId("try-help").hidden = true;
      byId("completion").textContent = "";
      byId("connection").textContent = userMessage(error.message);
    }
  }
}
byId("try").addEventListener("click", async () => {
  if (trying) return;
  trying = true;
  const button = byId("try");
  button.disabled = true;
  try {
    const { opened } = await rpc("openGuideExample");
    feedback.textContent = opened ? instructions : l("此 Server 没有内置示例。", "This server has no built-in example.") + " " + instructions;
  } catch (error) {
    await refresh();
    feedback.textContent = userMessage(error.message);
  } finally {
    trying = false;
    button.disabled = false;
  }
});
void browser.commands.getAll().then(commands => {
  const chord = commands.find(command => command.name === "toggle-article")?.shortcut;
  byId("shortcut").textContent = chord
    ? l(`当前正文快捷键 · ${chord}。也可使用弹窗的「当前页 → 翻译正文」。`, `Assigned article shortcut · ${chord}. The popup also offers Current page → Translate article.`)
    : instructions;
}).catch(() => { byId("shortcut").textContent = instructions; });
window.addEventListener("focus", () => void refresh());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void refresh();
});
void refresh();
