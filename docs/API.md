# API、数据与安全

浏览器调用同源 `/api/`。Workers 把 API 优先交给 Hono，SPA 路径由 Static Assets 处理。Docker 使用 Nginx 代理同一套 Hono API。SQL 使用 D1 prepared statement / batch 或 Node SQLite 事务。两个运行时共享 migrations、密码格式、模型网关、SSE 和用户数据的所有权规则。

## 身份与管理员

| 路径 | 方法和用途 |
| --- | --- |
| `/api/health/live`、`/api/health/ready` | GET，进程与数据库就绪 |
| `/api/site` | GET，站点名与注册开关 |
| `/api/auth/register` | POST，`username`、`password`、`confirmPassword`、`inviteCode` |
| `/api/auth/login` | POST，用户名、密码 |
| `/api/auth/me`、`/api/auth/logout` | GET 当前身份，POST 注销 |
| `/api/auth/change-password` | POST，`currentPassword`、`password`、`confirmPassword` |
| `/api/auth/reset-password` | POST，`token`、`password`、`confirmPassword` |
| `/api/admin/users`、`/api/admin/users/:id` | GET 搜索与分页，PATCH 角色、状态及额度 |
| `/api/admin/users/:id/reset-password` | POST，签发 15 分钟一次性令牌 |
| `/api/admin/invites`、`/api/admin/invites/:id/revoke` | GET 过滤、POST 创建，POST 撤销 |
| `/api/admin/invites/:id/redemptions` | GET，兑换记录 |
| `/api/admin/providers`、`/api/admin/models`、`/api/admin/domains` | GET、POST、PATCH、DELETE，更新与删除使用 `/:id` |
| `/api/admin/providers/test` | POST，用当前表单草稿检查模型列表 API，不保存记录；返回 `ok`、`statusCode`、`code`、`modelCount`、`models`、`detail` |
| `/api/admin/providers/:id/test`、`/api/admin/providers/:id/refresh-models` | POST，检查已保存供应商的模型列表 API；`test` 返回同上并附带 `count` |
| `/api/admin/trusted-origins` | GET 返回 `{ builtins, custom }`；POST 新增自定义 HTTPS origin |
| `/api/admin/trusted-origins/:id` | PATCH 修改或启停，DELETE 删除；仅自定义项可改，内置项只读 |
| `/api/admin/settings`、`/api/admin/usage`、`/api/admin/audit` | GET 列表与统计，PATCH 站点设置 |
| `/api/admin/login-attempts` | GET，最近 30 天的成功与失败登录记录（用户名、来源 IP、时间）；仅管理员可访问 |
| `/api/extension-devices`、`/:id/extend`、`/:id/config` | GET 读取当前账号的活动扩展设备；POST `extend` 将本人同来源的活动设备顺延 30 天并记录审计；POST/DELETE `config` 授予或关闭该设备的配置同步权限；DELETE `/:id` 撤销设备。 |

服务端 Session Cookie 为 HTTP-only、SameSite=Lax，HTTPS 时启用 Secure 并使用 `__Host-` 前缀。库内只保存会话和邀请码哈希。默认最长登录时长为 168 小时，连续无操作 24 小时后自动失效，任一到期都需重新登录。失败登录在统计窗口内达到阈值后会临时封禁来源 IP 和账号；成功/失败尝试记录用户名与来源 IP，保留 30 天后清理，不保存密码。注册在单个事务写入用户和核销记录，触发器校验最后一次使用。服务端按部署 origin 校验写请求。管理员接口校验当前角色。管理员查询接口不返回用户正文。

可信域名用于 Cloudflare Workers 出站校验，新增、修改、停用或删除后下一次 API 请求立即生效，无需重新部署或重启。固定 AI/OCR 官方域名内置只读；`UPSTREAM_ORIGINS` 仍可作为部署级补充。Node 版公网 HTTPS 默认可用，私网或 HTTP 仍由 `ALLOWED_PRIVATE_UPSTREAMS` 控制。

已知错误返回 `{ "error": { "code": "...", "message": "...", "requestId": "..." } }`。HTTP 400 表示输入错误，401 表示需要会话，403 表示角色或 Origin 未获授权，404 表示资源不可用，409 表示冲突，413 表示超限，429 表示配额或频率限制，502/503 表示上游或服务异常。私有 API 使用 `Cache-Control: no-store`。

## 翻译与正文

