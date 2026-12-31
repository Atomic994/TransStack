# TransStack 统一 TTS 与朗读

TransStack V13 将原有 Browser SpeechSynthesis 朗读升级为统一 TTS Provider 层。TTS、ASR 和文本翻译分别配置、分别保存密钥，互不混用。

## Provider 与运行模式

### 零配置兜底

Browser SpeechSynthesis 始终保留为免费兜底。未配置 TTS、关闭 AI 朗读、语音额度用尽或上游失败且开启兜底时，朗读仍可使用当前浏览器的系统声音。错误提示会说明回退原因，不会把失败伪装成 AI 语音成功。

### Standalone（本机直连）

Standalone 模式由当前设备直接调用 `POST /v1/audio/speech`，适用于：

- oMLX / mlx-audio 的 OpenAI-compatible 音频端点；
- 独立部署的 Kokoro、Qwen3-TTS、CosyVoice 或 FastAPI 兼容服务；
- New API 网关（只负责转发，不是模型运行时）；
- 任意 OpenAI-compatible TTS 服务；
- OpenAI、ElevenLabs、Cartesia 原生协议。

网页设置（`设置 → 语音与朗读`）和浏览器扩展设置都可配置 Standalone Provider。模型发现请求 `GET /v1/models`，TTS 模型名称只作候选，必须再执行 `/v1/audio/speech` 测试。未填写 Model ID 时仍可发现模型；保存和实际合成必须选定模型。

### Connected（服务器代理）

Connected 模式由 TransStack Server 管理员配置 TTS Provider，浏览器只调用 `/api/tts/*` 或 `/api/extension/v1/tts/*`。服务器负责：

- 用 `PROVIDER_MASTER_KEY` 加密保存上游 Key；
- 按当前账号记录字符数、估算费用和状态到 `tts_usage`；
- 执行每用户每日请求数、字符数和并发限制；
- 校验能力声明，拒绝不支持的请求字段；
- 取消请求时中止上游连接，并按设备隔离取消范围。

静态版没有服务器端 TTS，仍可使用 Standalone 或浏览器语音。

## 能力协商

每个 Provider 声明以下能力：

- `voices`：接受 `voice`
- `languages`：接受 `language`
- `instructions`：接受 `instructions`
- `refAudio`：接受 `ref_audio`
- `refText`：接受 `ref_text`
- `streaming`：接受 `stream` / `stream_format`
- `voiceClone`、`voiceDesign`、`remoteReferenceAudio`：声音克隆与参考音频的额外显式授权
- `formats`：允许的 `wav`、`mp3`、`opus`、`aac`、`flac`、`pcm`
- `maxInputChars`：单次请求字符上限

客户端只发送已声明支持的默认字段。若调用方显式携带未声明的 `voice`、`language`、`instructions`、`ref_audio`、`ref_text` 或 `stream`，TransStack 返回 `tts_unsupported:<字段>`，不会静默丢弃。

### New API 网关注意事项

New API 是 API 网关，不代表任何 TTS 模型运行时。模型是否可用必须同时验证：

1. `GET /v1/models` 是否列出目标模型；
2. `POST /v1/audio/speech` 是否返回有效音频；
3. 网关实际转发了哪些扩展字段。

2026-12-23 对 `calciumion/new-api:latest`（v1.0.0-rc.53）的隔离实测中，`voice`、`language`、`instructions`、`ref_audio`、`ref_text` 被转发到上游，但 `stream: true` 被网关丢弃并返回普通 WAV。因此通过本版本 New API 转发时，应将 `streaming` 声明为关闭；不能因为上游支持流式就默认网关也支持。

## 播放、队列与缓存

- 支持选区原文与译文、段落、文章、词典卡片、独立翻译窗口和弹窗朗读；
- 支持播放、暂停、继续、停止、取消、重播；
- 长文章按段排队，支持当前句高亮，结束、停止、页面切换或切换账号会取消未完成请求；
- 音频缓存只保存在当前设备和当前账号/模式作用域内，默认不跨账号共享、不上传服务器；
- 可设置缓存上限（8–256 MB）并清除本设备缓存；
- 低内存模式使用更短分段、串行生成且不预生成。

朗读始终是显式用户动作。TransStack 不自动朗读、不自动录音、不上传网页内容；不读取密码、支付、私信、隐藏 DOM 或代码区域。页面切换或关闭面板会停止/取消当前朗读。

## 密钥与隐私

- Connected Key 以加密形式存入 `tts_services.secret`，管理 API 只返回 `hasKey`，公开接口不返回上游地址或密钥；
- Standalone Key 仅保存在当前浏览器/扩展后台的 IndexedDB 中，使用不可导出的 AES-GCM 包装密钥加密；
- Key 不写入偏好、DOM、URL、日志、内容脚本、快照或导出文件；
- 朗读文本仅在用户点击后发送到所选 Provider；测试按钮使用固定短文本；
- 切换账号、断开连接或切换模式时，缓存与任务按作用域隔离。

