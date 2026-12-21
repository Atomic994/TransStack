# 备份、恢复与迁移

## SQLite

在线备份用 Node SQLite 的 backup API，包含已提交的 WAL 数据，并执行 `quick_check` 与外键检查。为每次备份使用新的文件名。

```sh
mkdir -p backups
docker compose exec transstack npm run backup -- /data/snapshot-2026-12-11.sqlite
docker compose cp transstack:/data/snapshot-2026-12-11.sqlite ./backups/
```

记录 Git 提交、迁移版本、备份时间、数据库校验和及主密钥版本。数据库可能含历史、收藏和密码哈希，需要加密备份与访问限制。供应商主密钥通过独立 Secret 备份。

v3 的 `0005_login_background.sql` 追加 Unsplash 配置和发布尝试表。`0015_login_background_cache.sql` 增加自定义背景和已缓存 Unsplash 图片的 BLOB 表；SQLite 与 D1 备份现在也会包含这些背景图，因此备份体积会随已缓存图集增大。SQLite 与 D1 备份可包含加密的 Access Key。跨平台恢复需要原本配对的 `PROVIDER_MASTER_KEY`。应用回滚前先切回本地背景；回滚版本会忽略新增的缓存表，并保留这次追加的 schema 与迁移记录。

登录背景缓存以图片内容的 SHA-256 去重，并按 `(collection_id, photo_id)` 建立映射。成功发布新图集或清除 Unsplash 配置时，会在同一数据库事务内清理旧映射；发布图集、自定义背景或清除配置时还会清理不再被引用的图片。常规清理任务每 10 分钟移除超过 24 小时且不属于当前已配置 collection 或当前自定义背景的缓存，因此未发布的暂存图集最多保留 24 小时。

还原先在新的 Compose project 验证。使用同一版本镜像、独立端口和独立命名卷。将快照作为完整数据库复制进入空的 `/data` 卷，确保 UID 1000 可写。若要覆盖现有库，先停止服务，完整备份旧数据库及伴随的 `-wal`、`-shm` 文件，再用停机快照替换三者。避免旧 WAL 附到新数据库。

```sh
docker compose -p translator-restore pull
docker compose -p translator-restore create transstack
docker compose -p translator-restore run --rm --no-deps --user root \
  -v "$PWD/backups:/backup:ro" transstack sh -ec \
  'test ! -e /data/translator.sqlite; cp /backup/snapshot-2026-12-11.sqlite /data/translator.sqlite; chown 1000:1000 /data/translator.sqlite'
WEB_PORT=8081 PUBLIC_ORIGIN=http://localhost:8081 docker compose -p translator-restore up -d --wait
```

恢复数据库时要防止测试环境向真实供应商请求，先移除公网流量与出站访问或使用模拟网关。检查用户数、历史数、邀请计数、密码验证和密钥解密。如用于生产恢复，撤销历史快照带回的会话及重置令牌，再切回流量。

