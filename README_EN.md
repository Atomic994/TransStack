<p align="center">
  <img src="public/favicon-classic.svg" width="96" height="96" alt="TransStack logo" />
</p>

<h1 align="center">TransStack</h1>

<p align="center">Multi-model AI translation workspace for individuals and teams</p>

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
  <a href="#editions">Editions</a> ·
  <a href="#features">Features</a> ·
  <a href="#docker">Docker</a> ·
  <a href="#cloudflare-pages">Cloudflare Pages</a> ·
  <a href="#cloudflare-workers-and-d1">Worker + D1</a> ·
  <a href="#vercel">Vercel</a> ·
  <a href="#github-pages">GitHub Pages</a> ·
  <a href="https://github.com/Atomic994/TransStack/releases">Releases</a>
</p>

---

TransStack is a multi-model AI translation workspace based on the MIT-licensed Poixe Translate project and maintained by Atomic994. Administrators configure providers, keys and quotas for the server edition; the static edition needs no account and keeps data in the browser.

This README is available in 16 languages; use the language bar at the top to switch.

## Editions

**0.9.7 · Image and document translation**  Enable auto-translate to translate recognized text as it becomes available. Scanned PDFs are processed page by page.

**Extension sign-in**  Enable extension access and set `PUBLIC_ORIGIN` to the HTTPS origin entered in Account & sync. Signing in on the website completes device authorization without copying a code.


| Feature | Static | Server |
| --- | --- | --- |
| Sign-in, invitations, admin and quotas | Not included; opens directly | Users, roles, invitations, models, quotas, IP-based login lockout and source IP logging |
| Model configuration | Browser-accessible endpoint and session key per user | Encrypted provider keys managed by administrators |
| History, favorites, vocabulary, glossary | IndexedDB in the current browser | SQLite or D1, synced across devices |
| Usage reporting and cloud history | No server-side reporting | Usage stats; cloud history can be disabled |
| Text, OCR, PDF, comparison and AI dictionary | Supported | Supported |
| Deployment | Docker static image, Cloudflare Pages, Vercel or GitHub Pages (no backend) | Docker Server or Cloudflare Worker + D1 (with backend) |

Both editions export, preview and merge personal-data JSON from **Settings → Personal data**. See the [deployment guide](docs/DEPLOYMENT.md) and [migration guide](docs/MIGRATION.md).

## Deployment options

| Edition | Platform | Backend | Notes |
| --- | --- | --- | --- |
| Static | Cloudflare Pages | None | `npm run build:local` publishes `dist-local/`; no login, data stays in the browser |
| Static | Vercel, GitHub Pages, Docker static image | None | Static frontend only |
| Server (with backend) | Cloudflare Worker + D1 | Yes | Worker serves the frontend and `/api`; D1 stores accounts, history, quotas and settings |
| Server (with backend) | Docker Server | Yes | Frontend, API and persistent SQLite volume |

Cloudflare Pages is for the static edition only and has no backend. Use Cloudflare Worker + D1 or Docker Server for login, invitations, cloud history or quotas.

You can also have an AI agent follow these steps: Vercel's [`deploy-to-vercel`](https://github.com/vercel-labs/agent-skills), [Cloudflare Skills](https://github.com/cloudflare/skills), and GitHub's [Copilot coding agent](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent). Review the commands and permissions an agent proposes before running them.

## Features

### Translation workspace

Supports OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, Google Gemini and compatible gateways. The workspace includes history, favorites, vocabulary, private glossaries, 2–3 model comparison, an AI dictionary, vocabulary review, practice stories and Markdown/LaTeX rendering.

Custom prompt templates are managed in **Settings → Translation preferences**; administrators manage domain templates on the same page. A template model is optional: leave it unfixed to follow the current translation model, or select a model to pin it. See [API and model configuration](docs/API.md).

