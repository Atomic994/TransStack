import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import { LANGUAGES } from "../src/constants/languages.ts";

const metadata = JSON.parse(await readFile(new URL("../extension/version.json", import.meta.url), "utf8")) as { version: string };
if (!/^\d+\.\d+\.\d+$/.test(metadata.version)) throw new Error("extension/version.json must contain a semantic version");
const version = metadata.version;
const development = process.argv.includes("--dev");
const root = new URL("../", import.meta.url);
const serverVersion = (JSON.parse(await readFile(new URL("package.json", root), "utf8")) as { version: string }).version;
const iconNames = ["icon.svg", "icon-16.png", "icon-32.png", "icon-48.png", "icon-64.png", "icon-128.png"];
if (iconNames.some(file => !existsSync(new URL(`extension/icons/${file}`, root)))) {
  execFileSync(process.execPath, [
    "--experimental-transform-types",
    fileURLToPath(new URL("generate-extension-icons.ts", import.meta.url)),
  ], { cwd: fileURLToPath(root), stdio: "inherit" });
}
const source = new URL("extension/", root);
const output = new URL(development ? "dist-extensions/dev/" : "dist-extensions/", root);
const paths = (await readdir(source, { withFileTypes: true }))
  .filter(file => file.isFile() && /\.(html|js|css)$/.test(file.name)).map(file => file.name).sort();
const welcomeResources = ["welcome.html", "welcome.js", "welcome.css"];
if (!welcomeResources.every(path => paths.includes(path))) throw new Error("Missing extension welcome resources");
const iconFiles = {
  16: "icon-16.png",
  32: "icon-32.png",
  48: "icon-48.png",
  64: "icon-64.png",
  128: "icon-128.png",
} as const;
const text = (value: string) => new TextEncoder().encode(value);
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const shared = new Map<string, Uint8Array<ArrayBufferLike>>();
const sourceHashes: Record<string, string> = {};
for (const path of paths) {
  const bytes = text((await readFile(new URL(path, source), "utf8")).replace(/\r\n/g, "\n"));
  shared.set(path, bytes);
  sourceHashes[`extension/${path}`] = sha256(bytes);
}
shared.set("languages.js", text(`export const LANGUAGES = ${JSON.stringify(LANGUAGES.filter(item => !item.code.startsWith("x-"))
  .map(({ code, nativeName }) => ({ code, nativeName })))};\n`));
shared.set("build-flags.js", text(`export const development = ${development};\nexport const version = ${JSON.stringify(version)};\n`));
shared.set("icon.svg", await readFile(new URL("extension/icons/icon.svg", root)));
for (const file of Object.values(iconFiles)) {
  const bytes = await readFile(new URL(`extension/icons/${file}`, root));
  shared.set(file, bytes);
  sourceHashes[`extension/icons/${file}`] = sha256(bytes);
}
sourceHashes["scripts/build-extension.ts"] = sha256(await readFile(new URL("scripts/build-extension.ts", root)));
sourceHashes["package-lock.json"] = sha256(await readFile(new URL("package-lock.json", root)));
sourceHashes["extension/icons/icon.svg"] = sha256(await readFile(new URL("extension/icons/icon.svg", root)));
sourceHashes["extension/icon-source.svg"] = sha256(await readFile(new URL("extension/icon-source.svg", root)));

let commit = "unknown";
let workingTree = "unknown";
try {
  commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: new URL("..", import.meta.url), encoding: "utf8" }).trim();
  workingTree = execFileSync("git", ["status", "--porcelain"], { cwd: new URL("..", import.meta.url), encoding: "utf8" }).trim()
    ? "dirty" : "clean";
} catch { /* Source manifests still identify the exact packaged files outside git checkouts. */ }

