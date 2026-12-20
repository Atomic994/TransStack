<p align="center">
  <img src="public/favicon-classic.svg" width="96" height="96" alt="TransStack logo" />
</p>

<h1 align="center">TransStack</h1>

<p align="center">AI-vertaalwerkruimte voor meerdere modellen voor individuen en teams</p>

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
  <a href="#editions">Edities</a> ·
  <a href="#features">Functies</a> ·
  <a href="#docker">Docker</a> ·
  <a href="#cloudflare-pages">Cloudflare Pages</a> ·
  <a href="#cloudflare-workers-and-d1">Worker + D1</a> ·
  <a href="#vercel">Vercel</a> ·
  <a href="#github-pages">GitHub Pages</a> ·
  <a href="https://github.com/Atomic994/TransStack/releases">Releases</a>
</p>

---

TransStack is een AI-vertaalwerkruimte voor meerdere modellen, gebaseerd op het MIT-gelicentieerde Poixe Translate-project en onderhouden door Atomic994. In de servereditie configureren beheerders providers, sleutels en quota; de persoonlijke editie heeft geen account nodig en bewaart gegevens in de browser.

<a id="editions"></a>
## Edities

| Functie | Persoonlijk Lokaal | Server |
| --- | --- | --- |
| Inloggen, uitnodigingen, beheer en quota | Niet inbegrepen; opent direct | Gebruikers, rollen, uitnodigingen, modellen, quota, IP-gebaseerde inlogblokkering en loggen van bron-IP |
| Modelconfiguratie | Vanuit de browser bereikbaar endpoint en sessiesleutel per gebruiker | Versleutelde providersleutels beheerd door beheerders |
| Geschiedenis, favorieten, woordenschat, glossarium | IndexedDB in de huidige browser | SQLite of D1, gesynchroniseerd tussen apparaten |
| Gebruiksstatistieken en cloudgeschiedenis | Geen rapportage op de server | Gebruiksstatistieken; cloudgeschiedenis kan worden uitgeschakeld |
| Tekst, OCR, PDF, vergelijking en AI-woordenboek | Ondersteund | Ondersteund |
| Browserextensie | Niet beschikbaar | Koppeling, selectietools, artikelvertaling en PDF-ingang |
| Implementatie | Docker Local, Cloudflare Pages, Vercel of GitHub Pages (zonder backend) | Docker Server of Cloudflare Worker + D1 (met backend) |

Beide edities exporteren, bekijken en voegen persoonlijke JSON-gegevens samen via **Instellingen → Persoonlijke gegevens**. Zie de [implementatiegids](docs/DEPLOYMENT.md) en de [migratiegids](docs/MIGRATION.md).

## Implementatieopties

| Editie | Platform | Backend | Opmerkingen |
| --- | --- | --- | --- |
| Persoonlijk (statisch) | Cloudflare Pages | Geen | `npm run build:local` publiceert `dist-local/`; geen login, gegevens blijven in de browser |
| Persoonlijk (statisch) | Vercel, GitHub Pages, Docker Local | Geen | Alleen statische frontend |
| Volledig (frontend + backend) | Cloudflare Worker + D1 | Ja | Worker levert frontend en `/api`; D1 slaat accounts, geschiedenis, quota en instellingen op |
| Volledig (frontend + backend) | Docker Server | Ja | Frontend, API en permanente SQLite-volume |

Cloudflare Pages is alleen voor de statische Persoonlijke editie en heeft geen backend. Gebruik Cloudflare Worker + D1 of Docker Server voor login, uitnodigingen, cloudgeschiedenis, quota of koppeling van de browserextensie.

