import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { BlobReader, TextWriter, Uint8ArrayWriter, ZipReader } from "@zip.js/zip.js";
import { generateStoreAssets } from "./store-assets.ts";

const root = resolve(fileURLToPath(new URL("../", import.meta.url)));
const releaseRoot = resolve(root, "dist", "store-release");
const contentRoot = resolve(root, "scripts", "store-content");
const packageJson = JSON.parse(await readFile(resolve(root, "package.json"), "utf8")) as { version: string };
const extensionJson = JSON.parse(await readFile(resolve(root, "extension", "version.json"), "utf8")) as { version: string };
const version = extensionJson.version;
if (packageJson.version !== version) {
  throw new Error(`Version mismatch: package.json=${packageJson.version}, extension/version.json=${version}`);
}
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Version must be a semantic version");

const outputRoot = resolve(releaseRoot, version);
if (!outputRoot.startsWith(releaseRoot + sep)) throw new Error("Refusing to clean a directory outside dist/store-release");
await rm(outputRoot, { recursive: true, force: true });
await mkdir(outputRoot, { recursive: true });

execFileSync(process.execPath, [
  "--experimental-transform-types",
  resolve(root, "scripts", "build-extension.ts"),
], { cwd: root, stdio: "inherit" });

type StoreKey = "chrome-web-store" | "microsoft-edge" | "firefox-amo";
type StoreDefinition = {
  key: StoreKey;
  label: string;
  browser: "chromium" | "firefox";
  zip: string;
  minimum: string;
  manifestNotes: string;
};
const stores: StoreDefinition[] = [
  {
    key: "chrome-web-store",
    label: "Google Chrome Web Store",
    browser: "chromium",
    zip: `transstack-${version}-chrome-web-store.zip`,
    minimum: "Chrome 116+",
    manifestNotes: "Manifest V3；`minimum_chrome_version: 116`；`background.service_worker`。",
  },
  {
    key: "microsoft-edge",
    label: "Microsoft Edge 加载项",
    browser: "chromium",
    zip: `transstack-${version}-microsoft-edge.zip`,
    minimum: "Microsoft Edge 116+",
    manifestNotes: "与 Chrome 包字节一致的 Manifest V3 包；最低 Chromium 内核版本 116。",
  },
  {
    key: "firefox-amo",
    label: "Firefox Add-ons（AMO）",
    browser: "firefox",
    zip: `transstack-${version}-firefox-amo.zip`,
    minimum: "Firefox 140.0+",
    manifestNotes: "Gecko ID `web-translation@transstack.local`；`strict_min_version: 140.0`；未签名，提交 AMO 后由 Mozilla 签名。",
  },
];

const candidatesRoot = resolve(root, "dist-extensions", "candidates");
const zipHashes = new Map<StoreKey, string>();
const zipSizes = new Map<StoreKey, number>();
const manifests = new Map<StoreKey, Record<string, unknown>>();
const zipEntryLists = new Map<StoreKey, string[]>();
const validationChecks: Record<string, boolean> = {};

