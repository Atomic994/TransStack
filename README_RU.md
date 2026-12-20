<p align="center">
  <img src="public/favicon-classic.svg" width="96" height="96" alt="TransStack logo" />
</p>

<h1 align="center">TransStack</h1>

<p align="center">Рабочая область перевода на базе ИИ с несколькими моделями для частных лиц и команд</p>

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
  <a href="#editions">Редакции</a> ·
  <a href="#features">Возможности</a> ·
  <a href="#docker">Docker</a> ·
  <a href="#cloudflare-pages">Cloudflare Pages</a> ·
  <a href="#cloudflare-workers-and-d1">Worker + D1</a> ·
  <a href="#vercel">Vercel</a> ·
  <a href="#github-pages">GitHub Pages</a> ·
  <a href="https://github.com/Atomic994/TransStack/releases">Релизы</a>
</p>

---

TransStack — это рабочая область перевода на базе ИИ с несколькими моделями, основанная на проекте Poixe Translate под лицензией MIT и поддерживаемая Atomic994. В серверной редакции администраторы настраивают провайдеров, ключи и квоты; персональной редакции не нужен аккаунт, а данные хранятся в браузере.

<a id="editions"></a>
## Редакции

| Возможность | Персональная Local | Сервер |
| --- | --- | --- |
| Вход, приглашения, администрирование и квоты | Не включены; открывается сразу | Пользователи, роли, приглашения, модели, квоты, блокировка входа по IP и журналирование исходного IP |
| Настройка моделей | Доступная браузеру конечная точка и сессионный ключ для каждого пользователя | Зашифрованные ключи провайдеров под управлением администраторов |
| История, избранное, словарь, глоссарий | IndexedDB в текущем браузере | SQLite или D1 с синхронизацией между устройствами |
| Статистика использования и облачная история | Нет отчётов на сервере | Статистика использования; облачную историю можно отключить |
| Текст, OCR, PDF, сравнение и ИИ-словарь | Поддерживается | Поддерживается |
| Расширение браузера | Недоступно | Сопряжение, инструменты выделения, перевод статей и вход в PDF |
| Развёртывание | Docker Local, Cloudflare Pages, Vercel или GitHub Pages (без бэкенда) | Docker Server или Cloudflare Worker + D1 (с бэкендом) |

Обе редакции умеют экспортировать, предварительно просматривать и объединять JSON личных данных в разделе **Настройки → Личные данные**. См. [руководство по развёртыванию](docs/DEPLOYMENT.md) и [руководство по миграции](docs/MIGRATION.md).

## Варианты развёртывания

| Редакция | Платформа | Бэкенд | Примечания |
| --- | --- | --- | --- |
| Персональная (статическая) | Cloudflare Pages | Нет | `npm run build:local` публикует `dist-local/`; вход не нужен, данные остаются в браузере |
| Персональная (статическая) | Vercel, GitHub Pages, Docker Local | Нет | Только статический фронтенд |
| Полная (фронтенд + бэкенд) | Cloudflare Worker + D1 | Есть | Worker обслуживает фронтенд и `/api`; D1 хранит аккаунты, историю, квоты и настройки |
| Полная (фронтенд + бэкенд) | Docker Server | Есть | Фронтенд, API и постоянный том SQLite |

Cloudflare Pages предназначен только для статической персональной редакции и не имеет бэкенда. Для входа, приглашений, облачной истории, квот или сопряжения расширения браузера используйте Cloudflare Worker + D1 или Docker Server.