type Summary = {
  browser: string; store?: string; version: string; channel: "production" | "development";
  development: boolean; file: string; sha256: string;
};
type ManifestCheck = { target: string; passed: boolean; [key: string]: unknown };
type Compatibility = { extensionVersion: string; serverSuggestedVersion: string; [key: string]: unknown };
type Submission = {
  schemaVersion: number; version: string; channel: "development" | "production"; development: boolean;
  store: string; storeLabel: string; browser: string; package: string; sha256: string;
  unpackedDirectory: string; manifest: string; manifestSha256: string; minimum: Record<string, string>;
  originPolicy: string; productionHttpsOnly: boolean; backend: string; status: string; submitted: boolean;
  signed: boolean; signing: null | {
    geckoId: string; permanentInstallation: boolean; requiredBeforeDistribution: string; temporaryLoadOnly: boolean;
  };
  permissions: { permissions: string[]; hostPermissions: string[]; optionalHostPermissions: string[] };
  reviewGuide: string; releaseNotes: string; manifestCheck: string; compatibility: string; checksums: string;
  sourceManifest: string; buildGuide: string; icons: string[];
  privacyPolicy: { status: string; url: null; note: string };
  supportUrl: null; reviewInstance: { status: string; url: null; note: string };
  evidence: { acceptanceReport: string; screenshots: string };
  build: { commit: string; workingTree: string; serverSuggestedVersion: string; reproducibleZip: boolean };
};
const summaries: Summary[] = [];
const archives = new Map<string, Uint8Array>();
const manifests = new Map<string, Record<string, unknown>>();
const outputDirectory = output;
await mkdir(outputDirectory, { recursive: true });

for (const target of ["chromium", "firefox"]) {
  const firefox = target === "firefox";
  const files = new Map(shared);
  const manifest = {
    manifest_version: 3,
    name: "译桌网页翻译 · TransStack",
    version,
    description: "Translate selected text, articles, social posts, custom regions and displayed captions; PDF workbench needs a paired server.",
    icons: iconFiles,
    permissions: ["activeTab", "scripting", "contextMenus"],
    host_permissions: [],
    optional_host_permissions: ["https://*/*", ...(development ? ["http://localhost/*", "http://127.0.0.1/*"] : [])],
    background: firefox ? { scripts: ["background.js"], type: "module" } : { service_worker: "background.js", type: "module" },
    action: { default_popup: "popup.html", default_icon: iconFiles },
    options_ui: { page: "options.html", open_in_tab: true },
    commands: {
      "translate-selection": {
        suggested_key: { default: "Alt+Shift+T", mac: "Alt+Shift+T" },
        description: "翻译选区 / Translate selection",
      },
      "toggle-article": {
        suggested_key: { default: "Alt+Shift+A", mac: "Alt+Shift+A" },
        description: "正文模式或恢复原文 / Article mode or restore original",
      },
      "translate-paragraph": {
        suggested_key: { default: "Alt+Shift+P", mac: "Alt+Shift+P" },
        description: "翻译指针或焦点处段落 / Translate paragraph at pointer or focus",
      },
    },
    content_security_policy: { extension_pages: "script-src 'self'; object-src 'none'" },
    ...(firefox ? { browser_specific_settings: { gecko: {
      id: "web-translation@transstack.local", strict_min_version: "140.0",
      data_collection_permissions: { required: ["websiteContent", "authenticationInfo"] },
    } } } : { minimum_chrome_version: "116" }),
  };
  const manifestBytes = text(JSON.stringify(manifest, null, 2) + "\n");
  files.set("manifest.json", manifestBytes);
  manifests.set(target, manifest);
  const directory = new URL(`${target}/`, outputDirectory);
  await mkdir(directory, { recursive: true });
  const zip = new ZipWriter(new Uint8ArrayWriter());
  for (const path of [...files.keys()].sort()) {
    const bytes = files.get(path)!;
    await writeFile(new URL(path, directory), bytes);
    await zip.add(path, new Uint8ArrayReader(bytes), {
      level: 0, extendedTimestamp: false, lastModDate: new Date(2020, 0, 1),
    });
  }
  const archive = await zip.close();
  archives.set(target, archive);
  const file = `transstack-${version}-${target}${development ? "-dev" : ""}.zip`;
  await writeFile(new URL(file, outputDirectory), archive);
  summaries.push({ browser: target, version, channel: development ? "development" : "production", development, file, sha256: sha256(archive) });
}