function sha256(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function pngSize(bytes: Uint8Array): { width: number; height: number; colorType: number } {
  if (bytes.length < 33 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    throw new Error("Invalid PNG signature");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: view.getUint32(16),
    height: view.getUint32(20),
    colorType: bytes[25],
  };
}

async function readManifestFromZip(file: string): Promise<{
  manifest: Record<string, unknown>;
  entries: string[];
  icons: Map<string, Uint8Array>;
}> {
  const bytes = await readFile(file);
  const zip = new ZipReader(new BlobReader(new Blob([bytes])), { useWebWorkers: false });
  try {
    const entries = await zip.getEntries();
    const names = entries.filter(entry => !entry.directory).map(entry => entry.filename);
    if (!names.includes("manifest.json")) throw new Error(`manifest.json is not at ZIP root: ${basename(file)}`);
    if (names.some(name => name.startsWith("/") || name.split("/").includes(".."))) {
      throw new Error(`Unsafe ZIP entry path: ${basename(file)}`);
    }
    const manifestEntry = entries.find(entry => entry.filename === "manifest.json" && !entry.directory);
    if (!manifestEntry || manifestEntry.directory) throw new Error("Manifest entry is missing");
    const manifest = JSON.parse(await manifestEntry.getData(new TextWriter())) as Record<string, unknown>;
    const iconNames = new Set(Object.values(manifest.icons as Record<string, string>));
    for (const file of Object.values((manifest.action as { default_icon?: Record<string, string> }).default_icon ?? {})) {
      iconNames.add(file);
    }
    const icons = new Map<string, Uint8Array>();
    for (const icon of iconNames) {
      const entry = entries.find(item => item.filename === icon && !item.directory);
      if (!entry || entry.directory) throw new Error(`Declared icon is missing from ZIP: ${icon}`);
      icons.set(icon, await entry.getData(new Uint8ArrayWriter()));
    }
    return { manifest, entries: names.sort(), icons };
  } finally {
    await zip.close();
  }
}

for (const store of stores) {
  const candidate = store.browser === "chromium"
    ? store.key
    : "firefox-amo";
  const sourceZip = resolve(candidatesRoot, candidate, store.zip);
  const bytes = await readFile(sourceZip);
  zipHashes.set(store.key, sha256(bytes));
  zipSizes.set(store.key, bytes.byteLength);
  const parsed = await readManifestFromZip(sourceZip);
  manifests.set(store.key, parsed.manifest);
  zipEntryLists.set(store.key, parsed.entries);

  const manifest = parsed.manifest;
  const permissions = manifest.permissions as string[];
  const hostPermissions = manifest.host_permissions as string[];
  const optionalHostPermissions = manifest.optional_host_permissions as string[];
  const key = store.key;
  validationChecks[`${key}:version`] = manifest.version === version;
  validationChecks[`${key}:manifest-at-zip-root`] = parsed.entries.includes("manifest.json");
  validationChecks[`${key}:minimal-permissions`] = JSON.stringify(permissions) ===
    JSON.stringify(["activeTab", "scripting", "contextMenus"]);
  validationChecks[`${key}:no-always-on-hosts`] = hostPermissions.length === 0;
  validationChecks[`${key}:https-only-optional-host`] = JSON.stringify(optionalHostPermissions) ===
    JSON.stringify(["https://*/*"]);
  validationChecks[`${key}:description-under-132`] =
    typeof manifest.description === "string" && manifest.description.length <= 132;
  validationChecks[`${key}:no-declarative-content-scripts`] = manifest.content_scripts === undefined;
  validationChecks[`${key}:no-remote-code`] = JSON.stringify(manifest.content_security_policy)
    .includes("script-src 'self'");
  validationChecks[`${key}:declared-icons-present`] = [...parsed.icons.keys()].length === 5;
  if (store.browser === "firefox") {
    const gecko = (manifest.browser_specific_settings as { gecko: Record<string, unknown> }).gecko;
    validationChecks[`${key}:gecko-id`] = gecko.id === "web-translation@transstack.local";
    validationChecks[`${key}:firefox-minimum`] = gecko.strict_min_version === "140.0";
    validationChecks[`${key}:firefox-data-consent`] = JSON.stringify(gecko.data_collection_permissions) ===
      JSON.stringify({ required: ["websiteContent", "authenticationInfo"] });
  } else {
    validationChecks[`${key}:chromium-minimum`] = manifest.minimum_chrome_version === "116";
  }
  for (const [icon, iconBytes] of parsed.icons) {
    const declaredSize = Number(Object.entries(manifest.icons as Record<string, string>)
      .find(([, file]) => file === icon)?.[0]);
    const size = pngSize(iconBytes);
    validationChecks[`${key}:icon-${declaredSize}-dimensions`] =
      size.width === declaredSize && size.height === declaredSize;
  }
}

validationChecks["chrome-edge:identical-package"] = zipHashes.get("chrome-web-store") === zipHashes.get("microsoft-edge");
if (Object.values(validationChecks).some(value => !value)) {
  const failed = Object.entries(validationChecks).filter(([, value]) => !value).map(([key]) => key);
  throw new Error(`Store package validation failed: ${failed.join(", ")}`);
}

const chromeManifest = manifests.get("chrome-web-store")!;
const manifestDescription = chromeManifest.description as string;
const manifestDescriptionLength = manifestDescription.length;
const releaseDate = process.env.STORE_RELEASE_DATE ?? new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());
const legalController = process.env.STORE_LEGAL_CONTROLLER ?? "";
const contactEmail = process.env.STORE_CONTACT_EMAIL ?? "";
const privacyUrl = process.env.STORE_PRIVACY_URL ?? "";

