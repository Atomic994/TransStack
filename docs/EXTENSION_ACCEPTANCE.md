# TransStack 网页翻译扩展验收记录（0.7.7）

基线为 `main` 提交 `e992c3c456c215ff388d99634ae5845d34fa2f88`，扩展与服务器在 `0.7.7` 中配套发布。本记录区分合成 fixture 验收与真实站点/真实供应商验收。

## 完成范围

- 保留划词翻译、右键/浮动按钮、正文逐段双语、原文/双语/译文、停止/继续/重试/撤销和固定 `/document` PDF 工作台入口；段落翻译支持可配置 Ctrl/⌘ 修饰键点击，默认不启用纯悬停，不拦截 Ctrl/⌘+F、Ctrl/⌘+C 或普通链接。
- 新增 X/Twitter、YouTube、GitHub、Reddit、Discord 网页版主动触发适配器。预览计数、确认、条目操作、去重、SPA/虚拟 DOM 重用、编辑后重译、停止不自动重放和恢复原文已接入。
- 新增自定义网站规则向导：区域选择器或 CSS selector、匹配预览、域名/路径规则、当前段落/区域全文、双语/译文、动态内容、编辑/停用/删除/恢复默认、JSON 导入导出、敏感区域排除、失效/过多匹配暂停和重新选择。
- 新增 YouTube 已显示字幕 P0：当前可见 cue、时间、轨道语言/字幕状态、时间线复用、暂停/跳转/变速/全屏、停止/继续/重试/恢复原字幕。P2 无字幕 ASR 未实现。
- 中文、英文、日文、韩文、法文、德文 fixture 互译和手动源语言覆盖通过；`E27`、`220–240 V`、`LS325` 术语 fixture 保留。
- 统一翻译任务增加 `selection`、`paragraph`、`article`、`social_post`、`custom_region`、`caption_batch` 类型；服务器 `0.7.7` 通过迁移 `0018_translation_task_types.sql` 按任务类型分别计量请求和字符额度。旧服务器缺少 `taskTypes` capability 时扩展省略该字段。
- 扩展 OCR 图片翻译默认关闭；显式开启后走服务器全站 OCR 配置，支持专用 OCR、AI OCR 兜底、协同策略和幂等请求。当前只验证了隔离合成响应。

## 已执行验证

| 命令 | 结果 |
| --- | --- |
| `npm run lint` | 通过 |
| `npx tsc -p tsconfig.server.json --noEmit` | 通过 |
| `npm test` | 68/68 通过 |
| `npm run test:integration` | 23/23 通过 |
| `npm run build` | 通过 |
| `npm run build:local` | 通过 |
| `npm run build:extension -- --dev` | 通过 |
| `npm run build:store` | 通过，重新生成三店上传包和素材 |
| `python tests/browser/store_package_smoke.py` | Chrome、Edge、Firefox 上传包均通过安装与加载 smoke test |

### 三浏览器 fixture 验收

`python tests/browser/extension_v10_acceptance.py --browser chrome --browser edge --browser firefox` 使用隔离预览服务和合成页面，三个浏览器各 62 项检查全部通过：

| 浏览器 | 版本 | 检查 | 报告标记 |
| --- | --- | --- | --- |
| Chrome | `159.0.8154.58` | 62/62 | `fixtureOnly: true`、`liveSitesVerified: false` |
| Microsoft Edge | `159.0.4402.72` | 62/62 | `fixtureOnly: true`、`liveSitesVerified: false` |
| Firefox | `161.0.1` | 62/62 | `fixtureOnly: true`、`liveSitesVerified: false` |

覆盖内容包括：段落修饰键和快捷键不冲突、五个平台可见文本、隐藏/代码/表单/私信排除、预览确认与模型/个人信息提示、条目复制/重译/停止/继续/撤销/恢复、虚拟 DOM 重用、编辑重译、规则向导/匹配过多暂停/JSON 导入导出/SPA 恢复、六语言和术语 fixture、YouTube 当前 cue/轨道语言/跳转/全屏/恢复、账号断开清理。报告位于 `artifacts/extension-v10-acceptance/final-browser-acceptance.json`（本地未跟踪）。

### 真实站点只读 smoke

使用公开、未登录页面在 Chrome、Edge、Firefox 各执行一次只读 smoke：