const candidates = [
  { store: "chrome-web-store", label: "Chrome Web Store", browser: "chromium", minimum: { chrome: "116" } },
  { store: "microsoft-edge", label: "Microsoft Edge Add-ons", browser: "chromium", minimum: { edgeChromium: "116" } },
  { store: "firefox-amo", label: "Firefox Add-ons (AMO)", browser: "firefox", minimum: { firefox: "140.0" } },
] as const;
const candidateDirectory = new URL("candidates/", outputDirectory);
const compatibility = await compatibilityData();

for (const candidate of candidates) {
  const archive = archives.get(candidate.browser)!;
  const manifest = manifests.get(candidate.browser)!;
  const directory = new URL(`${candidate.store}/`, candidateDirectory);
  const extensionDirectory = new URL("extension/", directory);
  await mkdir(extensionDirectory, { recursive: true });
  for (const [path, bytes] of shared) await writeFile(new URL(path, extensionDirectory), bytes);
  const manifestBytes = text(JSON.stringify(manifest, null, 2) + "\n");
  await writeFile(new URL("manifest.json", extensionDirectory), manifestBytes);
  const file = `transstack-${version}-${candidate.store}${development ? "-dev" : ""}.zip`;
  await writeFile(new URL(file, directory), archive);
  const archiveSha256 = createHash("sha256").update(archive).digest("hex");
  const check = manifestChecks(candidate.browser);
  const firefox = candidate.browser === "firefox";
  const submission: Submission = {
    schemaVersion: 2,
    version,
    channel: development ? "development" : "production",
    development,
    store: candidate.store,
    storeLabel: candidate.label,
    browser: candidate.browser,
    package: file,
    sha256: archiveSha256,
    unpackedDirectory: "extension",
    manifest: "extension/manifest.json",
    manifestSha256: sha256(manifestBytes),
    minimum: candidate.minimum,
    originPolicy: development ? "HTTPS plus HTTP loopback (development only)" : "HTTPS only",
    productionHttpsOnly: !development,
    backend: "TransStack Server only (Docker+SQLite or Workers+D1); Local personal edition cannot pair",
    status: "candidate-only-not-submitted",
    submitted: false,
    signed: false,
    signing: firefox ? {
      geckoId: "web-translation@transstack.local",
      permanentInstallation: false,
      requiredBeforeDistribution: "AMO signing (listed or unlisted, owner decision)",
      temporaryLoadOnly: true,
    } : null,
    permissions: {
      permissions: manifest.permissions as string[],
      hostPermissions: manifest.host_permissions as string[],
      optionalHostPermissions: manifest.optional_host_permissions as string[],
    },
    reviewGuide: "STORE_SUBMISSION.md",
    releaseNotes: "RELEASE_NOTES.md",
    manifestCheck: "manifest-checks.json",
    compatibility: "version-compatibility.json",
    checksums: "checksums.json",
    sourceManifest: "source-manifest.json",
    buildGuide: "BUILDING.md",
    icons: [
      ...Object.values(iconFiles).map(file => `extension/${file}`),
      "extension/icon.svg",
    ],
    privacyPolicy: { status: "draft-not-hosted", url: null, note: "Publish an owner-approved HTTPS policy before submission." },
    supportUrl: null,
    reviewInstance: { status: "not-deployed", url: null, note: "Requires owner approval for an isolated HTTPS test deployment." },
    evidence: {
      acceptanceReport: (development ? "../../../../" : "../../../") + "docs/EXTENSION.md",
      screenshots: (development ? "../../../../" : "../../../") + "artifacts/extension-acceptance/screenshots/",
    },
    build: { commit, workingTree, serverSuggestedVersion: serverVersion, reproducibleZip: true },
  };
  const storeDoc = storeSubmission(submission, check, compatibility);
  await writeFile(new URL("submission.json", directory), JSON.stringify(submission, null, 2) + "\n");
  await writeFile(new URL("RELEASE_NOTES.md", directory), releaseNotes(version, candidate.label));
  await writeFile(new URL("STORE_SUBMISSION.md", directory), storeDoc);
  await writeFile(new URL("manifest-checks.json", directory), JSON.stringify(check, null, 2) + "\n");
  await writeFile(new URL("version-compatibility.json", directory), JSON.stringify(compatibility, null, 2) + "\n");
  await writeFile(new URL("checksums.json", directory), JSON.stringify([
    { browser: candidate.browser, store: candidate.store, version, development, channel: submission.channel,
      file, sha256: archiveSha256 },
  ], null, 2) + "\n");
  await writeFile(new URL("source-manifest.json", directory), JSON.stringify({
    version, channel: submission.channel, commit, workingTree, files: sourceHashes,
    manifestSha256: submission.manifestSha256,
  }, null, 2) + "\n");
  await writeFile(new URL("BUILDING.md", directory), buildGuide(submission));
  const screenshots = new URL("screenshots/", directory);
  await mkdir(screenshots, { recursive: true });
  await writeFile(new URL("README.md", screenshots),
    "# Screenshots\n\nReal-browser evidence is written by `tests/browser/extension_acceptance.py`. " +
    "Store-listing images must be recaptured from the approved HTTPS candidate with synthetic content only.\n");
  await verifyCandidate(directory, file, archiveSha256, manifestBytes, check);
  summaries.push({ browser: candidate.browser, store: candidate.store, version, channel: submission.channel,
    development, file, sha256: archiveSha256 });
}