Server administrators can enable voice input when needed. The self-hosted OpenAI-compatible entry works with oMLX, Qwen3-ASR, Whisper and other `/v1/audio/transcriptions` services without being tied to New API. The admin page also groups native adapters for OpenAI, Mistral, ElevenLabs, Tencent Cloud, Doubao Voice, Deepgram, Alibaba Cloud Model Studio, Baidu Cloud, Azure AI Speech, iFlytek, Google Cloud Speech-to-Text, Amazon Transcribe and four optional asynchronous file services. Each preset includes notes on parameters, prerequisites, returns, errors and cautions. Cloud transcription is off by default, keys stay on the server, and failures never retry or switch providers automatically. Stop a recording to receive an editable transcript, then choose Translate. Local users can keep using system keyboard dictation. [Voice input and deployment guide](docs/VOICE_INPUT.md)

### Read aloud and unified TTS

Read aloud uses a TTS provider independent from translation and speech input, while keeping browser SpeechSynthesis as the zero-configuration fallback. The web app and browser extension support selections, paragraphs, articles, dictionary cards, the standalone translation window and popup playback, with play, pause, resume, stop, cancel, replay, segmented queues, sentence highlighting and local audio cache. Playback is always user-triggered and never starts automatically, records audio or uploads page content.

Custom speech providers can call oMLX/mlx-audio, Kokoro, Qwen3-TTS, OpenAI-compatible `/v1/audio/speech`, a New API gateway or native cloud APIs. Website administrators configure server-side TTS providers; keys are encrypted on the server and usage records include characters, daily request/character quotas and device isolation. New API is a gateway, not a model runtime, so model support must be confirmed through live `/v1/models` and `/v1/audio/speech` tests. `voice`, `language`, `instructions`, `ref_audio`, `ref_text` and `stream` are capability-negotiated: unsupported fields are rejected explicitly rather than silently dropped. See [TTS documentation](docs/TTS.md) and [V13 acceptance report](docs/TTS_V13_ACCEPTANCE.md).

### Images, PDF and shared OCR

**More tools → Image** accepts JPG, PNG and WebP up to 8 MiB, 12 megapixels and 6000 px per edge. **Documents → PDF** classifies text-layer, scanned and blank pages locally, supports proofreading and paragraph translation, original/bilingual/translated views, and UTF-8, bilingual Markdown or print-to-PDF export. See the [PDF guide](docs/PDF.md).

Images and PDFs share the single active provider in **Settings → OCR service**:

| Provider | Connection |
| --- | --- |
| Google Cloud Vision | API key |
| Baidu OCR | Baidu AI Cloud Qianfan bearer key (separate from open-source PaddleOCR) |
| PaddleOCR | PaddleX-compatible endpoint for Baidu/PaddlePaddle hosted or self-hosted OCR, optional bearer key |
| Tencent Cloud OCR | SecretId + SecretKey |
| Alibaba Cloud OCR | AccessKey ID + AccessKey Secret |
| TextIn | `x-ti-app-id` + `x-ti-secret-code` |
| Mathpix | `app_id` + `app_key` |
| Azure AI Vision | Resource endpoint and subscription key (Read API) |
| OCR.Space | API key, Engine 3 |
| Mistral OCR | API key, page-by-page Markdown-style output |
| Self-hosted service | OpenAI-compatible URL + model ID for LM Studio, Ollama and similar services; optional API key |

Available strategies are OCR API only, OCR API with AI fallback and OCR API plus AI cross-check. Without an OCR API, TransStack uses a vision-capable AI model, then local Tesseract if neither cloud route is available. Server keys are encrypted and can be connection-tested; Local settings stay in browser IndexedDB.

### Companion browser extension

TransStack has a companion browser extension. Download it from {{STORE_NAME}}: {{STORE_URL}}.

Use the extension without signing in. Authorize a device on the server edition for optional vocabulary and personal settings sync. Select website models separately.

[V14 ADR](docs/V14_ARCHITECTURE.md) · [Sync](docs/V14_SYNC_PROTOCOL.md) · [Migration](docs/V14_MIGRATION.md) · [Tests](docs/V14_ACCEPTANCE.md)

### Local preview

With Node.js 24:

```sh
npm ci
npm run build
npm run preview:local
```

