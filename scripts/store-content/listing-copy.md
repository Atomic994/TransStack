# TransStack 网页翻译 · 商城介绍文案（{{VERSION}}）

本文件供 Chrome Web Store、Microsoft Edge 加载项和 Firefox AMO 直接复制。所有功能描述对应 `{{VERSION}}` 正式候选包，不包含未实现的功能。

## 字段速查

| 字段 | 中文 | English | 说明 |
| --- | --- | --- | --- |
| 扩展名称（manifest，三店共用） | 译桌网页翻译 · TransStack | 同左 | 与包内 `manifest.json` 保持一致 |
| Manifest 简短描述（Chrome / Edge） | 见下方中文翻译（仅供参考） | {{SUMMARY_EN}} | {{SUMMARY_LENGTH}} / 132 字符；由 `manifest.json` 的 `description` 决定，后台上传后不可单独修改 |
| Firefox AMO Summary | 连接你自建的译桌服务器，主动翻译选区、正文、社交帖子与已显示字幕，并保留原文。 | Translate selections, articles, social posts and displayed captions through your own TransStack server, while keeping the original. | 均低于 250 字符；AMO 后台可独立填写 |
| 详细描述 | 见「共用详细描述」中文 | See English shared description | 三店通用 |

> Chrome Web Store 与 Edge 的简短描述来自包内 `manifest.json`，当前正式包为英文，长度 {{SUMMARY_LENGTH}} / 132。中文详细描述可直接用于中文商品页。若希望 Chrome / Edge 也显示中文简短描述，需要在上传前修改 manifest 的 `description` 或增加本地化；不要在后台把它改成与包内不一致的内容。

## 共用详细描述

### 中文（Chrome / Edge / Firefox 通用）

译桌网页翻译是 TransStack Server 版的浏览器搭档，让你自己决定什么时候翻译、翻译什么，并把原文留在页面上。

使用前，请先部署 TransStack Server（Docker + SQLite 或 Cloudflare Workers + D1），启用网页扩展，然后在扩展设置中填写实例地址、授权访问并完成设备配对。Local 个人版不支持扩展配对。

**功能**

- **输入翻译**：在弹窗输入或粘贴文字，点击「翻译」或按 Ctrl/⌘ + Enter 才会发送。可停止、复制、清空；关闭弹窗不会中断正在运行的任务，重新打开可继续查看进度。
- **划词翻译与查词**：选中文字后，可通过右键菜单或在本标签页显式启用的浮动工具条进行翻译、查词。附带所在原句和保存到生词本都需要分别确认；查词与正文翻译可以并行。
- **正文双语**：在弹窗「当前页」显式开启后，随滚动按视口逐段处理正文。支持只看原文、双语、只看译文三种模式，以及停止、继续、重试失败段和恢复原文。
- **段落快捷翻译**：可按住可配置的 Ctrl/⌘ 修饰键点击段落，或使用右键与快捷键。默认关闭纯悬停触发，不拦截 Ctrl/⌘+F、Ctrl/⌘+C 或普通链接点击。
- **多平台适配**：在 X/Twitter、YouTube、GitHub、Reddit 和 Discord 网页版主动翻译当前视图。帖子与评论支持原文、双语、译文、复制、重译、停止、恢复和撤销；不读取私信、Cookie、token、隐藏内容或整页 HTML。
- **自定义网站规则**：用区域选择器或 CSS selector 预览并保存域名/路径规则，支持编辑、停用、删除、恢复默认和 JSON 导入导出。代码、表单、密码与支付区域默认排除；规则失效或匹配过多时暂停并要求重新选择。
- **YouTube 已显示字幕**：只有你打开字幕后主动开始时，才读取播放器当前显示的字幕 cue、时间戳和语言状态，并同步叠加原文、双语或译文。不下载字幕文件，不上传视频或音频。
- **站点偏好**：按规范化站点保存源/目标语言、显示模式、是否禁用划选按钮或平台适配。保存偏好不会自动开始翻译。
- **PDF 翻译入口**：点击「PDF 翻译…」只打开已配对实例的固定 `/document` 文档工作台，由你在网站上手动选择本地 PDF。扩展不读取浏览器内置 PDF 阅读器、PDF 内容、路径或链接。
- **私人术语表（可选）**：当服务器与账号启用该能力时，由服务器按当前账号、语言对和原文选择性应用，不向页面发送完整术语表。

**隐私与安全**

扩展不内置模型 API 密钥，不投放广告，不建立浏览历史，也不把扩展翻译写入站点历史。只有你主动确认后，选中的文字、可见正文、公开帖子/评论或已显示字幕才会经你配置的 TransStack 服务器发送给该服务器启用的模型供应商。扩展不读取私信、Cookie 或页面登录 token，不上传视频、音频或字幕文件。站点偏好只保存规范化 origin 与语言/显示开关；自定义规则只保存域名、路径与 selector，不保存页面内容。