function replaceCommon(text: string): string {
  return text
    .replaceAll("{{VERSION}}", version)
    .replaceAll("{{SUMMARY_EN}}", manifestDescription)
    .replaceAll("{{SUMMARY_LENGTH}}", String(manifestDescriptionLength));
}

function fillPolicy(text: string, locale: "en" | "zh"): string {
  const defaults = locale === "zh"
    ? {
        legal: "[待所有者填写：个人或公司法定名称]",
        email: "[待所有者填写：支持邮箱]",
        url: "[待所有者填写：已公开部署的 HTTPS 隐私政策地址]",
      }
    : {
        legal: "[OWNER TO COMPLETE: legal person or company name]",
        email: "[OWNER TO COMPLETE: support email]",
        url: "[OWNER TO COMPLETE: publicly hosted HTTPS privacy-policy URL]",
      };
  return replaceCommon(text)
    .replaceAll("[EFFECTIVE DATE]", releaseDate)
    .replaceAll("[LEGAL CONTROLLER NAME]", legalController || defaults.legal)
    .replaceAll("[CONTACT EMAIL]", contactEmail || defaults.email)
    .replaceAll("[PUBLIC HTTPS URL]", privacyUrl || defaults.url);
}

const copyDir = join(outputRoot, "copy");
await mkdir(copyDir, { recursive: true });
const contentFiles = ["listing-copy.md", "official-requirements.md", "reviewer-notes.md"] as const;
let listingCopy = "";
for (const file of contentFiles) {
  const source = await readFile(join(contentRoot, file), "utf8");
  const rendered = replaceCommon(source);
  if (file === "listing-copy.md") listingCopy = rendered;
  await writeFile(join(copyDir, file), rendered);
}
const chineseDescription = listingCopy.split("### 中文（Chrome / Edge / Firefox 通用）")[1]
  ?.split("### English (shared by Chrome / Edge / Firefox)")[0]?.trim() ?? "";
const englishDescription = listingCopy.split("### English (shared by Chrome / Edge / Firefox)")[1]
  ?.split("## 各商店附加字段")[0]?.trim() ?? "";
