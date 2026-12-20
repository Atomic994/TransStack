# 自定义网站规则

自定义网站规则让用户在不等待开发者适配的情况下，为某个网站或路径指定正文区域。规则只保存匹配信息，不保存页面内容，并且只在用户主动点击翻译时运行。

## 创建规则

1. 打开目标网页，点击扩展工具栏弹窗中的「在当前页新建规则…」。
2. 扩展打开设置页的规则向导，并记录目标页的域名和路径前缀。
3. 点击「在目标页选择正文区域」，在目标页使用高亮选择器点选正文、标题、评论或附加区域；也可以直接在编辑器中填写 CSS selector。
4. 点击「预览匹配」，查看匹配区域数、文本块数、字符数和摘要。预览不会发送翻译请求。
5. 设置名称、域名、路径前缀、作用范围、源/目标语言、双语或译文、启用和动态内容开关，然后保存。
6. 回到弹窗，在匹配规则列表中点击「翻译」并确认预览计数。

规则编辑器位于 `extension/v10-options.js`，目标页高亮选择器位于 `extension/rule-picker.js`，页面执行器位于 `extension/rules-content.js`。

## 规则格式与限制

规则文件使用 `transstack.site-rules.v1`，每条规则包含：

```json
{
  "id": "docs-example",
  "name": "文档正文",
  "host": "example.com",
  "pathPrefix": "/docs",
  "selector": "main article .content",
  "sourceLanguage": "auto",
  "targetLanguage": "zh-CN",
  "displayMode": "bilingual",
  "scope": "region",
  "includeDynamic": true,
  "enabled": true
}
```

- `scope` 为 `paragraph`（当前段落）或 `region`（当前区域全文）。
- `displayMode` 为 `bilingual` 或 `translation`。
- 域名按主机名匹配，允许子域名；路径按路径前缀匹配，`/docs` 不会匹配 `/documentation`。
- 最多保存 50 条规则；单次执行最多 20 个匹配根节点和 120 个文本块；selector 最长 320 字符；JSON 导入最大 100 KB。
- 导入会先完整解析和校验，再替换规则列表；重复 ID、无效语言、过宽 selector、敏感 selector 或超限文件会被拒绝。
- 规则列表支持编辑、启用/停用、删除、恢复默认（清空规则）、导出 JSON 和导入 JSON。规则数据保存在扩展来源的 IndexedDB，不随翻译请求上传页面内容。

## 安全与失败处理

- 登录、支付、密码、账号设置、验证码等敏感路径默认不运行规则。
- `form`、`input`、`textarea`、`select`、`button`、`pre`、`code`、`[contenteditable]`、`[hidden]`、`[inert]`、`aria-hidden`、支付/银行卡字段和广告区域默认排除。
- selector 命中 `body`、`html`、`*` 或单个过宽标签时拒绝保存。
- 执行时如果 selector 失效、匹配根节点或文本块超过上限，或命中敏感区域，任务会暂停、停止发送，并提示用户重新选择区域。
- 动态内容只在规则开启「包含滚动加载的新内容」时处理；每次执行仍受字符、节点和批次上限约束。
- 规则编辑、停用、删除或语言变化时，正在运行的对应任务会更新或暂停；已完成的旧缓存按规则 ID、URL、语言、selector 和术语版本隔离。

## 代码与测试

- 规则规范化、路径/域名匹配、敏感 selector 校验和 JSON 导入导出：`extension/v10.js`、`tests/v10-core.test.ts`。
- 规则向导和设置界面：`extension/v10-options.js`、`extension/rule-picker.js`。
- 页面执行、预览、停止/继续、重选和恢复：`extension/rules-content.js`、`extension/background.js`。
- 三浏览器 fixture：`tests/extension/v10-rules.html`、`tests/browser/extension_v10_acceptance.py`。

当前验收覆盖 selector 预览、代码/表单排除、动态内容、匹配过多时暂停且不发送、编辑后重译、语言变化清缓存、SPA 导航恢复、JSON 导入导出和规则向导；真实网站的复杂 DOM 和跨设备规则同步尚未验收。跨设备同步不在本轮实现范围，当前通过 JSON 导入导出迁移规则。
