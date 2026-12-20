<p align="center">
  <img src="public/favicon-classic.svg" width="96" height="96" alt="TransStack logo" />
</p>

<h1 align="center">TransStack</h1>

<p align="center">Multi-Modell-KI-Übersetzungsarbeitsbereich für Einzelpersonen und Teams</p>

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
  <a href="#editions">Editionen</a> ·
  <a href="#features">Funktionen</a> ·
  <a href="#docker">Docker</a> ·
  <a href="#cloudflare-pages">Cloudflare Pages</a> ·
  <a href="#cloudflare-workers-and-d1">Worker + D1</a> ·
  <a href="#vercel">Vercel</a> ·
  <a href="#github-pages">GitHub Pages</a> ·
  <a href="https://github.com/Atomic994/TransStack/releases">Versionen</a>
</p>

---

TransStack ist ein Multi-Modell-KI-Übersetzungsarbeitsbereich auf Basis des MIT-lizenzierten Projekts Poixe Translate, betreut von Atomic994. In der Server-Edition konfigurieren Administratoren Anbieter, Schlüssel und Kontingente; die persönliche Edition benötigt kein Konto und speichert Daten im Browser.

<a id="editions"></a>
## Editionen

| Funktion | Persönlich Lokal | Server |
| --- | --- | --- |
| Anmeldung, Einladungen, Verwaltung und Kontingente | Nicht enthalten; öffnet direkt | Benutzer, Rollen, Einladungen, Modelle, Kontingente, IP-basierte Anmeldesperre und Protokollierung der Quell-IP |
| Modellkonfiguration | Vom Browser erreichbarer Endpunkt und Sitzungsschlüssel pro Benutzer | Verschlüsselte Anbieterschlüssel, verwaltet von Administratoren |
| Verlauf, Favoriten, Vokabular, Glossar | IndexedDB im aktuellen Browser | SQLite oder D1, geräteübergreifend synchronisiert |
| Nutzungsstatistiken und Cloud-Verlauf | Keine serverseitigen Berichte | Nutzungsstatistiken; Cloud-Verlauf kann deaktiviert werden |
| Text, OCR, PDF, Vergleich und KI-Wörterbuch | Unterstützt | Unterstützt |
| Browsererweiterung | Nicht verfügbar | Kopplung, Auswahlwerkzeuge, Artikelübersetzung und PDF-Zugang |
| Bereitstellung | Docker Local, Cloudflare Pages, Vercel oder GitHub Pages (ohne Backend) | Docker Server oder Cloudflare Worker + D1 (mit Backend) |

Beide Editionen exportieren, prüfen und führen persönliche Daten als JSON unter **Einstellungen → Persönliche Daten** zusammen. Siehe [Bereitstellungshandbuch](docs/DEPLOYMENT.md) und [Migrationshandbuch](docs/MIGRATION.md).

## Bereitstellungsoptionen

| Edition | Plattform | Backend | Hinweise |
| --- | --- | --- | --- |
| Persönlich (statisch) | Cloudflare Pages | Keines | `npm run build:local` veröffentlicht `dist-local/`; keine Anmeldung, Daten bleiben im Browser |
| Persönlich (statisch) | Vercel, GitHub Pages, Docker Local | Keines | Nur statisches Frontend |
| Vollständig (Frontend + Backend) | Cloudflare Worker + D1 | Ja | Worker liefert Frontend und `/api`; D1 speichert Konten, Verlauf, Kontingente und Einstellungen |
| Vollständig (Frontend + Backend) | Docker Server | Ja | Frontend, API und persistentes SQLite-Volume |

Cloudflare Pages ist nur für die statische persönliche Edition gedacht und hat kein Backend. Für Anmeldung, Einladungen, Cloud-Verlauf, Kontingente oder die Kopplung der Browsererweiterung nutzen Sie Cloudflare Worker + D1 oder Docker Server.

