# 网页文字翻译的语音输入

Server 版在原文框左下角提供「语音输入」。点击后再开始录音，停止后由服务器转写并回填为可编辑原文。只有用户点击「翻译」才会发送翻译请求。录音、转写和校对期间自动翻译暂停；若原文或目标语言在录音期间发生变化，界面会先让用户选择追加或替换。

Local 纯前端版不调用转写 API，也不持有任何服务端密钥。点击语音入口后会提示使用系统键盘听写，例如 iPhone 键盘上的麦克风。

## 隐私与失败行为

- 云端转写默认关闭，当前服务仍是唯一默认项。管理员可把其他已测试配置标记为供用户在翻译页选择；保存或测试配置不会自动启用，失败也不会改用另一家服务。
- 原始录音只在当前请求的内存中处理。TransStack 不把录音或未提交的转写写入 SQLite、D1、文件、浏览器持久存储、历史或日志。
- 厂商密钥只保存在服务端，并用实例的 `PROVIDER_MASTER_KEY` 加密。管理接口只返回是否已经配置密钥，不返回密钥内容。
- 服务器先检查容器、编码、音轨、时长和实际字节数，再按所选厂商的原生协议发起一次请求。上游失败会映射为鉴权、额度、格式、静音或超时错误，不会自动重试或跨厂商回退。
- 单次录音最多 30 秒、5 MiB。每账号每分钟最多 8 次，同一账号同一时间最多 1 个请求，全站同时最多 4 个。上游请求预算为 50 秒，网页请求总预算为 65 秒。
- 浏览器支持 MP4/AAC-LC、WebM/Opus、Ogg/Opus 和 16 bit PCM WAV。需要 PCM WAV 的原生厂商由浏览器在内存中转换；转换不会写入磁盘。

异步厂商会在各自的云端暂存上传文件。TransStack 在完成、失败或超时后会尽力发送删除请求，但不能保证厂商立即删除；长任务还可能先超过本服务的 50 秒语音上游预算。接入前应按实际账号核对厂商留存、区域、计费和清理政策。

## 管理员配置

1. 使用 HTTPS 打开 Server 站点，进入「站点管理 → 语音识别」。
2. 添加配置并选择下表中的服务。状态、密钥和协议细节都保存在服务器端。
3. 填写端点、实际模型或资源 ID 以及凭据。只有自建兼容服务的密钥可留空。选定厂商的端点、模型、区域和限制不能按另一家厂商的格式猜测。
4. 自建兼容服务可点击「发现模型」：服务器从同一受信端点读取 `/v1/models`，列出语音识别候选和其他模型；点击「导入模型」会把所选 ID 填入当前配置，密钥不会返回浏览器。保存后仍需执行音频测试。
5. 点击「测试合成音频」。管理页会先显示处理方和可能产生费用的确认，再向服务提交仓库内的公开合成英语 WAV。核对返回文字。
6. 将已测试的配置设为当前服务，或勾选「允许用户在翻译页选择此服务」。当前服务可重命名；「克隆」会创建未启用副本。完整编辑当前配置前仍需先停用。

管理页在每个预设旁提供中英双语调用备注，覆盖参数、前置条件、返回值、异常处理和容易出错的限制。页面显示的是代码支持的 presets。除已有自建直连/网关实跑记录外，新增和原有闭源预设的当前状态是“协议契约模拟通过”，不能当作真实厂商账号已开通或实网通过。

### 自建 / OpenAI 兼容转写

该预设只表示实现 `POST /v1/audio/transcriptions` 的 multipart 接口。它适用于 oMLX、Qwen3-ASR、Whisper、Speaches、faster-whisper 和其他兼容服务，不绑定 New API。New API 仅是可选的转发网关之一。

- 地址可填以 `/v1` 结尾的基址，也可填完整的 `/v1/audio/transcriptions` 路径；可有反向代理路径前缀。
- `model` 必填，且要填上游实际列出的模型 ID。`file` 必填，上传的是服务端已经检查过的音频。
- 有鉴权时填写上游 Bearer Key。使用网关时填网关签发的客户端 Key，再在网关渠道中配置最终上游。
- 默认只发送 `file`、`model` 和适用的 `language`。只有上游确实接受 `language` 才启用语言提示；只有确实接受 `yue` 时才启用粤语提示。
- 「处理类型」用于向用户披露最终处理方。自建、网关或托管服务失败时都只显示错误，不自动切换。
- 不能解析 WebM 或 Ogg 的兼容网关可在浏览器内先转成 WAV。此转换只影响发送格式，不改变“一次转写只调用一次上游”的规则。