function manifestChecks(target: string): ManifestCheck {
  const manifest = manifests.get(target)!;
  const optional = manifest.optional_host_permissions as string[];
  const firefox = target === "firefox";
  const declaredIcons = manifest.icons as Record<string, string>;
  const actionIcons = (manifest.action as { default_icon: Record<string, string> }).default_icon;
  const iconsComplete = Object.entries(iconFiles).every(([size, file]) =>
    declaredIcons?.[size] === file && actionIcons?.[size] === file);
  const check = {
    target,
    manifestVersion: manifest.manifest_version,
    icons: Object.entries(iconFiles).map(([size, file]) => ({ size: Number(size), file })),
    iconsComplete,
    permissions: manifest.permissions,
    hostPermissions: manifest.host_permissions,
    optionalHostPermissions: optional,
    noAlwaysOnPageAccess: Array.isArray(manifest.permissions) &&
      !manifest.permissions.some(item => ["tabs", "history", "webRequest", "downloads"].includes(item)),
    noContentScripts: !manifest.content_scripts,
    noRemoteCode: /script-src 'self'/.test(JSON.stringify(manifest.content_security_policy)) &&
      !manifest.externally_connectable && !manifest.web_accessible_resources,
    productionHttpsOnly: development || !optional.some(item => item.startsWith("http:")),
    stableGeckoId: firefox ? (manifest.browser_specific_settings as { gecko: { id: string } }).gecko.id === "web-translation@transstack.local" : null,
    minimum: firefox ? (manifest.browser_specific_settings as { gecko: { strict_min_version: string } }).gecko.strict_min_version
      : manifest.minimum_chrome_version,
    explicitCommands: Object.keys(manifest.commands as object).sort(),
    passed: true,
  };
  check.passed = check.iconsComplete && check.noAlwaysOnPageAccess && check.noContentScripts && check.noRemoteCode && check.productionHttpsOnly &&
    (check.stableGeckoId === null || check.stableGeckoId) && check.explicitCommands.length === 3;
  if (!check.passed) throw new Error("Extension manifest check failed");
  return check;
}

