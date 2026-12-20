# 语音输入验收记录（0.7.7）

本次验收基于 2026-12-20 的本地 `main` 工作树，起点是软件版本 `0.7.6` 的提交 `aafb209`，随 `0.7.7` 发布。

## 实现范围

- 网页原文框左下角的语音入口仍由用户主动点击。停止录音后只转写一次，结果回填为可编辑原文，只有用户再次点「翻译」才发送翻译。
- Local 纯前端继续提示使用系统键盘听写，不持有管理员密钥，不请求语音 API。
- 自建入口命名为「自建 / OpenAI 兼容转写」，不绑定 New API。New API 只作为 `/v1/audio/transcriptions` 兼容网关之一。
- 管理页分为「自建兼容接口」「云端短句转写」「异步文件转写」。当前共 1 个自建预设、12 个云端短句预设和 4 个异步预设。
- 云端短句预设为 OpenAI GPT-Transcribe、Mistral Voxtral Mini Transcribe 3、ElevenLabs Scribe v3、腾讯云一句话识别、豆包语音、Deepgram Nova-3、阿里云百炼 Qwen3-ASR-Flash、百度智能云一句话识别、Azure AI Fast Transcription、讯飞语音听写、Google Cloud Speech-to-Text V2 Chirp 3 和 Amazon Transcribe Streaming。
- 异步预设为 AssemblyAI、Speechmatics、Soniox 和 Rev AI。它们按上传、提交、轮询、读取和尽力删除实现，不冒充同步短句接口。
- 每个预设都在管理中英双语帮助中列明参数、前置条件、返回值、异常处理和其他注意事项。
- 各厂商使用自己的原生协议：multipart、JSON/Base64、厂商签名 REST、二进制 WebSocket、JSON WebSocket 或 AWS SigV4 EventStream。只有真正的 OpenAI 兼容接口共用 multipart 路径。
- 云端转写默认关闭；一次只启用一个服务；失败映射为明确错误，不自动重试或切换厂商。
- 密钥只在服务端加密保存。原始录音不落库、不写文件、不进日志。异步厂商上传后的暂存与尽力清理单独披露。

## 自动化验收

最终工作树使用 Node.js 24 执行以下命令。

| 检查 | 结果 | 覆盖内容 |
| --- | --- | --- |
| `npm test` | **68/68 通过** | URL 与出站策略、音频容器和时长、全部厂商请求字段/鉴权/响应解析、豆包二进制与新版 `result[]`、错误帧、无传输不回退、异步上传/轮询/删除、无自动重试、全部预设双语调用备注，以及扩展与 OCR 回归 |
| `npm run test:integration` | **23/23 通过** | SQLite 与 workerd/D1 上的默认关闭、认证、同源、配置修订、并发、停用、密钥加密与隐藏、无历史落库、语音专用区域出站白名单、任务类型额度和通用出站边界 |
| `npx tsc -b && npx tsc -p tsconfig.server.json` | **通过** | 前后端类型检查 |
| 改动文件 ESLint | **通过** | 服务器、共享模块、管理页、备注与测试 |
| `npm run build` | **通过** | 生产前端与服务器产物 |
| `npx playwright test tests/e2e/speech-admin.spec.ts tests/e2e/voice-input.spec.ts` | **12/12 通过** | Chromium、Firefox、WebKit；三组预设、自建命名、全部选项、帮助说明、主动录音、可编辑回填、权限/取消与显式翻译 |

`tests/speech.test.ts` 的模拟契约覆盖：

- 豆包：WAV 分段、二进制请求帧、请求 ID/资源 ID、新版 `result[]` 响应、错误帧，以及缺少 WebSocket 传输时不回退。
- Deepgram、阿里云百炼、百度和 Azure：各自的原生鉴权、请求格式、字段、响应与限制。
- 讯飞：HMAC URL、AppID、PCM 40 ms 分包和结果拼接。
- Google：同步 V2 JSON、Base64 音频、语言代码和候选文本。
- Amazon：SigV4 预签名 URL、标准区域、PCM EventStream 编码、CRC 解码和按结果 ID 去重。
- AssemblyAI、Speechmatics、Soniox、Rev AI：只在内存上传，任务轮询，完成/失败清理，以及不重复提交计费请求。

## 已验证、模拟通过和未验证

