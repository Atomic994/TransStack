<p align="center">
  <img src="public/favicon-classic.svg" width="96" height="96" alt="TransStack logo" />
</p>

<h1 align="center">TransStack</h1>

<p align="center">Espacio de trabajo de traducción con IA multimodelo para personas y equipos</p>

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
  <a href="#editions">Ediciones</a> ·
  <a href="#features">Funciones</a> ·
  <a href="#docker">Docker</a> ·
  <a href="#cloudflare-pages">Cloudflare Pages</a> ·
  <a href="#cloudflare-workers-and-d1">Worker + D1</a> ·
  <a href="#vercel">Vercel</a> ·
  <a href="#github-pages">GitHub Pages</a> ·
  <a href="https://github.com/Atomic994/TransStack/releases">Versiones</a>
</p>

---

TransStack es un espacio de trabajo de traducción con IA multimodelo basado en el proyecto Poixe Translate, con licencia MIT y mantenido por Atomic994. En la edición de servidor, los administradores configuran proveedores, claves y cuotas; la edición personal no requiere cuenta y guarda los datos en el navegador.

<a id="editions"></a>
## Ediciones

| Función | Personal Local | Servidor |
| --- | --- | --- |
| Inicio de sesión, invitaciones, administración y cuotas | No incluye; se abre directamente | Usuarios, roles, invitaciones, modelos, cuotas, bloqueo de inicio de sesión por IP y registro de la IP de origen |
| Configuración de modelos | Endpoint accesible desde el navegador y clave de sesión por usuario | Claves de proveedor cifradas gestionadas por administradores |
| Historial, favoritos, vocabulario, glosario | IndexedDB en el navegador actual | SQLite o D1, sincronizado entre dispositivos |
| Estadísticas de uso e historial en la nube | Sin informes del servidor | Estadísticas de uso; el historial en la nube se puede desactivar |
| Texto, OCR, PDF, comparación y diccionario de IA | Compatible | Compatible |
| Extensión del navegador | No disponible | Emparejamiento, herramientas de selección, traducción de artículos y entrada a PDF |
| Despliegue | Docker Local, Cloudflare Pages, Vercel o GitHub Pages (sin backend) | Docker Server o Cloudflare Worker + D1 (con backend) |

Ambas ediciones exportan, previsualizan y combinan el JSON de datos personales desde **Configuración → Datos personales**. Consulta la [guía de despliegue](docs/DEPLOYMENT.md) y la [guía de migración](docs/MIGRATION.md).

## Opciones de despliegue

| Edición | Plataforma | Backend | Notas |
| --- | --- | --- | --- |
| Personal (estática) | Cloudflare Pages | Ninguno | `npm run build:local` publica `dist-local/`; sin inicio de sesión, los datos permanecen en el navegador |
| Personal (estática) | Vercel, GitHub Pages, Docker Local | Ninguno | Solo frontend estático |
| Completa (frontend + backend) | Cloudflare Worker + D1 | Sí | El Worker sirve el frontend y `/api`; D1 guarda cuentas, historial, cuotas y configuración |
| Completa (frontend + backend) | Docker Server | Sí | Frontend, API y volumen SQLite persistente |

Cloudflare Pages es solo para la edición Personal estática y no tiene backend. Usa Cloudflare Worker + D1 o Docker Server si necesitas inicio de sesión, invitaciones, historial en la nube, cuotas o emparejamiento de la extensión del navegador.