Je kunt ook een AI-agent deze stappen laten volgen: Vercels [`deploy-to-vercel`](https://github.com/vercel-labs/agent-skills), [Cloudflare Skills](https://github.com/cloudflare/skills) en GitHubs [Copilot coding agent](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent). Controleer de voorgestelde opdrachten en machtigingen voordat je ze uitvoert.

<a id="features"></a>
## Functies

### Vertaalwerkruimte

Ondersteunt OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, Google Gemini en compatibele gateways. De werkruimte bevat geschiedenis, favorieten, woordenschat, privéglossaria, vergelijking van 2–3 modellen, een AI-woordenboek, woordenschat herhalen, oefenverhalen en Markdown/LaTeX-weergave.

Aangepaste promptsjablonen worden beheerd in **Instellingen → Vertaalvoorkeuren**; beheerders beheren domeinsjablonen op dezelfde pagina. Een sjabloonmodel is optioneel: laat het niet vastzetten om het huidige vertaalmodel te volgen, of kies een model om het vast te zetten. Zie [API en modelconfiguratie](docs/API.md).

### Afbeeldingen, PDF en gedeelde OCR

**Meer hulpmiddelen → Afbeelding** accepteert JPG, PNG en WebP tot 8 MiB, 12 megapixels en 6000 px per zijde. **Documenten → PDF** classificeert tekst-, scan- en lege pagina’s lokaal, ondersteunt proeflezen en alineavertaling, weergaven origineel/tweetalig/vertaald en export naar UTF-8, tweetalige Markdown of afdrukken naar PDF. Zie de [PDF-gids](docs/PDF.md).

Afbeeldingen en PDF’s delen de enige actieve provider onder **Instellingen → OCR-dienst**:

| Provider | Verbinding |
| --- | --- |
| Google Cloud Vision | API-sleutel |
| Baidu OCR | Baidu AI Cloud Qianfan Bearer-sleutel (los van open-source PaddleOCR) |
| PaddleOCR | PaddleX-compatibel endpoint voor door Baidu/PaddlePaddle gehoste of zelfgehoste OCR, optionele Bearer-sleutel |
| Tencent Cloud OCR | SecretId + SecretKey |
| Alibaba Cloud OCR | AccessKey ID + AccessKey Secret |
| TextIn | `x-ti-app-id` + `x-ti-secret-code` |
| Mathpix | `app_id` + `app_key` |
| Azure AI Vision | Resource-endpoint en abonnementssleutel (Read-API) |
| OCR.Space | API-sleutel, Engine 3 |
| Mistral OCR | API-sleutel, Markdown-achtige uitvoer per pagina |
| Zelfgehoste dienst | OpenAI-compatibele URL + model-ID voor LM Studio, Ollama en vergelijkbare diensten; optionele API-sleutel |

Beschikbare strategieën zijn alleen OCR-API, OCR-API met AI-fallback en OCR-API met AI-kruiscontrole. Zonder OCR-API gebruikt TransStack een AI-model met beeldbegrip en daarna lokale Tesseract als geen enkele cloudroute beschikbaar is. Serversleutels worden versleuteld en verbindingen kunnen worden getest; lokale instellingen blijven in de IndexedDB van de browser.

### Browserextensie

De extensie heeft versie `0.7.7`, gelijk aan de server. Ze biedt handmatig vertalen, selectievertaling via contextmenu, sneltoetsen of een knop per tabblad, termen zoeken, opslaan in woordenschat, tweetalige artikelvertaling, sitevoorkeuren en een vaste ingang naar de PDF-werkruimte van de website. Ondersteunt desktop-Chrome, Edge en Firefox:

```sh
npm run build:extension
```

Uitvoer gaat naar `dist-extensions/`. Zie de [store-indieningsnotities](docs/STORE_SUBMISSION.md) en de [extensiegids](docs/EXTENSION.md).

### Lokale voorbeeldweergave

Met Node.js 24:

```sh
npm ci
npm run build
npm run preview:local
```

Open `http://localhost:8687/login` met `admin` / `password`. De voorbeeldweergave gebruikt SQLite in het geheugen en proefmodellen. Stel voor LAN-tests `TRANSLATOR_PREVIEW_LAN_IP` vóór het starten in op het LAN-IPv4-adres van de computer; gebruik deze voorbeeldweergave met testwachtwoord alleen op een vertrouwd netwerk.

<a id="docker"></a>
## Docker

De images ondersteunen Linux `amd64` en `arm64` op poort `8687`. Releases werken de versietag en `latest` bij:

- Server: `ghcr.io/atomic994/transstack:0.7.7`
- Persoonlijk: `ghcr.io/atomic994/transstack-local:0.7.7`

### Persoonlijke editie

```sh
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/docker-compose.local.yml
docker compose -f docker-compose.local.yml pull
docker compose -f docker-compose.local.yml up -d --wait
```

Open `http://localhost:8687` en configureer een vanuit de browser bereikbaar endpoint, model-ID en sessiesleutel in **Instellingen → Vertaalvoorkeuren**. `LOCAL_WEB_PORT`, `LOCAL_WEB_LISTEN` en `TRANSSTACK_LOCAL_VERSION` overschrijven de standaardwaarden van Compose.

### Servereditie

Bereid `.env` en de hoofdsleutel voor in een lege map:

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

Belangrijke `.env`-waarden: `TRANSSTACK_VERSION=latest` (`0.7.7` om vast te pinnen), `PUBLIC_ORIGIN`, `WEB_LISTEN` / `WEB_PORT`, `PROVIDER_MASTER_KEY_PATH`, `ADMIN_USERNAME` en optioneel `ALLOWED_PRIVATE_UPSTREAMS`.

Start de dienst en lees het gegenereerde tijdelijke beheerderswachtwoord:

```sh
docker compose pull
docker compose up -d --wait
docker compose exec transstack npm --silent run admin:initial-password
```

Open `http://localhost:8687`, log in met `ADMIN_USERNAME` en wijzig het wachtwoord. Gebruik voor een initieel wachtwoord `compose.admin-password.yml`; de [implementatiegids](docs/DEPLOYMENT.md#docker-compose-与-sqlite) behandelt ook Docker CLI en reverse proxies.

Gebruik HTTPS voor openbare of LAN-toegang en stem `PUBLIC_ORIGIN` af op de browser-URL. Maak bij upgrades een back-up van SQLite en de hoofdsleutel, behoud de projectnaam, het volume en de hoofdsleutel, werk de versie bij en voer `docker compose pull && docker compose up -d --wait` uit. SQLite-migraties `0010`–`0017` lopen bij het starten.

<a id="cloudflare-pages"></a>
## Cloudflare Pages (Persoonlijk, statisch)

Cloudflare Pages host alleen statische bestanden. Het heeft geen `/api`, D1, login, accounts, uitnodigingen, cloudgeschiedenis, quota of extensiekoppeling. Modelinstellingen, geschiedenis, favorieten, woordenschat en glossaria blijven in de huidige browser.

1. Fork de repository naar je GitHub-account (of gebruik je eigen Git-repository) en open het Cloudflare-dashboard.
2. Ga naar **Workers & Pages → Create → Pages → Connect to Git**, autoriseer GitHub en selecteer TransStack.
3. Voer een projectnaam in zoals `transstack` en stel de productiebranch in op `main`.
4. Gebruik de framework-preset `Vite`, stel **Build command** in op `npm run build:local`, **Build output directory** op `dist-local` en laat **Root directory** leeg.
5. Voeg de omgevingsvariabele `NODE_VERSION=24.15.0` toe.
6. Klik op **Save and Deploy**, wacht op de build en open `https://<project>.pages.dev`.
7. Pushes naar `main` worden automatisch opnieuw geïmplementeerd; andere branches en PR's krijgen preview-implementaties. Gebruik na het toevoegen van een aangepast domein een vast HTTPS-domein zodat de browseropslag op één origin blijft.

Of bouw lokaal en upload met Wrangler:

```sh
npm ci
npm run build:local
npx wrangler pages deploy dist-local --project-name transstack
```

Voer eerst `npx wrangler login` uit en vervang `--project-name` door het Pages-project dat je hebt gemaakt.

<a id="cloudflare-workers-and-d1"></a>
## Cloudflare Worker + D1 (Volledige editie, met backend)

Dit is de enige Cloudflare-route met een backend. Eén Worker levert `dist/` en `/api`; D1 slaat accounts, uitnodigingen, geschiedenis, favorieten, woordenschat, glossaria, quota en instellingen op en maakt koppeling van de browserextensie mogelijk.

De configuratie staat in `wrangler.jsonc`, met Worker-naam `transstack`:

1. Installeer en bouw: `npm ci && npm run build`.
2. Voer `npx wrangler login` uit. Maak voor een nieuwe implementatie D1 aan met `npx wrangler d1 create ai-web-translator`, kopieer de geretourneerde `database_id` naar `wrangler.jsonc` en stel `vars.PUBLIC_ORIGIN` in op de echte HTTPS-origin.
3. Pas migraties toe: `npx wrangler d1 migrations apply DB --remote`.
4. Stel secrets in: `npx wrangler secret put PROVIDER_MASTER_KEY` (willekeurige 32 bytes in Base64URL) en voor de eerste configuratie `npx wrangler secret put ADMIN_PASSWORD` (12–128 tekens). Verwijder `ADMIN_PASSWORD` na het inloggen. `ADMIN_USERNAME` is optioneel en standaard `admin`.
5. Voer `npx wrangler deploy --dry-run` uit en daarna `npm run deploy` (past externe D1-migraties toe en implementeert daarna).
6. Log in en wijzig het wachtwoord. Plan met Workers Paid en controleer Argon2, SSE, CPU en geheugen.

Lokale controle:

```sh
npm ci
npm run build
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run dev:worker
```

Zet een test-`PROVIDER_MASTER_KEY`, `ADMIN_PASSWORD` en optioneel `ADMIN_USERNAME` in `.dev.vars` en open `http://localhost:8787`.

### Synchronisatie met GitHub

- **Cloudflare Workers Builds (aanbevolen)**: open Worker `transstack` → **Settings → Builds & Deployments → Connect Git** (of **Workers & Pages → Create → Import a repository**), kies de GitHub-repository, productiebranch `main` en repository-root. Stel Build command in op `npm run build`, Deploy command op `npm run deploy` en voeg `NODE_VERSION=24.15.0` toe. Pushes naar `main` worden automatisch gebouwd, D1-migraties toegepast en geïmplementeerd; geef het build-API-token de machtiging `Account → D1 → Edit`.
- **GitHub Actions**: voeg `CLOUDFLARE_API_TOKEN` en `CLOUDFLARE_ACCOUNT_ID` toe onder **Settings → Secrets and variables → Actions**. Laat een workflow bij pushes naar `main` `npm ci`, `npm run build`, `npx wrangler d1 migrations apply DB --remote` en `npx wrangler deploy` uitvoeren. Je kunt `cloudflare/wrangler-action@v3` gebruiken en het token beperken tot Workers en D1 van dit account.
- **Statische Persoonlijke editie**: verbind dezelfde GitHub-repository met Cloudflare Pages; pushes naar `main` voeren `npm run build:local` uit en publiceren `dist-local/`. Dit maakt geen Worker of D1-backend aan.

<a id="vercel"></a>
## Vercel (Persoonlijk, statisch)

Vercel bouwt alleen de statische Persoonlijke editie. Het bestand `vercel.json` in de repository stelt `npm ci`, `npm run build:local` en `dist-local` in:

1. Importeer `Atomic994/TransStack` in Vercel, behoud de repository-root en kies Vite.
2. Controleer Install Command `npm ci`, Build Command `npm run build:local` en Output Directory `dist-local`.
3. Implementeer en open de HTTPS-URL.
4. Configureer een model-endpoint en sessiesleutel in **Instellingen → Vertaalvoorkeuren**.

Elke origin heeft aparte browseropslag. Een Vercel-implementatie heeft geen `/api`, login, uitnodigingen, cloudgeschiedenis, quota of extensiekoppeling; gebruik daarvoor Cloudflare Worker + D1 of Docker Server. Volg voor een extern backend de Vercel-rewrites-instelling in de [implementatiegids](docs/DEPLOYMENT.md#vercel).

<a id="github-pages"></a>
## GitHub Pages (Persoonlijk, statisch)

GitHub Pages publiceert ook alleen de statische frontend van de Persoonlijke editie:

1. Stel **Settings → Pages → Source** in op **GitHub Actions**.
2. Voer **Actions → Deploy TransStack personal demo → Run workflow** uit op `main`.
3. Open na `build` en `deploy` `https://<owner>.github.io/TransStack/`.

Gebruik alleen synthetische gegevens in de openbare demo. De Docker-releaseworkflow bouwt zowel de Server-image (met backend) als de Persoonlijke image, maar GitHub Pages zelf draait geen backend. Gebruik Cloudflare Worker + D1 of Docker Server voor accounts, quota of de extensie. Zie [GitHub Pages-implementatie](docs/DEPLOYMENT.md#github-pages).

## Referenties en licentie

De functionaliteit is gebaseerd op [poixeai/translate](https://github.com/poixeai/translate) en [NextAI Translator](https://github.com/nextai-translator/nextai-translator). TransStack wordt uitgebracht onder de [MIT-licentie](LICENSE).
