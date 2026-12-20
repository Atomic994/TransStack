<p align="center">
  <img src="public/favicon-classic.svg" width="96" height="96" alt="TransStack logo" />
</p>

<h1 align="center">TransStack</h1>

<p align="center">Espaço de trabalho de tradução com IA multimodelo para pessoas e equipes</p>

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
  <a href="#editions">Edições</a> ·
  <a href="#features">Recursos</a> ·
  <a href="#docker">Docker</a> ·
  <a href="#cloudflare-pages">Cloudflare Pages</a> ·
  <a href="#cloudflare-workers-and-d1">Worker + D1</a> ·
  <a href="#vercel">Vercel</a> ·
  <a href="#github-pages">GitHub Pages</a> ·
  <a href="https://github.com/Atomic994/TransStack/releases">Versões</a>
</p>

---

O TransStack é um espaço de trabalho de tradução com IA multimodelo baseado no projeto Poixe Translate, licenciado sob MIT e mantido por Atomic994. Na edição de servidor, os administradores configuram provedores, chaves e cotas; a edição pessoal não exige conta e mantém os dados no navegador.

<a id="editions"></a>
## Edições

| Recurso | Pessoal Local | Servidor |
| --- | --- | --- |
| Login, convites, administração e cotas | Não incluído; abre direto | Usuários, funções, convites, modelos, cotas, bloqueio de login por IP e registro do IP de origem |
| Configuração de modelos | Endpoint acessível pelo navegador e chave de sessão por usuário | Chaves de provedor criptografadas gerenciadas por administradores |
| Histórico, favoritos, vocabulário, glossário | IndexedDB no navegador atual | SQLite ou D1, sincronizado entre dispositivos |
| Estatísticas de uso e histórico na nuvem | Sem relatórios do servidor | Estatísticas de uso; o histórico na nuvem pode ser desativado |
| Texto, OCR, PDF, comparação e dicionário de IA | Suportado | Suportado |
| Extensão do navegador | Indisponível | Pareamento, ferramentas de seleção, tradução de artigos e entrada para PDF |
| Implantação | Docker Local, Cloudflare Pages, Vercel ou GitHub Pages (sem backend) | Docker Server ou Cloudflare Worker + D1 (com backend) |

As duas edições exportam, visualizam e mesclam JSON de dados pessoais em **Configurações → Dados pessoais**. Veja o [guia de implantação](docs/DEPLOYMENT.md) e o [guia de migração](docs/MIGRATION.md).

## Opções de implantação

| Edição | Plataforma | Backend | Observações |
| --- | --- | --- | --- |
| Pessoal (estática) | Cloudflare Pages | Nenhum | `npm run build:local` publica `dist-local/`; sem login, os dados ficam no navegador |
| Pessoal (estática) | Vercel, GitHub Pages, Docker Local | Nenhum | Somente frontend estático |
| Completa (frontend + backend) | Cloudflare Worker + D1 | Sim | O Worker serve o frontend e `/api`; o D1 guarda contas, histórico, cotas e configurações |
| Completa (frontend + backend) | Docker Server | Sim | Frontend, API e volume SQLite persistente |

O Cloudflare Pages é apenas para a edição Pessoal estática e não tem backend. Use Cloudflare Worker + D1 ou Docker Server para login, convites, histórico na nuvem, cotas ou pareamento da extensão do navegador.

