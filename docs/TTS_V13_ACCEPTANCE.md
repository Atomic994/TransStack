# TransStack V13 统一 TTS 验收报告

基线：主仓库 `v0.9.1`，配套浏览器扩展 `v0.8.4`，验收日期 2026-12-23。

本文严格区分 fixture、本地真实、New API 真实、云端真实和生产环境。未执行的实网测试不会被写成通过。

## 结论摘要

| 范围 | 状态 | 证据与边界 |
| --- | --- | --- |
| 主仓库 lint、TypeScript、单元测试、集成测试、生产构建、Local 构建 | **通过** | ESLint、前后端 `tsc`、单元 75/75、集成 30/30、`build` 与 `build:local` 均成功 |
| 扩展单元测试、扩展构建、三店上传包与包加载 smoke | **通过** | 扩展单元 53/53；生产/开发构建、ZIP 校验、Chrome/Edge/Firefox 上传包 smoke 通过；Firefox `web-ext lint` 0 errors / 0 warnings / 0 notices |
| 扩展 V13 浏览器验收（Chrome / Edge / Firefox） | **fixture 通过** | 每个浏览器 45/45；报告标记 `fixtureOnly: true`、`liveSitesVerified: false`、`realProvidersVerified: false` |
| 本地真实 Kokoro-82M（Standalone `/v1/audio/speech`） | **本地真实通过** | Windows x64、`kokoro-onnx v0.6.1`、54 个声库；6 组音频请求全部 200 且有效；**不是 oMLX/mlx-audio 验证** |
| 真实 Docker New API 网关 | **New API 真实通过** | `calciumion/new-api:latest` v1.0.0-rc.53；真实上游为本地 Kokoro-82M；验证 `/v1/models`、`/v1/audio/speech`、扩展字段转发、usage 与错误映射 |
| 真实 Connected TransStack Server | **服务器真实通过** | 真实 Provider、加密密钥、`hasKey` 遮罩、公开目录不泄露密钥、usage/配额、设备隔离取消、错误映射与能力协商通过 |
| 真实链路 | **已验证：本地 Kokoro → New API → TransStack** | New API 只是网关，不是模型运行时；**未验证：oMLX → New API → TransStack** |
| 闭源云端 TTS（OpenAI、ElevenLabs、Cartesia） | **仅契约/单元模拟，未实网验证** | 本机没有隔离的真实 API Key，不声称账户、音质、计费或 CORS 已实测 |
| oMLX / mlx-audio / Mac mini M4 24GB | **未验证** | 本机是 Windows x64，没有 Apple Silicon oMLX 端点；未验证 Qwen4 与 TTS 不同时驻留的内存策略 |
| 生产环境 `transstack.chrasy.com` | **未修改、未验证** | 未部署、未对生产执行 `0021_tts.sql` 迁移，未使用生产凭据 |

## 主仓库自动化检测

| 命令 | 结果 |
| --- | --- |
| `npm run lint` | 通过 |
| `npx tsc -b --pretty false` | 通过 |
| `npx tsc -p tsconfig.server.json --pretty false` | 通过 |
| `npm run test` | 75/75 通过 |
| `npm run test:integration` | 30/30 通过 |
| `npm run build` | 通过（仅有 Rollup/Zod/chunk 提示，退出码 0） |
| `npm run build:local` | 通过（仅有 Rollup/Zod/chunk 提示，退出码 0） |
| `npx playwright test tests/e2e/v3.spec.ts -g "account settings reconcile\|speech preview uses"` | 6/6 通过（Chromium/Firefox/WebKit） |
| `npx playwright test tests/e2e/settings-editors.spec.ts -g "site settings card aligns"` | 3/3 通过（Chromium/Firefox/WebKit） |

覆盖内容包括：TTS 与 ASR、Translation 分离配置与密钥；Provider 能力协商；未声明字段的显式拒绝；usage 记录与配额；取消与设备隔离；服务器端密钥加密与不泄露；TTS 路由和界面状态。

`v0.9.1` 恢复设置页的 V12 浏览器语音控件与 `SpeechPreview` 行为，修复 `v0.9.0` 的 GitHub CI `test:e2e` 暴露的设置页回归；完整 `npm run test:e2e` 由 `v0.9.1` 的 CI 验证。`v0.9.0` 的 tag 与镜像保留为被取代的历史版本。

## 本地真实 Kokoro-82M（Standalone）

