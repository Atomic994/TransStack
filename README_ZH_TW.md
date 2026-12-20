<p align="center">
  <img src="public/favicon-classic.svg" width="96" height="96" alt="TransStack logo" />
</p>

<h1 align="center">TransStack</h1>

<p align="center">為個人與團隊打造的多模型 AI 翻譯工作台</p>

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
  <a href="#editions">版本</a> ·
  <a href="#features">功能</a> ·
  <a href="#docker">Docker</a> ·
  <a href="#cloudflare-pages">Cloudflare Pages</a> ·
  <a href="#cloudflare-workers-and-d1">Worker + D1</a> ·
  <a href="#vercel">Vercel</a> ·
  <a href="#github-pages">GitHub Pages</a> ·
  <a href="https://github.com/Atomic994/TransStack/releases">版本發佈</a>
</p>

---

TransStack 是一套為個人與團隊打造的多模型 AI 翻譯工作台，以 MIT 授權的 Poixe Translate 專案為基礎，並由 Atomic994 維護。伺服器版由管理員統一設定供應商、金鑰與額度；個人版免登入，資料保存在瀏覽器中。

<a id="editions"></a>
## 版本

| 功能 | 個人版 Local | 伺服器版 Server |
| --- | --- | --- |
| 登入、邀請碼、管理後台與用量額度 | 不提供，開啟即可使用 | 支援使用者、角色、邀請碼、模型、額度、依 IP 的登入鎖定與來源 IP 記錄 |
| 模型設定 | 每位使用者填寫瀏覽器可連線的端點與工作階段金鑰 | 由管理員管理加密的供應商金鑰 |
| 歷史紀錄、收藏、生詞本、術語表 | 儲存在目前瀏覽器的 IndexedDB | 儲存在 SQLite 或 D1，可跨裝置同步 |
| 使用量統計與雲端歷史紀錄 | 無伺服器端統計 | 提供使用量統計；可關閉雲端歷史紀錄 |
| 文字、OCR、PDF、模型對照與 AI 字典 | 支援 | 支援 |
| 瀏覽器擴充功能 | 不提供 | 支援配對、劃詞工具、文章翻譯與 PDF 入口 |
| 部署方式 | Docker Local、Cloudflare Pages、Vercel 或 GitHub Pages（均無後端） | Docker Server 或 Cloudflare Worker + D1（有後端） |

兩種版本都可在 **設定 → 個人資料** 匯出、預覽與合併個人資料 JSON。詳見 [部署指南](docs/DEPLOYMENT.md) 與 [遷移指南](docs/MIGRATION.md)。

## 部署方式

| 專案形態 | 平台 | 後端 | 說明 |
| --- | --- | --- | --- |
| 個人版（純靜態） | Cloudflare Pages | 無 | 執行 `npm run build:local` 後發佈 `dist-local/`；免登入，資料保存在瀏覽器 |
| 個人版（純靜態） | Vercel、GitHub Pages、Docker Local | 無 | 只部署前端靜態檔案 |
| 完全版（前端 + 後端） | Cloudflare Worker + D1 | 有 | Worker 提供前端和 `/api`，D1 保存帳號、紀錄、配額和設定 |
| 完全版（前端 + 後端） | Docker Server | 有 | 前端、API 和 SQLite 持久資料卷 |

Cloudflare Pages 只適用於個人版靜態網站，沒有後端。需要登入、邀請碼、雲端紀錄、配額管理或瀏覽器擴充功能配對時，請使用 Cloudflare Worker + D1 或 Docker Server。