Также можно поручить эти шаги ИИ-агенту: [`deploy-to-vercel`](https://github.com/vercel-labs/agent-skills) от Vercel, [Cloudflare Skills](https://github.com/cloudflare/skills) и [Copilot coding agent](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent) от GitHub. Перед запуском проверьте команды и разрешения, предложенные агентом.

<a id="features"></a>
## Возможности

### Рабочая область перевода

Поддерживаются OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, Google Gemini и совместимые шлюзы. В рабочей области есть история, избранное, словарь, личные глоссарии, сравнение 2–3 моделей, ИИ-словарь, повторение слов, тренировочные рассказы и рендеринг Markdown/LaTeX.

Пользовательские шаблоны промптов настраиваются в разделе **Настройки → Настройки перевода**; администраторы управляют шаблонами доменов на той же странице. Модель для шаблона необязательна: не закрепляйте её, чтобы следовать текущей модели перевода, или выберите модель, чтобы закрепить. См. [API и настройку моделей](docs/API.md).

### Изображения, PDF и общий OCR

**Другие инструменты → Изображение** принимает JPG, PNG и WebP до 8 МиБ, 12 мегапикселей и 6000 px по каждой стороне. **Документы → PDF** локально классифицирует текстовые, сканированные и пустые страницы, поддерживает вычитку и перевод по абзацам, просмотр оригинала/двуязычного текста/перевода, а также экспорт в UTF-8, двуязычный Markdown или печать в PDF. См. [руководство по PDF](docs/PDF.md).

Изображения и PDF используют единого активного провайдера в разделе **Настройки → Сервис OCR**:

| Провайдер | Подключение |
| --- | --- |
| Google Cloud Vision | API-ключ |
| Baidu OCR | Bearer-ключ Baidu AI Cloud Qianfan (отдельно от открытого PaddleOCR) |
| PaddleOCR | Совместимая с PaddleX конечная точка для размещённого Baidu/PaddlePaddle или собственного OCR, Bearer-ключ необязателен |
| Tencent Cloud OCR | SecretId + SecretKey |
| Alibaba Cloud OCR | AccessKey ID + AccessKey Secret |
| TextIn | `x-ti-app-id` + `x-ti-secret-code` |
| Mathpix | `app_id` + `app_key` |
| Azure AI Vision | Конечная точка ресурса и ключ подписки (Read API) |
| OCR.Space | API-ключ, Engine 3 |
| Mistral OCR | API-ключ, вывод в формате Markdown постранично |
| Собственный сервис | Совместимый с OpenAI URL + ID модели для LM Studio, Ollama и аналогичных сервисов; API-ключ необязателен |

Доступные стратегии: только OCR API, OCR API с резервом через ИИ и OCR API с перекрёстной проверкой ИИ. Без OCR API TransStack использует ИИ-модель с поддержкой изображений, а если ни один облачный вариант недоступен — локальный Tesseract. Серверные ключи шифруются и доступны для проверки подключения; локальные настройки остаются в IndexedDB браузера.

### Расширение браузера

Версия расширения — `0.7.7`, как и у сервера. Оно поддерживает ручной перевод, перевод выделенного текста через контекстное меню, сочетания клавиш или кнопку на вкладке, поиск терминов, сохранение в словарь, двуязычный перевод статей, настройки для сайтов и закреплённый вход в PDF-рабочую область сайта. Поддерживаются настольные Chrome, Edge и Firefox:

```sh
npm run build:extension
```

Результат собирается в `dist-extensions/`. См. [заметки о публикации в магазине](docs/STORE_SUBMISSION.md) и [руководство по расширению](docs/EXTENSION.md).

### Локальный предпросмотр

С Node.js 24:

```sh
npm ci
npm run build
npm run preview:local
```

Откройте `http://localhost:8687/login` с `admin` / `password`. Предпросмотр использует SQLite в памяти и тестовые модели. Для проверки в локальной сети задайте `TRANSLATOR_PREVIEW_LAN_IP` равным локальному IPv4 компьютера перед запуском; используйте предпросмотр с тестовым паролем только в доверенной сети.

<a id="docker"></a>
## Docker

Образы поддерживают Linux `amd64` и `arm64` на порту `8687`. Релизы обновляют тег версии и `latest`:

- Сервер: `ghcr.io/atomic994/transstack:0.7.7`
- Персональная: `ghcr.io/atomic994/transstack-local:0.7.7`

### Персональная редакция

```sh
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/docker-compose.local.yml
docker compose -f docker-compose.local.yml pull
docker compose -f docker-compose.local.yml up -d --wait
```

Откройте `http://localhost:8687` и укажите доступную браузеру конечную точку, ID модели и сессионный ключ в разделе **Настройки → Настройки перевода**. `LOCAL_WEB_PORT`, `LOCAL_WEB_LISTEN` и `TRANSSTACK_LOCAL_VERSION` переопределяют значения Compose по умолчанию.

### Серверная редакция

Подготовьте `.env` и мастер-ключ в пустом каталоге:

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

Ключевые значения `.env`: `TRANSSTACK_VERSION=latest` (`0.7.7` для фиксации), `PUBLIC_ORIGIN`, `WEB_LISTEN` / `WEB_PORT`, `PROVIDER_MASTER_KEY_PATH`, `ADMIN_USERNAME` и необязательный `ALLOWED_PRIVATE_UPSTREAMS`.

Запустите сервис и прочитайте сгенерированный временный пароль администратора:

```sh
docker compose pull
docker compose up -d --wait
docker compose exec transstack npm --silent run admin:initial-password
```

Откройте `http://localhost:8687`, войдите с `ADMIN_USERNAME` и смените пароль. Чтобы задать начальный пароль, используйте `compose.admin-password.yml`; в [руководстве по развёртыванию](docs/DEPLOYMENT.md#docker-compose-与-sqlite) также описаны Docker CLI и обратные прокси.

Используйте HTTPS для публичного доступа или доступа из локальной сети и согласуйте `PUBLIC_ORIGIN` с адресом в браузере. При обновлении сделайте резервную копию SQLite и мастер-ключа, сохраните имя проекта, том и мастер-ключ, обновите версию и выполните `docker compose pull && docker compose up -d --wait`. Миграции SQLite `0010`–`0017` выполняются при запуске.

<a id="cloudflare-pages"></a>
## Cloudflare Pages (персональная, статическая)

Cloudflare Pages размещает только статические файлы. Здесь нет `/api`, D1, входа, аккаунтов, приглашений, облачной истории, квот и сопряжения расширения. Настройки моделей, история, избранное, словарь и глоссарии остаются в текущем браузере.

1. Сделайте форк репозитория в свой аккаунт GitHub (или используйте собственный Git-репозиторий) и откройте панель Cloudflare.
2. Перейдите в **Workers & Pages → Create → Pages → Connect to Git**, авторизуйте GitHub и выберите TransStack.
3. Введите имя проекта, например `transstack`, и укажите производственную ветку `main`.
4. Выберите пресет фреймворка `Vite`, задайте **Build command** как `npm run build:local`, **Build output directory** как `dist-local`, а **Root directory** оставьте пустым.
5. Добавьте переменную окружения `NODE_VERSION=24.15.0`.
6. Нажмите **Save and Deploy**, дождитесь сборки и откройте `https://<project>.pages.dev`.
7. Пуши в `main` автоматически переразворачиваются; для других веток и PR создаются предпросмотры. После подключения собственного домена используйте постоянный HTTPS-домен, чтобы браузерное хранилище оставалось на одном источнике.

Либо соберите локально и загрузите через Wrangler:

```sh
npm ci
npm run build:local
npx wrangler pages deploy dist-local --project-name transstack
```

Сначала выполните `npx wrangler login` и замените `--project-name` на созданное вами имя проекта Pages.

<a id="cloudflare-workers-and-d1"></a>
## Cloudflare Worker + D1 (полная редакция, с бэкендом)

Это единственный маршрут Cloudflare с бэкендом. Один Worker обслуживает `dist/` и `/api`; D1 хранит аккаунты, приглашения, историю, избранное, словарь, глоссарии, квоты и настройки, а также поддерживает сопряжение расширения браузера.

Конфигурация находится в `wrangler.jsonc`, имя Worker — `transstack`:

1. Установите и соберите: `npm ci && npm run build`.
2. Выполните `npx wrangler login`. Для нового развёртывания создайте D1 командой `npx wrangler d1 create ai-web-translator`, скопируйте возвращённый `database_id` в `wrangler.jsonc` и укажите реальный HTTPS-источник в `vars.PUBLIC_ORIGIN`.
3. Примените миграции: `npx wrangler d1 migrations apply DB --remote`.
4. Задайте секреты: `npx wrangler secret put PROVIDER_MASTER_KEY` (случайные 32 байта в Base64URL) и для первой настройки `npx wrangler secret put ADMIN_PASSWORD` (12–128 символов). Удалите `ADMIN_PASSWORD` после входа. `ADMIN_USERNAME` необязателен, значение по умолчанию — `admin`.
5. Выполните `npx wrangler deploy --dry-run`, затем `npm run deploy` (применяет удалённые миграции D1 и разворачивает Worker).
6. Войдите и смените пароль. Планируйте Workers Paid и проверьте Argon2, SSE, CPU и память.

Локальная проверка:

```sh
npm ci
npm run build
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run dev:worker
```

Укажите в `.dev.vars` тестовый `PROVIDER_MASTER_KEY`, `ADMIN_PASSWORD` и необязательный `ADMIN_USERNAME`, затем откройте `http://localhost:8787`.

### Синхронизация с GitHub

- **Cloudflare Workers Builds (рекомендуется)**: откройте Worker `transstack` → **Settings → Builds & Deployments → Connect Git** (или **Workers & Pages → Create → Import a repository**), выберите репозиторий GitHub, производственную ветку `main` и корень репозитория. Укажите Build command `npm run build`, Deploy command `npm run deploy` и добавьте `NODE_VERSION=24.15.0`. Пуши в `main` автоматически собираются, применяют миграции D1 и разворачиваются; предоставьте токену сборки право `Account → D1 → Edit`.
- **GitHub Actions**: добавьте `CLOUDFLARE_API_TOKEN` и `CLOUDFLARE_ACCOUNT_ID` в **Settings → Secrets and variables → Actions**. Запускайте workflow при пушах в `main`, который выполняет `npm ci`, `npm run build`, `npx wrangler d1 migrations apply DB --remote` и `npx wrangler deploy`. Можно использовать `cloudflare/wrangler-action@v3` и ограничить токен правами Workers и D1 для этого аккаунта.
- **Статическая персональная редакция**: подключите тот же репозиторий GitHub к Cloudflare Pages; при пушах в `main` выполняются `npm run build:local` и публикация `dist-local/`. Worker и бэкенд D1 при этом не создаются.

<a id="vercel"></a>
## Vercel (персональная, статическая)

Vercel собирает только статическую персональную редакцию. Файл `vercel.json` в репозитории задаёт `npm ci`, `npm run build:local` и `dist-local`:

1. Импортируйте `Atomic994/TransStack` в Vercel, сохраните корень репозитория и выберите Vite.
2. Подтвердите Install Command `npm ci`, Build Command `npm run build:local` и Output Directory `dist-local`.
3. Разверните проект и откройте HTTPS-адрес.
4. Укажите конечную точку модели и сессионный ключ в разделе **Настройки → Настройки перевода**.

У каждого источника отдельное браузерное хранилище. Развёртывание Vercel не содержит `/api`, входа, приглашений, облачной истории, квот и сопряжения расширения; для них используйте Cloudflare Worker + D1 или Docker Server. Чтобы подключить внешний бэкенд, следуйте настройке rewrites Vercel в [руководстве по развёртыванию](docs/DEPLOYMENT.md#vercel).

<a id="github-pages"></a>
## GitHub Pages (персональная, статическая)

GitHub Pages также публикует только статический фронтенд персональной редакции:

1. Установите **Settings → Pages → Source** в **GitHub Actions**.
2. Запустите **Actions → Deploy TransStack personal demo → Run workflow** на ветке `main`.
3. После `build` и `deploy` откройте `https://<owner>.github.io/TransStack/`.

Используйте в публичной демонстрации только синтетические данные. Workflow релиза Docker собирает и образ Server (с бэкендом), и образ Personal, но сам GitHub Pages не запускает бэкенд. Для аккаунтов, квот или расширения используйте Cloudflare Worker + D1 или Docker Server. См. [развёртывание на GitHub Pages](docs/DEPLOYMENT.md#github-pages).

## Источники и лицензия

Функциональность опирается на [poixeai/translate](https://github.com/poixeai/translate) и [NextAI Translator](https://github.com/nextai-translator/nextai-translator). TransStack распространяется по [лицензии MIT](LICENSE).