先用同一份音频分别验证自建直连和可选的 New API 转发，不要把 New API 的存在当成自建服务的定义。oMLX + Qwen3-ASR 或 Whisper MLX 可在 Apple Silicon 上加载模型后用它公布的模型 ID 接入；oMLX 仍需提供可从 TransStack 所在环境访问的 HTTPS 入口。合成英语 WAV 位于 `public/voice-test.wav`，其余样本见 [语音样本](../tests/fixtures/speech/README.md)。

### 云端短句转写

| 服务与默认模型 | 原生协议、参数与前置条件 | 注意 |
| --- | --- | --- |
| OpenAI · `gpt-transcribe` | Bearer + multipart 到固定转写端点；`file`、`model` 必填，显式语种使用 `languages[]`。读取 `text`，仅一个候选时读取 `languages[0].code`。需要模型权限、额度和计费权限。[接口](https://developers.openai.com/api/docs/guides/speech-to-text) | 不把 OpenAI 可选字段发送给其他兼容服务，也不把自建 Whisper 配到此预设。 |
| Mistral · `voxtral-mini-transcribe-3-0` | Bearer + multipart；发送 WAV，只使用模型支持的两字母语言提示。读取 `text` 和可确认的 `language`。需要 Mistral Key 和模型权限。[接口](https://docs.mistral.ai/studio/audio/speech-to-text/transcribe-files) | 浏览器先转成 WAV。失败时不改用 OpenAI。 |
| ElevenLabs · `scribe_v3` | `xi-api-key` + multipart；`model_id`、可选 `language_code`。读取 `text`、`language_code` 和置信度。需要 Scribe v3 账户权限。[接口](https://elevenlabs.io/docs/api-reference/speech-to-text/convert) | 符合资格的 Enterprise 可显式发送 `enable_logging=false`；普通账号不能把该请求当成已获准零留存。 |
| 腾讯云 · `SentenceRecognition` | SecretId 和 SecretKey 做 TC3 签名，JSON 中发送 Base64 的 16 kHz 单声道 PCM WAV。普通话和粤语使用不同引擎，必须显式选择原文语言。读取 `Response.Result`。[接口](https://cloud.tencent.com/document/api/1093/35646) | 编码后数据受接口约 3 MB 上限约束。粤语准确率必须用真实样本验证。 |
| 豆包语音 · `bigmodel` | 结束录音后建立一次出站 WebSocket，使用 `X-Api-Key` 和资源 ID；请求和音频采用厂商二进制帧。发送 16 kHz 单声道 WAV，语言可选。读取完整结果并取最终 `result[].text`。需要开通资源并选择 duration 或 concurrent 资源 ID。[接口](https://www.volcengine.com/docs/6561/1354868) | 这是火山引擎开放平台接口，不等同于“豆包输入法”的内部接口。部署环境必须支持出站 WebSocket。 |
| Deepgram · `nova-3` | `Authorization: Token`，向 `/v1/listen` POST 原始 WAV；模型和语言放在查询参数。读取 `results.channels[0].alternatives[0].transcript`。[语言与模型](https://developers.deepgram.com/docs/models-languages-overview) | 自动多语使用 `multi`，不保证粤语；粤语单独发送 `zh-HK` 提示，仍要实测。 |
| 阿里云百炼 · `qwen3-asr-flash` | Bearer + JSON，`input_audio.data` 为 Base64 Data URI，不是 OpenAI multipart。读取 `choices[0].message.content`。填写工作空间区域的兼容模式端点。[接口](https://www.alibabacloud.com/help/en/model-studio/qwen-asr-api-reference) | 托管 `qwen3-asr-flash` 与自建 Qwen3-ASR 模型不同；自动语种时不发送 `language`。 |
| 百度智能云 · `qianfan-asr-v1` | Bearer + JSON/ZBase64，发送 WAV、采样率、声道、`cuid`、模型等字段。读取 `err_no` 和 `result[0]`。需单独开通对应语音产品。[接口](https://ai.baidu.com/ai-doc/SPEECH/qlcirqhz0/) | 百度 OCR Key 不能替代语音 Key。接口可能处于邀测或按账户开通，不承诺所有产品版本支持粤语。 |
| Azure AI Speech · Fast Transcription | `Ocp-Apim-Subscription-Key` + multipart，`audio` 和 JSON `definition`；端点须替换真实资源名并保留 API 版本。读取并合并 `combinedPhrases[].text`。[接口](https://learn.microsoft.com/azure/ai-services/speech-service/fast-transcription-create) | 自动语种时不发送 `locales`。不同区域的模型或定价可能不同。 |
| 讯飞开放平台 · `iat` | AppID + APIKey + APISecret；WebSocket 的鉴权 URL 和 JSON 帧。WAV 转成 16 kHz PCM，按 40 ms 分包。拼接结果直到 `status=2`。需要已启用语音听写应用。[接口](https://www.xfyun.cn/doc/asr/voicedictation/API.html) | 当前只声明普通话和英语，不把粤语送入普通话引擎。部署环境必须支持出站 WebSocket。 |
| Google Cloud Speech-to-Text · `chirp_3` | Bearer OAuth Access Token + 同步 V2 Recognize JSON；`content` 为 Base64，`languageCodes` 必填。拼接候选 `transcript` 并读取 `languageCode`。需要项目、区域、识别器和 IAM。[同步识别](https://cloud.google.com/speech-to-text/v2/docs/sync-recognize) | 当前填写的是临时 Access Token，不实现 Service Account 自签 JWT；令牌过期后需由管理员更新。Cloud Vision Key 不能替代 Speech IAM。 |
| Amazon Transcribe · Streaming | SigV4 预签名 WebSocket，PCM 放在 CRC EventStream 帧中；查询参数包含语言、编码和采样率。按 `ResultId` 去重并拼接完整结果。IAM 需要 `StartStreamTranscriptionWebSocket` 权限。[流式接口](https://docs.aws.amazon.com/transcribe/latest/dg/streaming.html) | 当前只支持长期 Access Key/Secret，不支持临时 `SessionToken` 或自定义代理；必须选择明确语言并验证部署到 AWS 的出站 WebSocket。 |

### 异步文件转写

这些服务会先上传 WAV，再提交任务、轮询结果并尝试删除厂商任务。它们适合作为显式选择的可选能力，不应被用来冒充同步短句接口。任务可能产生音频留存和计费，必须遵守 50 秒上游预算。

| 服务与默认模型 | 调用链 | 前置条件与清理 |
| --- | --- | --- |
| AssemblyAI · `assemblyai-stt-3-7` | `/v2/upload` → `/v2/transcript` → 轮询 → 读取 `text` 和 `language_code` | 需要 API Key、模型额度；结束时尝试删除 transcript。上传对象仍受厂商存储政策约束。[接口](https://www.assemblyai.com/docs/api-reference/transcripts/submit) |
| Speechmatics · `standard` | multipart 创建批量任务，`wait=45&format=txt`，读取字符串或 `transcript.txt` | 需要明确语言和对应区域的端点；取得任务 ID 后尝试删除任务。[接口](https://docs.speechmatics.com/speech-to-text/batch/quickstart) |
| Soniox · `stt-async-v6` | `/v1/files` 上传 → `/v1/transcriptions` 提交 → 轮询 → `/transcript` | 支持明确语言提示或自动语言识别；结束后依次尝试删除任务和文件。[接口](https://soniox.com/docs/stt/async/transcriptions) |
| Rev AI · `machine` | multipart 创建 job → 轮询 `transcribed` → 以 `text/plain` 读取 | 当前需要明确语言；结束后尝试删除 job。[接口](https://docs.rev.ai/api/asynchronous/requests/) |

这些异步适配器都只发送一次上传和提交。轮询或最终结果失败不会重新提交计费任务。删除请求是尽力而为，失败不会泄露音频内容，也不能让已经被厂商接手的文件立即消失。

## 部署与出站

### Docker Server

- 启动时自动应用 SQLite 迁移并保留已有的 `PROVIDER_MASTER_KEY`。浏览器必须通过受信 HTTPS 站点访问。
- 标准公网 HTTPS 出站默认可达。自建兼容服务位于内网、HTTP 或非标准端口时，用 `ALLOWED_PRIVATE_UPSTREAMS` 列出精确 origin；`127.0.0.1` 在容器内指容器自身。
- 反代对 `/api/speech/` 与 `/api/admin/speech/` 放行最多 5 MiB 的请求体，并设置至少 70 秒的读取和上游超时。关闭请求体缓存、请求体日志和临时文件缓冲。
- Node 出站 WebSocket 使用经 DNS 检查的固定地址，支持豆包、讯飞和 Amazon 的原生会话。

### Cloudflare Worker + D1

- 先对目标 D1 应用 `0017_speech.sql`，保留并轮换同一实例的 `PROVIDER_MASTER_KEY`。`npm run deploy` 会先执行远程迁移。
- 自建兼容服务和其他自定义地址先加入「站点管理 → 可信域名」，或通过 `UPSTREAM_ORIGINS` 部署配置提供。Worker 仍拒绝 IP 字面量、HTTP、私网及未批准域名。
- ElevenLabs、Deepgram、AssemblyAI 等语音专用固定域名，以及 Azure、阿里云工作空间、Google 区域、Amazon 标准和 Speechmatics 标准区域的域名，只由语音专用验证器放行。它们不会扩大文字模型或 OCR 的通用出站白名单；OpenAI、Mistral 与百度 OCR 等本来就需要通用访问的共享域名继续按原用途放行。
- 豆包、讯飞和 Amazon 需要 Worker 出站 WebSocket。仓库实现使用 Cloudflare `fetch(..., { headers: { Upgrade: "websocket" } })` 和 `Response.webSocket`；本地 workerd 已验证这条传输路径。正式 Cloudflare 账户到各厂商的公网握手、区域配额和防火墙仍需部署后用真实凭据验证。
- Worker 没有 Node 的 `ws` 依赖路径，也不需要新增麦克风权限。浏览器麦克风权限仍只属于 TransStack 网页本身的用户主动操作。

## 页面与管理员 API

- `GET /api/speech/status` 返回当前服务的公开能力、格式、语言限制和修订号，不返回 Key 或完整内部配置。
- `GET /api/speech/options` 返回当前服务和管理员允许选择的公开配置；不返回 Key 或完整端点。
- `POST /api/speech/transcribe` 要求已登录、同源、配置修订号一致，并携带实际 `Content-Type`、`X-Speech-Language` 和 `X-Speech-Revision`；可选 `X-Speech-Service-Id` 指定当前服务或已允许选择的服务。返回 `text` 和可确认的可选 `language`。
- 管理员在 `/api/admin/speech` 保存、编辑和停用配置；`PATCH /api/admin/speech/:id/name` 只改名称，`POST /api/admin/speech/:id/clone` 创建未启用副本，`POST /api/admin/speech/:id/test` 用合成样例测试已保存配置。配置文件修改后 `testedAt` 清空，必须先重新测试再启用。
- `POST /api/admin/speech/discover-models` 用表单中的兼容端点与临时或已保存密钥发现上游模型；只走服务器受信出站校验，不返回密钥。
- 如果部署缺少该厂商需要的传输方式，接口返回 `speech_transport_unavailable`，不会静默改成其他服务。

## 验证边界与回滚

当前自动化覆盖 URL 校验、凭据加密与隐藏、每家的请求字段/鉴权/响应、错误映射、无自动重试、无静默回退、异步清理、Worker 语音专用出站范围，以及 Chromium、Firefox、WebKit 语音输入流程。已有实跑记录覆盖自建 Whisper、New API 转发、Chrome/Edge、桌面播放器格式和 Local 系统听写提示。

尚未具备真实凭据或设备的项目包括：OpenAI、Mistral、ElevenLabs、腾讯云及所有新增闭源/异步厂商的实网调用；Apple Silicon 上的 oMLX + Qwen3-ASR/Whisper MLX；iPhone Safari 和 Android 真机录音；正式 Cloudflare 账户到外部厂商的 WebSocket。详细证据见 [语音输入验收记录](VOICE_INPUT_ACCEPTANCE.md)。

回滚时在管理页关闭当前服务即可保留现有配置，文字翻译、OCR、PDF 与扩展配对不受影响。回退程序镜像或 Worker 时保留数据库和原加密主密钥，不要删除 `0017_speech.sql` 创建的配置，也不要移除 `0019_speech_service_choices.sql` 增加的字段。

本项目用 [Mediabunny](https://mediabunny.dev/guide/reading-media-files) 在服务端检查媒体容器和音频包，浏览器端通过 [MediaRecorder](https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder/isTypeSupported_static) 协商录音格式。