也可以讓 AI Agent 按以上流程部署：Vercel 的 [`deploy-to-vercel`](https://github.com/vercel-labs/agent-skills)、Cloudflare 的 [Cloudflare Skills](https://github.com/cloudflare/skills)，以及 GitHub 的 [Copilot coding agent](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent)。執行前請檢查 Agent 產生的指令和權限。

<a id="features"></a>
## 功能

### 翻譯工作台

支援 OpenAI Chat Completions、OpenAI Responses、Anthropic Messages、Google Gemini 與相容的閘道。工作台包含歷史紀錄、收藏、生詞本、私人術語表、2–3 個模型並排對照、AI 字典、生詞複習、記憶文章，以及 Markdown/LaTeX 排版顯示。

自訂提示詞範本位於 **設定 → 翻譯偏好**；管理員也在同一頁維護領域範本。範本模型為選填：不固定時會跟隨翻譯頁目前的模型，選取特定模型後才會固定。詳見 [API 與模型設定](docs/API.md)。

### 圖片、PDF 與統一 OCR

**更多工具 → 圖片** 支援 JPG、PNG 與 WebP，單張上限 8 MiB、1200 萬像素，長邊不超過 6000 px。**文件 → PDF** 會在本機判斷文字層頁、掃描頁與空白頁，支援校對與段落翻譯、原文／雙語／譯文檢視，並可匯出 UTF-8、雙語 Markdown 或列印另存為 PDF。詳見 [PDF 指南](docs/PDF.md)。

圖片與 PDF 共用 **設定 → OCR 服務** 中唯一啟用的供應商：

| 供應商 | 連線方式 |
| --- | --- |
| Google Cloud Vision | API 金鑰 |
| 百度 OCR | 百度智能雲千帆 Bearer 金鑰（與開源的 PaddleOCR 為不同產品） |
| PaddleOCR | PaddleX 相容端點，可連接百度雲／飛槳託管或自架服務，Bearer 金鑰為選填 |
| 騰訊雲 OCR | SecretId + SecretKey |
| 阿里雲 OCR | AccessKey ID + AccessKey Secret |
| TextIn | `x-ti-app-id` + `x-ti-secret-code` |
| Mathpix | `app_id` + `app_key` |
| Azure AI Vision | 資源端點與訂用帳戶金鑰（Read API） |
| OCR.Space | API 金鑰，Engine 3 |
| Mistral OCR | API 金鑰，逐頁輸出 Markdown 風格原文 |
| 自架服務 | OpenAI 相容網址 + 模型 ID，適用於 LM Studio、Ollama 等服務；API 金鑰為選填 |

可選策略包括僅使用 OCR API、以 AI 作為 OCR API 備援，以及 OCR API 搭配 AI 交叉驗證。未設定 OCR API 時，TransStack 會改用具影像辨識能力的 AI 模型；若兩種雲端路徑都不可用，則改用本機 Tesseract。伺服器版金鑰會加密保存並可測試連線；Local 設定則保存在瀏覽器的 IndexedDB。

### 瀏覽器擴充功能

擴充功能版本為 `0.7.7`，與伺服器一致。提供手動翻譯、透過右鍵選單／快捷鍵／分頁按鈕進行選取翻譯、詞彙查詢、加入生詞本、雙語文章翻譯、網站偏好設定，以及網站 PDF 工作台的固定入口。支援桌面版 Chrome、Edge 與 Firefox：

```sh
npm run build:extension
```

輸出位於 `dist-extensions/`。詳見 [商店送審說明](docs/STORE_SUBMISSION.md) 與 [擴充功能指南](docs/EXTENSION.md)。

### 本機預覽

使用 Node.js 24：

```sh
npm ci
npm run build
npm run preview:local
```

開啟 `http://localhost:8687/login`，使用 `admin` / `password` 登入。預覽使用記憶體內的 SQLite 與模擬模型。若要在區域網路測試，啟動前先將 `TRANSLATOR_PREVIEW_LAN_IP` 設為電腦的區域網路 IPv4 位址；使用測試密碼的預覽僅適合在可信任網路中使用。

<a id="docker"></a>
## Docker

映像檔支援 Linux `amd64` 與 `arm64`，連接埠為 `8687`。發行版本會更新版本標籤與 `latest`：

- 伺服器版：`ghcr.io/atomic994/transstack:0.7.7`
- 個人版：`ghcr.io/atomic994/transstack-local:0.7.7`

### 個人版

```sh
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/docker-compose.local.yml
docker compose -f docker-compose.local.yml pull
docker compose -f docker-compose.local.yml up -d --wait
```

開啟 `http://localhost:8687`，並在 **設定 → 翻譯偏好** 設定瀏覽器可連線的端點、模型 ID 與工作階段金鑰。`LOCAL_WEB_PORT`、`LOCAL_WEB_LISTEN` 與 `TRANSSTACK_LOCAL_VERSION` 可覆寫 Compose 預設值。

### 伺服器版

在空目錄中準備 `.env` 與主金鑰：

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

主要 `.env` 設定值：`TRANSSTACK_VERSION=latest`（固定版本時填 `0.7.7`）、`PUBLIC_ORIGIN`、`WEB_LISTEN` / `WEB_PORT`、`PROVIDER_MASTER_KEY_PATH`、`ADMIN_USERNAME`，以及選填的 `ALLOWED_PRIVATE_UPSTREAMS`。

啟動服務並讀取產生的暫時管理員密碼：

```sh
docker compose pull
docker compose up -d --wait
docker compose exec transstack npm --silent run admin:initial-password
```

開啟 `http://localhost:8687`，以 `ADMIN_USERNAME` 登入後變更密碼。若要指定初始密碼，請使用 `compose.admin-password.yml`；[部署指南](docs/DEPLOYMENT.md#docker-compose-与-sqlite) 也說明 Docker CLI 與反向代理的設定。

公開或區域網路存取請使用 HTTPS，並讓 `PUBLIC_ORIGIN` 與瀏覽器網址一致。升級前請備份 SQLite 與主金鑰，保留原本的專案名稱、資料磁碟區與主金鑰，更新版本後執行 `docker compose pull && docker compose up -d --wait`。SQLite 遷移 `0010`–`0017` 會在啟動時執行。

<a id="cloudflare-pages"></a>
## Cloudflare Pages（個人版，純靜態）

Cloudflare Pages 只託管靜態前端，沒有 `/api`、D1、登入、帳號、邀請碼、雲端紀錄、配額或瀏覽器擴充功能配對。模型設定、紀錄、收藏、生詞本和術語表都保存在目前瀏覽器。

1. 將儲存庫 Fork 到自己的 GitHub 帳號（或使用自己的 Git 儲存庫），登入 Cloudflare Dashboard。
2. 進入 **Workers & Pages → Create → Pages → Connect to Git**，授權並選擇 TransStack 儲存庫。
3. 專案名稱可填 `transstack`（或其他唯一名稱），生產分支選擇 `main`。
4. 建置設定選擇 Framework preset `Vite`；Build command 填 `npm run build:local`；Build output directory 填 `dist-local`；Root directory 留空。
5. 在環境變數新增 `NODE_VERSION=24.15.0`。
6. 點擊 **Save and Deploy**，等待建置完成，開啟 `https://<project>.pages.dev`。
7. 之後推送到 `main` 會自動重新建置；其他分支和 PR 會產生預覽。連結自訂網域後，請使用固定 HTTPS 網域以保留目前瀏覽器的儲存來源。

也可以在本地建置後用 Wrangler 上傳：

```sh
npm ci
npm run build:local
npx wrangler pages deploy dist-local --project-name transstack
```

首次使用先執行 `npx wrangler login`；`--project-name` 按實際建立的 Pages 專案名稱替換。

<a id="cloudflare-workers-and-d1"></a>
## Cloudflare Worker + D1（完全版，含後端）

只有這條 Cloudflare 路線包含後端。Worker 同時提供 `dist/` 靜態資源和 `/api`，D1 保存帳號、邀請碼、紀錄、收藏、生詞本、術語表、配額和站點設定，並支援瀏覽器擴充功能配對。

設定在 `wrangler.jsonc`，Worker 名稱為 `transstack`。部署要點：

1. 安裝並建置：`npm ci && npm run build`。
2. 執行 `npx wrangler login`。首次部署先用 `npx wrangler d1 create ai-web-translator` 建立 D1，把返回的 `database_id` 填入 `wrangler.jsonc`，並把 `vars.PUBLIC_ORIGIN` 改成實際 HTTPS 位址。
3. 套用遠端遷移：`npx wrangler d1 migrations apply DB --remote`。
4. 設定密鑰：`npx wrangler secret put PROVIDER_MASTER_KEY`（隨機 32 位元組 Base64URL）；首次可用 `npx wrangler secret put ADMIN_PASSWORD` 設定管理員初始密碼（12–128 位），登入後刪除該 Secret。`ADMIN_USERNAME` 選填，預設 `admin`。
5. 先執行 `npx wrangler deploy --dry-run` 檢查，再執行 `npm run deploy`（自動套用遠端 D1 遷移後部署）。
6. 開啟 Worker 位址登入並修改密碼。建議按 Workers Paid 規劃，並驗收 Argon2、SSE、CPU 和記憶體表現。

本地驗證：

```sh
npm ci
npm run build
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run dev:worker
```

在 `.dev.vars` 填入測試用的 `PROVIDER_MASTER_KEY`、`ADMIN_PASSWORD`（選填 `ADMIN_USERNAME`），開啟 `http://localhost:8787`。

### 與 GitHub 同步

- **Cloudflare Workers Builds（建議）**：在 Cloudflare Dashboard 開啟 Worker `transstack` 的 **Settings → Builds & Deployments → Connect Git**（新專案可在 **Workers & Pages → Create → Import a repository**），選擇 GitHub 儲存庫、生產分支 `main` 和儲存庫根目錄。Build command 填 `npm run build`，Deploy command 填 `npm run deploy`，並新增 `NODE_VERSION=24.15.0`。推送到 `main` 後自動建置、套用 D1 遷移並部署；請為建置 API Token 新增 `Account → D1 → Edit` 權限。
- **GitHub Actions**：在儲存庫 **Settings → Secrets and variables → Actions** 新增 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID`，讓工作流在 `main` push 時依次執行 `npm ci`、`npm run build`、`npx wrangler d1 migrations apply DB --remote`、`npx wrangler deploy`。可使用 `cloudflare/wrangler-action@v3`，並把 Token 限制到目前帳號的 Workers 和 D1 權限。
- **靜態個人版**：Cloudflare Pages 直接連接 GitHub 儲存庫後，推送 `main` 會自動執行 `npm run build:local` 並發佈 `dist-local/`，但不會建立 Worker 或 D1 後端。

<a id="vercel"></a>
## Vercel（個人版，純靜態）

Vercel 建置的是個人版靜態網站，沒有後端。儲存庫中的 `vercel.json` 已設定 `npm ci`、`npm run build:local` 和 `dist-local`：

1. 在 Vercel 匯入 `Atomic994/TransStack`，Root Directory 保持儲存庫根目錄，Framework Preset 選擇 Vite。
2. 確認 Install Command 為 `npm ci`，Build Command 為 `npm run build:local`，Output Directory 為 `dist-local`。
3. 點擊 Deploy，開啟產生的 HTTPS 位址。
4. 在站內「設定 → 翻譯偏好」填寫瀏覽器可直連的模型介面和會話 Key。

不同網域和預覽環境使用各自獨立的瀏覽器儲存空間。Vercel 部署不包含 `/api`、登入、邀請碼、雲端紀錄、配額或瀏覽器擴充功能配對；這些需要 Cloudflare Worker + D1 或 Docker Server。需要外接後端時，按 [部署指南](docs/DEPLOYMENT.md#vercel) 的 Vercel rewrites 方案設定。

<a id="github-pages"></a>
## GitHub Pages（個人版，純靜態）

GitHub Pages 也只發佈個人版靜態前端，沒有後端：

1. 將 **Settings → Pages → Source** 設為 **GitHub Actions**。
2. 在 `main` 分支執行 **Actions → Deploy TransStack personal demo → Run workflow**。
3. `build` 與 `deploy` 完成後，開啟 `https://<owner>.github.io/TransStack/`。

公開示範請只使用合成資料。儲存庫中的 Docker 發佈工作流會建置包含後端的 Server 映像和個人版映像，但 GitHub Pages 本身不執行後端；需要帳號、配額或擴充功能時請使用 Cloudflare Worker + D1 或 Docker Server。詳見 [GitHub Pages 部署](docs/DEPLOYMENT.md#github-pages)。

## 參考專案與授權

功能參考 [poixeai/translate](https://github.com/poixeai/translate) 與 [NextAI Translator](https://github.com/nextai-translator/nextai-translator)。TransStack 以 [MIT 授權條款](LICENSE) 發佈。