环境：Windows x64，Python venv，`kokoro-onnx v0.6.1`，真实 Kokoro-82M 模型，54 个声库，24,000 Hz。

| 项目 | 结果 |
| --- | --- |
| `GET /v1/models` | 返回本地模型列表，包含 `Kokoro-82M` |
| 中文 WAV（`zf_xiaoxiao`） | HTTP 200，`audio/wav`，有效音频 |
| 美式英语 WAV（`af_heart`） | HTTP 200，`audio/wav`，有效音频 |
| 日语 WAV（`jf_alpha`） | HTTP 200，`audio/wav`，有效音频 |
| 英式英语 PCM（`bf_emma`） | HTTP 200，`audio/L16; rate=24000; channels=1`，有效音频 |
| 西班牙语 WAV（`ef_dora`） | HTTP 200，`audio/wav`，有效音频 |
| 法语 WAV（`ff_siwis`） | HTTP 200，`audio/wav`，有效音频 |
| 缺失模型 | HTTP 404 |
| 缺失声音 | HTTP 404 |
| 空输入 | HTTP 400 |
| 超时 | `AbortError` |

以上结果来自 `artifacts/tts-v13-live/local-kokoro.json`（本地忽略目录，不提交）。该验证是本地真实 Kokoro，**不能等同于 oMLX/mlx-audio**；韩语真实语音、真实 MP3 响应和 Mac mini M4 24GB 内存策略均未验证。

## 真实 New API 网关

环境：Docker `calciumion/new-api:latest`，版本 v1.0.0-rc.53，网关 `http://127.0.0.1:18794`，上游 `http://host.docker.internal:18793`（本地真实 Kokoro-82M FastAPI 服务），使用隔离测试凭据。

| 检查 | 结果 |
| --- | --- |
| `GET /v1/models` | HTTP 200，列出 `Kokoro-82M`、`Qwen3-4B-Instruct`、`whisper-large-v3` |
| 标准 `POST /v1/audio/speech` | HTTP 200，返回有效 WAV |
| `voice`、`language`、`instructions`、`ref_audio`、`ref_text` | 真实转发到 Kokoro 上游，上游请求日志可见 |
| PCM 响应 | HTTP 200，`audio/L16; rate=24000; channels=1` |
| `stream: true` | **网关丢弃该字段并返回普通 WAV**；因此 Provider 声明 `streaming: false`，显式携带未声明的 `stream` 会被拒绝 |
| 无效 Key | HTTP 401 |
| 未授权/缺失模型 | HTTP 403 |
| usage | `/api/log/self` 与 `/api/user/self` 返回真实请求记录、`request_count` 与 `used_quota` |

New API 是 API 网关，不是模型运行时。模型是否支持必须同时由实际 `/v1/models` 与 `/v1/audio/speech` 测试确认，不能从网关名称推断。本报告验证的是**本地 Kokoro → New API → TransStack**，不是 oMLX → New API → TransStack。

## 真实 Connected TransStack Server

环境：TransStack Node Server `http://127.0.0.1:18795`，隔离 SQLite，`ALLOWED_PRIVATE_UPSTREAMS=http://127.0.0.1:18794`，上游为上述真实 New API 网关。

| 检查 | 结果 |
| --- | --- |
| 管理员创建/测试 Provider | 成功；Key 加密保存，接口仅返回 `hasKey` |
| 公开 `/api/tts/options` | 不泄露 Key 和上游 endpoint |
| 管理员真实测试与 `/api/tts/speech` | 成功，返回有效音频 |
| 扩展配对后 `/api/extension/v1/tts/speech` | 成功；usage 记录真实 `device_id` |
| 取消 | HTTP 409 `tts_cancelled`；usage 记录 `cancelled` |
| 配额限制 | HTTP 429 `tts_quota_exceeded` |
| 上游 401 映射 | HTTP 502 `tts_upstream_auth_failed` |
| 未声明字段能力协商 | `stream`、`ref_audio`、`ref_text` 分别返回 400 `tts_unsupported:stream`、`tts_unsupported:ref_audio`、`tts_unsupported:ref_text` |
| 密钥泄露检查 | 报告确认响应、公开目录与 usage 中无 Key |

结果来自 `artifacts/tts-v13-live/connected-newapi.json`（本地忽略目录，不提交）。

## 浏览器扩展验收

