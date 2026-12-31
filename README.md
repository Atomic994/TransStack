<p align="center">
  <img src="public/favicon-classic.svg" width="96" height="96" alt="TransStack logo" />
</p>

<h1 align="center">译桌 · TransStack</h1>

<p align="center">面向个人与团队的多模型 AI 翻译工作台</p>

<p align="center">
  <a href="README.md">简体中文</a> · <a href="README_EN.md">English</a> · <a href="README_ES.md">Español</a> · <a href="README_PT_BR.md">Português (Brasil)</a> · <a href="README_FR.md">Français</a> · <a href="README_DE.md">Deutsch</a> · <a href="README_JA.md">日本語</a> · <a href="README_KO.md">한국어</a> · <a href="README_ID.md">Bahasa Indonesia</a> · <a href="README_HI.md">हिन्दी</a> · <a href="README_AR.md">العربية الفصحى الحديثة</a> · <a href="README_IT.md">Italiano</a> · <a href="README_NL.md">Nederlands</a> · <a href="README_RU.md">Русский</a> · <a href="README_ZH_TW.md">繁體中文（台灣）</a> · <a href="README_ZH_HK.md">繁體中文（港澳）</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="License: MIT" /></a>
  <a href="https://github.com/Atomic994/TransStack/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Atomic994/TransStack/ci.yml?branch=main&amp;style=flat-square&amp;label=CI&amp;logo=githubactions&amp;logoColor=white" alt="CI status" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Node.js-24-339933?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white" alt="Node.js 24" /></a>
  <a href="https://github.com/Atomic994/TransStack/stargazers"><img src="https://img.shields.io/github/stars/Atomic994/TransStack?style=flat-square&amp;label=Stars&amp;logo=github&amp;color=0969da" alt="GitHub stars" /></a>
  <a href="https://github.com/Atomic994/TransStack/issues"><img src="https://img.shields.io/github/issues/Atomic994/TransStack?style=flat-square&amp;label=Issues&amp;color=2ea44f" alt="GitHub issues" /></a>
</p>

<p align="center">
  <a href="#部署方式">部署方式</a> ·
  <a href="#主要功能">主要功能</a> ·
  <a href="#docker-部署">Docker 部署</a> ·
  <a href="#cloudflare-pages">Cloudflare Pages</a> ·
  <a href="#cloudflare-workers-d1">Worker + D1</a> ·
  <a href="#vercel">Vercel</a> ·
  <a href="#github-pages">GitHub Pages</a> ·
  <a href="https://github.com/Atomic994/TransStack/releases">版本发布</a>
</p>

---

译桌是一个多模型 AI 翻译工作台，参考 Poixe Translate 并由 Atomic994 维护。服务器版由管理员统一配置模型、密钥和额度，再通过邀请码给成员使用；静态版无需登录，模型和资料都保存在浏览器中。

README 提供 16 种语言版本，可在页首语言栏切换。

## 部署方式

**0.9.7 · 图片与文档翻译**  开启「输入后自动翻译」，识别出文字就开始翻译。扫描版 PDF 支持逐页识别和翻译。

**浏览器扩展登录**  在扩展的「账号与同步」填写本站 HTTPS 根地址。自部署时请启用扩展授权，并将 `PUBLIC_ORIGIN` 设为相同地址。在网站完成登录后，扩展会自动完成设备授权，无需手动输入配对码。


| 项目形态 | 平台 | 后端 | 说明 |
| --- | --- | --- | --- |
| 静态版 | Cloudflare Pages | 无 | `npm run build:local` 后发布 `dist-local/`；免登录，资料保存在浏览器 |
| 静态版 | Vercel、GitHub Pages、Docker 静态版镜像 | 无 | 只部署前端静态文件 |
| 服务器版（含后端） | Cloudflare Worker + D1 | 有 | Worker 提供前端和 `/api`，D1 保存账号、历史、额度和设置 |
| 服务器版（含后端） | Docker Server | 有 | 前端、API 和 SQLite 持久卷 |

Cloudflare Pages 只用于静态版站点，没有后端。需要登录、邀请码、云端历史或额度管理时，使用 Cloudflare Worker + D1 或 Docker Server。两版都支持「设置 → 资料管理」中的 JSON 导出、预览和合并，完整说明见 [部署手册](docs/DEPLOYMENT.md) 和 [迁移指南](docs/MIGRATION.md)。