const chineseSummary = listingCopy.match(/Summary（中文，≤ 250 字符）\*\*：`([^`]+)`/)?.[1] ?? "";
const englishSummary = listingCopy.match(/Summary（English, ≤ 250 characters）\*\*：`([^`]+)`/)?.[1] ?? "";
validationChecks["copy:edge-description-length-range"] =
  chineseDescription.length >= 250 && chineseDescription.length <= 10_000 &&
  englishDescription.length >= 250 && englishDescription.length <= 10_000;
validationChecks["copy:amo-summary-under-250"] =
  chineseSummary.length > 0 && chineseSummary.length <= 250 &&
  englishSummary.length > 0 && englishSummary.length <= 250;
if (!validationChecks["copy:edge-description-length-range"] || !validationChecks["copy:amo-summary-under-250"]) {
  throw new Error("Store copy violates Edge description or AMO summary length limits");
}
await writeFile(
  join(copyDir, "privacy-policy.en.md"),
  fillPolicy(await readFile(join(contentRoot, "privacy-policy.en.md"), "utf8"), "en"),
);
await writeFile(
  join(copyDir, "privacy-policy.zh-CN.md"),
  fillPolicy(await readFile(join(contentRoot, "privacy-policy.zh-CN.md"), "utf8"), "zh"),
);
await cp(resolve(root, "LICENSE"), join(copyDir, "LICENSE"));

const sharedAssets = join(outputRoot, "shared-assets");
const generatedAssets = await generateStoreAssets({
  extensionDir: resolve(candidatesRoot, "chrome-web-store", "extension"),
  outputDir: sharedAssets,
  version,
});
if (generatedAssets.screenshots.length !== 5 || generatedAssets.promo.length !== 2) {
  throw new Error("Store asset generator returned an unexpected file set");
}

const iconSizes = [16, 32, 48, 64, 128, 300] as const;
const iconsDir = join(sharedAssets, "icons");
await mkdir(iconsDir, { recursive: true });
for (const size of iconSizes) {
  const bytes = await readFile(resolve(root, "extension", "icons", `icon-${size}.png`));
  const info = pngSize(bytes);
  validationChecks[`icon-${size}:dimensions`] = info.width === size && info.height === size;
  if (info.width !== size || info.height !== size) throw new Error(`Icon icon-${size}.png has the wrong dimensions`);
  await writeFile(join(iconsDir, `icon-${size}.png`), bytes);
}
await cp(resolve(root, "extension", "icons", "icon.svg"), join(iconsDir, "icon.svg"));

const expectedScreenshots = [
  "01-input-translation.png",
  "02-selection-lookup.png",
  "03-bilingual-article.png",
  "04-current-page-pdf-entry.png",
  "05-first-run-guide.png",
];
for (const file of expectedScreenshots) {
  const bytes = await readFile(join(sharedAssets, "screenshots", file));
  const info = pngSize(bytes);
  validationChecks[`screenshot:${file}`] = info.width === 1280 && info.height === 800;
  if (info.width !== 1280 || info.height !== 800) throw new Error(`Screenshot ${file} must be 1280x800`);
}
const promoSpecs = [
  { file: "promo-small-440x280.png", width: 440, height: 280 },
  { file: "promo-large-1400x560.png", width: 1400, height: 560 },
];
for (const spec of promoSpecs) {
  const bytes = await readFile(join(sharedAssets, "promo", spec.file));
  const info = pngSize(bytes);
  validationChecks[`promo:${spec.file}`] = info.width === spec.width && info.height === spec.height;
  if (info.width !== spec.width || info.height !== spec.height) {
    throw new Error(`${spec.file} must be ${spec.width}x${spec.height}`);
  }
}
if (Object.values(validationChecks).some(value => !value)) {
  throw new Error(`Store asset validation failed: ${Object.entries(validationChecks)
    .filter(([, value]) => !value).map(([key]) => key).join(", ")}`);
}

const filesToHash: Array<{ path: string; bytes: Uint8Array; role: string }> = [];
async function track(file: string, role: string, target: string): Promise<void> {
  const bytes = await readFile(file);
  filesToHash.push({ path: relative(outputRoot, target).replaceAll("\\", "/"), bytes, role });
}

for (const store of stores) {
  const storeRoot = join(outputRoot, store.key);
  const uploadDir = join(storeRoot, "upload");
  const assetDir = join(storeRoot, "assets");
  const screenshotDir = join(assetDir, "screenshots");
  const promoDir = join(assetDir, "promo");
  await mkdir(uploadDir, { recursive: true });
  await mkdir(screenshotDir, { recursive: true });
  await mkdir(promoDir, { recursive: true });

  const sourceZip = resolve(candidatesRoot, store.key, store.zip);
  const targetZip = join(uploadDir, store.zip);
  await cp(sourceZip, targetZip);
  await track(targetZip, `${store.label} 上传包`, targetZip);

  for (const file of expectedScreenshots) {
    const target = join(screenshotDir, file);
    await cp(join(sharedAssets, "screenshots", file), target);
    await track(target, `${store.label} 截图`, target);
  }

  if (store.browser === "chromium") {
    const logoFile = store.key === "microsoft-edge" ? "store-logo-300.png" : "store-icon-128.png";
    const logoSource = join(iconsDir, store.key === "microsoft-edge" ? "icon-300.png" : "icon-128.png");
    const logoTarget = join(assetDir, logoFile);
    await cp(logoSource, logoTarget);
    await track(logoTarget, `${store.label} 商店图标 / Logo`, logoTarget);
    for (const promo of promoSpecs) {
      const target = join(promoDir, promo.file);
      await cp(join(sharedAssets, "promo", promo.file), target);
      await track(target, `${store.label} 宣传图`, target);
    }
    if (store.key === "microsoft-edge") {
      const altTarget = join(assetDir, "store-logo-128.png");
      await cp(join(iconsDir, "icon-128.png"), altTarget);
      await track(altTarget, `${store.label} 备用 128px Logo`, altTarget);
    }
  } else {
    const logoTarget = join(assetDir, "addon-icon-128.png");
    await cp(join(iconsDir, "icon-128.png"), logoTarget);
    await track(logoTarget, `${store.label} 备用 128px 图标`, logoTarget);
  }
}

const zipHash = (key: StoreKey) => zipHashes.get(key)!;
function submissionChecklist(store: StoreDefinition): string {
  const archive = `upload/${store.zip}`;
  const hash = zipHash(store.key);
  const permissionRows = [
    "`activeTab`：仅在你点击工具栏、使用扩展命令或右键菜单后临时访问当前标签页。",
    "`scripting`：仅在你主动请求翻译、查词或开启正文时，把包内脚本注入当前页。",
    "`contextMenus`：提供右键翻译选区、查词和翻译焦点段落命令。",
    "`host_permissions: []`：安装时不申请任何常驻站点访问权限。",
    "`optional_host_permissions: [\"https://*/*\"]`：只用于允许任意自建 HTTPS 实例；运行时只向用户填写并授权的单个实例 origin 请求权限。",
  ];
  const dataRows = [
    "网站内容：是。仅发送你主动翻译、查词或保存生词本时确认的文字；正文仅处理你显式开启后可译的视口附近段落。",
    "身份验证信息：是。设备配对令牌保存在扩展来源 IndexedDB，仅由后台作为请求授权使用。",
    "浏览记录 / 用户活动：否。扩展不建立浏览历史，也不在请求体中发送页面 URL、路径或标题。",
    "出售数据、广告、画像、信用/贷款/保险：否。",
    "远程代码：否。全部脚本打包在 ZIP 中，CSP 为 `script-src 'self'; object-src 'none'`。",
  ];
  const common = `## 上传包

| 项目 | 内容 |
| --- | --- |
| 上传文件 | \`${archive}\` |
| 文件用途 | 在 ${store.label} 的“上传扩展 / Upload package”区域提交 |
| 版本 | \`${version}\` |
| SHA-256 | \`${hash}\` |
| 最低浏览器 | ${store.minimum} |
| Manifest | ${store.manifestNotes} |

## 权限与隐私披露

可直接粘贴的权限理由和完整数据使用表见 \`../copy/listing-copy.md\`。

${permissionRows.map(row => `- ${row}`).join("\n")}

${dataRows.map(row => `- ${row}`).join("\n")}

隐私政策草稿：\`../copy/privacy-policy.en.md\`、\`../copy/privacy-policy.zh-CN.md\`。上架前必须补全法定主体、支持邮箱和实际托管的 HTTPS URL，然后在商城后台填写该 URL。当前默认填写状态：${privacyUrl ? `\`${privacyUrl}\`` : "**待所有者补全并部署**"}。
`;

  if (store.key === "chrome-web-store") {
    return `# Google Chrome Web Store 提交清单 · TransStack ${version}

${common}
## 后台逐项填写

| 文件 / 内容 | 上传位置 | 说明 |
| --- | --- | --- |
| \`${archive}\` | Developer Dashboard → New item → Upload | 根目录直接包含 \`manifest.json\`；Chrome/Edge 包字节一致 |
| \`assets/store-icon-128.png\` | Store icon（若后台上传项要求） | 128×128 PNG；包内也包含同一商店图标 |
| \`assets/screenshots/01-input-translation.png\` 至 \`05-first-run-guide.png\` | Screenshots | 5 张 1280×800 PNG，按 01→05 排序 |
| \`assets/promo/promo-small-440x280.png\` | Small promo tile | 440×280 PNG，可选但建议上传 |
| \`assets/promo/promo-large-1400x560.png\` | Marquee promo tile | 1400×560 PNG，可选 |
| \`../copy/listing-copy.md\` | 商品详情文案区 | 复制中文或英文详细描述、单一用途说明与权限理由 |
| Manifest 简短描述 | 包内固定字段，后台不可单独改 | \`${manifestDescription}\`（${manifestDescriptionLength}/132 字符） |
| \`../copy/privacy-policy.en.md\`（或中文版） | Privacy policy URL | 先发布到公开 HTTPS 页面，再把 URL 填入后台 |

Chrome 官方素材要求仅把商店图标和至少 1 张截图列为必需；本目录已同时准备 5 张截图、Small promo 和 Marquee。不要使用真实账号、密钥或生产域名作为截图素材。
`;
  }
  if (store.key === "microsoft-edge") {
    return `# Microsoft Edge 加载项提交清单 · TransStack ${version}

${common}
## 后台逐项填写

| 文件 / 内容 | 上传位置 | 说明 |
| --- | --- | --- |
| \`${archive}\` | Partner Center → Extensions → New extension → Upload package | 与 Chrome Web Store 包字节一致 |
| \`assets/store-logo-300.png\` | Extension logo | 推荐 300×300 PNG，必需；备用 \`assets/store-logo-128.png\` |
| \`assets/screenshots/01-input-translation.png\` 至 \`05-first-run-guide.png\` | Screenshots | 最多 6 张；本包提供 5 张 1280×800 PNG |
| \`assets/promo/promo-small-440x280.png\` | Small promotional tile | 440×280 PNG，可选 |
| \`assets/promo/promo-large-1400x560.png\` | Large promotional tile | 1400×560 PNG，可选 |
| \`../copy/listing-copy.md\` | Description / 搜索词 / 权限说明 | 中英文详细描述均满足 Edge 250–10,000 字符限制；可复制建议搜索词 |
| Manifest 简短描述 | 由包内 manifest 提供 | \`${manifestDescription}\`（${manifestDescriptionLength} 字符） |
| \`../copy/privacy-policy.en.md\`（或中文版） | Privacy policy URL | 发布为公开 HTTPS 页面后填写 |

Edge 的截图只接受 640×480 或 1280×800；这里统一提供 1280×800。Logo 每个语言一份，可复制到其他语言。
`;
  }
  return `# Firefox Add-ons（AMO）提交清单 · TransStack ${version}

${common}
## 后台逐项填写

| 文件 / 内容 | 上传位置 | 说明 |
| --- | --- | --- |
| \`${archive}\` | AMO Developer Hub → Submit a new add-on → Upload | ZIP 根目录直接包含 \`manifest.json\`；未签名 |
| \`assets/addon-icon-128.png\` | 图标参考 | AMO 商品图标来自包内 manifest；包内已包含 16/32/48/64/128 图标 |
| \`assets/screenshots/01-input-translation.png\` 至 \`05-first-run-guide.png\` | Screenshots | 推荐 1280×800；上传 5 张，可逐张填写说明 |
| \`../copy/listing-copy.md\` | Name / Summary / Description | Summary 中英文均 ≤ 250 字符；Description 复制共用详细描述 |
| 类别 | Categories | 建议主类 Language Support，次类 Productivity |
| License | License | MIT（见 \`../copy/LICENSE\`） |
| 外部软件依赖 | “需要额外软件或服务” | 如实勾选：需要自行部署 TransStack Server，Local 版不能配对 |
| 数据声明 | Data collection | 必需项：\`websiteContent\`、\`authenticationInfo\`；与 manifest 一致 |
| \`../copy/reviewer-notes.md\` | Notes for reviewers | 提交前补全隔离 HTTPS 测试实例、测试账号与合成文章页 |
| \`../copy/privacy-policy.en.md\`（或中文版） | Privacy policy URL | 发布为公开 HTTPS 页面后填写 |

**签名提示：** 上传 ZIP 未签名，只能用于临时加载或提交 AMO 审核；Firefox 正式版 / Beta 永久安装必须由 Mozilla 在 AMO 流程中签名。请勿把未签名 ZIP 作为正式分发安装包。
`;
}