Open `http://localhost:8687/login` with `admin` / `password`. The preview uses in-memory SQLite and mock models. For LAN testing, set `TRANSLATOR_PREVIEW_LAN_IP` to the computer's LAN IPv4 before starting; only use this test-password preview on a trusted network.

## Docker

Images support Linux `amd64` and `arm64` on port `8687`. Releases update the version tag and `latest`:

- Server: `ghcr.io/atomic994/transstack:0.9.18`
- Static: `ghcr.io/atomic994/transstack-local:0.9.18`

### Static edition

```sh
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/docker-compose.local.yml
docker compose -f docker-compose.local.yml pull
docker compose -f docker-compose.local.yml up -d --wait
```

Open `http://localhost:8687` and configure a browser-accessible endpoint, model ID and session key in **Settings → Translation preferences**. `LOCAL_WEB_PORT`, `LOCAL_WEB_LISTEN` and `TRANSSTACK_LOCAL_VERSION` override Compose defaults.

### Server edition

Prepare `.env` and the master key in an empty directory:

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

Key `.env` values: `TRANSSTACK_VERSION=latest` (`0.9.18` to pin), `PUBLIC_ORIGIN`, `WEB_LISTEN` / `WEB_PORT`, `PROVIDER_MASTER_KEY_PATH`, `ADMIN_USERNAME` and optional `ALLOWED_PRIVATE_UPSTREAMS`.

Start and read the generated temporary administrator password:

```sh
docker compose pull
docker compose up -d --wait
docker compose exec transstack npm --silent run admin:initial-password
```

