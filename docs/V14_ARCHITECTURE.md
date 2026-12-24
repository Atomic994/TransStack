# ADR 14 · 任务、身份与数据

基线为扩展 78638ff 与网站 84aec50。旧入口包括 runtime-provider 的 getMode、background 的 activeProvider / quickIdentity / runtimeSnapshot / 配对写入、tts-runtime 的 preferred 校验、vocabulary-sync.activeContext、welcome / options / v11-options / popup。保留显示方式、站点策略及旧记录的内部枚举。

按功能选择自建渠道或设备绑定的网站目录。登录只建立设备身份，登录和退出均不改翻译偏好。浏览器语音独立运行。游客库使用永久 profile，账号库以 origin 和用户 ID 分区，离线核对设备。新设备默认关闭同步，配置权限还要由网站单独授予。密码仅在站点登录页输入。模板随包固定，网页内容只能进入用户消息。

## 决策与取舍

| 路径 | 选择依据 | 故障边界 |
| --- | --- | --- |
| 翻译 | 本次明确选择、功能绑定、默认绑定、本机选择 | 没有可用模型时配置渠道。不会因登录自动切到网站 |
| 语音 | 系统语音或 V13 独立 AI 语音配置 | 浏览器语音无需账号。网站语音依赖设备授权 |
| 账号 | 既有网站会话确认短码，扩展持有设备凭证 | 退出取消账号任务，清理相关音频，保留隔离的待同步记录 |
| 数据 | 生词与个人设置分开启用 | 配置还需网站逐设备授权，撤权后禁止继续读写 |

V10 页面任务保留批次、取消和恢复原文。V11 的只读站点配置及词库接口继续服务旧客户端。V12 站点范围和阅读规则留在设备。V13 语音按来源缓存。新配置服务复用网站动作、术语和语言记录，避免同一个用户拥有两套互不相通的动作。网站没有扩展专属功能绑定的完整编辑页面。

内置七项操作以网站 shared/learning.ts 为准。将两仓放在同一目录，在扩展仓运行 node --experimental-transform-types scripts/pin-prompts.mjs，核对 builtin.js 内容与 SHA256 差异后随包构建。运行时无需下载模板。网页、字幕、输入语气由扩展 templates.js 补充。输入作为用户数据发送，批次仍要通过原分段校验。任意自定义指令只在自建服务执行。保留 MIT，参考截图仅用于对比布局。

## 代码审查入口

网站从 server/src/extension.ts 追踪设备授权、旧协议和词库，再看 personal-sync.ts 与迁移 0022。扩展从 background.js 的 route、runtime-provider.js、personal.js、state.js、wire.js 和 personal-ui.js 查看各边界。V11–V13 文档中的两种运行模式仅描述历史版。参阅 [同步协议](V14_SYNC_PROTOCOL.md)、[迁移与回滚](V14_MIGRATION.md)、[验收](V14_ACCEPTANCE.md)。