for (const store of stores) {
  const target = join(outputRoot, store.key, "SUBMISSION_CHECKLIST.md");
  await writeFile(target, submissionChecklist(store));
  await track(target, `${store.label} 提交清单`, target);
}

for (const file of await readdir(copyDir)) {
  const target = join(copyDir, file);
  const role = target.endsWith("privacy-policy.en.md")
    ? "英文隐私政策草稿"
    : target.endsWith("privacy-policy.zh-CN.md")
      ? "中文隐私政策草稿"
      : target.endsWith("listing-copy.md")
        ? "三店共用商城文案"
        : target.endsWith("official-requirements.md")
          ? "官方素材与字段要求核对"
          : target.endsWith("reviewer-notes.md")
            ? "商店审核员测试备注"
            : "MIT 许可证";
  await track(target, role, target);
}
for (const file of await readdir(iconsDir)) {
  const target = join(iconsDir, file);
  await track(target, "全套扩展图标", target);
}
for (const file of await readdir(join(sharedAssets, "screenshots"))) {
  const target = join(sharedAssets, "screenshots", file);
  await track(target, "共用 1280×800 商店截图", target);
}
for (const file of await readdir(join(sharedAssets, "promo"))) {
  const target = join(sharedAssets, "promo", file);
  await track(target, "共用商店宣传图", target);
}