Open `http://localhost:8687`, sign in with `ADMIN_USERNAME`, and change the password. To set an initial password, use `compose.admin-password.yml`; the [deployment guide](docs/DEPLOYMENT.md#docker-compose-与-sqlite) also covers the Docker CLI and reverse proxies.

Use HTTPS for public or LAN access and match `PUBLIC_ORIGIN` to the browser URL. For upgrades, back up SQLite and the master key, keep the existing project name, volume and master key, update the version, then run `docker compose pull && docker compose up -d --wait`. SQLite migrations `0010`–`0022` run on startup; `0021_tts.sql` adds server TTS services, usage and quota tables. Back up SQLite and the master key before upgrading and apply remote Cloudflare migrations first; see the [deployment guide](docs/DEPLOYMENT.md).

<a id="cloudflare-pages"></a>
## Cloudflare Pages (Static)

Cloudflare Pages hosts static files only. It has no `/api`, D1, login, accounts, invitations, cloud history or quotas. Model settings, history, favorites, vocabulary and glossaries stay in the current browser.

1. Fork the repository to your GitHub account (or use your own Git repository) and open the Cloudflare Dashboard.
2. Go to **Workers & Pages → Create → Pages → Connect to Git**, authorize GitHub and select TransStack.
3. Enter a project name such as `transstack` and set the production branch to `main`.
4. Use the `Vite` framework preset, set **Build command** to `npm run build:local`, **Build output directory** to `dist-local`, and leave **Root directory** empty.
5. Add the environment variable `NODE_VERSION=24.15.0`.
6. Click **Save and Deploy**, wait for the build, then open `https://<project>.pages.dev`.
7. Pushes to `main` redeploy automatically; other branches and PRs get preview deployments. Use a fixed HTTPS domain after adding a custom domain so browser storage stays on one origin.

Or build locally and upload with Wrangler:

```sh
npm ci
npm run build:local
npx wrangler pages deploy dist-local --project-name transstack
```

Run `npx wrangler login` first and replace `--project-name` with the Pages project you created.

<a id="cloudflare-workers-and-d1"></a>
## Cloudflare Worker + D1 (Server, with backend)

This is the only Cloudflare route with a backend. One Worker serves `dist/` and `/api`; D1 stores accounts, invitations, history, favorites, vocabulary, glossaries, quotas and settings.

The configuration is in `wrangler.jsonc`, with Worker name `transstack`:

1. Install and build: `npm ci && npm run build`.
2. Run `npx wrangler login`. For a new deployment, create D1 with `npx wrangler d1 create ai-web-translator`, copy the returned `database_id` into `wrangler.jsonc`, and set `vars.PUBLIC_ORIGIN` to the real HTTPS origin.
3. Apply migrations: `npx wrangler d1 migrations apply DB --remote`.
4. Set secrets: `npx wrangler secret put PROVIDER_MASTER_KEY` (random 32-byte Base64URL) and, for first setup, `npx wrangler secret put ADMIN_PASSWORD` (12–128 characters). Delete `ADMIN_PASSWORD` after signing in. `ADMIN_USERNAME` is optional and defaults to `admin`.
5. Run `npx wrangler deploy --dry-run`, then `npm run deploy` (applies remote D1 migrations, then deploys).
6. Sign in and change the password. Plan for Workers Paid and verify Argon2, SSE, CPU and memory behavior.

Local verification:

```sh
npm ci
npm run build
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run dev:worker
```

Put a test `PROVIDER_MASTER_KEY`, `ADMIN_PASSWORD` and optional `ADMIN_USERNAME` in `.dev.vars`, then open `http://localhost:8787`.

### Syncing with GitHub

- **Cloudflare Workers Builds (recommended)**: Open Worker `transstack` → **Settings → Builds & Deployments → Connect Git** (or **Workers & Pages → Create → Import a repository**), choose the GitHub repository, production branch `main` and repository root. Set Build command to `npm run build`, Deploy command to `npm run deploy`, and add `NODE_VERSION=24.15.0`. Pushes to `main` build, apply D1 migrations and deploy automatically; grant `Account → D1 → Edit` to the build API token.
- **GitHub Actions**: Add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` under **Settings → Secrets and variables → Actions**. Run a workflow on pushes to `main` that executes `npm ci`, `npm run build`, `npx wrangler d1 migrations apply DB --remote`, and `npx wrangler deploy`. You can use `cloudflare/wrangler-action@v3` and scope the token to Workers and D1 for this account.
- **Static edition**: Connect the same GitHub repository to Cloudflare Pages; pushes to `main` run `npm run build:local` and publish `dist-local/`. This does not create a Worker or D1 backend.

<a id="vercel"></a>
## Vercel (Static)

Vercel builds the static edition only. The repository's `vercel.json` sets `npm ci`, `npm run build:local` and `dist-local`:

1. Import `Atomic994/TransStack` in Vercel, keep the repository root and choose Vite.
2. Confirm Install Command `npm ci`, Build Command `npm run build:local` and Output Directory `dist-local`.
3. Deploy and open the HTTPS URL.
4. Configure a model endpoint and session key in **Settings → Translation preferences**.

Each origin has separate browser storage. A Vercel deployment has no `/api`, login, invitations, cloud history or quotas; use Cloudflare Worker + D1 or Docker Server for those. To attach an external backend, follow the Vercel rewrites setup in the [deployment guide](docs/DEPLOYMENT.md#vercel).

<a id="github-pages"></a>
## GitHub Pages (Static)

GitHub Pages also publishes the static frontend only:

1. Set **Settings → Pages → Source** to **GitHub Actions**.
2. Run **Actions → Deploy TransStack personal demo → Run workflow** on `main`.
3. After `build` and `deploy`, open `https://<owner>.github.io/TransStack/`.

Use only synthetic data on the public demo. The Docker release workflow builds both the Server image (with backend) and the Static image, but GitHub Pages itself does not run a backend. Use Cloudflare Worker + D1 or Docker Server for accounts or quotas. See [GitHub Pages deployment](docs/DEPLOYMENT.md#github-pages).

## References and license

Functionality references [poixeai/translate](https://github.com/poixeai/translate) and [NextAI Translator](https://github.com/nextai-translator/nextai-translator). TransStack is released under the [MIT License](LICENSE).

## Release naming

The web app and extension are versioned independently. Use only `v0.9.xx` (for example, `v0.9.18`) for Git tags, GitHub release titles and release note headings. Put descriptions in the body. Keep numeric versions in manifests, image tags and artifact paths.