| 项目 | 状态 | 证据与边界 |
| --- | --- | --- |
| 自建兼容协议、直连与 New API 转发 | **真实链路已验证（既有记录）** | 隔离 Docker HTTPS 和本地 workerd 曾连接 Windows 上的 `faster-whisper 1.2.1`、CTranslate2 Whisper Large V3 Turbo。真实音频覆盖英语 WebM/Ogg/碎片化 MP4、普通话、粤语、其他语言和混说。英语与短句基本通过；合成普通话的失真、粤语合成音及中英混说未达到文本质量目标。New API v1.0.0-rc.53 曾拒收 WebM，后续默认在浏览器内存中转 WAV。原始记录保存在本地测试产物中。 |
| Chrome、Edge 与桌面 WebKit 浏览器流程 | **真实浏览器 / 自动化已验证** | 既有 Chrome、Edge 原生 MediaRecorder 实跑覆盖停止、转写、编辑和手动翻译。本轮 Playwright 在 Chromium、Firefox、WebKit 对管理页和语音状态机 12/12 通过。 |
| 本地 workerd 出站 WebSocket 传输 | **模拟通过** | 临时本地 WebSocket 回显服务与 Wrangler/workerd Worker 通过 `fetch(..., { headers: { Upgrade: "websocket" } })` 收发成功，返回 `echo:workerd-ping`。这证明本机运行时的传输路径，不是 vendor 公网鉴权或生产 Worker 验证。 |
| OpenAI、Mistral、ElevenLabs、腾讯云 | **契约模拟通过；实网未验证** | 本机没有对应真实凭据。请求、响应和错误契约全部可测，但不能据此声称账户已开通或粤语准确率达标。 |
| 豆包、Deepgram、阿里云、百度、Azure、讯飞、Google、Amazon | **契约模拟通过；实网未验证** | 本机没有这些服务凭据。豆包、讯飞、Amazon 的本地 WebSocket 传输可用，但真实握手、账户权限、区域、语言代码和结果字段仍需实网样本确认。 |
| AssemblyAI、Speechmatics、Soniox、Rev AI | **契约模拟通过；实网未验证** | 上传、提交、轮询和清理路径均能测试；本机无凭据，真实留存、删除响应、模型访问和 50 秒预算内完成率未验证。 |
| oMLX + Qwen3-ASR / Whisper MLX | **未验证** | 本机没有可用 Apple Silicon oMLX 端点。既有实测使用 CTranslate2 Whisper，不是 oMLX。 |
| iPhone Safari 真机录音 | **未验证** | 已用真实碎片化 MP4/AAC-LC 容器在服务端验证，并用桌面 WebKit 验证状态机；真实 iPhone 的权限弹框、锁屏、前后台切换、MediaRecorder 时序与录音后回填仍需设备。 |
| Android Chrome 真机录音 | **未验证** | 桌面 Chromium 不能替代真实移动设备的麦克风与系统听写行为。 |
| 正式 Cloudflare 到第三方厂商 | **未验证** | 本地 workerd 只验证传输。生产账户的出站 WebSocket、区域端点 DNS/配额、防火墙、计费和厂商留存需部署后用真实凭据测试。 |

## 真实音频验收记录

既有真实推理验收使用合成或公开授权音频，不包含个人录音。

| 样本或路线 | 已观察到的情况 |
| --- | --- |
| 英语 WAV、WebM/Opus、Ogg/Opus、碎片化 MP4/AAC，经自建 Whisper | 返回预期句子；MP4/AAC 是 Safari 常用容器组合。 |
| 英语 WebM/Opus、MP4/AAC 经 New API | 原实现成功；该版本拒收 WebM，因此兼容网关默认启用内存 WAV 转换。 |
| Microsoft Huihui 合成普通话，经自建与 New API | 返回预期短句，标点略有差异。属于离线合成语音。 |
| 公开人声粤语「你好」，经自建与 New API | 成功识别这一条短语。证据范围有限，不能外推到整段粤语。 |
| 合成粤语、中英混说、多语短句 | 已暴露出合成发音失真、漏掉混说片段等质量问题，未标为质量通过。 |
| Chrome、Edge 原生录音 | 浏览器内转 WAV、停止录音、服务器转写、回填原文、编辑期间不自动翻译、点击后翻译均跑通。 |
| Local 个人版 | 点击语音入口显示系统键盘听写提示，手动输入正常，语音 API 请求数为 0。 |

这些既有记录用于保留真实推理和格式证据。本轮新增厂商没有真实凭据，因此只增加自动化契约，不把模拟结果写入“实网通过”。

## 已知限制

- Google 预设填写临时 OAuth Access Token，未实现 Service Account JWT 自动换取。Amazon 预设只支持长期 Access Key/Secret，未支持临时 Session Token。
- 异步服务用 50 秒上游预算完成测试样例；更长文件可能先超时。超时后会尝试删除，但厂商可能在接收后继续处理或按其政策留存。
- 豆包开放平台接口与消费者使用的“豆包输入法”不是同一个接口。实现没有逆向或抓取输入法内部协议。
- 部分新增厂商的默认模型或区域端点需要以账户实网结果再次核对。未接通时配置仍能通过契约测试，不能代替真实账号验收。
- 语音专用固定域名和动态区域域名只由语音专用校验器放行，不会扩大文字模型和 OCR 的通用 Worker 出站白名单。

## 回滚

在「站点管理 → 语音识别」关闭当前服务即可恢复为不转写，保留已有配置和密钥。回退代码镜像或 Worker 时保留 D1/SQLite 和 `PROVIDER_MASTER_KEY`；不要删除 `0017_speech.sql` 对应的表。文字翻译、现有 OCR/PDF 链路、扩展配对与 Local 模式不依赖语音服务启用。
