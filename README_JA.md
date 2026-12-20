<p align="center">
  <img src="public/favicon-classic.svg" width="96" height="96" alt="TransStack logo" />
</p>

<h1 align="center">TransStack</h1>

<p align="center">個人とチームのためのマルチモデル AI 翻訳ワークスペース</p>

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
  <a href="#editions">エディション</a> ·
  <a href="#features">機能</a> ·
  <a href="#docker">Docker</a> ·
  <a href="#cloudflare-pages">Cloudflare Pages</a> ·
  <a href="#cloudflare-workers-and-d1">Worker + D1</a> ·
  <a href="#vercel">Vercel</a> ·
  <a href="#github-pages">GitHub Pages</a> ·
  <a href="https://github.com/Atomic994/TransStack/releases">リリース</a>
</p>

---

TransStack は、MIT ライセンスの Poixe Translate プロジェクトをベースに Atomic994 が維持するマルチモデル AI 翻訳ワークスペースです。サーバー版では管理者がプロバイダー、キー、クォータを設定します。個人版ではアカウント不要で、データはブラウザに保存されます。

<a id="editions"></a>
## エディション

| 機能 | 個人版 Local | サーバー版 |
| --- | --- | --- |
| サインイン、招待、管理、クォータ | なし。そのまま開けます | ユーザー、ロール、招待、モデル、クォータ、IP 単位のログインロック、送信元 IP の記録 |
| モデル設定 | ブラウザからアクセスできるエンドポイントとユーザーごとのセッションキー | 管理者が管理する暗号化されたプロバイダーキー |
| 履歴、お気に入り、語彙、用語集 | 現在のブラウザの IndexedDB | SQLite または D1。端末間で同期 |
| 使用状況レポートとクラウド履歴 | サーバー側レポートなし | 使用状況統計。クラウド履歴は無効にできます |
| テキスト、OCR、PDF、モデル比較、AI 辞書 | 対応 | 対応 |
| ブラウザ拡張機能 | 利用不可 | ペアリング、選択ツール、記事翻訳、PDF への入口 |
| デプロイ | Docker Local、Cloudflare Pages、Vercel、GitHub Pages（バックエンドなし） | Docker Server または Cloudflare Worker + D1（バックエンドあり） |

両エディションとも **設定 → 個人データ** から個人データ JSON のエクスポート、プレビュー、マージができます。[デプロイガイド](docs/DEPLOYMENT.md) と [移行ガイド](docs/MIGRATION.md) も参照してください。

## デプロイオプション

| エディション | プラットフォーム | バックエンド | 備考 |
| --- | --- | --- | --- |
| 個人版（静的） | Cloudflare Pages | なし | `npm run build:local` で `dist-local/` を公開。ログイン不要でデータはブラウザに保存 |
| 個人版（静的） | Vercel、GitHub Pages、Docker Local | なし | 静的フロントエンドのみ |
| 完全版（フロントエンド + バックエンド） | Cloudflare Worker + D1 | あり | Worker がフロントエンドと `/api` を提供し、D1 がアカウント、履歴、クォータ、設定を保存 |
| 完全版（フロントエンド + バックエンド） | Docker Server | あり | フロントエンド、API、永続 SQLite ボリューム |

Cloudflare Pages は静的個人版専用で、バックエンドはありません。ログイン、招待、クラウド履歴、クォータ、ブラウザ拡張機能のペアリングには Cloudflare Worker + D1 または Docker Server を使用してください。