async function compatibilityData(): Promise<Compatibility> {
  return {
    extensionVersion: version,
    serverSuggestedVersion: serverVersion,
    channel: development ? "development" : "production",
    protocol: { name: "TransStack extension API", version: 1 },
    core: {
      minimumServerVersion: "0.6.0",
      methods: ["/status", "/models", "/pairings", "/translate", "/batch", "/cancel", "/disconnect"],
      browsers: { chrome: "116+", edge: "116+", firefoxDesktop: "140+" },
      notes: "Basic translation, selection and article translation work with older servers that omit capabilities. Unsupported features stay hidden or return an update-required message.",
    },
    capabilities: {
      detection: "Read from the capabilities object returned by GET /api/extension/v1/models. Missing means basic translation only.",
      dictionary: "Term lookup; hidden/blocked on older servers.",
      dictionaryContext: "Explicit per-lookup opt-in; legacy servers hide it and do not receive contextText.",
      saveVocabulary: "Scoped POST /api/extension/v1/vocabulary; omitted fields keep existing definition/context.",
      glossary: "Account-scoped server-side matching only when enabled; full glossary never enters the extension or page.",
    },
    batching: {
      maxSegmentsPerRequest: 8,
      maxCharactersPerRequest: 2000,
      maxSegmentsPerRound: 40,
      maxCharactersPerRound: 12_000,
      effectiveLimit: "min(2000, model.maxInput, site.maxInput)",
      longParagraphs: "Grapheme-safe sentence/Unicode splitting; deterministic fragment IDs; results restored in order.",
    },
    storage: {
      deviceAuthorization: "Extension-origin IndexedDB; never sent to content scripts",
      sitePreferences: "Normalized origin plus targetLanguage/displayMode/disableSelection only",
      quickJobAndTranslations: "Background memory only; cleared on invalidation or browser restart",
    },
  };
}

async function verifyCandidate(directory: URL, file: string, expected: string, manifestBytes: Uint8Array, check: object) {
  const actual = sha256(await readFile(new URL(file, directory)));
  if (actual !== expected) throw new Error(`SHA-256 mismatch for ${file}`);
  const submission = JSON.parse(await readFile(new URL("submission.json", directory), "utf8")) as { sha256: string; status: string };
  if (submission.sha256 !== actual || submission.status !== "candidate-only-not-submitted") {
    throw new Error(`Submission metadata mismatch for ${file}`);
  }
  const guide = await readFile(new URL("STORE_SUBMISSION.md", directory), "utf8");
  if (!guide.includes(actual) || !guide.includes(file)) throw new Error(`Store guide hash mismatch for ${file}`);
  const manifestActual = sha256(await readFile(new URL("extension/manifest.json", directory)));
  if (manifestActual !== sha256(manifestBytes)) throw new Error(`Manifest mismatch for ${file}`);
  for (const [size, iconFile] of Object.entries(iconFiles)) {
    const icon = await readFile(new URL(`extension/${iconFile}`, directory));
    if (icon.length < 24 || icon[0] !== 0x89 || icon[1] !== 0x50 || icon[2] !== 0x4e || icon[3] !== 0x47 ||
      icon.readUInt32BE(16) !== Number(size) || icon.readUInt32BE(20) !== Number(size)) {
      throw new Error(`Invalid ${size}x${size} icon ${iconFile} for ${file}`);
    }
  }
  if (!(check as { passed: boolean }).passed) throw new Error(`Manifest check failed for ${file}`);
}

await writeFile(new URL("checksums.json", outputDirectory), JSON.stringify(summaries, null, 2) + "\n");
await writeFile(new URL("manifest-checks.json", outputDirectory), JSON.stringify(
  ["chromium", "firefox"].map(target => manifestChecks(target)), null, 2) + "\n");
await writeFile(new URL("version-compatibility.json", outputDirectory), JSON.stringify(compatibility, null, 2) + "\n");
await writeFile(new URL("RELEASE_NOTES.md", outputDirectory), releaseNotes(version, "all browsers"));
console.table(summaries);

function releaseNotes(release: string, store: string) {
  return `# TransStack 网页翻译 ${release} · ${store}\n\n` +
    `通道：${development ? "本地开发包（HTTPS + localhost HTTP）" : "正式候选（仅 HTTPS）"}\n\n` +
    "- 首装打开使用指南，先看离线双语示例，再配对 Server 并主动体验网页翻译。\n" +
    "- 正文逐段翻译与划词查词可以同时进行，关闭词卡不会打断正文。\n" +
    "- 长段按模型上限切分并分批请求，结果按原位置恢复；状态未知的请求不会自动重发。\n" +
    "- 修复重复词原句定位、生词本字段覆盖、站点语言覆盖清除和跨账号状态残留。\n" +
    "- 当前只是未提交的候选包；Firefox 未签名前仅用于临时加载。\n";
}

