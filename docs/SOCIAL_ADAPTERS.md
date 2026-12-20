# 多平台网页适配器

多平台适配器用于在用户已经打开的公开网页中，主动翻译当前视图里的帖子、评论、说明或字幕。它不监听时间线，不在页面加载时自动翻译，也不读取私信、Cookie、登录 token、隐藏内容或整页 HTML。当前扩展版本为 `0.7.7`，只支持已配对的 TransStack Server；Local 个人版不能使用。

## 支持的平台

| 平台 | 适配范围 | 默认排除 |
| --- | --- | --- |
| X / Twitter | `x.com`、`twitter.com` 的可见帖子、引用和回复 | `/messages`、`/i/chat`、设置页、私信对话框、隐藏节点、表单和代码块 |
| YouTube | 视频标题、可见描述、评论和当前已显示字幕 | 历史、账号、登录、Premium 页面、聊天室、隐藏节点和代码块；字幕细节见 [YouTube 字幕](YOUTUBE_CAPTIONS.md) |
| GitHub | Issue、Discussion、Pull Request、README 和评论正文 | 设置、通知、消息、登录页、代码块、表格、表单和隐藏节点 |
| Reddit | 帖子标题/正文和评论树 | 私信、聊天、设置、账号、登录页、表单和隐藏节点；代码块和引用块默认跳过，可在平台设置中关闭跳过 |
| Discord 网页版 | 当前公开频道中可见的消息 | `/channels/@me` 私信、登录/设置/开发者页面、隐藏节点和代码块 |

适配器定义位于 `extension/v10.js`，平台页面脚本位于 `extension/platform-content.js`，YouTube 使用独立的 `extension/youtube-content.js`。选择器基于语义属性（例如 `article[data-testid="tweet"]`、`shreddit-post`、`li[id^="chat-messages-"]`），但仍会受真实网站 DOM 改版影响。

## 启动与确认

1. 在受支持的页面打开扩展弹窗，进入「当前页」。
2. 选择「翻译当前视图」「翻译全部可见内容」；YouTube 另有「翻译已显示字幕」。
3. 扩展先预览预计条目数和字符数。默认开启确认，用户取消时不会发送请求。
4. 确认后才注入平台脚本并创建任务。页面滚动、切换标签或打开页面本身不会自动开始翻译。

平台设置位于扩展设置页，可为每个平台分别配置：

- 启用/停用；
- 源语言（自动检测或手动指定）和目标语言；
- 双语或只看译文；
- 开始前确认；
- 最多条目数（1–60）和字符数（500–50,000）；
- 是否包含回复/评论；
- 是否翻译可见图片中的文字（默认关闭）；
- 是否跳过代码块；Reddit 另有是否跳过引用块（均默认开启）；
- 清除翻译缓存、停止并恢复所有页面原文。

## 条目操作与队列

- 每个帖子、评论或页面条目可切换原文、双语、译文，并可复制、重译、停止、继续、重试、撤销和恢复原文。
- 内容签名由平台、条目 ID、源/目标语言、内容 hash、图片 hash 和术语版本组成。DOM 重渲染后同一节点复用译文；内容编辑后签名变化并重新翻译；重复节点不会重复发送。
- 页面导航、标签页关闭、账号/实例/模型/语言变化、撤销配对或后台重启会清理任务、缓存和扩展节点。
- 停止只取消当前批次；结果未知的请求不会自动重放，用户显式点击重试/继续后才重新提交。
- 服务器按任务类型分别计量：社交内容使用 `social_post`，YouTube 字幕使用 `caption_batch`，自定义规则使用 `custom_region`。服务器缺少 `taskTypes` capability 时，扩展不发送该字段以兼容旧服务器。

## 隐私边界

扩展只把用户在预览确认后可见且被适配器选中的文本发送到已配对的 TransStack 服务器。它不读取私信、Cookie、登录 token、隐藏节点、表单、代码块或整页 HTML；不下载 YouTube 字幕文件，不上传视频或音频。图片 OCR 默认关闭，开启后只发送可见图片的压缩数据。页面 URL 只用于本地判断平台、私密路径和规则匹配，不进入翻译请求正文。

## 验证与未验证项

`tests/v10-core.test.ts` 覆盖五个平台的 URL 匹配、私密路径拒绝、选择器约束、内容 hash 和条目签名。`tests/browser/extension_v10_acceptance.py` 在 Chrome、Edge、Firefox 中加载合成 fixture，验证主动确认、可见文本、排除隐藏/代码/表单/回复、停止不自动重放、重译、撤销、重开、恢复、虚拟 DOM 重用和编辑后重译。

当前 fixture 报告为 `artifacts/extension-v10-acceptance/final-browser-acceptance.json`（本地未跟踪），每个浏览器记录 62 项检查，并标记 `fixtureOnly: true`、`liveSitesVerified: false`。另在 Chrome、Edge、Firefox 对未登录的 GitHub README、GitHub Issue 和 YouTube 公开视频页做了只读 smoke，均验证了适配器识别、预览、请求、叠加和恢复原文；报告为 `live-github-*.json`、`live-github-issue-*.json` 与 `live-youtube-*.json`。这些结果不覆盖 YouTube 已显示字幕，也不覆盖 X、Reddit、Discord 登录态、SPA 改版、无限滚动和不同语言页面；上架或大范围使用前应在真实站点抽查并记录结果。