## 管理员配置（Server）

1. 应用迁移，见下文 `0021_tts.sql`。
2. 登录管理员后台，打开 **统一 TTS / 朗读**。
3. 新建 Provider，选择协议：
   - `OpenAI-compatible`：oMLX、mlx-audio、Kokoro、Qwen3-TTS、New API 或任意 `/v1/audio/speech` 服务；
   - `OpenAI`：使用 `stream_format`；
   - `ElevenLabs`：原生 `/v1/text-to-speech/{voice}` 与 `xi-api-key`；
   - `Cartesia`：原生 `/tts/bytes` 与 `X-API-Key`。
4. 填写端点、模型、默认声音、模型/声音列表、语言和输出格式，按实际能力勾选字段。兼容、OpenAI、ElevenLabs 可从管理页发起服务端模型发现；Cartesia 使用内置候选。可导入所选模型或全部 TTS 候选，名称只作候选，保存后仍需执行语音测试。
5. 保存并执行连接测试；测试会真实调用上游，可能产生费用。
6. 启用 Provider 并设置每用户每日请求/字符限额。

管理 API：

- `GET/POST /api/admin/tts/services`、`PATCH /api/admin/tts/services/:id`
- `POST /api/admin/tts/services/:id/activate`
- `POST /api/admin/tts/services/:id/test`
- `POST /api/admin/tts/discover-models`
- `PATCH /api/admin/tts/settings`、`POST /api/admin/tts/disable`

用户与扩展接口：

- `GET /api/tts/options`、`/models`、`/voices`
- `POST /api/tts/speech`、`/cancel`
- `GET /api/extension/v1/tts/capabilities`、`/models`、`/voices`
- `POST /api/extension/v1/tts/speech`、`/cancel`

## 部署与出站

### 数据库迁移

`migrations/0021_tts.sql` 创建：

- `tts_services`：Provider 配置和加密后的 Key；
- `tts_settings`：当前启用的 Provider、全站开关与每日限额；
- `tts_usage`：请求、设备、字符数、格式、状态、时长和估算费用。

Docker/SQLite 启动时自动应用迁移。Cloudflare D1 先执行：

```sh
npx wrangler d1 migrations apply DB --remote
```

升级前备份现有 SQLite/D1 和 `PROVIDER_MASTER_KEY`；回滚时一并恢复。

### Node / Docker 出站

公网 HTTPS 上游默认放行。私有地址或 HTTP 上游必须通过 `ALLOWED_PRIVATE_UPSTREAMS` 精确放行 origin，例如：

```sh
ALLOWED_PRIVATE_UPSTREAMS=http://127.0.0.1:18794,http://host.docker.internal:18794
```

该变量会放宽对应 origin 的私网/HTTP限制，只填写受信任的精确 origin，不能填写公共域名通配或开放正向代理。

### Cloudflare Workers

自建或自定义 TTS 网关必须是 Worker 可达的公网 HTTPS 主机，并在 **站点管理 → 可信域名** 添加精确 origin，或在 `UPSTREAM_ORIGINS` 中配置。Worker 无法访问部署者局域网内的 `localhost` 或私有 IP。

### 反向代理

- 给 `/api/tts/`、`/api/extension/v1/tts/` 和 `/api/admin/tts/` 保留至少 70 秒请求预算；
- 请求体至少放行 1 MiB（声明的 `speech` 请求上限为 512 KiB）；
- 音频响应最大 8 MiB，关闭代理缓存、压缩转换与临时文件缓冲；
- 支持客户端断开时中止上游请求；
- 保持 `PUBLIC_ORIGIN` 与实际访问 origin 完全一致。

## oMLX / Mac mini M4 24GB 说明

oMLX 运行在 Apple Silicon 上，TransStack 的 oMLX Provider 通过 `/v1/models` 与 `/v1/audio/speech` 接入。Mac mini M4 24GB 不应同时驻留 Qwen4 与 TTS 模型；测试每个模型前后应卸载另一个模型，分别记录加载时间、首包延迟、峰值内存与错误。Kokoro、Qwen3-TTS 0.6B/1.7B 等模型是否存在及支持哪些语言/格式，以实际 oMLX `/v1/models` 与 `/v1/audio/speech` 结果为准。

## 本地验证命令

主站：

```sh
npm run lint
npx tsc -b --pretty false
npx tsc -p tsconfig.server.json --pretty false
npm run test
npm run test:integration
npm run build
npm run build:local
```

扩展：

```sh
npm run test:unit
npm run build:extension
npm run build:store
python tests/browser/store_package_smoke.py
```

V13 定向浏览器验收（fixture）：

```sh
npm run build:extension -- --dev
python tests/browser/extension_v13_acceptance.py --browser chrome --browser edge --browser firefox
```

真实 Provider 的验收状态与证据见 [TTS V13 验收报告](TTS_V13_ACCEPTANCE.md)。