function storeSubmission(submission: Submission, check: ManifestCheck, compatibility: Compatibility) {
  const firefox = submission.browser === "firefox";
  const channelNote = submission.development
    ? "这是本地开发包，额外允许 localhost / 127.0.0.1 的 HTTP 回环地址，**不得提交到商店**。"
    : "这是正式候选包，只允许 HTTPS 站点；仍需所有者批准后才能提交。";
  return `# ${submission.storeLabel} 审核材料 · TransStack ${submission.version}

状态：\`candidate-only-not-submitted\`（未提交、未签名发布、未部署审核实例）。${channelNote}

## 包信息

- 文件：\`${submission.package}\`
- SHA-256：\`${submission.sha256}\`
- Manifest SHA-256：\`${submission.manifestSha256}\`
- 浏览器：${submission.browser}；最低版本：${JSON.stringify(submission.minimum)}
- 通道：\`${submission.channel}\`；${submission.originPolicy}
- 后端：${submission.backend}
- Manifest 检查：${check.passed ? "通过" : "失败"}；无常驻全站权限、无声明式内容脚本、无远程代码。
- 发布说明：\`RELEASE_NOTES.md\`；兼容表：\`version-compatibility.json\`；源码清单：\`source-manifest.json\`。

## 商店介绍（中英文草稿）

**中文**

译桌网页翻译连接你自己部署的 TransStack 服务器：在弹窗输入文字并确认后翻译，或划选网页文字进行翻译、查词和保存生词本。开启正文翻译后，会随滚动逐段显示双语结果，可切换原文、双语、译文，支持停止、继续、重试和恢复原文。PDF 入口只打开已配对实例的文档页，由你自行选择本地文件。

**English**

TransStack Web Translator connects to a TransStack server you deploy. Translate text you explicitly submit in the popup, or translate and look up selected page text. Turn on article translation for paragraph-by-paragraph bilingual results while scrolling, with original/bilingual/translated views, pause, retry and restore. The PDF entry opens the paired server's document page, where you choose a local file yourself.

## 权限与数据说明

| 项目 | 实际行为 |
| --- | --- |
| 权限 | \`${(submission.permissions.permissions as string[]).join("`, `")}\`；可选主机权限 \`${(submission.permissions.optionalHostPermissions as string[]).join("`, `")}\` |
| 主机访问 | 用户填写并授权单个实例 origin 后，后台只请求该实例；没有 \`tabs\`、\`history\`、\`webRequest\`、\`downloads\` 或常驻 \`<all_urls>\` |
| 网页内容 | 只在你点击翻译、查词、保存、启用正文或显式确认原句后发送纯文本；正文仅处理视口附近的安全段落 |
| 身份凭据 | 设备配对令牌保存在扩展来源的 IndexedDB，只由后台用于请求，不进入网页 DOM 或内容脚本 |
| 存储 | 站点偏好只含规范化 origin、目标语言、显示模式和禁用划词开关；译文与快速任务仅在后台内存中，随撤销、切实例/账号或重启清空 |
| 第三方共享 | 文本经你配置的译桌实例转发给该实例管理员启用的模型供应商；扩展不内置供应商密钥 |
| 不收集 | 不出售数据、不投放广告、不建立浏览历史、不用于画像或信用/贷款/保险用途 |

## 公开隐私政策草稿

> 上架前必须补全数据控制者名称、联系邮箱、生效日期及实际托管 URL，并由所有者审核。

TransStack Web Translator 仅在你主动使用时处理你确认的文字。文字会发送到你配置的 TransStack 服务器，并由该服务器发送给它配置的模型供应商，以完成翻译、查词、上下文查询或保存生词本。扩展在本地保存实例地址、设备授权、语言/模型选择和按站点 origin 的功能偏好，不保存翻译原文/译文或浏览历史。请求可能产生服务器上的用量与故障诊断记录，保留期限由你所使用实例的管理员配置；扩展本身不保存这些日志。你可以在译桌网页撤销设备、在浏览器移除扩展或联系实例管理员行使访问、更正和删除权利。数据控制者及联系方式：待所有者填写。

## 审核步骤（需先部署隔离 HTTPS 实例）

1. 所有者批准后部署隔离 HTTPS 测试实例，使用独立数据库、合成测试内容、测试账号，不使用生产密钥或真实用户数据；当前状态为未部署。
2. 在审核备注中提供测试 origin、测试账号/密码与合成文章页地址。不要把审核密码写入扩展代码或公开仓库。
3. 安装候选包，确认欢迎页只打开一次。切换离线示例并关闭或稍后设置，再从「使用指南」重开。通过扩展设置填写测试 HTTPS origin，授权访问并完成配对。
4. 在弹窗「输入翻译」输入文字并点击翻译；确认输入期间不会自动发送。
5. 在当前页显式启用划词按钮，划选合成文章文字并点击「查词」；确认按钮点击前没有网络请求，原句需另行勾选才会发送。
6. 从使用指南打开普通 HTTPS 示例，确认打开时无翻译请求。主动开启正文翻译，滚动以触发视口分批，再切换原文/双语/译文并恢复原文。
7. 点击「PDF 翻译…」，确认只打开固定 \`/document\`，由用户自行选择本地 PDF。
8. 在译桌网页撤销设备，确认扩展后续请求被拒绝且不显示旧的快速翻译内容。

${firefox ? `## Firefox 专项说明

- Gecko ID：\`web-translation@transstack.local\`；最低 Firefox 桌面版 \`140.0\`。
- 当前 ZIP **未签名**，只可通过 \`about:debugging\` 临时加载；重启后不会保留，不能作为永久安装包分发。
- 正式分发前由所有者决定 AMO 公开上架或 unlisted 签名；签名后的同 ID 升级/跨重启安装需另行验证。
- 数据声明：\`websiteContent\`、\`authenticationInfo\`，与上面的实际传输和本地保存行为一致。

` : ""}## 上架前清单