| 工具 | 实际结果 |
| --- | --- |
| `npm run test:unit`（扩展仓库） | 53/53 通过 |
| `npm run build:extension`、`npm run build:extension -- --dev` | 均成功 |
| V13 fixture：Chrome `159.0.8154.58` | 45/45 通过 |
| V13 fixture：Edge `159.0.4402.78` | 45/45 通过 |
| V13 fixture：Firefox `162.0.2` | 45/45 通过 |
| `web-ext lint`（Firefox 构建目录） | 0 errors、0 warnings、0 notices；metadata version `v0.8.4` |
| `python tests/browser/store_package_smoke.py` | 使用 `build/store-release/0.8.4/` 实际上传 ZIP，Chrome/Edge/Firefox 三项均通过 |

三份 V13 浏览器报告均标记 `fixtureOnly: true`、`liveSitesVerified: false`、`realProvidersVerified: false`。fixture 覆盖：默认 Browser SpeechSynthesis 优先与失败兜底、模型发现过滤非 TTS 模型、Provider 音频测试 UI、密钥遮罩、401/403/404/429/非法 JSON/非法音频/超时错误映射、能力协商与未声明字段拒绝、缓存命中与清空、选区/段落/词典卡片/独立翻译窗口/输入面板/文章队列朗读、暂停/继续/停止/重播、原文与译文高亮、隐藏 DOM 与密码/支付/私信/代码区域排除、Connected 代理不绕过服务器、页面切换取消请求，以及 Key 不出现在 DOM、URL、快照和导出中。

## 正式发布包

`npm run build:store` 生成 `build/store-release/0.8.4/`，三个上传 ZIP 均为 48 个 entry、根目录含 `manifest.json`、version `v0.8.4`、`host_permissions: []`、`optional_host_permissions: ["https://*/*", "http://*/*"]`，无凭据、临时文件或浏览器 profile；`validation.json` 所有校验项为 `true`；ZIP 内 SHA-256 与 `checksums.json`、`SHA256SUMS.txt` 一致（49 条记录全部匹配）。

| 包 | SHA-256 |
| --- | --- |
| Chrome Web Store / Microsoft Edge `transstack-0.8.4-chrome-web-store.zip`、`transstack-0.8.4-microsoft-edge.zip` | `bb7b89a6985deb96ddb197a26ae490bbac28a3991bc3b05916b1ee451e67780f` |
| Firefox AMO `transstack-0.8.4-firefox-amo.zip` | `efd7bb4bfb0f0153964e8774ecb3d6602e9c1430069023e723191e8ee55e6bad` |

## 未验证与限制

- **oMLX / mlx-audio / Apple Silicon / Mac mini M4 24GB 未验证**：本机没有对应端点；也没有验证 Qwen4 与 TTS 不同时驻留的内存策略。
- **闭源云端 TTS 未实网验证**：OpenAI、ElevenLabs、Cartesia 只有单元/契约模拟，没有隔离的真实 API Key，不能声称第三方连通性、CORS、音质、计费或配额已通过。
- **生产环境未验证**：`transstack.chrasy.com` 未修改，`0021_tts.sql` 未在生产应用，未做生产部署、配对或同步。
- **真实浏览器端到端未验证**：Chrome/Edge/Firefox 的 V13 验收全部是 fixture；真实浏览器 UI 播放本地 Kokoro 或 New API 音频的完整链路未验证。
- **其他未验证项**：真实韩语语音、真实 MP3 Provider、浏览器真实站点与真实云端 Provider 的组合，以及商店审核/签名/提交。
- **密钥存储边界**：Connected 模式的上游 Key 使用服务器端加密保存；扩展 Standalone 的 Key 保存在扩展来源 IndexedDB 的 `ttsProviders` 中，由后台读取、界面遮罩、导出不包含，但不是静态加密存储。Key 不进入 DOM、URL、日志、导出和内容脚本。

## 复现

主仓库：

```sh
npm run lint
npx tsc -b --pretty false
npx tsc -p tsconfig.server.json --pretty false
npm run test
npm run test:integration
npm run build
npm run build:local
```

扩展仓库：

```sh
npm run test:unit
npm run build:extension
npm run build:extension -- --dev
python tests/browser/extension_v13_acceptance.py --browser chrome --browser edge --browser firefox --artifacts artifacts/extension-v13-acceptance --report artifacts/extension-v13-acceptance/v13-browser-all.json
npx --yes web-ext lint --source-dir build/dist-extensions/firefox --output json
npm run build:store
python tests/browser/store_package_smoke.py
```