| 页面 | 浏览器 | 结果 |
| --- | --- | --- |
| GitHub 仓库 README：`https://github.com/Atomic994/TransStack` | Chrome、Edge、Firefox | 适配器识别、预览 1 个正文区域/4,786 字符、发出请求、渲染叠加、恢复原文均通过 |
| GitHub Issue：`https://github.com/microsoft/vscode/issues/1` | Chrome、Edge、Firefox | 适配器识别、预览 24 个条目/936 字符、发出请求、渲染叠加、恢复原文均通过 |
| YouTube 公开视频页：`https://www.youtube.com/watch?v=jNQXAC9IVRw` | Chrome、Edge、Firefox | 适配器识别、预览 1 个页面条目/13 字符、发出请求、渲染工具栏、恢复原文均通过 |

真实站点报告位于 `artifacts/extension-v10-acceptance/live-github-*.json`、`live-github-issue-*.json` 和 `live-youtube-*.json`（本地未跟踪）。为了在自动化标签页中模拟用户点击工具栏产生的临时站点访问，测试副本只添加了目标站点主机权限；正式上传包仍保持 `host_permissions: []`。这些结果验证了真实页面 DOM 的页面条目路径，不代表 YouTube 已显示字幕、X、Reddit、Discord 或所有页面形态已验收。

补充尝试未通过，未计入上述通过结果：Reddit 公开列表进入 “Prove your humanity” 验证页；X 公开主页停在登录墙；Discord 频道需要登录；YouTube 播放器可找到字幕按钮，但本轮两个公开视频均未渲染出可见 `.ytp-caption-segment`，因此没有发送字幕 cue。

### 正式上传包与商店素材

`npm run build:store` 在 `dist/store-release/0.7.7/` 生成三店上传包、图标、5 张 1280×800 截图、2 张宣传图、文案、隐私政策草稿、审核备注和 `checksums.json`。上传包 SHA-256：

| 商店 | 上传包 | SHA-256 |
| --- | --- | --- |
| Chrome Web Store | `dist/store-release/0.7.7/chrome-web-store/upload/transstack-0.7.7-chrome-web-store.zip` | `098a7e0a0fad92bc8615d844bffffcec83886cb21c0b3674e6ead600999f4f9e` |
| Microsoft Edge | `dist/store-release/0.7.7/microsoft-edge/upload/transstack-0.7.7-microsoft-edge.zip` | `098a7e0a0fad92bc8615d844bffffcec83886cb21c0b3674e6ead600999f4f9e` |
| Firefox AMO | `dist/store-release/0.7.7/firefox-amo/upload/transstack-0.7.7-firefox-amo.zip` | `c0703fcb0778703bb83236fe5ef522d63de2c294f37ca0c4b069f2bc4b49e995` |

Chrome 与 Edge 上传包字节一致。`python tests/browser/store_package_smoke.py` 已用最终上传包在 Chrome、Edge、Firefox 中完成加载、首装欢迎页、离线示例、弹窗、固定 PDF 入口、后台响应和 manifest 权限 smoke test。

## 未验证项与限制

- 真实 X/Twitter、Reddit、Discord 登录态和实时 DOM 未验收；本轮自动化分别遇到登录墙或反自动化验证。GitHub README、GitHub Issue 与 YouTube 视频页只完成了未登录只读 smoke，fixture 通过不等于真实网站选择器长期稳定。
- 真实 YouTube 已显示字幕轨道/语言元数据、直播/聊天、不同浏览器全屏布局未验收；当前字幕结果来自合成播放器 fixture，真实 YouTube 只验证了页面条目路径。
- 真实第三方 OCR 供应商、真实模型供应商、生产密钥和真实计费未验收；OCR 测试使用隔离模拟上游。
- 真实 HTTPS 审核实例、Docker+SQLite、Workers+D1、Vercel 前端+独立后端和最低版本 Chrome/Edge 116、Firefox 140 未在本轮实机运行；集成测试中的 workerd/D1 场景不等同于公网部署验收。
- Firefox 上传 ZIP 未签名，只能临时加载；商店提交、AMO 签名、公开隐私政策 URL、支持邮箱和审核账号仍由所有者完成。
- 自定义规则跨设备同步未实现，当前使用本地 JSON 导入导出；规则/平台真实网站 DOM 改版需要后续抽查。

## 复现

```sh
npm run lint
npx tsc -p tsconfig.server.json --noEmit
npm test
npm run test:integration
npm run build
npm run build:local
npm run build:extension -- --dev
python tests/browser/extension_v10_acceptance.py --browser chrome --browser edge --browser firefox
npm run build:store
python tests/browser/store_package_smoke.py
```

本记录只说明当前代码和本地构建的 fixture 验收结果；在真实站点、真实 OCR/模型和商店审核实例完成验证前，不应把本次扩展验收标记为真实站点上架验收完成。