`GET /api/models` 提供已启用的公共模型、默认模型、能力、用户剩余额度和 `quota.concurrency`，即账号与站点并发上限中的较小值。供应商密码和连接详情仅在服务端处理。管理员读接口只返回密钥是否已配置。密钥使用 AES-256-GCM，provider ID 作为认证附加数据。主密钥下载或轮换前做隔离验证。更换已有供应商基址或协议时必须重新给出密钥或明确清除。

`POST /api/translate` 使用 JSON，例如

```json
{"requestId":"123e4567-e89b-42d3-a456-426614174000","text":"Hello","sourceLanguage":"en","targetLanguage":"zh-CN","saveHistory":true}
```

也可指定 `modelId`、`actionId`、`domainId`。SSE 通过 fetch POST 读取，包含 `meta`、`delta`、`usage`，以 `done`、`error`、`cancelled` 或 `truncated` 之一结束。使用 UTC 日额度。已发往上游的请求计入次数与输入字符，即使失败或取消。服务端租约可以回收崩溃请求的并发名额。Token 未知时保持空值。

`GET/PATCH /api/me/preferences` 只操作当前账户。历史默认关闭。仅保存完成的结果，主动收藏单独保存。使用 `GET /api/history` 查询，支持 `q`、`source`、`target`、`model`、`action`、`favorite=1` 和分页。用 `GET/PATCH/DELETE /api/history/:id` 读、收藏与删除，`POST /api/history/favorite` 主动保存已完成请求，`POST /api/history/save` 保存增量翻译的完整结果但不标收藏。导出 `GET /api/history/export` 限最近 100 条匹配记录。清空用 `DELETE /api/history`，传 `{ "scope": "history", "confirm": true }` 或 `scope: "favorites"`。`retentionDays` 只清理非收藏历史；`firstTimeout` 是等待模型输出首个字符的翻译请求超时。Cron 或 Node 定时维护分批清理过期记录及租约。

`GET /api/history/filters` 返回当前账号可见记录的模型和操作选项。传入 `favorite=1` 只返回收藏选项。模型使用最新可见记录里的名称，停用或删除后仍可筛选。内置操作由界面按 ID 翻译名称，已删除的私人操作使用 ID 区分。

Worker 使用明确 HTTPS origin 列表，依赖部署者验证域名及网关。Node 在 DNS 解析后限制公网 IP 范围并固定连接地址。两端均拒绝重定向。不要让已批准网关提供开放代理。TLS 外层入口负责 HSTS。[Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/) · [D1 批处理](https://developers.cloudflare.com/d1/worker-api/d1-database/)

## 专业操作与学习

- `GET/POST /api/actions` 和 `PATCH/DELETE /api/actions/:id` 管理当前用户的 Action。内置 Action 由应用提供。自定义模板允许 `{{text}}`、`{{sourceLanguage}}`、`{{targetLanguage}}`，其中 `{{text}}` 引用独立 user 消息里的正文。用户不能通过模板配置服务端工具或供应商连接。
- 偏好中的 `templateModels` 可为每个内置模板保存可选的模型 ID；仅接受内置 Action ID 和有效模型 UUID，`null` 恢复跟随翻译页当前模型。模型停用或不可用时回退到请求模型。
- `POST /api/translate` 的 `builtin-dictionary` 仅接受最多 120 字符的单词或短语，可显式携带最多 2,000 字符的 `contextText`。词典使用管理员开放的模型，计入同一份额度。页面将输出标为 AI 生成。
- `GET/POST /api/vocabulary`、`PATCH/DELETE /api/vocabulary/:id`、`GET /api/vocabulary/random`、`POST /api/vocabulary/:id/review` 和 `GET /api/vocabulary/export` 管理私人标记、随机复习及 CSV 导出。
- `GET/POST /api/glossary`、`PATCH/DELETE /api/glossary/:id` 与 `POST /api/glossary/import`、`GET /api/glossary/export` 管理私人词汇表。CSV 表头为 `source_lang,target_lang,source_term,target_term,case_sensitive`，最后一列为 `0` 或 `1`。导入最多 100 条，整批校验。生成提示时限定当前语言对及最多 20 项，长词和区分大小写的项优先。
- Markdown 默认由用户切换查看。渲染忽略 HTML 和图片，链接只接受 HTTP/HTTPS。LaTeX 由 KaTeX 渲染，禁用受信命令并限制宏展开。CSV 导出转义公式前缀。
- `builtin-memory-story` 接受以换行分隔的最多 12 个生词，总长不超过 1,500 个字符。工作台通过现有翻译接口提交图片或文档提取后的文本，以及各个模型的对照请求。三者在界面中均传入 `saveHistory: false`。
