# 部署与本地开发

部署时在静态版与服务器版（含后端）中选择。静态版是固定的静态构建，打开网页直接进入工作台。服务器版需要持久数据库、准确的站点 origin 和独立的 256 bit 供应商主密钥，公网使用 HTTPS。预构建镜像使用 GHCR 的 `latest` 标签，每次版本发布会更新该标签。Docker 部署默认直接拉取 GHCR 预构建镜像；只有希望从源码自行构建镜像时，才需要阅读[从源码自行构建镜像](#从源码自行构建镜像)一节。

从源码运行和验收时使用 Node.js 24。Dockerfile 与 GitHub Actions 固定为 `24.15.0`。本地服务、管理员脚本和回归测试仍使用 Node 24 的 TypeScript 转换参数。

| 平台 | 静态版 | 服务器版 |
| --- | --- | --- |
| Docker | `docker-compose.local.yml` | `docker-compose.yml` + SQLite |
| Cloudflare | `wrangler.local.jsonc` 纯静态资产或已有 Pages | `wrangler.jsonc` + D1 |
| Vercel | 仓库根目录 `vercel.json` | 外接后端模板，真实托管转发待验证 |
| GitHub Pages | `.github/workflows/deploy-pages.yml` 开源静态演示 | 使用 Docker 或 Cloudflare Server |

## Docker Compose

### 仅启用前端

选用 `docker-compose.local.yml` 部署纯前端静态版。默认镜像为 `ghcr.io/atomic994/transstack-local:latest`。该 Compose 文件只引用预构建镜像，不会在本机构建。

```sh
docker compose -f docker-compose.local.yml config --quiet
docker compose -f docker-compose.local.yml pull
docker compose -f docker-compose.local.yml up -d --wait
docker compose -f docker-compose.local.yml ps
```

默认监听 `127.0.0.1:8687`。用 `LOCAL_WEB_PORT` 与 `LOCAL_WEB_LISTEN` 自定义入口。配置无需 `.env`、管理账号、数据库或主密钥。

打开工作台后，从「设置 → 翻译偏好」添加允许当前浏览器来源跨域调用的 HTTPS OpenAI Chat Completions URL、上游模型 ID 和个人 Key。HTTP 回环地址可用于本机调试。模型地址和名称保存在本浏览器，Key 只保留在当前页面会话内存中。生成一条测试译文后可在「设置 → 资料管理」备份。历史默认关闭，可在「历史与隐私」开启；主动收藏也可保留译文。

## Docker Compose 与 SQLite

预构建版通过 `docker-compose.yml` 启动一个 `transstack` 服务，由 `.env` 中的 `TRANSSTACK_VERSION` 选择镜像标签，默认使用 `latest`。该 Compose 文件只引用预构建镜像，不会在本机构建。同一个 HTTP 端口提供前端和 `/api`，数据卷单独挂载。

```sh
docker compose config --quiet
docker compose pull
docker compose up -d --wait
```

复制 `.env.example` 为 `.env`，按需设置 `PUBLIC_ORIGIN`、`WEB_LISTEN` 和 `WEB_PORT`，并准备 `PROVIDER_MASTER_KEY_PATH` 指定的私有密钥文件。Linux 上确认容器 UID 1000 可以读取。已有实例沿用原项目名、卷和主密钥。完整启动命令见 [README 的预构建镜像部署步骤](../README.md#docker-快速启动)。

默认绑定宿主机 `127.0.0.1:8687`，转发至容器内部的 `8687`。仅覆盖 `WEB_PORT` 时，从 `.env` 移除 `PUBLIC_ORIGIN` 一行可使用对应的本机地址。配置公网入口时，由 TLS 反代保持原始 Host 和 HTTPS Origin，关闭 SSE 缓冲与缓存，读取超时至少 200 秒。默认按容器看到的 TCP 对端地址限流和记录登录来源。需要按反代传入的客户端 IP 处理时，将 `TRUST_PROXY_IP` 设置为直接反代的实际对端 IP，并让反代覆盖入站的 `X-Real-IP` 请求头；未配置受信反代时，所有经同一网关的请求可能共享一个来源 IP。

SQLite 在启动时执行版本化迁移，持久卷挂载到 `/data`。空库会按 `.env` 的 `ADMIN_USERNAME` 创建管理员，默认 `admin`。仅在首次配置使用临时密码时执行 `docker compose exec transstack npm --silent run admin:initial-password`。预设初始密码时，用 `docker compose -f docker-compose.yml -f compose.admin-password.yml up -d --wait` 启动，通过 `ADMIN_PASSWORD_PATH` 指定可供容器 UID 1000 读取的私有文件。使用临时密码的管理员必须在首次登录后换密码，改名可选。使用预设密码时也可直接保留凭据。已有账户继续使用数据库中的凭据。备份路径、升级和恢复见 [备份与迁移](MIGRATION.md)。

回滚到 `v0.5.0` 时使用升级前的数据库和对应的供应商主密钥。旧版无法强制完成首次设置，回滚前请完成临时密码替换，或使用升级前的备份恢复到隔离库后再切换。

Docker 默认仅允许标准端口 HTTPS 公网出站。私有 New API 可以通过 `ALLOWED_PRIVATE_UPSTREAMS` 配置精确 origin，例如 `http://gateway.lan:3000`。API 在连接前解析并固定已检查的地址，保持原始主机用于 TLS 校验。不要将允许的 origin 指向开放正向代理。

文字语音输入默认关闭。升级后在「站点管理 → 语音识别」选择「自建 / OpenAI 兼容转写」或具体云端预设，设定端点、模型或资源 ID 与凭据，提交合成样例验证，再手动启用。自建入口不绑定 New API；New API 只是可选的兼容网关。HTTPS 反代给 `/api/speech/` 与 `/api/admin/speech/` 放行 5 MiB，关闭请求体缓存、请求日志及临时文件缓冲，并保留至少 70 秒的请求预算。Node 支持受信自建 HTTPS 和经 `ALLOWED_PRIVATE_UPSTREAMS` 精确放行的内网入口；豆包、讯飞和 Amazon 使用经 DNS 固定或 Cloudflare 出站 WebSocket 的原生会话。

统一 TTS 与语音输入分开配置，也保留 Browser SpeechSynthesis 兜底。管理员在「站点管理 → 统一 TTS / 朗读」添加 OpenAI-compatible（oMLX、mlx-audio、Kokoro、Qwen3-TTS、New API 等）或 OpenAI、ElevenLabs、Cartesia 原生配置，按实际能力勾选 `voice`、`language`、`instructions`、`ref_audio`、`ref_text`、`stream` 和输出格式，再用真实 `/v1/audio/speech` 测试。New API 只承担网关职责；如果网关不转发某个字段（例如 v1.0.0-rc.53 会丢弃 `stream: true`），必须在 Provider 能力里关闭该字段，TransStack 对未声明字段会返回 `tts_unsupported:<字段>` 而不是静默丢弃。Connected 密钥只保存在服务器 `tts_services.secret`（`PROVIDER_MASTER_KEY` 加密），usage、费用估算、每日请求/字符配额和设备隔离记录在 `tts_usage` / `tts_settings`。HTTPS 反代给 `/api/tts/`、`/api/extension/v1/tts/` 和 `/api/admin/tts/` 至少放行 1 MiB 请求体、8 MiB 响应和 70 秒请求预算，关闭音频响应缓存、压缩转换和临时文件缓冲，并允许客户端断连时中止上游请求。Node 侧私有 HTTP/内网 TTS 上游需通过 `ALLOWED_PRIVATE_UPSTREAMS` 精确放行 origin；Cloudflare 侧需在「可信域名」或 `UPSTREAM_ORIGINS` 放行可达的 HTTPS origin。完整说明见 [TTS 文档](TTS.md)。

Workers 先对目标 D1 应用 `0017_speech.sql`，再保存配置。自建兼容服务仍需位于可从 Worker 到达的 HTTPS origin，并加入可信域名或 `UPSTREAM_ORIGINS`；语音专用固定域名及标准 Azure、阿里云工作空间、Google、Amazon、Speechmatics 区域端点只由语音专用验证器放行，不会扩大文字模型或 OCR 的通用出站范围。正式部署后需用真实凭据核对各厂商的区域、权限、出站 WebSocket 与留存政策，具体限制见 [语音配置、反代与回滚](VOICE_INPUT.md)。

### 0021 TTS 迁移

`migrations/0021_tts.sql` 创建 `tts_services`、`tts_settings` 和 `tts_usage`，用于保存 Connected TTS Provider、加密 Key、当前启用服务、全站开关、每日请求/字符限额与每请求 usage。迁移不删除或改写现有翻译、OCR、ASR、用户和历史数据。

**升级前**

- 备份 SQLite 数据卷或导出 D1，并同时保存 `PROVIDER_MASTER_KEY`；丢失主密钥后无法解密既有及新增 TTS Key。
- 确认 Cloudflare Builds 的 Deploy command 为 `npm run deploy`（会先应用 D1 迁移），或手动执行 `npx wrangler d1 migrations apply DB --remote`。
- 确认 TTS 上游 origin 已满足出站策略：公有 HTTPS 可直接使用；Node 的私有/HTTP 上游通过 `ALLOWED_PRIVATE_UPSTREAMS` 精确放行，Workers 的自建 HTTPS 上游加入可信域名。
- 首次升级后 TTS 默认关闭，需管理员创建 Provider、测试并手动启用；不会自动把现有 ASR 或翻译 Key 当作 TTS Key。

**回滚**

- 旧版本忽略新增的 TTS 表，可继续运行；需要彻底清理时先停写并恢复升级前数据库快照，或单独保留 TTS 表备份后移除。
- 回滚代码时保留升级前的 `PROVIDER_MASTER_KEY` 与数据库备份；不要把测试 Key 或真实用户音频写入迁移或发布包。

### 0020 扩展生词本与同步迁移

`migrations/0020_extension_v11.sql` 为扩展 V11 Connected 模式补充生词本同步能力：给 `vocabulary` 增加 `translation`、`tags`、`source_site`、`source_url`、`origin`、`revision`、`deleted_at` 列，增加同步游标索引 `vocabulary_user_sync`，并创建幂等记录表 `vocabulary_sync_mutations`（按 `user_id` 和 `idempotency_key` 唯一）。迁移不会删除或改写现有生词内容，既有记录默认 `origin='web'`、`revision=1`、`deleted_at IS NULL`。

**前置条件**

- 先备份当前数据库与 `PROVIDER_MASTER_KEY`：Docker 备份 SQLite 数据卷；Cloudflare D1 在迁移前执行 `npx wrangler d1 export DB --remote --output=backups/pre-0020.sql`（并保存 Time Travel bookmark）。
- 确认目标 Worker/Compose 实例、数据库绑定与 `PUBLIC_ORIGIN` 正确，优先在隔离预发布库验证。
- 先应用迁移，再发布依赖新列的 Server/Worker（新代码在缺少 0020 时会因缺少列/表报错；旧代码可以继续读取已迁移的 schema）。
- Cloudflare Builds 的 Deploy command 使用 `npm run deploy`，且 API Token 具备 `Account → D1 → Edit` 权限。

**迁移步骤**

1. 本地演练（可选）：`npx wrangler d1 migrations apply DB --local`。
2. 预发布/生产 D1：`npx wrangler d1 migrations apply DB --config wrangler.staging.jsonc --remote`（或生产配置 `--remote`），确认输出已应用 `0020_extension_v11.sql`。
3. Docker/SQLite：更新镜像版本后执行 `docker compose pull && docker compose up -d --wait`，容器启动时自动应用 0020；用 `docker compose logs transstack` 和 `/api/health/ready` 确认启动成功。
4. 验证：现有网页生词本列表、随机复习和 CSV 导出仍可用；在扩展设置执行配置刷新与生词本同步，确认 `GET /api/extension/v1/vocabulary` 正常返回且不包含其他账号数据。

**回滚注意事项**

- 旧版本（0.7.x 及更早）可以读取迁移后的 schema，但不会过滤 `deleted_at`：如果新版本已软删除生词，回滚旧网页代码后这些词条可能重新显示；如需彻底回滚，请使用升级前备份恢复数据库，或先清理/恢复相关 tombstone 记录。
- 回滚到未应用 0020 的数据库时，必须先停写并恢复升级前快照，同时配套回滚镜像/Worker；单回滚代码而保留新 schema 可以运行基础翻译，但会失去新同步功能。
- 回滚数据库会丢失升级后新增的 `translation`、`tags`、`vocabulary_sync_mutations`、revision 和 tombstone 数据；请保留升级后的备份与导出以便核对切换窗口内的数据差异。
- 回滚应用与回滚 schema 分开决策；详见 [备份、恢复与迁移](MIGRATION.md)。

### 并排测试和模式切换

同机验收时分别使用项目名 `transstack-personal`、`transstack-server` 及两个端口。不同端口各自保存浏览器资料。

```sh
LOCAL_WEB_PORT=8081 docker compose -p transstack-personal -f docker-compose.local.yml up -d --wait
```

要在同一地址切换，先备份服务器 SQLite、主密钥和浏览器 JSON，再用原 Compose 项目名停止当前实例。保留原 `sqlite` 卷，使用另一份 YAML 启动所需模式。回到 Server 时使用原项目名、卷、主密钥和站点地址。旧镜像回滚使用升级前备份和同一主密钥。[备份与回滚](MIGRATION.md)

## 从源码自行构建镜像

常规部署直接使用 README 的预构建镜像步骤即可。若想使用自己的构建产物，可按本节从源码构建。仓库中的 `docker-compose.yml` 与 `docker-compose.local.yml` 只引用镜像，不会在本机构建；构建由下面的 `docker build` 命令完成。

下载或检出要构建的版本，在包含 `Dockerfile` 的仓库根目录运行。选 `local` 目标构建纯前端静态镜像，或选 `runtime` 目标构建包含网站和 API 的单容器服务器版镜像。这两个目标都会在构建阶段编译前端。

### 静态版

```sh
docker build --target local -t transstack-local:custom .
TRANSSTACK_LOCAL_IMAGE=transstack-local TRANSSTACK_LOCAL_VERSION=custom \
  docker compose -f docker-compose.local.yml up -d --pull never --wait
```

使用 Docker 命令行时，按 [README 的静态版命令](../README.md#docker-快速启动) 跳过 `docker pull`，把 `docker run` 的镜像改为 `transstack-local:custom`。

### 服务器版

按服务器版配置准备 `.env` 和主密钥。若只使用自建镜像，可从 OpenSSL 生成 32 字节的 Base64URL 密钥。以下命令使用 Bash，已有主密钥时复用原文件。

```bash
test -e .env || cp .env.example .env
mkdir -p secrets
if [ ! -e secrets/provider_master_key ]; then
  (set -eC -o pipefail
   master_key=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\r\n')
   umask 077
   printf '%s\n' "$master_key" > secrets/provider_master_key)
fi
```

新装时确认文件权限为 `0600`，并在 Linux 默认映射下将文件所有者设为容器使用的 UID 1000。然后构建及启动。

```sh
docker build --target runtime -t transstack-server:custom .
TRANSSTACK_IMAGE=transstack-server TRANSSTACK_VERSION=custom \
  docker compose up -d --pull never --wait
```

也可以把这两个变量写进 `.env`，供之后的 Compose 命令复用。使用 Docker 命令行时，按 [README 的服务器版命令](../README.md#docker-快速启动) 跳过 `docker pull`，把 `docker run` 的镜像改为 `transstack-server:custom`。首次登录和持久卷用法与发布镜像相同。

以上 `docker build` 构建当前主机架构的镜像。需要构建并推送多架构镜像时，可使用 Buildx，例如：

```sh
docker buildx build --platform linux/amd64,linux/arm64 --target runtime \
  -t your-registry/transstack:custom --push .
```

静态版把 `--target runtime` 换成 `--target local`，镜像名换成自己的静态版仓库地址即可。多架构构建需要可用的 Buildx 和对应的模拟器或原生构建节点。

## Cloudflare 纯静态版

使用独立的 Worker 名称 `transstack-personal`。该配置只读取 `dist-local/`，每个已知页面都有静态 HTML 入口，缺失 URL 返回 404。

```sh
npm ci
npm run build:local
```

两版同时在本机预览时，请在不同终端中运行。服务器版可继续使用 Wrangler 默认端口 `8787` 和默认状态目录，静态版使用单独端口及状态目录，避免两个 Wrangler 进程争用本地 SQLite 文件。

```sh
npx wrangler dev --config wrangler.local.jsonc --local --port 8788 --persist-to .wrangler/state-static
```

打开 `http://localhost:8788` 验证工作台，刷新 `/history` 检查深层路由。可用首页 `/` 做健康探测，`/api/auth/me` 应返回 `404`。准备发布时使用以下命令。

```sh
npx wrangler deploy --config wrangler.local.jsonc --dry-run
npx wrangler deploy --config wrangler.local.jsonc
```

最后一行由有权限的部署者执行。打开该 Worker 自己的 URL，直接进入工作台。已有 Cloudflare Pages 项目也可用 `npm run build:local` 和输出目录 `dist-local`，项目须保持纯静态。使用固定 HTTPS 域名可以保留该浏览器的存储来源。[Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/)

## Workers、D1 与 Static Assets

先验证本地。

```sh
npm ci
npm run build
cp .dev.vars.example .dev.vars
# 在 .dev.vars 中设置独立的随机 PROVIDER_MASTER_KEY 和测试 ADMIN_PASSWORD
npx wrangler d1 migrations apply DB --local
npm run dev:worker
```

本地 Wrangler 默认同一站点提供 SPA 和 API。纯前端 Vite 开发时可另开终端执行 `npm run dev:api`，在 `.env.local` 设 `PUBLIC_ORIGIN=http://localhost:5170` 和 `PROVIDER_MASTER_KEY`，再执行 `npm run dev`。

`v0.5.1` 新增 `0008_admin_setup.sql`。Workers 的 `DB` 绑定使用 D1，并以 `ASSETS` 绑定提供编译后的 `dist/`。`npx wrangler deploy --dry-run` 可校验构建产物与绑定。正式环境请设置该实例的 `PUBLIC_ORIGIN`，配套插件按同一 origin 配对。

生产默认配置可直接运行 `npm run build && npm run deploy`。`npm run deploy` 会先执行 `wrangler d1 migrations apply DB --remote`，再执行 `wrangler deploy`。使用 Cloudflare Workers Builds 时，将 Deploy command 设为 `npm run deploy`，并在构建 API Token 中授予 `Account → D1 → Edit` 权限。

远端命令须针对已授权的目标账户和隔离数据库。以下是预发布顺序。

1. 在单独的预发布 Wrangler 配置中设不同的 Worker 名称，运行 `npx wrangler d1 create ai-web-translator-staging`，填写返回的数据库名和 ID。尽量避免在共享配置中存部署凭据。
2. 配置预发布 Worker 的 `vars.PUBLIC_ORIGIN` 为准确 HTTPS origin。需要自选管理员名时设置 `vars.ADMIN_USERNAME`，默认 `admin`。部署后可在 **站点管理 → 可信域名** 添加自定义网关的 HTTPS origin（只填协议 + 域名，不含 `/v1` 路径），修改即时生效；也可用逗号分隔的 `vars.UPSTREAM_ORIGINS` 作为部署级兜底。Worker 仍验证域名和重定向。部署者必须信任允许域名的 DNS 与运营者。
3. 构建并验证 Worker bundle。此步骤在本地运行。

   ```sh
   npm ci
   npm run build
   npx wrangler deploy --config wrangler.staging.jsonc --dry-run
   ```

4. 应用迁移并部署。将 `PROVIDER_MASTER_KEY` 和自选的 `ADMIN_PASSWORD`（12–128 字符）放入本地私有的 `.deploy-secrets` 文件，使用 JSON 对象保存两项键值，可避免密码中的 `$` 被 dotenv 展开。`ADMIN_PASSWORD` 是 Worker Secret，更新已有 Worker 也可通过 Cloudflare 控制台的 **Settings → Variables and Secrets** 或交互式 `wrangler secret put` 添加。每个数据库使用独立供应商主密钥。

   ```sh
   npx wrangler d1 migrations apply DB --config wrangler.staging.jsonc --remote
   npx wrangler deploy --config wrangler.staging.jsonc --secrets-file .deploy-secrets
   ```

5. 打开站点，用预设用户名和密码登录。空 D1 会创建管理员，随后可改名、改密码，或保留预设凭据。完成设置后可删除 `ADMIN_PASSWORD` Secret，并从私有部署文件中移除它。`PROVIDER_MASTER_KEY` 要继续保留。已有账号以 D1 中的凭据为准。确认模型使用、数据库、限额、CPU/内存与 SSE 后再上线。

   ```sh
   npx wrangler secret delete ADMIN_PASSWORD --config wrangler.staging.jsonc
   ```

也可采用 CLI。在应用迁移后、部署前执行 `CLOUDFLARE_ADMIN_CONFIG=wrangler.staging.jsonc npm run admin:create:cf -- owner --remote`，并按终端提示输入密码。此时 `.deploy-secrets` 只需配置 `PROVIDER_MASTER_KEY`。本地对应命令为 `npm run admin:create:cf -- owner --local`。[Worker Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [D1 迁移](https://developers.cloudflare.com/d1/reference/migrations/)

PBKDF2 的托管运行时上限可能低于部分建议值，本项目统一采用 Argon2id 的 OWASP 最小参数，19 MiB、2 次、并行度 1。生产先按 Workers Paid 规划并实测，免费计划的 CPU 额度及托管并发内存承载未验收。[Workers 资源限制](https://developers.cloudflare.com/workers/platform/limits/) · [密码存储指南](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

## 首次使用

1. 以初始化的管理员登录，从右上角账户菜单进入 **设置 → 站点管理 → 供应商**，添加协议、基址和密钥。
2. 在 **模型** 手工填写模型 ID，或从 **拉取模型** 选一个。测试连接使用模型列表接口，列表不可用时可手工添加并用授权测试账号验证翻译。启用模型并开放给登录用户。
3. 可在 **站点设置** 设默认模型、语言及配额，然后签发邀请码。完整邀请码在创建时显示一次。用户访问注册页，输入账号密码和邀请码。
4. 浏览器会话按准确同源运行。若请求返回 `origin_denied`，确认 TLS 入口域名、协议、端口及 `PUBLIC_ORIGIN` 完全一致。

### 登录与会话安全

在 **站点设置 → 登录与会话安全** 中可配置最长登录时长（默认 168 小时）、无操作自动退出（默认 24 小时）及失败锁定策略（默认 15 分钟内失败 5 次，临时封禁来源 IP 和账号 15 分钟）。任一超时到期都需重新输入用户名和密码。登录成功与失败会记录用户名和来源 IP，保留 30 天后清理，仅管理员在审计页可见；不记录密码。密码修改、重置、停用账号或同浏览器重新登录会撤销相应旧会话。`0014_login_security.sql` 添加来源 IP、登录记录与锁定表，Cloudflare 升级前先应用全部新迁移。

## 接入 OpenAI 兼容中转站（NewAPI 等）

供应商支持 `openai_completions`、`openai_responses`、`anthropic_messages` 和 `google_gemini_content` 四种协议。接入 NewAPI、One API 等 OpenAI 兼容中转站时选择 `openai_completions`，在 **设置 → 站点管理 → 供应商** 填写名称、API 基址（例如 `https://newapi.example.com/v1`，不要填到 `/chat/completions`）、API Key 和超时。保存后在 **模型** 中新增中转站返回的上游模型 ID，再开放给登录用户。

### Cloudflare Workers 可信域名

Worker 默认允许内置的 AI 与 OCR 官方域名，包括 OpenAI、Anthropic、Google Gemini、Google Cloud Vision、百度 OCR、腾讯云 OCR、阿里云 OCR、TextIn、Mathpix、OCR.Space 和 Mistral OCR。自定义中转站、Azure 自定义资源域名、自建 PaddleOCR 或自建 OpenAI 兼容服务，在 **设置 → 站点管理 → 可信域名** 新增精确的 HTTPS origin（协议 + 域名，不带 `/v1` 路径、端口或通配符）。

新增、修改、停用或删除后，下一次 API 请求立即生效，无需重新构建、重新部署 Worker 或重启服务。切换中转站时，先添加新域名并测试，再停用或删除旧域名，避免切换期间误拦截。内置域名只读，不能停用或删除。

`wrangler.jsonc` 的 `vars.UPSTREAM_ORIGINS` 仍可作为部署级补充，多个地址用英文逗号分隔：

```jsonc
"vars": {
  "PUBLIC_ORIGIN": "https://transstack.example.com",
  "UPSTREAM_ORIGINS": "https://newapi.example.com"
}
```

修改 `UPSTREAM_ORIGINS` 后需要重新构建并部署 Worker：

```sh
npm run build
npm run deploy
```

也可以在同一 Worker 的 **Settings → Variables and Secrets** 添加或修改 `UPSTREAM_ORIGINS`。如果使用 Git 自动部署，把长期固定的地址保留在 `wrangler.jsonc`，动态地址优先在后台管理，避免下次部署覆盖控制台修改。`UPSTREAM_ORIGINS` 不是密钥；API Key 只在站点管理后台填写，由 `PROVIDER_MASTER_KEY` 加密保存，不要写进 `wrangler.jsonc` 或提交到 Git。

可信域名保存在 D1 的 `trusted_origins` 表，由 `migrations/0016_trusted_origins.sql` 创建。升级已有 Worker 时先运行 `npx wrangler d1 migrations apply DB --remote`。如果迁移表不存在或读取失败，Worker 仍按内置域名和 `UPSTREAM_ORIGINS` 放行，不会放开所有域名。

### 测试按钮与排查顺序

供应商编辑面板和列表提供「测试」/「测试连接」。测试会使用当前表单值向 `{API 基址}/models` 发送一次只读请求，不消耗模型 token，并显示上游 HTTP 状态码、模型数量或错误摘要；未保存的草稿也可测试，不会写入数据库。后端接口为 `POST /api/admin/providers/test`。

排查顺序：

1. 若提示 `upstream_origin_denied`，检查 **站点管理 → 可信域名** 是否启用了 API 基址对应的精确 origin，或检查 `UPSTREAM_ORIGINS`。后台修改无需重新部署。
2. 若提示 `upstream_auth_failed`（HTTP 401/403），检查 API Key、中转站令牌权限和额度。
3. 若提示 `upstream_not_found`（HTTP 404/405），检查 API 基址是否多写或漏写 `/v1`，不要把完整 `/chat/completions` 填进基址。
4. 若测试通过但翻译失败，检查 **模型** 中的上游模型 ID、流式开关和「返回用量」开关；部分兼容网关不支持 `stream_options.include_usage` 或 SSE，可在模型编辑中关闭「返回用量」或「流式」。
5. 使用 Cloudflare 实时日志查看 Worker 端异常（不会输出 API Key）：

   ```sh
   npx wrangler tail transstack --format pretty
   ```

也可以直接验证中转站（不要把真实 Key 发到公开渠道）：

```sh
curl -i -H "Authorization: Bearer $NEWAPI_KEY" https://newapi.example.com/v1/models
```

```sh
curl -i -X POST https://newapi.example.com/v1/chat/completions \
  -H "Authorization: Bearer $NEWAPI_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"YOUR_MODEL","stream":false,"max_tokens":16,"messages":[{"role":"user","content":"ping"}]}'
```

### Cloudflare 兼容性说明

- Worker 可以向公网 HTTPS 域名发起 `fetch`，但无法访问 `localhost`、`127.0.0.1`、局域网/私有 IP、`.local` 等内网地址；自建中转站必须暴露为公网可达的 HTTPS 域名。
- 当前 Worker 出站只接受标准 HTTPS 端口且不跟随重定向；不要把中转站指向开放正向代理。
- 浏览器通过同源 `/api` 访问 TransStack，再由 Worker 请求中转站，因此中转站不需要配置 CORS。只有纯静态版由浏览器直连模型时才需要上游允许 CORS。
- 流式翻译要求上游返回 `Content-Type: text/event-stream`；如果上游忽略 `stream: true` 返回 JSON，请关闭该模型的「流式」选项，或修复网关的 SSE 支持。
- 请求头使用标准 `Authorization: Bearer <key>`、`Content-Type: application/json`、`Accept: text/event-stream`（流式）或 `application/json`。
- 单次上游超时可在供应商中设置为 1000–180000 毫秒；站点「模型首字响应超时」默认 60 秒。Cloudflare Workers 的 CPU、子请求和时长限制取决于套餐，生产环境建议按 Workers Paid 规划并实测。

## 统一 OCR 服务与出站策略

全站 OCR API 是整个网站共用的能力，不是只服务 PDF 的独立功能。图片识别、PDF 扫描页和后续 OCR 功能统一使用 **设置 → OCR 服务** 中当前启用的 OCR 服务商；同一时间只允许一个服务商处于全站启用状态。下拉列表支持：**Google Cloud Vision、百度 OCR、PaddleOCR、腾讯云通用 OCR、阿里云 OCR、TextIn、Mathpix、Azure AI Vision、OCR.Space、Mistral OCR、自建服务**。其中百度 OCR 是百度智能云商业 API；PaddleOCR 是百度开源 OCR，可接百度云/飞桨托管或自建 PaddleX 兼容服务；自建服务用于 LM Studio、Ollama 等 OpenAI 兼容视觉服务。

服务器版由管理员统一配置并加密保存密钥，普通用户只看到当前服务与可用范围；静态版可在当前浏览器配置全部服务商，配置和凭据保存在 IndexedDB，不上传到译桌服务器，也不进入个人资料导出。静态版由浏览器直连，服务商必须允许译桌页面跨域访问（CORS）。这些是受账号、管理员开关和额度约束的站内调用，不是面向公网开放的任意地址代理。完整使用与策略说明见 [PDF 文档](PDF.md)。

### 管理员配置

1. 启动应用后，SQLite 会在启动时自动应用全部迁移，其中 `0013_unified_ocr_providers.sql` 将 `ocr_services` 与 `ocr_requests` 扩展为当前全部 OCR 服务商与 `ai`，`0016_trusted_origins.sql` 创建后台可信域名表，`0020_extension_v11.sql` 补充扩展生词本同步字段与表。Cloudflare 部署需先运行 `npx wrangler d1 migrations apply DB --<local|remote> --config <wrangler 配置>`；升级前先备份数据库与 `PROVIDER_MASTER_KEY`。
2. 以管理员登录，打开 **设置 → OCR 服务**（旧的站点设置 OCR 链接会跳转到此页）。从服务商下拉中选择要配置的一家，设置启用状态、用户范围（全部用户或仅管理员）、识别策略、每批页数（1–4）和每用户每日页数（1–1000）。启用一家会自动停用其他服务商；切换服务商保留旧配置但同一时间只有一个当前全站 OCR。
3. 服务商字段：**Google Cloud Vision**、**Azure AI Vision**、**OCR.Space**、**Mistral OCR** 填写各自 Key/资源终结点；**百度 OCR** 填写百度智能云高精度 OCR 的 Bearer API Key；**PaddleOCR** 填写 PaddleX 兼容 `/ocr` 服务地址，可选 Bearer Key；**腾讯云通用 OCR** 填写 SecretId + SecretKey；**阿里云 OCR** 填写 AccessKey ID + AccessKey Secret；**TextIn** 填写 `x-ti-app-id` + `x-ti-secret-code`；**Mathpix** 填写 `app_id` + `app_key`；**自建服务** 填写 OpenAI 兼容 Chat Completions 地址、模型 ID 和可选 API Key。密钥用 `PROVIDER_MASTER_KEY` 加密保存，管理界面与 API 只返回 `hasKey` / `hasSecondaryKey` 与模型 ID，不回显、不进入导出或日志。
4. 识别策略：`api_only` 只调用 OCR API；`fallback` 在 OCR API 失败、超时或空结果页上调用一次可用视觉 AI；`collab` 对同一批页同时跑 OCR API 与视觉 AI，一致时采用 OCR API 结果，不一致时保留 OCR API 原文、标记疑难并保存 AI 备选。没有可用视觉模型时自动只跑 OCR API；未配置任何 OCR API 时走视觉 AI；两者都不可用时才退回本机 Tesseract。OCR API 失败且未允许 AI 兜底时直接报错，不静默切到本机。
5. 每个服务提供「测试连接」。测试会先保存当前表单，再发送内置合成测试图，不涉及用户文件，但可能消耗真实第三方 OCR 调用额度。未配置密钥/地址、未启用或无权限时，工作台明确显示原因，不会伪造识别结果。
6. AI OCR 继续使用管理员已启用、开放且标记支持视觉的公共模型；AI OCR 页数额度按用户统一计量（与翻译额度分开）。OCR 记录只保留页数、状态和错误等非内容信息，不保存页图或识别文本。

### 自建 OCR 与出站域名

Google Cloud Vision、百度 OCR、腾讯云 OCR、阿里云 OCR、TextIn、Mathpix、OCR.Space 与 Mistral OCR 的官方地址已内置到可信域名列表，始终可用且只读；PaddleOCR、自建服务与 Azure 的自定义地址必须按部署环境放行，且服务端固定为受控 POST/轮询请求、不跟随重定向：

- **Docker / Node 服务器**：公网 HTTPS 的 Azure 资源域名通常可直接访问；自建 PaddleOCR、自建 OpenAI 兼容服务或私网/HTTP 服务在 `.env` 或 Compose 环境设置 `ALLOWED_PRIVATE_UPSTREAMS`，值为逗号分隔的精确 origin，例如 `http://host.docker.internal:9000` 或 `http://host.docker.internal:1234`。容器访问宿主机服务时确认实际可达地址（Linux 上按需使用宿主网关或 Compose 服务名）。只把受信任地址加入名单；该变量会允许对应来源绕过私网/HTTP限制，不能填公共域名通配。
- **Cloudflare Workers**：在 **站点管理 → 可信域名** 新增对应 HTTPS origin，下一次请求立即生效；也可在 Wrangler 配置或变量中设置 `UPSTREAM_ORIGINS`，逗号分隔精确的 `https://` origin（只填协议 + 域名，不带 `/v1` 等路径、端口，不得是本地/私网主机）。Workers 无法直接访问部署者局域网内的 `localhost` 或私有 IP；自建 PaddleOCR、自建 OpenAI 兼容服务与自定义 AI 中转站必须加入可信域名或 `UPSTREAM_ORIGINS`，并暴露为可达的 HTTPS 公共主机。OCR 使用 Azure 资源域名时也必须这样配置；只有语音适配器的标准区域 Azure、阿里云工作空间、Google、Amazon 和 Speechmatics 端点由语音专用规则放行，该规则不适用于文字或 OCR。
- **静态版**：浏览器直接连接所选服务商，不经译桌服务器。除 PaddleOCR 与自建服务允许 HTTPS 或回环/私网 HTTP 外，其他服务商均要求 HTTPS；所有直连都要求服务商返回允许译桌页面 origin 的 CORS 头（含 `POST` 与所需的 `Authorization`/`Content-Type` 预检）。若商业服务商不允许浏览器跨域直连，请改用服务器版转发，或使用可自行配置 CORS 的 PaddleOCR / 自建服务。静态版的配置与凭据保存在 IndexedDB，不上传译桌服务器、不进入个人资料导出，可测试连接、清除密钥或删除配置。

修改出站名单或主密钥前先核对现有模型供应商、自建 OCR 和 Azure 所需的全部合法 origin。撤销服务时先在管理后台停用对应 OCR 并清除密钥，再视需要轮换第三方 API Key。删除自定义可信域名后，后续请求会立即拒绝该域名；内置官方域名不可移除。

## Vercel

### 静态版

创建 Vercel 项目，选择仓库根目录及 Vite。保留 `vercel.json`，或显式设置 Install Command `npm ci`、Build Command `npm run build:local`、Output Directory `dist-local`。部署后打开项目的固定 HTTPS 域名，直接进入工作台。构建将已知 SPA 入口输出为对应 HTML，配置使用 Vercel 的 Clean URLs 处理无扩展名的链接。已在本地验证已知页面直达、刷新及 `/api` 404，真实 Vercel Preview 待验证。创建不同预览 URL 会改变浏览器存储来源。[Vercel Vite](https://vercel.com/docs/frameworks/frontend/vite)

只验收 Preview 时，使用已完成首次部署的独立测试项目，确认部署记录的环境为 **Preview** 后再开始浏览器验收。Vercel 会将新项目的首次部署和免登录临时部署归为 Production。[部署环境](https://vercel.com/docs/deployments/environments) · [免登录临时部署](https://vercel.com/docs/deployments/deploy-without-logging-in)

### 前端与外接后端 · 托管环境待验证

准备独立 Vercel 项目与先验收过的 Docker 或 Workers 后端。把 `deploy/vercel.hybrid.example.json` 复制为该独立项目的 `vercel.json`，将两个 `backend.example.com` 替换成同一个受控 HTTPS 后端地址，保持 `/api` 两条规则排在页面规则之前。Vercel 使用 `npm run build` 和输出 `dist`；Docker 或 Worker 设置 `PUBLIC_ORIGIN` 为访问者实际打开的 Vercel HTTPS origin，保持原有来源校验。需要账号和扩展的实际业务可直接使用 Docker 或 Cloudflare Server。外接 Vercel 上线前还需验证 HTTPS、登录和退出 Cookie、邀请注册、SSE 首段及取消、数据重启持久性和扩展配对撤销。[Vercel rewrites](https://vercel.com/docs/routing/rewrites)

本地用实际 Docker Server 和 HTTPS 反代已走通上述账号、流式翻译、持久化及扩展 API。真实 Preview 验收使用独立测试项目和合成资料。外接后端需有受控 HTTPS 地址，`PUBLIC_ORIGIN` 要与测试时浏览器打开的 Preview 域名一致。如果换用另一个 Preview 域名，应同步调整测试后端的 `PUBLIC_ORIGIN`。

## GitHub Pages

GitHub Free 公开仓库可将它作为非商业开源演示。使用合成样例，使用者自己的敏感资料宜留在其控制的独立站点来源。

1. 在 GitHub 仓库打开 **Settings → Pages → Build and deployment → Source → GitHub Actions**。
2. 手动运行 **Deploy TransStack personal demo**。工作流根据 Pages 实际 base path 构建，上传 `dist-local/`，由 `github-pages` 环境发布。PR 只构建和测试。
3. 使用 Actions 输出的地址打开工作台。项目路径如 `/TransStack/` 的历史入口为 `/TransStack/#/history`。自定义域名根路径使用 `/`。本地等效构建命令如下：

```sh
TRANSSTACK_PAGES_BASE=/TransStack/ npm run build:local
```

同一 `<owner>.github.io` 下的不同应用路径使用不同数据库名来避免本应用串读。浏览器安全边界仍是整个 origin。账号、邀请码与扩展功能使用 Server 路线。[Pages 官方工作流](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) · [用途与限制](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)

## 个人资料搬迁

打开「设置 → 资料管理」，下载包含历史、收藏、生词、私人术语及可移植偏好的明文 JSON。目标端选择文件、查看账号和合并预览，再确认。偏好需要显式勾选，历史开关保持目标原设置。服务器按目标留存期报告并跳过过期的未收藏历史。历史原日期、收藏关联和模型可读名称保留，旧模型 ID 与私人 Action 配置留在原实例。实例数据库备份另见 [备份与恢复](MIGRATION.md)。

单个导入文件限 8 MiB，历史、生词及术语各限 10,000 条。导出按所选类别保留完整记录。大备份会自动打包成 ZIP，里面每份 JSON 都在导入上限以内。解压后逐份选择 JSON、预览并确认合并。若导出了可移植偏好，它会作为单独一份 JSON，导入时可选择是否应用。

## GitHub Actions

CI 执行 lint、构建、单元测试、双运行时集成、Wrangler 本地迁移、dry-run、Playwright 和 Compose 构建。

发布版本时，在 `main` 同步更新 `package.json`、`package-lock.json` 和文档中的固定版本示例，并新增 `docs/releases/vX.Y.Z.md`。Compose 与 `.env.example` 默认保持 `latest`；需要固定部署版本时，在 `.env` 设置 `TRANSSTACK_VERSION` 或 `TRANSSTACK_LOCAL_VERSION`。提交并推送后，创建与 `package.json` 一致的 `vMAJOR.MINOR.PATCH` 标签并推送；标签会触发镜像构建和烟测。镜像与烟测通过后，在同名 [GitHub Release](https://github.com/Atomic994/TransStack/releases) 使用发布说明创建版本发布。补写旧版本时选择已有标签。

下一次经授权的版本标签会触发 **Publish TransStack Docker image**。服务器镜像沿用 `ghcr.io/<owner>/transstack:<version>`，静态版使用独立的 `ghcr.io/<owner>/transstack-local:<version>`。两者都检查 Linux `amd64` 与 `arm64` 清单，并在各自架构的 GitHub runner 上启动 Compose 烟测。发布使用仓库的 `GITHUB_TOKEN` 及作业的 `packages: write` 权限。GHCR 新包首次发布后由包管理员检查可见性。

生产部署由有权限的人员在对应环境执行。Cloudflare Token 放入环境 Secrets，权限限制在指定账户的 Worker 与 D1。

## 文件处理与本地调试

图片 OCR 和 PDF/DOCX 文字提取都在浏览器中进行。发布时保留完整的 `dist/assets`，包括 OCR 引擎、语言数据、PDF Worker、CMaps、字体和许可证。Cloudflare Static Assets 和 Docker 构建都会包含这些文件。自定义反向代理应给 `.mjs` 返回 JavaScript MIME 类型，并允许同源 Worker、同源字体及 WebAssembly。

生产构建同时包含 Web App Manifest、Service Worker（`sw.js`）和 192/512 图标。桌面 Chrome/Edge 可在 HTTPS 下从浏览器或页面内“安装应用”入口安装，Android Chrome 支持安装，iOS Safari 通过分享菜单“添加到主屏幕”。`localhost` 可用于本地验证，局域网与公网部署必须使用 HTTPS。Service Worker 的 scope 跟随构建 `base`（例如 `/TransStack/`），不缓存 `/api`，更新在下次完整导航时接管；Nginx 需将 `.webmanifest` 返回 `application/manifest+json`。

图片支持静态 JPG、PNG、WebP，单文件上限 8 MiB，最大 1200 万像素及单边 6000 像素。OCR 可选择英语，也可同时加载简体中文、繁体中文、日语、德语或法语。文档上限分别为 TXT/MD 512 KiB、DOCX 5 MiB、PDF 10 MiB 和 40 页。提取文字最多 60,000 个字符，一次最多生成 80 个翻译请求。分段依次处理并遵守模型输入限制与账号额度，失败或停止后可在原页继续。TXT/MD 与 DOCX/PDF 的 UTF-8 文本导出、Markdown 导出保持原有行为；PDF 工作台另有校对采用的逐页流程、双语 Markdown 与浏览器打印另存为双语 PDF，详见 [PDF 文档](PDF.md)。

图片和文档原文件留在浏览器。只有点击翻译后的文字进入共享 API 和所选模型。对照每个模型计一次请求，受账号并发上限约束。两种工作台以及记忆文章均不保存云端历史。无需数据库迁移即可从 P1 升级，备份与回滚仍使用现有流程。

`npm run build` 后运行 `npm run preview:local` 在 `http://localhost:8687/login` 预览生产构建，使用隔离的内存数据库和模拟模型。若与 Docker 同时运行，可用 `TRANSLATOR_PREVIEW_PORT` 为预览指定其他端口。手机局域网调试时，在启动前把 `TRANSLATOR_PREVIEW_LAN_IP` 设为电脑当前活动网卡的私有 IPv4 地址；Windows 上如防火墙提示请允许专用网络访问，或由管理员放行对应端口的入站 TCP。该预览使用固定测试密码，只应在可信局域网临时开启，调试完停止服务。详见[本地调试站](../README.md#本地调试站)。

新增浏览器依赖的许可证随构建输出（`dist/assets/licenses`）。Tesseract.js、Tesseract.js Core 与 PDF.js 使用 Apache-2.0，KaTeX 使用 MIT，zip.js 使用 BSD-3-Clause。OCR 语言包的 npm 元数据标注 MIT，语言模型及其上游条款见 [Tesseract.js 训练数据](https://github.com/naptha/tessdata/blob/gh-pages/LICENSE) 和 [Tesseract OCR 训练数据](https://github.com/tesseract-ocr/tessdata_best/blob/main/LICENSE)。PDF 字符映射的 Adobe 版权文本位于 `dist/assets/pdf-v6/cmaps/LICENSE`。


## V14 可选个人同步

网站 v0.9.3 新增 0022_personal_sync.sql。请在升级应用前先备份数据库并在隔离环境验证迁移和旧接口。已配对设备需逐台开通配置权限。详见[迁移和回滚](V14_MIGRATION.md)。
