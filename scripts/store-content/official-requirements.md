# 三商店图片与字段要求（官方核对记录）

核对日期：2026-12-20。商店后台和官方文档会更新，提交当天再按页面提示复核。下方尺寸和字段均来自各商店官方文档或开发者后台说明。

## Google Chrome Web Store

官方来源：

- 商品详情与素材：https://developer.chrome.com/docs/webstore/cws-dashboard-listing
- 图片尺寸与图标指导：https://developer.chrome.com/docs/webstore/images
- Manifest 准备（description 132 字符）：https://developer.chrome.com/docs/webstore/prepare

当前要求（桌面扩展，Manifest V3）：

| 素材 / 字段 | 要求 | 本次交付 |
| --- | --- | --- |
| 上传包 | 包含根目录 `manifest.json` 的 ZIP | `chrome-web-store/upload/transstack-{{VERSION}}-chrome-web-store.zip` |
| 商店图标 | 128 × 128、PNG，需包含在上传 ZIP 中；方形图案约 96 × 96，左右各约 16 px 透明留白，兼容浅色和深色背景 | 包内 `icon-128.png`；另附 `chrome-web-store/assets/store-icon-128.png` |
| 截图 | 至少 1 张、最多 5 张；1280 × 800 或 640 × 400，直边、满幅，推荐 1280 × 800 | 5 张 1280 × 800 PNG，位于 `chrome-web-store/assets/screenshots/` |
| 小型宣传图（Small promo tile） | 440 × 280 PNG 或 JPEG；当前商品详情说明列为可选，建议提供以提高展示机会 | `chrome-web-store/assets/promo/promo-small-440x280.png` |
| Marquee 宣传图 | 1400 × 560 PNG 或 JPEG；可选，宣传图不按语言本地化 | `chrome-web-store/assets/promo/promo-large-1400x560.png` |
| YouTube 视频 | 可选 | 未制作 |
| Manifest 简短描述 | `description` 不超过 132 字符；上传后商品页不能单独改该字段（需重新打包上传） | `{{SUMMARY_LENGTH}}` 字符，来自当前 manifest |
| 权限与隐私 | 单一用途、最少权限、Privacy practices、权限理由与远程代码声明；当前页面显示商店图标和至少 1 张截图为必需，其余视频与宣传图为可选 | 权限理由、数据使用表与隐私政策草稿见同目录文档 |

说明：截图与宣传图会进入素材审核；当前官方素材页建议宣传图少用文字并优先传达品牌。本次交付所有图片均为 PNG。

## Microsoft Edge 加载项

官方来源：

- 发布与商品详情字段：https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/publish/publish-extension
- 开发者账号说明（字段限制）：https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/publish/create-dev-account

当前要求（Chromium Manifest V3 ZIP，与 Chrome 共用同一份包）：

| 素材 / 字段 | 要求 | 本次交付 |
| --- | --- | --- |
| 上传包 | `.zip` 扩展包 | `microsoft-edge/upload/transstack-{{VERSION}}-microsoft-edge.zip`，与 Chrome 包字节一致 |
| Extension logo | 每种语言各 1 张，1:1；推荐 300 × 300，最小 128 × 128；必需字段 | `microsoft-edge/assets/store-logo-300.png`（并附 `store-logo-128.png`） |
| Screenshots | 最多 6 张；尺寸为 1280 × 800 或 640 × 480；官方文档标为可选 | 5 张 1280 × 800 PNG，位于 `microsoft-edge/assets/screenshots/` |
| Small promotional tile | 440 × 280；可选 | `microsoft-edge/assets/promo/promo-small-440x280.png` |
| Large promotional tile | 1400 × 560 PNG；可选 | `microsoft-edge/assets/promo/promo-large-1400x560.png` |
| YouTube 视频 | 可选 | 未制作 |
| Short description | 至少一种语言的 manifest `description`；上传后由 manifest 决定 | 当前为英文 `{{SUMMARY_LENGTH}}` 字符 |
| Description | 每种语言 250–10,000 字符（下限 250，上限 10,000） | 共用中文、英文详细描述均已超过 250 字符 |
| Search terms | 可选 | 已在文案文件给出建议关键词 |

## Firefox Add-ons（AMO）

官方来源：

- 提交步骤：https://extensionworkshop.com/documentation/publish/submitting-an-add-on/
- 打包说明：https://extensionworkshop.com/documentation/publish/package-your-extension/
- 吸引人的商品页：https://extensionworkshop.com/documentation/develop/create-an-appealing-listing/
- 签名与分发：https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/
- Manifest 图标：https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/icons
- Add-on Policies：https://extensionworkshop.com/documentation/publish/add-on-policies/

当前要求（桌面 Firefox，Manifest V3）：

| 素材 / 字段 | 要求 | 本次交付 |
| --- | --- | --- |
| 上传包 | `.zip`、`.xpi` 或 `.crx`，内容文件位于 ZIP 根目录，最大 200 MB | `firefox-amo/upload/transstack-{{VERSION}}-firefox-amo.zip`（未签名，供 AMO 审核与签名） |
| 扩展图标 | manifest 可声明多种尺寸；官方建议至少 32 × 32、64 × 64（2×），同源 SVG 或 PNG。AMO 商品页图标由扩展图标提供 | 包内 16/32/48/64/128 全套；另附 `firefox-amo/assets/addon-icon-128.png` |
| 截图 | 官方商品页指南建议 1280 × 800（最大展示尺寸；其他尺寸推荐 1.6:1 比例） | 5 张 1280 × 800 PNG，位于 `firefox-amo/assets/screenshots/` |
| 宣传小图 / 横图 | 官方商品页指南与提交步骤未把独立宣传图列为 AMO 商品标题、图标、摘要、描述、截图之外的必需字段 | 不单独生成 AMO 宣传图；复用共享截图与品牌图标 |
| Summary | 最多 250 字符 | 已提供中英文两版，均低于 250 字符 |
| Description | 长描述；支持基础 Markdown | 使用共用详细描述 |
| Gecko ID | `browser_specific_settings.gecko.id` | `web-translation@transstack.local` |
| 最低版本 | `strict_min_version` | `140.0` |
| 数据收集权限 | `browser_specific_settings.gecko.data_collection_permissions.required` | `websiteContent`、`authenticationInfo` |
| 签名 | Firefox 正式版/Beta 永久安装前必须经 AMO 签名；自助分发也需签名 | 当前 ZIP 未签名，仅可用于临时加载测试；上传 AMO 后由 Mozilla 审核签名 |
| 隐私政策 | 传输用户数据时必须有隐私政策；在提交页填写 URL | 草稿见 `copy/privacy-policy.en.md` / `copy/privacy-policy.zh-CN.md` |
| 审核备注 | 需要测试账号/步骤时提供 | 草稿见 `copy/reviewer-notes.md`，提交前补全隔离测试实例 |

## 本次图片文件规格

- 所有截图均为 1280 × 800、PNG、RGB 不透明背景，内容来自扩展 `{{VERSION}}` 的真实页面与内容脚本界面，以离线合成数据渲染；没有真实账号、密钥、生产域名或测试仪表。
- 图标由仓库 `public/favicon.svg` 生成：16、32、48、64、128、300 × 300。Chrome 128 图标使用 96 px 图案 + 16 px 透明边距；Edge 商店 logo 为 300 × 300。
- Chrome 小型宣传图 440 × 280，Chrome Marquee / Edge Large 共用 1400 × 560；均为 PNG，不透明背景。