filesToHash.sort((a, b) => a.path.localeCompare(b.path));
const checksums = filesToHash.map(({ path, bytes, role }) => ({
  path,
  bytes: bytes.byteLength,
  sha256: sha256(bytes),
  role,
}));
await writeFile(join(outputRoot, "checksums.json"), JSON.stringify(checksums, null, 2) + "\n");
await writeFile(
  join(outputRoot, "SHA256SUMS.txt"),
  checksums.map(item => `${item.sha256}  ${item.path}`).join("\n") + "\n",
);

const validation = {
  version,
  releaseDate,
  generatedAt: new Date().toISOString(),
  checks: validationChecks,
  packages: stores.map(store => ({
    store: store.key,
    label: store.label,
    file: `${store.key}/upload/${store.zip}`,
    bytes: zipSizes.get(store.key),
    sha256: zipHash(store.key),
    entries: zipEntryLists.get(store.key),
  })),
  assets: {
    icons: iconSizes.map(size => ({ size, file: `shared-assets/icons/icon-${size}.png` })),
    screenshots: expectedScreenshots.map(file => ({ file: `shared-assets/screenshots/${file}`, width: 1280, height: 800 })),
    promo: promoSpecs.map(item => ({ file: `shared-assets/promo/${item.file}`, width: item.width, height: item.height })),
  },
  manifestDescription: { text: manifestDescription, length: manifestDescriptionLength, limit: 132 },
  copy: {
    edgeDescription: {
      zh: chineseDescription.length,
      en: englishDescription.length,
      minimum: 250,
      maximum: 10_000,
    },
    amoSummary: {
      zh: chineseSummary.length,
      en: englishSummary.length,
      maximum: 250,
    },
  },
  allChecksPassed: true,
};
await writeFile(join(outputRoot, "validation.json"), JSON.stringify(validation, null, 2) + "\n");