**使用要求**

需要可访问的 TransStack Server 实例，不是 Local 个人版。支持桌面版 Chrome 116+、Microsoft Edge 116+ 和 Firefox 140+。

### English (shared by Chrome / Edge / Firefox)

TransStack Web Translator is the browser companion for the TransStack Server edition. You decide when translation starts and what gets sent, while the original page stays in place.

Before use, deploy TransStack Server (Docker + SQLite or Cloudflare Workers + D1), enable the web extension, then enter the instance origin in extension settings, allow access, and pair this device. The Local personal edition does not support extension pairing.

**Features**

- **Input translation**: Type or paste text in the popup, then click Translate or press Ctrl/⌘ + Enter. Stop, copy, or clear the job. Closing the popup does not cancel a running job, and reopening it restores the progress.
- **Selection translation and lookup**: Translate or look up selected text from the context menu or from a selection toolbar that you enable for the current tab. Including the surrounding sentence and saving to vocabulary each require a separate confirmation. Selection lookup can run alongside article translation.
- **Bilingual articles**: Turn on article translation explicitly from Current page. Eligible paragraphs near the viewport are processed in batches as you scroll. Switch between Original only, Bilingual, and Translation only; stop, continue, retry failed paragraphs, or restore the original page.
- **Modifier paragraph translation**: Hold a configurable Ctrl/⌘ modifier and click a paragraph, or use the context menu or shortcut. Hover translation is off by default, and Ctrl/⌘+F, Ctrl/⌘+C and normal link clicks are never intercepted.
- **Platform adapters**: Explicitly translate the current view on X/Twitter, YouTube, GitHub, Reddit and Discord web. Posts and comments offer original, bilingual and translated views plus copy, retranslate, stop, restore and undo. The extension does not read direct messages, cookies, tokens, hidden content or the full page HTML.
- **Custom site rules**: Pick a region or enter a CSS selector, preview matches, and save a domain/path rule. Rules can be edited, disabled, deleted, reset, imported and exported as JSON. Code, forms, passwords and payment areas are excluded by default; stale or overly broad rules pause and ask you to choose again.
- **Displayed YouTube captions**: After you open captions and start translation, the extension reads only currently displayed cue text, timestamps and caption language state. Original, bilingual or translated captions follow playback; no subtitle file is downloaded and no video or audio is uploaded.
- **Site preferences**: Save source/target language, display mode, and selection or platform-adapter switches per normalized origin. Saving a preference never starts translation.
- **PDF entry**: PDF translation… opens only the paired instance’s fixed `/document` workbench. Choose a local PDF there. The extension does not read the browser’s built-in PDF viewer, your file, its path, or a link.
- **Private glossary (optional)**: When enabled on the server and account, matching terms are applied server-side for the current account, language pair, and source text. The full glossary never enters the page.

**Privacy and security**

The extension bundles no model-provider API keys, shows no ads, builds no browsing history, and does not write extension translations to site history. Only selected text, visible article paragraphs, public posts/comments, or displayed captions are sent through your configured TransStack server to its enabled model provider after you explicitly request translation. The extension does not read direct messages, cookies or page login tokens, and does not upload video, audio or subtitle files. Site preferences store only the normalized origin and language/display switches; custom rules store only domain, path and selector, never page content.

**Requirements**

A reachable TransStack Server instance is required (not the Local personal edition). Desktop Chrome 116+, Microsoft Edge 116+, and Firefox 140+ are supported.

## 各商店附加字段

### Google Chrome Web Store

- **名称 / 简短描述**：直接使用上传包中的值（见上表）。
- **详细描述**：复制「共用详细描述」的简体中文或 English。
- **类别建议**：Productivity（生产力）或 Tools（工具），按提交当天后台分类选择。
- **语言与地区**：默认英语；如需中文页面，可在商品详情中使用中文详细描述。
- **官网 / 支持网址**：由所有者提供；可暂时使用项目公开主页 `https://github.com/Atomic994/TransStack`，提交前确认可公开访问。
- **隐私政策网址**：将 `privacy-policy.en.md` 或中文版部署为公开 HTTPS 页面后填写；当前仅为草稿，不能留空。
- **单一用途说明（英文建议）**：`
  Translate text explicitly submitted or selected by the user, plus visible article paragraphs, public posts/comments, custom page regions and displayed captions the user chooses to translate, through the user's own paired TransStack server.
  `

#### Chrome / Edge 权限理由（英文，可直接粘贴）