- [ ] 所有者批准提交范围与各商店开发者主体。
- [ ] 部署隔离 HTTPS 审核实例，补全隐私政策 URL、支持链接和联系方式。
- [ ] 用正式候选包在 Chrome、Edge、Firefox 真机复验并保存报告；最低支持版本未运行则明确标为未验证。
- [ ] 重新拍摄符合商店尺寸的截图，只使用合成内容，无账号、密钥或私人信息。
- [ ] 提交当天核对商店政策、字段、数据披露和素材规格。
- [ ] Firefox 完成所选 AMO 签名路径后再做跨重启与升级验收。

官方资料：Chrome Web Store 政策 https://developer.chrome.com/docs/webstore/program-policies/policies ；Edge 提交指南 https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/publish/publish-extension ；Firefox 签名指南 https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/ ；AMO 政策 https://extensionworkshop.com/documentation/publish/add-on-policies/ 。

兼容摘要：扩展 ${compatibility.extensionVersion}，建议服务器 ${compatibility.serverSuggestedVersion}，基础协议 1；旧服务器缺少能力时不发送不兼容请求。
`;
}

function buildGuide(submission: Submission) {
  return `# 构建说明 · ${submission.storeLabel} ${submission.version}

从仓库根目录执行（Node 24）：

\`\`\`sh
npm ci
npm run build:extension${submission.development ? " -- --dev" : ""}
\`\`\`

候选 ZIP 由 \`extension/*.js|html|css\`、固定的图标与派生 manifest 按文件名排序生成；时间戳固定为 2020-01-01，压缩级别 0，因此相同输入可复现相同 ZIP 与 SHA-256。\`source-manifest.json\` 记录输入文件哈希，\`checksums.json\` 记录输出哈希。构建脚本在写出后重新计算 ZIP 与 manifest 哈希，不一致会失败退出。

当前提交 \`${submission.build.commit}\`（工作树：\`${submission.build.workingTree}\`）。这是候选构建记录，不是商店签名或发布证明。
`;
}