升级前先备份。预构建镜像升级时修改 `.env` 中的版本，运行 `docker compose pull` 和 `docker compose up -d --wait` 后检查健康与迁移。需要从源码自行构建镜像时，按 [部署手册的源码构建步骤](DEPLOYMENT.md#从源码自行构建镜像) 构建并用自建镜像标签启动。回滚应用和回滚 schema 分开决策。旧版本不支持已更新的 schema 时，停写并用升级前快照和对应镜像恢复，同时记录切换窗口的数据差异。

### 从双容器升级到单镜像

1. 使用 `0.5.0` 或 `0.5.1` 的原配置和原项目名，在原 `api` 服务中运行 `npm run backup -- /data/pre-0.5.2.sqlite`，通过 `docker compose cp api:/data/pre-0.5.2.sqlite ./backups/` 将快照复制到宿主机。另存同一站点的供应商主密钥及原 Compose 文件。
2. 保留 `sqlite` 卷，用旧配置执行 `docker compose stop web api`。旧文件包含 `compose.release.yml` 或自定义覆盖文件时，沿用原 `-f` 参数。使用 `docker compose ls` 核对原项目名称。
3. 切换到 `0.5.2` 的配置，将 `.env` 的 `TRANSSTACK_VERSION` 更新为 `0.5.2`。用 `docker compose -p <原项目名> pull` 和 `docker compose -p <原项目名> up -d --wait` 启动。沿用原主密钥和对外 URL。核对新容器的 `/data` 挂载及管理员登录、历史和模型。
4. 如需回滚，先停 `transstack`，再以原项目名、原 Compose 文件和原镜像恢复 `api` 与 `web`。`0.5.2` 本身没有新增数据库迁移。从 `0.5.0` 跨过管理员初始化迁移时，按照升级前数据库快照和对应主密钥恢复。

### 从 `0.5.2` 升级到 `0.6.x`

1. 用原服务器 Compose 项目生成 SQLite 快照并复制到宿主机。另存当时的主密钥，记录镜像标签、Compose 项目名、数据卷和 `PUBLIC_ORIGIN`。
2. 沿用原项目名、数据卷、主密钥和站点地址，将 `.env` 的 `TRANSSTACK_VERSION` 改为目标版本。执行 `docker compose pull` 和 `docker compose up -d --wait`。启动后检查管理员、已有收藏、邀请码和供应商连接。
3. 需要回退时，先备份升级后的资料。把升级前快照恢复到一个新卷，配合原 `0.5.2` 镜像和同一把主密钥，在独立 Compose 项目中启动并验证。旧实例使用快照时点的数据。升级后新增的资料仍留在升级卷中，确认回退结果后再切换流量。

## D1

以下是平台操作示例，需针对获授权的配置和数据库。将 `wrangler.staging.jsonc` 替换为明确的环境配置。

```sh
npx wrangler d1 export DB --config wrangler.staging.jsonc --remote --output=backups/staging.sql
npx wrangler d1 time-travel info DB --config wrangler.staging.jsonc
# 新建隔离库并切换导入配置后，验证 SQL 恢复
npx wrangler d1 execute DB --config wrangler.restore.jsonc --remote --file=backups/staging.sql
```

Time Travel 的保留期限与实时方式以平台和计划为准。迁移前保存导出文件和 bookmark。Worker 代码版本回滚不会回退 D1 迁移。用于正式恢复的 time-travel 操作会修改数据库，需单独批准。导出导入时先检查目标为空，再检查数据表、外键、邀请码兑换数、哈希、加密字段版本及默认模型。[D1 导入导出](https://developers.cloudflare.com/d1/best-practices/import-export-data/) · [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)

`0.5.2` 升到 `0.6.x` 时，先在原库保留 `0008` 状态的备份及对应主密钥。用隔离库验证 `0009` 迁移，再检查现有登录、历史收藏、个人资料导出和供应商凭据。需要回退时，先把升级前备份恢复到独立 D1 库，用 `0.5.2` Worker 绑定该库验收。保留升级后的 D1 和备份，便于核对切换窗口内新增的资料。生产部署的绑定、迁移与 Secret 配置见 [部署手册](DEPLOYMENT.md#workersd1-与-static-assets)。

## 跨平台移动

`0.8.0` 新增 `0020_extension_v11.sql`：为 `vocabulary` 增加 `translation`、`tags`、`source_site`、`source_url`、`origin`、`revision`、`deleted_at` 列，创建 `vocabulary_user_sync` 索引和 `vocabulary_sync_mutations` 幂等表，不删除现有生词数据。升级前先备份 SQLite/主密钥或导出 D1 并保存 Time Travel bookmark，按 [部署手册的 0020 迁移说明](DEPLOYMENT.md#0020-扩展生词本与同步迁移) 先应用迁移再部署新版本。旧版本可读取迁移后 schema，但不会过滤 `deleted_at`，软删除词条可能在回滚旧网页后重新出现；如需完整回滚，请使用升级前快照恢复数据库并配套回滚镜像/Worker，升级后新增的同步字段、revision 和 tombstone 会随旧快照丢失。

两个运行时使用同一 SQLite 逻辑 schema。按此顺序执行跨平台迁移。

1. 约定停写窗口，备份数据库与主密钥。确认目标端运行同一 Git 提交及应用 schema，使用隔离网络。
2. 从 SQLite 快照用 `python -m sqlite3` 对源库检查完整性，使用本仓库 `npm run export:portable -- 路径.sql` 生成 SQL。生成文件包含完整业务 schema、业务数据和触发器，省略平台迁移元数据、会话与未使用的重置令牌。
3. 导入到**空的隔离 D1**，不得预先应用创建业务表的 migration。对照同版本 `migrations/` 记录已基线化的迁移，详见下方说明，然后才应用任何更新迁移。
4. 验证行数、外键、用户登录、样例历史及邀请审计。保留源端密钥与回滚备份。谨慎恢复公共模型与出站后再切换。

D1 到 SQLite 可以用 D1 导出 SQL 导入到单独的 SQLite 文件。不要使用 SQLite 不支持的 Cloudflare 管理表字段。对照 `migrations/` 建立本地 `schema_migrations(name)`，仅登记确认已经存在的 migration。迁移时两端都应作废旧会话和重置令牌。D1 的 `d1_migrations` 表由 Wrangler 管理，基线化时先在实验库使用同锁版本 Wrangler 建表并核对 schema，再以相同迁移名称填入。导入前保留原数据和核验记录。

## 浏览器旧版数据

注册或登录后，账户设置提供旧版数据预览。用户可确认迁移目标语，选择 Prompt 导入私人 Action，或导出无密钥配置。管理员也可导入禁用状态的供应商基本配置，然后在管理页重新设置密钥和模型。原文、译文和本地 API Key 留在旧存储，直到用户明确删除。旧版静态服务保留在原基线 Git 提交。

## 密钥更换

只轮换上游密钥时，在管理页更新供应商密钥，保存后的新请求立即使用新值。先使用连接测试或授权模型 smoke test 确认新值，再在上游撤销旧值。

更换平台主密钥需要维护窗口。先安全备份对应数据库及旧密钥，确认每家供应商都有可重新录入的合法上游密钥。禁用受影响的供应商，切换 Worker Secret 或 Docker Secret 并重新启动，在后台重新录入各供应商密钥，逐个测试后恢复启用。若失败，回退数据库快照及对应旧主密钥，两者需保持成对。切换期间待替换的密文会返回安全错误。当前只有一个活动主密钥版本。

启用了 Unsplash 时，在更换主密钥前先切回本地封面。完成切换后，重新录入 Access Key、测试连接并应用照片。