也可以让 AI Agent 按上述流程部署：Vercel 的 [`deploy-to-vercel`](https://github.com/vercel-labs/agent-skills)、Cloudflare 的 [Cloudflare Skills](https://github.com/cloudflare/skills)，以及 GitHub 的 [Copilot coding agent](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent)。执行前请检查 Agent 生成的命令和权限。

### 静态版与服务器版

| 功能 | 静态版 Static | 服务器版 Server |
| --- | --- | --- |
| 登录、邀请码、密码重置 | 不提供，打开即用 | 支持；失败登录临时封禁并记录来源 IP |
| 管理员后台、角色、额度 | 不提供 | 支持用户、邀请码、模型、额度和站点设置 |
| 模型配置 | 每位用户填写浏览器可直连的接口和会话 Key | 管理员统一配置供应商与加密 Key |
| 历史、收藏、生词本、术语表 | 保存在当前浏览器 IndexedDB | 保存在 SQLite 或 D1，可跨设备同步 |
| 云端历史与用量统计 | 无服务器统计 | 支持关闭云端历史，保留主动收藏和用量统计 |
| 文本、OCR、PDF、模型对照、AI 词典 | 支持 | 支持 |
| 部署 | Docker 静态版镜像、Cloudflare Pages、Vercel、GitHub Pages（均无后端） | Docker Server 或 Cloudflare Worker + D1（有后端） |

## 主要功能

### 翻译工作台

支持 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages 和 Google Gemini 四种协议，也可接入兼容网关。工作台可保存历史、收藏、生词本和私人术语表，支持 2–3 个模型并排对照、AI 词典、词汇复习、记忆文章和 Markdown/LaTeX 公式。

自定义提示词模板位于「设置 → 翻译偏好」，可从翻译页直接选择；管理员也在同一页维护领域模板。模板模型不是必填项：不固定时跟随翻译页当前模型，只有选中具体模型时才固定。界面提供九套主题，语言列表包含中文（简体）、中文（繁体，台湾用字习惯）、中文（粤语，地道书面粤语语法）、近代/现代白话文等选项；阿拉伯语按现代标准阿拉伯语（MSA）翻译。详细配置见 [API 与模型说明](docs/API.md)。

服务器版管理员可按需为文字翻译启用语音输入。「自建 / OpenAI 兼容转写」可接 oMLX、Qwen3-ASR、Whisper 等 `/v1/audio/transcriptions` 服务，不绑定 New API。管理页还按各自原生协议分组提供 OpenAI、Mistral、ElevenLabs、腾讯云、豆包、Deepgram、阿里云百炼、百度智能云、Azure、讯飞、Google、Amazon，以及四家可选的异步文件转写服务；每个接口都附有参数、前置条件、返回值和错误处理备注。云端转写默认关闭，密钥只在服务端保存，失败时不会自动重试或切换厂商。录音停止后会先生成可编辑原文，再由你点「翻译」；静态版仍可使用系统键盘听写。 [语音输入与部署说明](docs/VOICE_INPUT.md)

### 朗读与统一 TTS

朗读使用与翻译、语音输入相互独立的 TTS Provider，并保留零配置的浏览器 SpeechSynthesis 兜底。网页与浏览器扩展现已支持选区、段落、文章、词典卡片、独立翻译窗口和弹窗朗读，以及播放、暂停、继续、停止、取消、重播、分段队列、当前句高亮与本地音频缓存；所有朗读均由用户点击触发，不会自动朗读、录音或上传网页内容。

自建语音服务可直连 oMLX/mlx-audio、Kokoro、Qwen3-TTS、OpenAI-compatible `/v1/audio/speech`、New API 网关及原生云端接口。网站语音由管理员在服务器配置 TTS Provider，密钥仅以加密形式保存在服务端，并记录字符 usage、每日请求/字符配额和设备隔离信息。New API 只作为网关使用，不代表模型运行时；模型支持以实际 `/v1/models` 与 `/v1/audio/speech` 测试为准。`voice`、`language`、`instructions`、`ref_audio`、`ref_text` 与 `stream` 均按声明能力协商，不支持的字段会明确拒绝而不是静默丢弃。完整说明见 [TTS 文档](docs/TTS.md)，真实验收边界见 [V13 验收报告](docs/TTS_V13_ACCEPTANCE.md)。

### 图片、PDF 与统一 OCR

「更多工具 → 图片」支持 JPG、PNG、WebP（单张不超过 8 MiB、1200 万像素和 6000 px 长边），可拍照、粘贴、旋转、裁切、识别、校对后翻译。

「文档 → PDF」在本机判断文字层页、扫描页和空白页。文字层直接提取；扫描页可走当前 OCR API、AI 识别或本机 Tesseract。识别后先逐页校对并采用，再翻译选中的段落，可在原文、双语、译文之间切换，并导出 UTF-8、双语 Markdown 或打印另存为双语 PDF。详见 [PDF 说明](docs/PDF.md)。

图片和 PDF 共用「设置 → OCR 服务」中唯一启用的当前服务：

| 服务商 | 接入方式 |
| --- | --- |
| Google Cloud Vision | API Key |
| 百度 OCR | 百度智能云千帆 Bearer API Key（与开源的 PaddleOCR 不是同一产品） |
| PaddleOCR | PaddleX 兼容接口，可接百度云/飞桨托管或自建服务，可选 Bearer Key |
| 腾讯云通用 OCR | SecretId + SecretKey |
| 阿里云 OCR | AccessKey ID + AccessKey Secret |
| TextIn | `x-ti-app-id` + `x-ti-secret-code` |
| Mathpix | `app_id` + `app_key` |
| Azure AI Vision | 资源终结点 + 订阅密钥，使用 Read API |
| OCR.Space | API Key，Engine 3 |
| Mistral OCR | API Key，按页返回 Markdown 风格文本 |
| 自建服务 | OpenAI 兼容地址 + 模型 ID，可接 LM Studio、Ollama，Key 可选 |

识别策略有三种：仅 OCR API、OCR API 优先并由 AI 兜底、OCR API 与 AI 双识别复核。未配置 OCR API 时先用视觉 AI，两者都不可用时才退回本机 Tesseract。服务器版管理员可保存加密密钥、限制开放范围和额度，并可测试连接；静态版的配置与 Key 只保存在当前浏览器 IndexedDB。

### 浏览器插件

本项目另有一个配套浏览器插件。请提前前往 {{STORE_NAME}} 下载该插件：{{STORE_URL}}。

浏览器扩展无需登录。使用服务器版账号授权设备后，可分别开启生词和个人配置同步。网站模型需单独选择。

[V14 ADR](docs/V14_ARCHITECTURE.md) · [Sync](docs/V14_SYNC_PROTOCOL.md) · [Migration](docs/V14_MIGRATION.md) · [Tests](docs/V14_ACCEPTANCE.md)

### 本地预览

使用 Node.js 24：

```sh
npm ci
npm run build
npm run preview:local
```

打开 `http://localhost:8687/login`，测试账号为 `admin` / `password`。预览使用内存 SQLite 和模拟模型，重启后清空数据。

局域网手机调试时，先设置电脑当前局域网 IPv4 地址，再启动预览：

```powershell
$env:TRANSLATOR_PREVIEW_LAN_IP = "192.168.x.x"
npm run preview:local
```

手机打开 `http://192.168.x.x:8687/login`。该模式使用测试密码，只应在可信网络中临时开启；若无法连接，还需放行系统防火墙的 TCP 8687。

## Docker 部署

镜像支持 Linux `amd64` 和 `arm64`，默认端口为 `8687`。每次发布同步更新 `latest` 和对应版本号：

- 服务器版：`ghcr.io/atomic994/transstack:0.9.18`
- 静态版：`ghcr.io/atomic994/transstack-local:0.9.18`

### 静态版

Compose：

```sh
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/docker-compose.local.yml
docker compose -f docker-compose.local.yml pull
docker compose -f docker-compose.local.yml up -d --wait
```

或直接运行：

```sh
docker pull ghcr.io/atomic994/transstack-local:latest
docker run -d --name transstack-local --restart unless-stopped \
  -p 127.0.0.1:8687:8687 ghcr.io/atomic994/transstack-local:latest
```

打开 `http://localhost:8687`，在「设置 → 翻译偏好」填写模型接口、模型 ID 和会话 Key。`LOCAL_WEB_PORT`、`LOCAL_WEB_LISTEN` 和 `TRANSSTACK_LOCAL_VERSION` 可调整静态版 Compose。

### 服务器版

在空目录准备配置和主密钥：

```sh
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/.env.example
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/docker-compose.yml
test -e .env || cp .env.example .env
mkdir -p secrets
if [ ! -e secrets/provider_master_key ]; then
  (set -eC
   master_key=$(docker run --rm --entrypoint node ghcr.io/atomic994/transstack:latest \
     -p 'require("node:crypto").randomBytes(32).toString("base64url")')
   umask 077
   printf '%s\n' "$master_key" > secrets/provider_master_key)
fi
sudo chown 1000 secrets/provider_master_key
```

常用 `.env` 配置：

| 变量 | 默认值与用途 |
| --- | --- |
| `TRANSSTACK_VERSION` | `latest`，可改为 `0.9.18` 固定版本 |
| `PUBLIC_ORIGIN` | `http://localhost:8687`，填写浏览器实际访问的完整地址 |
| `WEB_LISTEN` / `WEB_PORT` | `127.0.0.1` / `8687` |
| `PROVIDER_MASTER_KEY_PATH` | `./secrets/provider_master_key`，用于加密模型和 OCR 密钥 |
| `ADMIN_USERNAME` | `admin`，仅在空数据库首次启动时使用 |
| `ALLOWED_PRIVATE_UPSTREAMS` | 留空；使用内网模型网关时填写获准 origin |

启动并读取首次生成的临时管理员密码：

```sh
docker compose pull
docker compose up -d --wait
docker compose exec transstack npm --silent run admin:initial-password
```

打开 `http://localhost:8687`，用 `ADMIN_USERNAME` 和临时密码登录，按提示修改密码。若要在首次启动前预设密码，可挂载 `compose.admin-password.yml`，具体步骤见 [部署手册](docs/DEPLOYMENT.md#docker-compose-与-sqlite)。

也可直接使用 Docker CLI：

```sh
docker pull ghcr.io/atomic994/transstack:latest
docker volume create transstack-sqlite
docker run -d --name transstack --restart unless-stopped \
  --env-file .env -p 127.0.0.1:8687:8687 \
  -e PROVIDER_MASTER_KEY_FILE=/run/secrets/provider_master_key \
  --mount "type=bind,source=$(pwd)/secrets/provider_master_key,target=/run/secrets/provider_master_key,readonly" \
  --mount type=volume,source=transstack-sqlite,target=/data \
  ghcr.io/atomic994/transstack:latest
docker exec transstack npm --silent run admin:initial-password
```

公网或局域网访问应配置 HTTPS，并把 `PUBLIC_ORIGIN` 改成实际访问地址。升级前备份 SQLite 和主密钥，沿用原 Compose 项目名、数据卷和主密钥，更新版本后执行 `docker compose pull && docker compose up -d --wait`。本版包含 `0010`–`0022` 数据库迁移，启动时自动应用；`0021_tts.sql` 增加网站 TTS 服务、usage 与配额表，升级前请备份 SQLite 与主密钥，Cloudflare 先执行远程迁移，详见[部署手册](docs/DEPLOYMENT.md)。

<a id="cloudflare-pages"></a>
## Cloudflare Pages（静态版）

Cloudflare Pages 只托管静态前端，没有 `/api`、D1、登录、账号、邀请码、云端历史或额度。模型配置、历史、收藏、生词本和术语表都保存在当前浏览器。

### 控制台连接 Git 部署

1. 将仓库 Fork 到自己的 GitHub 账号（或使用自己的 Git 仓库），登录 Cloudflare Dashboard。
2. 进入 **Workers & Pages → Create → Pages → Connect to Git**，授权并选择 TransStack 仓库。
3. 项目名称可填 `transstack`（或其他唯一名称），生产分支选择 `main`。
4. 构建设置选择 Framework preset `Vite`；Build command 填 `npm run build:local`；Build output directory 填 `dist-local`；Root directory 留空。
5. 在环境变量中添加 `NODE_VERSION=24.15.0`。
6. 点击 **Save and Deploy**，等待构建完成，打开 `https://<项目名>.pages.dev`。
7. 之后推送到 `main` 会自动重新构建；其他分支和 PR 会生成预览。绑定自定义域名后，请使用固定 HTTPS 域名以保留当前浏览器的存储来源。

也可以在本地构建后用 Wrangler 上传：

```sh
npm ci
npm run build:local
npx wrangler pages deploy dist-local --project-name transstack
```

首次使用先执行 `npx wrangler login`；`--project-name` 按实际创建的 Pages 项目名称替换。

<a id="cloudflare-workers-d1"></a>
## Cloudflare Worker + D1（服务器版，含后端）

只有这一条 Cloudflare 路线包含后端。Worker 同时提供 `dist/` 静态资源和 `/api`，D1 保存账号、邀请码、历史、收藏、生词本、术语表、额度和站点设置。

配置在 `wrangler.jsonc`，Worker 名称为 `transstack`。部署要点：

1. 安装并构建：`npm ci && npm run build`。
2. 执行 `npx wrangler login`。首次部署先用 `npx wrangler d1 create ai-web-translator` 创建 D1，把返回的 `database_id` 填入 `wrangler.jsonc`，并把 `vars.PUBLIC_ORIGIN` 改成实际 HTTPS 地址。
3. 应用远程迁移：`npx wrangler d1 migrations apply DB --remote`。
4. 配置密钥：`npx wrangler secret put PROVIDER_MASTER_KEY`（随机 32 字节 Base64URL）；首次可用 `npx wrangler secret put ADMIN_PASSWORD` 设置管理员初始密码（12–128 位），登录后删除该 Secret。`ADMIN_USERNAME` 可选，默认 `admin`。
5. 先运行 `npx wrangler deploy --dry-run` 检查，再执行 `npm run deploy`（自动应用远程 D1 迁移后部署）。
6. 打开 Worker 地址登录并修改密码。建议按 Workers Paid 规划，并验收 Argon2、SSE、CPU 和内存表现。

本地验证：

```sh
npm ci
npm run build
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run dev:worker
```

在 `.dev.vars` 中填写测试用的 `PROVIDER_MASTER_KEY`、`ADMIN_PASSWORD`（可选 `ADMIN_USERNAME`），访问 `http://localhost:8787`。

### 与 GitHub 同步

- **Cloudflare Workers Builds（推荐）**：在 Cloudflare Dashboard 打开 Worker `transstack` 的 **Settings → Builds & Deployments → Connect Git**（新项目可在 **Workers & Pages → Create → Import a repository**），选择 GitHub 仓库、生产分支 `main` 和仓库根目录。Build command 填 `npm run build`，Deploy command 填 `npm run deploy`，并添加 `NODE_VERSION=24.15.0`。推送到 `main` 后自动构建、应用 D1 迁移并部署；请为构建 API Token 添加 `Account → D1 → Edit` 权限。
- **GitHub Actions**：在仓库 **Settings → Secrets and variables → Actions** 添加 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID`，让工作流在 `main` push 时依次执行 `npm ci`、`npm run build`、`npx wrangler d1 migrations apply DB --remote`、`npx wrangler deploy`。可使用 `cloudflare/wrangler-action@v3`，并把 Token 限制到当前账号的 Workers 和 D1 权限。
- **静态版**：Cloudflare Pages 直接连接 GitHub 仓库后，推送 `main` 会自动执行 `npm run build:local` 并发布 `dist-local/`，但不会创建 Worker 或 D1 后端。

<a id="vercel"></a>
## Vercel（静态版）

Vercel 构建的是静态版站点，没有后端。仓库中的 `vercel.json` 已设置 `npm ci`、`npm run build:local` 和 `dist-local`：

1. 在 Vercel 导入 `Atomic994/TransStack`，Root Directory 保持仓库根目录，Framework Preset 选择 Vite。
2. 确认 Install Command 为 `npm ci`，Build Command 为 `npm run build:local`，Output Directory 为 `dist-local`。
3. 点击 Deploy，打开生成的 HTTPS 地址。
4. 在站内「设置 → 翻译偏好」填写浏览器可直连的模型接口和会话 Key。

不同域名和预览环境使用各自独立的浏览器存储。Vercel 部署不包含 `/api`、登录、邀请码、云端历史或额度；这些需要 Cloudflare Worker + D1 或 Docker Server。需要外接后端时，按 [部署手册](docs/DEPLOYMENT.md#vercel) 的 Vercel rewrites 方案配置。

<a id="github-pages"></a>
## GitHub Pages（静态版）

GitHub Pages 也只发布静态版前端，没有后端：

1. 打开仓库 **Settings → Pages**，把 **Build and deployment → Source** 设为 **GitHub Actions**。
2. 进入 **Actions → Deploy TransStack personal demo → Run workflow**，选择 `main` 运行。
3. 等待 `build` 和 `deploy` 完成，访问 `https://<用户名>.github.io/TransStack/`。

公开演示请只使用合成资料。仓库中的 Docker 发布工作流会构建包含后端的服务器版镜像和静态版镜像，但 GitHub Pages 本身不运行后端；需要账号或额度时使用 Cloudflare Worker + D1 或 Docker Server。详见 [GitHub Pages 部署说明](docs/DEPLOYMENT.md#github-pages)。

## 参考项目

功能设计参考了 [poixeai/translate](https://github.com/poixeai/translate) 和 [NextAI Translator](https://github.com/nextai-translator/nextai-translator)。

## 许可证

本项目采用 [MIT License](LICENSE)。分发本软件或其重要部分时，请保留原始版权声明和许可声明；完整条款以 [LICENSE](LICENSE) 为准。

## 发布版本号

网页端和浏览器扩展分别递增版本。Git 标签、GitHub Release 标题和发布说明一级标题只写 `v0.9.xx`（如 `v0.9.18`），不加项目名、通道或摘要。说明写在正文。包清单、浏览器 manifest、镜像标签和归档路径按工具要求使用纯数字版本。