Você também pode pedir que um agente de IA siga estas etapas: [`deploy-to-vercel`](https://github.com/vercel-labs/agent-skills) da Vercel, [Cloudflare Skills](https://github.com/cloudflare/skills) e o [Copilot coding agent](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent) do GitHub. Revise os comandos e permissões propostos pelo agente antes de executá-los.

<a id="features"></a>
## Recursos

### Espaço de trabalho de tradução

Suporta OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, Google Gemini e gateways compatíveis. O espaço de trabalho inclui histórico, favoritos, vocabulário, glossários privados, comparação de 2–3 modelos, dicionário de IA, revisão de vocabulário, histórias de prática e renderização Markdown/LaTeX.

Os modelos de prompt personalizados ficam em **Configurações → Preferências de tradução**; os administradores gerenciam modelos de domínio na mesma página. O modelo de um modelo de prompt é opcional: deixe-o sem fixar para seguir o modelo atual de tradução ou selecione um modelo para fixá-lo. Veja [API e configuração de modelos](docs/API.md).

### Imagens, PDF e OCR compartilhado

**Mais ferramentas → Imagem** aceita JPG, PNG e WebP de até 8 MiB, 12 megapixels e 6000 px por lado. **Documentos → PDF** classifica localmente páginas com texto, digitalizadas e em branco, oferece revisão e tradução por parágrafo, visualizações original/bilíngue/traduzida e exportação UTF-8, Markdown bilíngue ou impressão em PDF. Veja o [guia de PDF](docs/PDF.md).

Imagens e PDFs compartilham o único provedor ativo em **Configurações → Serviço de OCR**:

| Provedor | Conexão |
| --- | --- |
| Google Cloud Vision | Chave de API |
| Baidu OCR | Chave Bearer do Baidu AI Cloud Qianfan (separada do PaddleOCR de código aberto) |
| PaddleOCR | Endpoint compatível com PaddleX para OCR hospedado da Baidu/PaddlePaddle ou auto-hospedado, chave Bearer opcional |
| Tencent Cloud OCR | SecretId + SecretKey |
| Alibaba Cloud OCR | AccessKey ID + AccessKey Secret |
| TextIn | `x-ti-app-id` + `x-ti-secret-code` |
| Mathpix | `app_id` + `app_key` |
| Azure AI Vision | Endpoint do recurso e chave de assinatura (API Read) |
| OCR.Space | Chave de API, Engine 3 |
| Mistral OCR | Chave de API, saída em Markdown página a página |
| Serviço auto-hospedado | URL compatível com OpenAI + ID do modelo para LM Studio, Ollama e serviços semelhantes; chave de API opcional |

As estratégias disponíveis são somente API de OCR, API de OCR com fallback de IA e API de OCR com verificação cruzada de IA. Sem uma API de OCR, o TransStack usa um modelo de IA com visão e, se nenhuma rota na nuvem estiver disponível, o Tesseract local. As chaves do servidor são criptografadas e as conexões podem ser testadas; as configurações Locais permanecem no IndexedDB do navegador.

### Extensão do navegador

A extensão está na versão `0.7.7`, igual ao servidor. Ela oferece tradução manual, tradução de seleção pelo menu de contexto, atalhos ou botão por aba, consulta de termos, salvamento no vocabulário, tradução bilíngue de artigos, preferências por site e um atalho fixo para a área de PDF do site. Compatível com Chrome, Edge e Firefox para desktop:

```sh
npm run build:extension
```

A saída vai para `dist-extensions/`. Veja as [notas de envio para a loja](docs/STORE_SUBMISSION.md) e o [guia da extensão](docs/EXTENSION.md).

### Visualização local

Com Node.js 24:

```sh
npm ci
npm run build
npm run preview:local
```

Abra `http://localhost:8687/login` com `admin` / `password`. A visualização usa SQLite em memória e modelos simulados. Para testes em LAN, defina `TRANSLATOR_PREVIEW_LAN_IP` com o IPv4 da LAN do computador antes de iniciar; use esta visualização com senha de teste somente em uma rede confiável.

<a id="docker"></a>
## Docker

As imagens suportam Linux `amd64` e `arm64` na porta `8687`. As versões atualizam a tag de versão e `latest`:

- Servidor: `ghcr.io/atomic994/transstack:0.7.7`
- Pessoal: `ghcr.io/atomic994/transstack-local:0.7.7`

### Edição pessoal

```sh
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/docker-compose.local.yml
docker compose -f docker-compose.local.yml pull
docker compose -f docker-compose.local.yml up -d --wait
```

Abra `http://localhost:8687` e configure um endpoint acessível pelo navegador, ID do modelo e chave de sessão em **Configurações → Preferências de tradução**. `LOCAL_WEB_PORT`, `LOCAL_WEB_LISTEN` e `TRANSSTACK_LOCAL_VERSION` substituem os padrões do Compose.

### Edição de servidor

Prepare `.env` e a chave mestra em um diretório vazio:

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

Valores principais de `.env`: `TRANSSTACK_VERSION=latest` (`0.7.7` para fixar), `PUBLIC_ORIGIN`, `WEB_LISTEN` / `WEB_PORT`, `PROVIDER_MASTER_KEY_PATH`, `ADMIN_USERNAME` e `ALLOWED_PRIVATE_UPSTREAMS` opcional.

Inicie o serviço e leia a senha temporária do administrador gerada:

```sh
docker compose pull
docker compose up -d --wait
docker compose exec transstack npm --silent run admin:initial-password
```

Abra `http://localhost:8687`, entre com `ADMIN_USERNAME` e altere a senha. Para definir uma senha inicial, use `compose.admin-password.yml`; o [guia de implantação](docs/DEPLOYMENT.md#docker-compose-与-sqlite) também cobre Docker CLI e proxies reversos.

Use HTTPS para acesso público ou em LAN e faça `PUBLIC_ORIGIN` corresponder à URL do navegador. Para atualizar, faça backup do SQLite e da chave mestra, mantenha o nome do projeto, o volume e a chave mestra, atualize a versão e execute `docker compose pull && docker compose up -d --wait`. As migrações SQLite `0010`–`0017` são executadas na inicialização.

<a id="cloudflare-pages"></a>
## Cloudflare Pages (Pessoal, estática)

O Cloudflare Pages hospeda apenas arquivos estáticos. Ele não tem `/api`, D1, login, contas, convites, histórico na nuvem, cotas nem pareamento de extensão. As configurações de modelos, o histórico, os favoritos, o vocabulário e os glossários ficam no navegador atual.

1. Faça um fork do repositório para sua conta do GitHub (ou use seu próprio repositório Git) e abra o painel da Cloudflare.
2. Acesse **Workers & Pages → Create → Pages → Connect to Git**, autorize o GitHub e selecione o TransStack.
3. Informe um nome de projeto como `transstack` e defina a branch de produção como `main`.
4. Use o preset de framework `Vite`, defina **Build command** como `npm run build:local`, **Build output directory** como `dist-local` e deixe **Root directory** vazio.
5. Adicione a variável de ambiente `NODE_VERSION=24.15.0`.
6. Clique em **Save and Deploy**, aguarde a compilação e abra `https://<project>.pages.dev`.
7. Envios para `main` são reimplantados automaticamente; outras branches e PRs geram implantações de pré-visualização. Depois de adicionar um domínio personalizado, use um domínio HTTPS fixo para manter o armazenamento do navegador na mesma origem.

Ou compile localmente e envie com o Wrangler:

```sh
npm ci
npm run build:local
npx wrangler pages deploy dist-local --project-name transstack
```

Execute `npx wrangler login` primeiro e substitua `--project-name` pelo projeto do Pages que você criou.

<a id="cloudflare-workers-and-d1"></a>
## Cloudflare Worker + D1 (Edição completa, com backend)

Esta é a única rota da Cloudflare com backend. Um único Worker serve `dist/` e `/api`; o D1 guarda contas, convites, histórico, favoritos, vocabulário, glossários, cotas e configurações, e permite o pareamento da extensão do navegador.

A configuração fica em `wrangler.jsonc`, com o nome de Worker `transstack`:

1. Instale e compile: `npm ci && npm run build`.
2. Execute `npx wrangler login`. Para uma nova implantação, crie o D1 com `npx wrangler d1 create ai-web-translator`, copie o `database_id` retornado para `wrangler.jsonc` e defina `vars.PUBLIC_ORIGIN` como a origem HTTPS real.
3. Aplique as migrações: `npx wrangler d1 migrations apply DB --remote`.
4. Defina os segredos: `npx wrangler secret put PROVIDER_MASTER_KEY` (32 bytes aleatórios em Base64URL) e, para a configuração inicial, `npx wrangler secret put ADMIN_PASSWORD` (12–128 caracteres). Exclua `ADMIN_PASSWORD` após fazer login. `ADMIN_USERNAME` é opcional e o padrão é `admin`.
5. Execute `npx wrangler deploy --dry-run` e depois `npm run deploy` (aplica as migrações remotas do D1 e implanta).
6. Faça login e altere a senha. Planeje com Workers Paid e verifique Argon2, SSE, CPU e memória.

Verificação local:

```sh
npm ci
npm run build
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run dev:worker
```

Coloque um `PROVIDER_MASTER_KEY` de teste, `ADMIN_PASSWORD` e `ADMIN_USERNAME` opcional em `.dev.vars` e abra `http://localhost:8787`.

### Sincronização com o GitHub

- **Cloudflare Workers Builds (recomendado)**: abra o Worker `transstack` → **Settings → Builds & Deployments → Connect Git** (ou **Workers & Pages → Create → Import a repository**), escolha o repositório do GitHub, a branch de produção `main` e a raiz do repositório. Defina Build command como `npm run build`, Deploy command como `npm run deploy` e adicione `NODE_VERSION=24.15.0`. Envios para `main` são compilados, aplicam as migrações D1 e são implantados automaticamente; conceda `Account → D1 → Edit` ao token de API de build.
- **GitHub Actions**: adicione `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID` em **Settings → Secrets and variables → Actions**. Execute um workflow nos envios para `main` que rode `npm ci`, `npm run build`, `npx wrangler d1 migrations apply DB --remote` e `npx wrangler deploy`. Você pode usar `cloudflare/wrangler-action@v3` e limitar o token a Workers e D1 desta conta.
- **Edição Pessoal estática**: conecte o mesmo repositório do GitHub ao Cloudflare Pages; envios para `main` executam `npm run build:local` e publicam `dist-local/`. Isso não cria um Worker nem um backend D1.

<a id="vercel"></a>
## Vercel (Pessoal, estática)

A Vercel compila apenas a edição Pessoal estática. O `vercel.json` do repositório define `npm ci`, `npm run build:local` e `dist-local`:

1. Importe `Atomic994/TransStack` na Vercel, mantenha a raiz do repositório e escolha Vite.
2. Confirme Install Command `npm ci`, Build Command `npm run build:local` e Output Directory `dist-local`.
3. Implante e abra a URL HTTPS.
4. Configure um endpoint de modelo e uma chave de sessão em **Configurações → Preferências de tradução**.

Cada origem tem armazenamento de navegador separado. Uma implantação na Vercel não inclui `/api`, login, convites, histórico na nuvem, cotas nem pareamento de extensão; use Cloudflare Worker + D1 ou Docker Server para isso. Para conectar um backend externo, siga a configuração de rewrites da Vercel no [guia de implantação](docs/DEPLOYMENT.md#vercel).

<a id="github-pages"></a>
## GitHub Pages (Pessoal, estática)

O GitHub Pages também publica apenas o frontend estático da edição Pessoal:

1. Defina **Settings → Pages → Source** como **GitHub Actions**.
2. Execute **Actions → Deploy TransStack personal demo → Run workflow** em `main`.
3. Após `build` e `deploy`, abra `https://<owner>.github.io/TransStack/`.

Use apenas dados sintéticos na demonstração pública. O workflow de publicação Docker compila tanto a imagem Server (com backend) quanto a imagem Pessoal, mas o GitHub Pages não executa um backend. Use Cloudflare Worker + D1 ou Docker Server para contas, cotas ou a extensão. Veja [implantação no GitHub Pages](docs/DEPLOYMENT.md#github-pages).

## Referências e licença

A funcionalidade faz referência a [poixeai/translate](https://github.com/poixeai/translate) e [NextAI Translator](https://github.com/nextai-translator/nextai-translator). O TransStack é distribuído sob a [licença MIT](LICENSE).
