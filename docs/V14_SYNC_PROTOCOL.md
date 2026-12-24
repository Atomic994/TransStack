# V14 同步协议第 1 版

网站使用原登录会话确认配对，设备请求沿用 /api/extension/v1 下的身份校验。服务端从设备推导 owner 和 origin，客户端不能指定用户。网站登录态 POST 或 DELETE /api/extension-devices/{id}/config 仅授予或撤销该设备的配置权限。撤销整台设备沿用原设备接口。旧设备未自动授权。

| 接口 | 语义 |
| --- | --- |
| GET /api/extension/v1/sync/capabilities | 确认是否允许配置同步。无接口时保持本机使用 |
| GET 或 POST /api/extension/v1/sync/config | 获取配置或分类型增量交换。首次预览用空 changes |
| POST /api/extension/v1/vocabulary/sync | 继续使用词库原协议、独立游标及队列。设备授权与客户端启用开关分开 |

以下为单次只读请求体。

~~~json
{"schemaVersion":1,"cursor":0,"categories":["action"],"changes":[]}
~~~

每个变更包含 kind、id、mutationId、baseRevision、deleted。非删除时带 payload。新建基线为 0，重试复用同一 mutationId。服务端按用户比较版本、保存回执。批次逐条处理，超时后重放未确认项。请求上限 100000 字节、20 条变更。扩展每批最多 15 条。响应含 requestId、records、acknowledgements、conflicts、nextCursor、hasMore 和 serverRevision，按递增 revision 每页至多 50 条。按分类保存 nextCursor，不能用全局最高版本跳过未读分页。删除以墓碑通知。网站直接编辑也会更新索引。last_sync 包括预览请求。

| kind | 允许的业务字段 |
| --- | --- |
| action | name、instruction、format、order、pinned |
| term | sourceLanguage、targetLanguage、sourceTerm、targetTerm、caseSensitive |
| language | sourceLanguage、targetLanguage |
| binding | modelId、promptId。仅本机服务引用，不含设备号 |
| provider | name、protocol、baseUrl、modelId。用户逐项确认，限制为公开格式的 HTTPS 域名和版本路径 |

公开格式检查不验证 DNS。接收描述不会自动访问地址、授权域名或绑定模型。私有部署地址不要填入描述。设备令牌、密码、密钥、自定义请求头、站点管理员配置均不在同步模型内。严格字段校验和常见凭证模式过滤不能识别所有自由文本中的秘密。生词可含用户保存的上下文和来源。

首次选择合并、拉取或上传并确认预览。方向仅针对首次初始化，启用后双向交换。离线保留本地修改，定时重试退避至最多一小时。冲突保留待提交版本，由用户选择远端或本地，支持的记录可复制。暂停不删除队列。清除本机镜像会丢弃该镜像的未提交编辑，先导出。退出后同一网站其他用户不能接续旧队列。账号隔离依赖浏览器配置文件及应用访问控制，本机存储未提供独立的加密保险库。