| 权限 | 英文说明 |
| --- | --- |
| `activeTab` | Allows temporary access to the active tab only after the user clicks the toolbar button, uses an extension command, or chooses a context-menu item. Used to read the selected passage, visible article paragraphs, public posts/comments, chosen page region or displayed captions for the requested translation. |
| `scripting` | Injects the extension's bundled selection panel, article reader, platform controls, caption overlay or region picker only after the user requests that action. Used to display translation controls and results; no remote code is loaded or executed. |
| `contextMenus` | Adds right-click commands to translate a selection, look up a selected term, or translate the paragraph at the pointer when the user chooses them. |
| Optional host permission `https://*/*` | Used only to support self-hosted server hostnames chosen by the user. The extension requests a narrow per-origin permission such as `https://reader.example/*` only after the user enters that instance in settings, and verifies that exact origin is granted before each request. No host access is requested on install and there are no always-on host permissions. |

#### Chrome / Edge 数据使用声明

| 问题 | 回答 |
| --- | --- |
| 是否收集网站内容？ | 是。仅在你主动翻译、查词或保存生词本时，发送你确认的文字、可见正文、公开帖子/评论、所选区域或已显示字幕，以及相应语言/模型参数。不读取私信、Cookie、token、隐藏内容或整页 HTML，不上传视频、音频或字幕文件。 |
| 是否收集身份验证信息？ | 是。设备配对令牌保存在扩展来源的 IndexedDB 中，并作为请求授权发送给已配对服务器；不保存账号密码，不向网页脚本暴露令牌。 |
| 是否收集网页浏览记录或用户活动？ | 否。后台仅在本地读取当前标签页地址以判断是否可注入并匹配站点偏好或自定义规则；不保存历史记录，不发送页面 URL，不做分析追踪。自定义规则只保存域名、路径与 selector。 |
| 是否收集位置、财务、健康、个人通信或联系人信息？ | 否。 |
| 是否出售数据、用于广告、画像、信用、贷款或保险？ | 否。 |
| 传输给谁？ | 仅传给你配置并配对的 TransStack 服务器，再由该服务器传给它已启用的模型供应商；扩展本身不连接第三方模型服务。 |
| 远程代码？ | 否。所有脚本都打包在扩展中，使用 `script-src 'self'; object-src 'none'`，无 `eval` 或远程脚本。 |

#### Chrome 隐私规范认证项建议

- 数据仅用于单一用途：完成用户请求的翻译、查词、保存生词本和站点偏好。
- 不出售用户数据。
- 不将数据用于与扩展单一用途无关的目的。
- 不将数据用于判断信用度、贷款资格、信用或保险。

### Microsoft Edge 加载项

- **名称 / 简短描述**：直接使用上传包中的值（见上表）。
- **Description**：复制「共用详细描述」的简体中文或 English。官方要求 250–10,000 字符；两份共用描述均满足。
- **Extension logo**：上传 `microsoft-edge/assets/store-logo-300.png`（300 × 300）。
- **Screenshots**：上传 `microsoft-edge/assets/screenshots/` 中 5 张 1280 × 800 PNG。
- **Small promotional tile（可选）**：`microsoft-edge/assets/promo/promo-small-440x280.png`。
- **Large promotional tile（可选）**：`microsoft-edge/assets/promo/promo-large-1400x560.png`。
- **Search terms（可选，建议）**：`TransStack`, `webpage translator`, `bilingual reading`, `selection translation`, `网页翻译`, `双语阅读`。
- **权限与数据声明**：与 Chrome 相同，使用上方权限理由和数据使用声明。

### Firefox AMO

- **Name**：`译桌网页翻译 · TransStack`（与 manifest 一致）。
- **Summary（中文，≤ 250 字符）**：`连接你自建的译桌服务器，划词翻译、查词，并在保留原文的同时逐段阅读双语正文。`
- **Summary（English, ≤ 250 characters）**：`Translate selections, articles and notes through your own TransStack server.`
- **Description**：复制「共用详细描述」的中文或 English；AMO 支持基础 Markdown。
- **Categories（建议）**：Language Support（主要）、Productivity（次要）。
- **License**：MIT（仓库根目录 `LICENSE`）。
- **This add-on requires payment, non-free services or software, or additional hardware**：如实勾选；本扩展需要额外部署并运行 TransStack Server（开源软件）。
- **Data collection / consent**：与 manifest 的 `browser_specific_settings.gecko.data_collection_permissions` 保持一致，勾选/声明 `websiteContent` 与 `authenticationInfo`。不声明可选项。
- **Data collection explanation**：与上方 Chrome / Edge 数据使用声明一致。
- **Support email / website**：提交前补全可达的联系邮箱与支持页。
- **Privacy policy URL**：使用公开托管的英文或中文隐私政策 HTTPS 地址。
- **Notes for reviewers**：复制 `copy/reviewer-notes.md`，并补全隔离测试实例、测试账号与合成文章地址。
- **Signing**：上传的 ZIP 未签名，AMO 审核通过后由 Mozilla 签名；未签名包不能作为 Firefox 正式版永久安装包分发。