Sie können auch einen KI-Agenten bitten, diese Schritte auszuführen: Vercels [`deploy-to-vercel`](https://github.com/vercel-labs/agent-skills), [Cloudflare Skills](https://github.com/cloudflare/skills) und GitHubs [Copilot coding agent](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent). Prüfen Sie die vorgeschlagenen Befehle und Berechtigungen, bevor Sie sie ausführen.

<a id="features"></a>
## Funktionen

### Übersetzungsarbeitsbereich

Unterstützt OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, Google Gemini und kompatible Gateways. Der Arbeitsbereich umfasst Verlauf, Favoriten, Vokabular, private Glossare, Vergleich von 2–3 Modellen, ein KI-Wörterbuch, Vokabelwiederholung, Übungsgeschichten und Markdown/LaTeX-Darstellung.

Benutzerdefinierte Prompt-Vorlagen werden unter **Einstellungen → Übersetzungseinstellungen** verwaltet; Administratoren verwalten Domänenvorlagen auf derselben Seite. Ein Vorlagenmodell ist optional: nicht festgelegt folgt es dem aktuellen Übersetzungsmodell, oder wählen Sie ein Modell zum Festlegen. Siehe [API und Modellkonfiguration](docs/API.md).

### Bilder, PDF und gemeinsames OCR

**Weitere Werkzeuge → Bild** akzeptiert JPG, PNG und WebP bis 8 MiB, 12 Megapixel und 6000 px pro Kante. **Dokumente → PDF** klassifiziert Text-, Scan- und leere Seiten lokal, unterstützt Korrektur und absatzweise Übersetzung, Original-/Zweisprachig-/Übersetzungsansichten sowie UTF-8-, zweisprachigen Markdown- oder PDF-Druckexport. Siehe [PDF-Handbuch](docs/PDF.md).

Bilder und PDFs teilen sich den einzigen aktiven Anbieter unter **Einstellungen → OCR-Dienst**:

| Anbieter | Verbindung |
| --- | --- |
| Google Cloud Vision | API-Schlüssel |
| Baidu OCR | Baidu AI Cloud Qianfan Bearer-Schlüssel (getrennt von Open-Source-PaddleOCR) |
| PaddleOCR | PaddleX-kompatibler Endpunkt für gehostetes OCR von Baidu/PaddlePaddle oder selbst gehostet, optionaler Bearer-Schlüssel |
| Tencent Cloud OCR | SecretId + SecretKey |
| Alibaba Cloud OCR | AccessKey ID + AccessKey Secret |
| TextIn | `x-ti-app-id` + `x-ti-secret-code` |
| Mathpix | `app_id` + `app_key` |
| Azure AI Vision | Ressourcenendpunkt und Abonnementschlüssel (Read-API) |
| OCR.Space | API-Schlüssel, Engine 3 |
| Mistral OCR | API-Schlüssel, seitenweises Markdown-ähnliches Ergebnis |
| Selbst gehosteter Dienst | OpenAI-kompatible URL + Modell-ID für LM Studio, Ollama und ähnliche Dienste; optionaler API-Schlüssel |

Verfügbare Strategien sind nur OCR-API, OCR-API mit KI-Fallback und OCR-API mit KI-Kreuzprüfung. Ohne OCR-API verwendet TransStack ein KI-Modell mit Bildverständnis und danach lokales Tesseract, falls kein Cloud-Weg verfügbar ist. Serverschlüssel werden verschlüsselt und können per Verbindungstest geprüft werden; lokale Einstellungen bleiben im IndexedDB des Browsers.

### Browsererweiterung

Die Erweiterung hat Version `0.7.7` passend zum Server. Sie bietet manuelle Übersetzung, Auswahlübersetzung über Kontextmenü, Tastenkürzel oder Tab-Schaltfläche, Begriffsabfrage, Speichern im Vokabular, zweisprachige Artikelübersetzung, Website-Einstellungen und einen festen Zugang zum PDF-Arbeitsbereich der Website. Unterstützt Desktop-Chrome, Edge und Firefox:

```sh
npm run build:extension
```

Die Ausgabe liegt in `dist-extensions/`. Siehe [Store-Einreichungshinweise](docs/STORE_SUBMISSION.md) und [Erweiterungshandbuch](docs/EXTENSION.md).

### Lokale Vorschau

Mit Node.js 24:

```sh
npm ci
npm run build
npm run preview:local
```

Öffnen Sie `http://localhost:8687/login` mit `admin` / `password`. Die Vorschau nutzt In-Memory-SQLite und Mock-Modelle. Für LAN-Tests setzen Sie vor dem Start `TRANSLATOR_PREVIEW_LAN_IP` auf die LAN-IPv4 des Rechners; nutzen Sie diese Vorschau mit Testpasswort nur in einem vertrauenswürdigen Netzwerk.

<a id="docker"></a>
## Docker

Die Images unterstützen Linux `amd64` und `arm64` auf Port `8687`. Releases aktualisieren das Versionstag und `latest`:

- Server: `ghcr.io/atomic994/transstack:0.7.7`
- Persönlich: `ghcr.io/atomic994/transstack-local:0.7.7`

### Persönliche Edition

```sh
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/docker-compose.local.yml
docker compose -f docker-compose.local.yml pull
docker compose -f docker-compose.local.yml up -d --wait
```

Öffnen Sie `http://localhost:8687` und konfigurieren Sie einen vom Browser erreichbaren Endpunkt, Modell-ID und Sitzungsschlüssel unter **Einstellungen → Übersetzungseinstellungen**. `LOCAL_WEB_PORT`, `LOCAL_WEB_LISTEN` und `TRANSSTACK_LOCAL_VERSION` überschreiben Compose-Standardwerte.

### Server-Edition

Bereiten Sie `.env` und den Hauptschlüssel in einem leeren Verzeichnis vor:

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

Wichtige `.env`-Werte: `TRANSSTACK_VERSION=latest` (`0.7.7` zum Festlegen), `PUBLIC_ORIGIN`, `WEB_LISTEN` / `WEB_PORT`, `PROVIDER_MASTER_KEY_PATH`, `ADMIN_USERNAME` und optional `ALLOWED_PRIVATE_UPSTREAMS`.

Starten Sie den Dienst und lesen Sie das erzeugte temporäre Administratorkennwort:

```sh
docker compose pull
docker compose up -d --wait
docker compose exec transstack npm --silent run admin:initial-password
```

Öffnen Sie `http://localhost:8687`, melden Sie sich mit `ADMIN_USERNAME` an und ändern Sie das Passwort. Für ein Anfangspasswort verwenden Sie `compose.admin-password.yml`; das [Bereitstellungshandbuch](docs/DEPLOYMENT.md#docker-compose-与-sqlite) behandelt auch Docker CLI und Reverse-Proxys.

Verwenden Sie HTTPS für öffentlichen oder LAN-Zugriff und stimmen Sie `PUBLIC_ORIGIN` mit der Browser-URL ab. Für Upgrades sichern Sie SQLite und den Hauptschlüssel, behalten Projektname, Volume und Hauptschlüssel, aktualisieren die Version und führen `docker compose pull && docker compose up -d --wait` aus. SQLite-Migrationen `0010`–`0017` laufen beim Start.

<a id="cloudflare-pages"></a>
## Cloudflare Pages (Persönlich, statisch)

Cloudflare Pages hostet nur statische Dateien. Es gibt kein `/api`, kein D1, keine Anmeldung, Konten, Einladungen, keinen Cloud-Verlauf, keine Kontingente und keine Erweiterungskopplung. Modelleinstellungen, Verlauf, Favoriten, Vokabular und Glossare bleiben im aktuellen Browser.

1. Forken Sie das Repository in Ihr GitHub-Konto (oder verwenden Sie Ihr eigenes Git-Repository) und öffnen Sie das Cloudflare-Dashboard.
2. Gehen Sie zu **Workers & Pages → Create → Pages → Connect to Git**, autorisieren Sie GitHub und wählen Sie TransStack.
3. Geben Sie einen Projektnamen wie `transstack` ein und setzen Sie den Produktionsbranch auf `main`.
4. Wählen Sie das Framework-Preset `Vite`, setzen Sie **Build command** auf `npm run build:local`, **Build output directory** auf `dist-local` und lassen Sie **Root directory** leer.
5. Fügen Sie die Umgebungsvariable `NODE_VERSION=24.15.0` hinzu.
6. Klicken Sie auf **Save and Deploy**, warten Sie auf den Build und öffnen Sie `https://<project>.pages.dev`.
7. Pushes auf `main` werden automatisch neu bereitgestellt; andere Branches und PRs erhalten Vorschau-Bereitstellungen. Verwenden Sie nach dem Hinzufügen einer eigenen Domain eine feste HTTPS-Domain, damit der Browserspeicher auf einer Origin bleibt.

Oder bauen Sie lokal und laden Sie mit Wrangler hoch:

```sh
npm ci
npm run build:local
npx wrangler pages deploy dist-local --project-name transstack
```

Führen Sie zuerst `npx wrangler login` aus und ersetzen Sie `--project-name` durch das von Ihnen erstellte Pages-Projekt.

<a id="cloudflare-workers-and-d1"></a>
## Cloudflare Worker + D1 (Vollständige Edition, mit Backend)

Dies ist der einzige Cloudflare-Weg mit Backend. Ein Worker liefert `dist/` und `/api`; D1 speichert Konten, Einladungen, Verlauf, Favoriten, Vokabular, Glossare, Kontingente und Einstellungen und ermöglicht die Kopplung der Browsererweiterung.

Die Konfiguration befindet sich in `wrangler.jsonc`, mit dem Worker-Namen `transstack`:

1. Installieren und bauen: `npm ci && npm run build`.
2. Führen Sie `npx wrangler login` aus. Für eine neue Bereitstellung erstellen Sie D1 mit `npx wrangler d1 create ai-web-translator`, kopieren die zurückgegebene `database_id` in `wrangler.jsonc` und setzen `vars.PUBLIC_ORIGIN` auf die tatsächliche HTTPS-Origin.
3. Migrationen anwenden: `npx wrangler d1 migrations apply DB --remote`.
4. Secrets setzen: `npx wrangler secret put PROVIDER_MASTER_KEY` (zufällige 32 Byte in Base64URL) und für die Ersteinrichtung `npx wrangler secret put ADMIN_PASSWORD` (12–128 Zeichen). Löschen Sie `ADMIN_PASSWORD` nach der Anmeldung. `ADMIN_USERNAME` ist optional und standardmäßig `admin`.
5. Führen Sie `npx wrangler deploy --dry-run` und danach `npm run deploy` aus (wendet zuerst Remote-D1-Migrationen an und stellt dann bereit).
6. Melden Sie sich an und ändern Sie das Passwort. Planen Sie mit Workers Paid und prüfen Sie Argon2, SSE, CPU und Speicher.

Lokale Prüfung:

```sh
npm ci
npm run build
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run dev:worker
```

Tragen Sie in `.dev.vars` einen Test-`PROVIDER_MASTER_KEY`, `ADMIN_PASSWORD` und optional `ADMIN_USERNAME` ein und öffnen Sie `http://localhost:8787`.

### Synchronisierung mit GitHub

- **Cloudflare Workers Builds (empfohlen)**: Öffnen Sie den Worker `transstack` → **Settings → Builds & Deployments → Connect Git** (oder **Workers & Pages → Create → Import a repository**), wählen Sie das GitHub-Repository, den Produktionsbranch `main` und das Repository-Stammverzeichnis. Setzen Sie Build command auf `npm run build`, Deploy command auf `npm run deploy` und fügen Sie `NODE_VERSION=24.15.0` hinzu. Pushes auf `main` werden automatisch gebaut, D1-Migrationen angewendet und bereitgestellt; erteilen Sie dem Build-API-Token die Berechtigung `Account → D1 → Edit`.
- **GitHub Actions**: Fügen Sie `CLOUDFLARE_API_TOKEN` und `CLOUDFLARE_ACCOUNT_ID` unter **Settings → Secrets and variables → Actions** hinzu. Lassen Sie einen Workflow bei Pushes auf `main` `npm ci`, `npm run build`, `npx wrangler d1 migrations apply DB --remote` und `npx wrangler deploy` ausführen. Sie können `cloudflare/wrangler-action@v3` verwenden und das Token auf Workers und D1 dieses Kontos beschränken.
- **Statische persönliche Edition**: Verbinden Sie dasselbe GitHub-Repository mit Cloudflare Pages; Pushes auf `main` führen `npm run build:local` aus und veröffentlichen `dist-local/`. Dies erstellt weder einen Worker noch ein D1-Backend.

<a id="vercel"></a>
## Vercel (Persönlich, statisch)

Vercel baut nur die statische persönliche Edition. Die `vercel.json` im Repository legt `npm ci`, `npm run build:local` und `dist-local` fest:

1. Importieren Sie `Atomic994/TransStack` in Vercel, behalten Sie das Repository-Stammverzeichnis und wählen Sie Vite.
2. Bestätigen Sie Install Command `npm ci`, Build Command `npm run build:local` und Output Directory `dist-local`.
3. Bereitstellen und die HTTPS-URL öffnen.
4. Konfigurieren Sie Modellendpunkt und Sitzungsschlüssel unter **Einstellungen → Übersetzungseinstellungen**.

Jede Origin hat getrennten Browserspeicher. Eine Vercel-Bereitstellung enthält kein `/api`, keine Anmeldung, Einladungen, keinen Cloud-Verlauf, keine Kontingente und keine Erweiterungskopplung; nutzen Sie dafür Cloudflare Worker + D1 oder Docker Server. Um ein externes Backend anzubinden, folgen Sie der Vercel-Rewrites-Konfiguration im [Bereitstellungshandbuch](docs/DEPLOYMENT.md#vercel).

<a id="github-pages"></a>
## GitHub Pages (Persönlich, statisch)

GitHub Pages veröffentlicht ebenfalls nur das statische Frontend der persönlichen Edition:

1. Setzen Sie **Settings → Pages → Source** auf **GitHub Actions**.
2. Führen Sie **Actions → Deploy TransStack personal demo → Run workflow** auf `main` aus.
3. Öffnen Sie nach `build` und `deploy` `https://<owner>.github.io/TransStack/`.

Verwenden Sie in der öffentlichen Demo nur synthetische Daten. Der Docker-Release-Workflow baut sowohl das Server-Image (mit Backend) als auch das persönliche Image, aber GitHub Pages selbst betreibt kein Backend. Nutzen Sie Cloudflare Worker + D1 oder Docker Server für Konten, Kontingente oder die Erweiterung. Siehe [GitHub-Pages-Bereitstellung](docs/DEPLOYMENT.md#github-pages).

## Referenzen und Lizenz

Die Funktionen orientieren sich an [poixeai/translate](https://github.com/poixeai/translate) und [NextAI Translator](https://github.com/nextai-translator/nextai-translator). TransStack wird unter der [MIT-Lizenz](LICENSE) veröffentlicht.