const startHere = `# TransStack 浏览器扩展商店交付包 · ${version}

生成日期：${releaseDate}  
交付状态：三店上传包、图标、截图、宣传图、文案、隐私政策草稿、审核备注与提交清单均已生成。  
当前版本：\`${version}\`（未修改版本号）。

## 先看这里

- 三店上传包已放在各商店目录的 \`upload/\` 下，并在下面列出 SHA-256。
- 全套图标在 \`shared-assets/icons/\`，5 张 1280×800 截图在 \`shared-assets/screenshots/\`，两张宣传图在 \`shared-assets/promo/\`。
- 三店共用文案在 \`copy/listing-copy.md\`，官方要求核对在 \`copy/official-requirements.md\`。
- 每个商店目录内的 \`SUBMISSION_CHECKLIST.md\` 已把文件、后台填写位置、权限理由和隐私披露整理成逐项表格。
- \`validation.json\` 记录包结构、权限、图标尺寸、截图尺寸与文案限制的自动校验结果；\`checksums.json\` 与 \`SHA256SUMS.txt\` 用于核对文件完整性。
- \`validation/browser-package-smoke.json\` 由 \`python tests/browser/store_package_smoke.py\` 生成，记录 Chrome、Edge、Firefox 对最终上传包的真实加载与基础交互结果；重新执行 \`npm run build:store\` 会先清空该验证目录。

## 三店上传包

| 商店 | 上传 ZIP | 大小 | SHA-256 | 最低版本 |
| --- | --- | ---: | --- | --- |
| Google Chrome Web Store | \`chrome-web-store/upload/${stores[0].zip}\` | ${zipSizes.get("chrome-web-store")} bytes | \`${zipHash("chrome-web-store")}\` | Chrome 116+ |
| Microsoft Edge 加载项 | \`microsoft-edge/upload/${stores[1].zip}\` | ${zipSizes.get("microsoft-edge")} bytes | \`${zipHash("microsoft-edge")}\` | Edge 116+ |
| Firefox Add-ons（AMO） | \`firefox-amo/upload/${stores[2].zip}\` | ${zipSizes.get("firefox-amo")} bytes | \`${zipHash("firefox-amo")}\` | Firefox 140+ |

Chrome 和 Edge 包字节一致（同一 SHA-256）；Firefox 包额外包含 \`browser_specific_settings.gecko\`、最低版本和数据收集声明。

## 文件清点表

| 文件 / 目录 | 给哪个商店 | 放在哪里 |
| --- | --- | --- |
| \`chrome-web-store/upload/${stores[0].zip}\` | Chrome Web Store | 后台上传扩展包 |
| \`microsoft-edge/upload/${stores[1].zip}\` | Edge 加载项 | 后台上传扩展包 |
| \`firefox-amo/upload/${stores[2].zip}\` | Firefox AMO | 后台上传扩展包（未签名，AMO 审核后签名） |
| \`chrome-web-store/assets/store-icon-128.png\` | Chrome Web Store | Store icon 区（128×128） |
| \`microsoft-edge/assets/store-logo-300.png\` | Edge 加载项 | Extension logo 区（300×300）；备用 \`store-logo-128.png\` |
| \`firefox-amo/assets/addon-icon-128.png\` | Firefox AMO | 图标参考；正式包内已声明全套图标 |
| \`<商店>/assets/screenshots/01-input-translation.png\` | 三店各自目录 | Screenshots 第 1 张：输入翻译 |
| \`<商店>/assets/screenshots/02-selection-lookup.png\` | 三店各自目录 | Screenshots 第 2 张：划词查词 |
| \`<商店>/assets/screenshots/03-bilingual-article.png\` | 三店各自目录 | Screenshots 第 3 张：正文双语 |
| \`<商店>/assets/screenshots/04-current-page-pdf-entry.png\` | 三店各自目录 | Screenshots 第 4 张：当前页与固定 PDF 入口 |
| \`<商店>/assets/screenshots/05-first-run-guide.png\` | 三店各自目录 | Screenshots 第 5 张：首次安装指南 |
| \`chrome-web-store/assets/promo/promo-small-440x280.png\` | Chrome Web Store | Small promo tile |
| \`chrome-web-store/assets/promo/promo-large-1400x560.png\` | Chrome Web Store | Marquee promo tile |
| \`microsoft-edge/assets/promo/promo-small-440x280.png\` | Edge 加载项 | Small promotional tile |
| \`microsoft-edge/assets/promo/promo-large-1400x560.png\` | Edge 加载项 | Large promotional tile |
| \`copy/listing-copy.md\` | 三店共用 | 商品名称、简短描述、详细描述、功能列表、权限与数据声明 |
| \`copy/official-requirements.md\` | 三店共用 | 官方最新尺寸与字段要求核对 |
| \`copy/privacy-policy.en.md\` / \`privacy-policy.zh-CN.md\` | 三店共用 | 隐私政策草稿；部署成公开 HTTPS 页面后填入后台 |
| \`copy/reviewer-notes.md\` | Firefox AMO / 三店审核 | 审核员测试步骤；提交前补全隔离测试实例信息 |
| \`<商店>/SUBMISSION_CHECKLIST.md\` | 对应商店 | 逐步提交表格，含每个文件的上传位置 |
| \`shared-assets/icons/\` | 备用 / 设计源 | 16、32、48、64、128、300 全套 PNG 与 SVG |
| \`shared-assets/screenshots/\`、\`shared-assets/promo/\` | 三店共用 | 与各商店 \`assets/\` 中相同的共享副本 |

## 上架前必须由所有者补全

1. 将隐私政策部署到公开可访问的 HTTPS 地址，填写法定主体、支持邮箱与隐私政策 URL，并在商店后台通过 URL 提交（可先用 \`STORE_LEGAL_CONTROLLER\`、\`STORE_CONTACT_EMAIL\`、\`STORE_PRIVACY_URL\` 环境变量重跑 \`npm run build:store\`）。
2. 准备隔离的 HTTPS 审核实例、测试账号、合成文章页，并补全 \`copy/reviewer-notes.md\`；不要把生产密码或真实用户数据写入仓库。
3. Firefox 上传 ZIP 当前未签名；AMO 审核通过后由 Mozilla 签名，正式版 / Beta 永久安装不能使用未签名包分发。
4. 提交前在对应商店后台复核当天的字段、审核政策与区域/语言设置。

官方资料索引与核对日期见 \`copy/official-requirements.md\`。
`;
await writeFile(join(outputRoot, "START_HERE.md"), startHere);

console.log(`\nStore release ready: ${outputRoot}`);
console.log(`Upload packages:\n${stores.map(store =>
  `- ${store.label}: ${join(outputRoot, store.key, "upload", store.zip)} (${zipHash(store.key)})`,
).join("\n")}`);