AI エージェントに同じ手順を実行させることもできます：Vercel の [`deploy-to-vercel`](https://github.com/vercel-labs/agent-skills)、[Cloudflare Skills](https://github.com/cloudflare/skills)、GitHub の [Copilot coding agent](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent)。実行前に、エージェントが提案するコマンドと権限を確認してください。

<a id="features"></a>
## 機能

### 翻訳ワークスペース

OpenAI Chat Completions、OpenAI Responses、Anthropic Messages、Google Gemini、および互換ゲートウェイに対応しています。履歴、お気に入り、語彙、プライベート用語集、2〜3 モデルの比較、AI 辞書、語彙の復習、練習ストーリー、Markdown/LaTeX レンダリングを備えています。

カスタムプロンプトテンプレートは **設定 → 翻訳の設定** で管理し、管理者は同じページでドメインテンプレートを管理します。テンプレートモデルは任意です。固定しない場合は現在の翻訳モデルに従い、モデルを選択すると固定されます。詳しくは [API とモデル設定](docs/API.md) を参照してください。

### 画像、PDF、統合 OCR

**その他のツール → 画像** は JPG、PNG、WebP に対応し、上限は 8 MiB、1200 万画素、各辺 6000 px です。**ドキュメント → PDF** はテキスト層、スキャン、空白ページをローカルで分類し、校正と段落翻訳、原文/バイリンガル/訳文ビュー、UTF-8、バイリンガル Markdown、PDF 印刷エクスポートに対応します。詳しくは [PDF ガイド](docs/PDF.md) を参照してください。

画像と PDF は **設定 → OCR サービス** で唯一有効なプロバイダーを共有します。

| プロバイダー | 接続方法 |
| --- | --- |
| Google Cloud Vision | API キー |
| Baidu OCR | Baidu AI Cloud Qianfan の Bearer キー（オープンソースの PaddleOCR とは別製品） |
| PaddleOCR | PaddleX 互換エンドポイント。Baidu/PaddlePaddle のホスト型またはセルフホスト型 OCR、Bearer キーは任意 |
| Tencent Cloud OCR | SecretId + SecretKey |
| Alibaba Cloud OCR | AccessKey ID + AccessKey Secret |
| TextIn | `x-ti-app-id` + `x-ti-secret-code` |
| Mathpix | `app_id` + `app_key` |
| Azure AI Vision | リソースエンドポイントとサブスクリプションキー（Read API） |
| OCR.Space | API キー、Engine 3 |
| Mistral OCR | API キー、ページ単位の Markdown 形式出力 |
| セルフホストサービス | OpenAI 互換 URL + モデル ID（LM Studio、Ollama など）。API キーは任意 |

利用可能な戦略は、OCR API のみ、AI フォールバック付き OCR API、AI クロスチェック付き OCR API です。OCR API がない場合、TransStack は画像対応の AI モデルを使用し、どちらのクラウド経路も使えない場合はローカルの Tesseract を使用します。サーバーのキーは暗号化され、接続テストが可能です。Local の設定はブラウザの IndexedDB に残ります。

### ブラウザ拡張機能

拡張機能のバージョンはサーバーと同じ `0.7.7` です。手動翻訳、コンテキストメニュー・ショートカット・タブボタンからの選択翻訳、用語検索、語彙への保存、記事のバイリンガル翻訳、サイトごとの設定、ウェブサイトの PDF ワークスペースへの固定入口を提供します。デスクトップ版 Chrome、Edge、Firefox に対応しています。

```sh
npm run build:extension
```

出力先は `dist-extensions/` です。[ストア申請メモ](docs/STORE_SUBMISSION.md) と [拡張機能ガイド](docs/EXTENSION.md) を参照してください。

### ローカルプレビュー

Node.js 24 で実行します。

```sh
npm ci
npm run build
npm run preview:local
```

`http://localhost:8687/login` を開き、`admin` / `password` でログインします。プレビューはメモリ内 SQLite とモックモデルを使用します。LAN テストでは起動前に `TRANSLATOR_PREVIEW_LAN_IP` を PC の LAN IPv4 アドレスに設定してください。テスト用パスワードのプレビューは信頼できるネットワークでのみ使用してください。

<a id="docker"></a>
## Docker

イメージは Linux `amd64` と `arm64`、ポート `8687` に対応しています。リリースでバージョンタグと `latest` が更新されます。

- サーバー版: `ghcr.io/atomic994/transstack:0.7.7`
- 個人版: `ghcr.io/atomic994/transstack-local:0.7.7`

### 個人版

```sh
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/docker-compose.local.yml
docker compose -f docker-compose.local.yml pull
docker compose -f docker-compose.local.yml up -d --wait
```

`http://localhost:8687` を開き、**設定 → 翻訳の設定** でブラウザからアクセスできるエンドポイント、モデル ID、セッションキーを設定します。`LOCAL_WEB_PORT`、`LOCAL_WEB_LISTEN`、`TRANSSTACK_LOCAL_VERSION` で Compose の既定値を上書きできます。

### サーバー版

空のディレクトリで `.env` とマスターキーを準備します。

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

主な `.env` の値は `TRANSSTACK_VERSION=latest`（固定する場合は `0.7.7`）、`PUBLIC_ORIGIN`、`WEB_LISTEN` / `WEB_PORT`、`PROVIDER_MASTER_KEY_PATH`、`ADMIN_USERNAME`、任意の `ALLOWED_PRIVATE_UPSTREAMS` です。

サービスを起動し、生成された一時管理者パスワードを確認します。

```sh
docker compose pull
docker compose up -d --wait
docker compose exec transstack npm --silent run admin:initial-password
```

`http://localhost:8687` を開き、`ADMIN_USERNAME` でサインインしてパスワードを変更します。初期パスワードを設定する場合は `compose.admin-password.yml` を使用してください。[デプロイガイド](docs/DEPLOYMENT.md#docker-compose-与-sqlite) では Docker CLI とリバースプロキシも説明しています。

公開アクセスや LAN アクセスには HTTPS を使用し、`PUBLIC_ORIGIN` をブラウザの URL に合わせてください。アップグレード時は SQLite とマスターキーをバックアップし、プロジェクト名、ボリューム、マスターキーを維持したままバージョンを更新して `docker compose pull && docker compose up -d --wait` を実行します。SQLite マイグレーション `0010`〜`0017` は起動時に実行されます。

<a id="cloudflare-pages"></a>
## Cloudflare Pages（個人版、静的）

Cloudflare Pages は静的ファイルのみをホストします。`/api`、D1、ログイン、アカウント、招待、クラウド履歴、クォータ、拡張機能のペアリングはありません。モデル設定、履歴、お気に入り、語彙、用語集は現在のブラウザに保存されます。

1. リポジトリを自分の GitHub アカウントにフォークするか、自分の Git リポジトリを使い、Cloudflare Dashboard を開きます。
2. **Workers & Pages → Create → Pages → Connect to Git** に進み、GitHub を認証して TransStack を選択します。
3. `transstack` などのプロジェクト名を入力し、本番ブランチを `main` に設定します。
4. フレームワークプリセットで `Vite` を選び、**Build command** を `npm run build:local`、**Build output directory** を `dist-local` に設定し、**Root directory** は空欄にします。
5. 環境変数 `NODE_VERSION=24.15.0` を追加します。
6. **Save and Deploy** をクリックし、ビルド完了後に `https://<project>.pages.dev` を開きます。
7. `main` へのプッシュは自動的に再デプロイされます。他のブランチと PR はプレビューデプロイになります。カスタムドメイン追加後は、ブラウザストレージを同じオリジンに保つため固定の HTTPS ドメインを使用してください。

ローカルでビルドして Wrangler でアップロードする場合：

```sh
npm ci
npm run build:local
npx wrangler pages deploy dist-local --project-name transstack
```

先に `npx wrangler login` を実行し、`--project-name` は作成した Pages プロジェクト名に置き換えてください。

<a id="cloudflare-workers-and-d1"></a>
## Cloudflare Worker + D1（完全版、バックエンドあり）

バックエンドを備える Cloudflare の経路はこれだけです。1 つの Worker が `dist/` と `/api` を提供し、D1 がアカウント、招待、履歴、お気に入り、語彙、用語集、クォータ、設定を保存し、ブラウザ拡張機能のペアリングを可能にします。

設定は `wrangler.jsonc` にあり、Worker 名は `transstack` です：

1. インストールとビルド：`npm ci && npm run build`。
2. `npx wrangler login` を実行します。新規デプロイでは `npx wrangler d1 create ai-web-translator` で D1 を作成し、返された `database_id` を `wrangler.jsonc` にコピーし、`vars.PUBLIC_ORIGIN` を実際の HTTPS オリジンに設定します。
3. マイグレーションを適用：`npx wrangler d1 migrations apply DB --remote`。
4. シークレットを設定：`npx wrangler secret put PROVIDER_MASTER_KEY`（ランダムな 32 バイトの Base64URL）、初回設定では `npx wrangler secret put ADMIN_PASSWORD`（12〜128 文字）。サインイン後に `ADMIN_PASSWORD` を削除します。`ADMIN_USERNAME` は任意で、既定値は `admin` です。
5. `npx wrangler deploy --dry-run` を実行してから `npm run deploy` を実行します（リモートの D1 マイグレーションを適用してからデプロイします）。
6. サインインしてパスワードを変更します。Workers Paid を前提に計画し、Argon2、SSE、CPU、メモリを検証してください。

ローカル検証：

```sh
npm ci
npm run build
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run dev:worker
```

`.dev.vars` にテスト用の `PROVIDER_MASTER_KEY`、`ADMIN_PASSWORD`、任意の `ADMIN_USERNAME` を設定し、`http://localhost:8787` を開きます。

### GitHub との同期

- **Cloudflare Workers Builds（推奨）**：Worker `transstack` を開き、**Settings → Builds & Deployments → Connect Git**（新規なら **Workers & Pages → Create → Import a repository**）から GitHub リポジトリ、本番ブランチ `main`、リポジトリルートを選択します。Build command を `npm run build`、Deploy command を `npm run deploy` に設定し、`NODE_VERSION=24.15.0` を追加します。`main` へのプッシュで自動的にビルド、D1 マイグレーションの適用、デプロイが行われます。ビルド用 API トークンに `Account → D1 → Edit` 権限を付与してください。
- **GitHub Actions**：**Settings → Secrets and variables → Actions** に `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を追加します。`main` へのプッシュで `npm ci`、`npm run build`、`npx wrangler d1 migrations apply DB --remote`、`npx wrangler deploy` を実行するワークフローを設定します。`cloudflare/wrangler-action@v3` を使い、トークンをこのアカウントの Workers と D1 に限定できます。
- **静的個人版**：同じ GitHub リポジトリを Cloudflare Pages に接続します。`main` へのプッシュで `npm run build:local` が実行され、`dist-local/` が公開されます。Worker や D1 バックエンドは作成されません。

<a id="vercel"></a>
## Vercel（個人版、静的）

Vercel は静的個人版のみをビルドします。リポジトリの `vercel.json` に `npm ci`、`npm run build:local`、`dist-local` が設定されています：

1. Vercel で `Atomic994/TransStack` をインポートし、リポジトリルートを維持して Vite を選択します。
2. Install Command `npm ci`、Build Command `npm run build:local`、Output Directory `dist-local` を確認します。
3. デプロイして HTTPS URL を開きます。
4. **設定 → 翻訳の設定** でモデルのエンドポイントとセッションキーを設定します。

オリジンごとにブラウザストレージは別です。Vercel のデプロイには `/api`、ログイン、招待、クラウド履歴、クォータ、拡張機能のペアリングがありません。これらには Cloudflare Worker + D1 または Docker Server を使用してください。外部バックエンドを接続する場合は、[デプロイガイド](docs/DEPLOYMENT.md#vercel) の Vercel rewrites 設定に従ってください。

<a id="github-pages"></a>
## GitHub Pages（個人版、静的）

GitHub Pages も静的個人版のフロントエンドのみを公開します：

1. **Settings → Pages → Source** を **GitHub Actions** に設定します。
2. `main` で **Actions → Deploy TransStack personal demo → Run workflow** を実行します。
3. `build` と `deploy` の完了後、`https://<owner>.github.io/TransStack/` を開きます。

公開デモでは合成データのみを使用してください。Docker リリースワークフローは Server イメージ（バックエンドあり）と Personal イメージの両方をビルドしますが、GitHub Pages 自体はバックエンドを実行しません。アカウント、クォータ、拡張機能には Cloudflare Worker + D1 または Docker Server を使用してください。詳しくは [GitHub Pages デプロイ](docs/DEPLOYMENT.md#github-pages) を参照してください。

## 参考プロジェクトとライセンス

機能は [poixeai/translate](https://github.com/poixeai/translate) と [NextAI Translator](https://github.com/nextai-translator/nextai-translator) を参考にしています。TransStack は [MIT ライセンス](LICENSE) で公開されています。