También puedes pedirle a un agente de IA que siga estos pasos: [`deploy-to-vercel`](https://github.com/vercel-labs/agent-skills) de Vercel, [Cloudflare Skills](https://github.com/cloudflare/skills) y el [Copilot coding agent](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent) de GitHub. Revisa los comandos y permisos que proponga el agente antes de ejecutarlos.

<a id="features"></a>
## Funciones

### Espacio de trabajo de traducción

Compatible con OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, Google Gemini y pasarelas compatibles. El espacio de trabajo incluye historial, favoritos, vocabulario, glosarios privados, comparación de 2–3 modelos, diccionario de IA, repaso de vocabulario, historias de práctica y renderizado de Markdown/LaTeX.

Las plantillas de prompt personalizadas se gestionan en **Configuración → Preferencias de traducción**; los administradores gestionan las plantillas de dominio en la misma página. El modelo de una plantilla es opcional: déjalo sin fijar para seguir el modelo actual de traducción o selecciona un modelo para fijarlo. Consulta [API y configuración de modelos](docs/API.md).

### Imágenes, PDF y OCR compartido

**Más herramientas → Imagen** acepta JPG, PNG y WebP de hasta 8 MiB, 12 megapíxeles y 6000 px por lado. **Documentos → PDF** clasifica localmente las páginas de texto, escaneadas y en blanco, admite corrección y traducción por párrafos, vistas original/bilingüe/traducida y exportación UTF-8, Markdown bilingüe o impresión a PDF. Consulta la [guía de PDF](docs/PDF.md).

Las imágenes y los PDF comparten el único proveedor activo en **Configuración → Servicio OCR**:

| Proveedor | Conexión |
| --- | --- |
| Google Cloud Vision | Clave de API |
| Baidu OCR | Clave Bearer de Baidu AI Cloud Qianfan (distinto del PaddleOCR de código abierto) |
| PaddleOCR | Endpoint compatible con PaddleX para OCR alojado de Baidu/PaddlePaddle o autohospedado, clave Bearer opcional |
| Tencent Cloud OCR | SecretId + SecretKey |
| Alibaba Cloud OCR | AccessKey ID + AccessKey Secret |
| TextIn | `x-ti-app-id` + `x-ti-secret-code` |
| Mathpix | `app_id` + `app_key` |
| Azure AI Vision | Endpoint del recurso y clave de suscripción (API Read) |
| OCR.Space | Clave de API, Engine 3 |
| Mistral OCR | Clave de API, salida Markdown página por página |
| Servicio autohospedado | URL compatible con OpenAI + ID de modelo para LM Studio, Ollama y servicios similares; clave de API opcional |

Las estrategias disponibles son solo API de OCR, API de OCR con respaldo de IA y API de OCR con verificación cruzada de IA. Sin una API de OCR, TransStack utiliza un modelo de IA con capacidad de visión y, si ninguna ruta en la nube está disponible, Tesseract local. Las claves del servidor se cifran y se pueden probar las conexiones; la configuración Local permanece en IndexedDB del navegador.

### Extensión del navegador

La extensión tiene la versión `0.7.7`, igual que el servidor. Ofrece traducción manual, traducción de selección mediante menú contextual, atajos o botón por pestaña, búsqueda de términos, guardado en vocabulario, traducción bilingüe de artículos, preferencias por sitio y acceso fijo al área de PDF del sitio. Compatible con Chrome, Edge y Firefox de escritorio:

```sh
npm run build:extension
```

La salida se genera en `dist-extensions/`. Consulta las [notas de envío a la tienda](docs/STORE_SUBMISSION.md) y la [guía de la extensión](docs/EXTENSION.md).

### Vista previa local

Con Node.js 24:

```sh
npm ci
npm run build
npm run preview:local
```

Abre `http://localhost:8687/login` con `admin` / `password`. La vista previa usa SQLite en memoria y modelos simulados. Para pruebas en LAN, define `TRANSLATOR_PREVIEW_LAN_IP` con la IPv4 LAN del equipo antes de iniciar; usa esta vista previa con contraseña de prueba solo en una red de confianza.

<a id="docker"></a>
## Docker

Las imágenes admiten Linux `amd64` y `arm64` en el puerto `8687`. Las versiones actualizan la etiqueta de versión y `latest`:

- Servidor: `ghcr.io/atomic994/transstack:0.7.7`
- Personal: `ghcr.io/atomic994/transstack-local:0.7.7`

### Edición personal

```sh
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/docker-compose.local.yml
docker compose -f docker-compose.local.yml pull
docker compose -f docker-compose.local.yml up -d --wait
```

Abre `http://localhost:8687` y configura un endpoint accesible desde el navegador, el ID del modelo y la clave de sesión en **Configuración → Preferencias de traducción**. `LOCAL_WEB_PORT`, `LOCAL_WEB_LISTEN` y `TRANSSTACK_LOCAL_VERSION` sobrescriben los valores predeterminados de Compose.

### Edición de servidor

Prepara `.env` y la clave maestra en un directorio vacío:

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

Valores clave de `.env`: `TRANSSTACK_VERSION=latest` (`0.7.7` para fijar una versión), `PUBLIC_ORIGIN`, `WEB_LISTEN` / `WEB_PORT`, `PROVIDER_MASTER_KEY_PATH`, `ADMIN_USERNAME` y `ALLOWED_PRIVATE_UPSTREAMS` opcional.

Inicia el servicio y lee la contraseña temporal del administrador generada:

```sh
docker compose pull
docker compose up -d --wait
docker compose exec transstack npm --silent run admin:initial-password
```

Abre `http://localhost:8687`, inicia sesión con `ADMIN_USERNAME` y cambia la contraseña. Para establecer una contraseña inicial usa `compose.admin-password.yml`; la [guía de despliegue](docs/DEPLOYMENT.md#docker-compose-与-sqlite) también cubre Docker CLI y proxies inversos.

Usa HTTPS para acceso público o en LAN y haz coincidir `PUBLIC_ORIGIN` con la URL del navegador. Para actualizar, respalda SQLite y la clave maestra, conserva el nombre del proyecto, el volumen y la clave maestra, actualiza la versión y ejecuta `docker compose pull && docker compose up -d --wait`. Las migraciones de SQLite `0010`–`0017` se ejecutan al iniciar.

<a id="cloudflare-pages"></a>
## Cloudflare Pages (Personal, estática)

Cloudflare Pages solo aloja archivos estáticos. No tiene `/api`, D1, inicio de sesión, cuentas, invitaciones, historial en la nube, cuotas ni emparejamiento de la extensión. La configuración de modelos, el historial, los favoritos, el vocabulario y los glosarios permanecen en el navegador actual.

1. Haz un fork del repositorio en tu cuenta de GitHub (o usa tu propio repositorio Git) y abre el panel de Cloudflare.
2. Ve a **Workers & Pages → Create → Pages → Connect to Git**, autoriza GitHub y selecciona TransStack.
3. Introduce un nombre de proyecto como `transstack` y establece la rama de producción en `main`.
4. Usa el preajuste de framework `Vite`, establece **Build command** en `npm run build:local`, **Build output directory** en `dist-local` y deja **Root directory** vacío.
5. Añade la variable de entorno `NODE_VERSION=24.15.0`.
6. Haz clic en **Save and Deploy**, espera a que termine la compilación y abre `https://<project>.pages.dev`.
7. Los envíos a `main` se vuelven a desplegar automáticamente; las demás ramas y PR generan despliegues de vista previa. Tras añadir un dominio personalizado, usa un dominio HTTPS fijo para conservar el almacenamiento del navegador en un mismo origen.

También puedes compilar en local y subir con Wrangler:

```sh
npm ci
npm run build:local
npx wrangler pages deploy dist-local --project-name transstack
```

Ejecuta primero `npx wrangler login` y sustituye `--project-name` por el proyecto de Pages que creaste.

<a id="cloudflare-workers-and-d1"></a>
## Cloudflare Worker + D1 (Edición completa, con backend)

Esta es la única ruta de Cloudflare con backend. Un solo Worker sirve `dist/` y `/api`; D1 guarda cuentas, invitaciones, historial, favoritos, vocabulario, glosarios, cuotas y configuración, y habilita el emparejamiento de la extensión del navegador.

La configuración está en `wrangler.jsonc`, con el nombre de Worker `transstack`:

1. Instala y compila: `npm ci && npm run build`.
2. Ejecuta `npx wrangler login`. Para un despliegue nuevo, crea D1 con `npx wrangler d1 create ai-web-translator`, copia el `database_id` devuelto en `wrangler.jsonc` y establece `vars.PUBLIC_ORIGIN` en el origen HTTPS real.
3. Aplica las migraciones: `npx wrangler d1 migrations apply DB --remote`.
4. Configura los secretos: `npx wrangler secret put PROVIDER_MASTER_KEY` (32 bytes aleatorios en Base64URL) y, para la configuración inicial, `npx wrangler secret put ADMIN_PASSWORD` (12–128 caracteres). Elimina `ADMIN_PASSWORD` después de iniciar sesión. `ADMIN_USERNAME` es opcional y por defecto es `admin`.
5. Ejecuta `npx wrangler deploy --dry-run` y después `npm run deploy` (aplica las migraciones remotas de D1 y despliega).
6. Inicia sesión y cambia la contraseña. Planifica con Workers Paid y verifica Argon2, SSE, CPU y memoria.

Verificación local:

```sh
npm ci
npm run build
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run dev:worker
```

Introduce un `PROVIDER_MASTER_KEY` de prueba, `ADMIN_PASSWORD` y `ADMIN_USERNAME` opcional en `.dev.vars`, y abre `http://localhost:8787`.

### Sincronización con GitHub

- **Cloudflare Workers Builds (recomendado)**: abre el Worker `transstack` → **Settings → Builds & Deployments → Connect Git** (o **Workers & Pages → Create → Import a repository**), elige el repositorio de GitHub, la rama de producción `main` y la raíz del repositorio. Establece Build command en `npm run build`, Deploy command en `npm run deploy` y añade `NODE_VERSION=24.15.0`. Los envíos a `main` se compilan, aplican las migraciones D1 y se despliegan automáticamente; concede `Account → D1 → Edit` al token de API de compilación.
- **GitHub Actions**: añade `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID` en **Settings → Secrets and variables → Actions**. Ejecuta un flujo de trabajo en los envíos a `main` que ejecute `npm ci`, `npm run build`, `npx wrangler d1 migrations apply DB --remote` y `npx wrangler deploy`. Puedes usar `cloudflare/wrangler-action@v3` y limitar el token a Workers y D1 de esta cuenta.
- **Edición Personal estática**: conecta el mismo repositorio de GitHub a Cloudflare Pages; los envíos a `main` ejecutan `npm run build:local` y publican `dist-local/`. Esto no crea un Worker ni un backend D1.

<a id="vercel"></a>
## Vercel (Personal, estática)

Vercel solo compila la edición Personal estática. El archivo `vercel.json` del repositorio establece `npm ci`, `npm run build:local` y `dist-local`:

1. Importa `Atomic994/TransStack` en Vercel, conserva la raíz del repositorio y elige Vite.
2. Confirma Install Command `npm ci`, Build Command `npm run build:local` y Output Directory `dist-local`.
3. Despliega y abre la URL HTTPS.
4. Configura un endpoint de modelo y una clave de sesión en **Configuración → Preferencias de traducción**.

Cada origen tiene almacenamiento de navegador independiente. Un despliegue en Vercel no incluye `/api`, inicio de sesión, invitaciones, historial en la nube, cuotas ni emparejamiento de la extensión; para eso usa Cloudflare Worker + D1 o Docker Server. Si quieres conectar un backend externo, sigue la configuración de rewrites de Vercel en la [guía de despliegue](docs/DEPLOYMENT.md#vercel).

<a id="github-pages"></a>
## GitHub Pages (Personal, estática)

GitHub Pages también publica solo el frontend estático de la edición Personal:

1. Configura **Settings → Pages → Source** en **GitHub Actions**.
2. Ejecuta **Actions → Deploy TransStack personal demo → Run workflow** en `main`.
3. Después de `build` y `deploy`, abre `https://<owner>.github.io/TransStack/`.

Usa solo datos sintéticos en la demostración pública. El flujo de trabajo de publicación de Docker compila tanto la imagen Server (con backend) como la imagen Personal, pero GitHub Pages no ejecuta un backend. Usa Cloudflare Worker + D1 o Docker Server para cuentas, cuotas o la extensión. Consulta [despliegue en GitHub Pages](docs/DEPLOYMENT.md#github-pages).

## Referencias y licencia

Funcionalidad basada en [poixeai/translate](https://github.com/poixeai/translate) y [NextAI Translator](https://github.com/nextai-translator/nextai-translator). TransStack se publica bajo la [licencia MIT](LICENSE).
