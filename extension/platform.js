export const browser = globalThis.browser ?? globalThis.chrome;
export const chinese = /^(?:zh|yue)(?:-|$)/i.test(navigator.language ?? "");
export const l = (zh, en) => chinese ? zh : en;
import { development } from "./build-flags.js";

export function parseOrigin(input) {
  let url;
  try { url = new URL(input.trim()); } catch { throw new Error("invalid_origin"); }
  const loopback = development && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  if ((!loopback && url.protocol !== "https:") || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash || url.origin === "null") throw new Error("invalid_origin");
  return url.origin;
}

export function hostPermission(origin) {
  const url = new URL(origin);
  // The browser grant covers a host. Requests still use the exact configured origin, including its port.
  return `${url.protocol}//${url.hostname}/*`;
}

export function userMessage(code) {
  const messages = {
    invalid_origin: ["请输入完整的 HTTPS 站点地址。", "Enter a complete HTTPS site origin."],
    host_permission: ["你需要允许扩展访问此译桌实例。", "Allow the extension to access this TransStack instance."],
    wrong_instance: ["此地址未返回匹配的译桌扩展 API。", "This address did not return a matching TransStack extension API."],
    not_configured: ["请先在扩展设置填写译桌地址。", "Enter your TransStack address in extension settings."],
    pairing_pending: ["请先在译桌网页确认授权。", "Approve the pairing on the TransStack website first."],
    pairing_unavailable: ["配对已失效。请重新发起。", "This pairing is unavailable. Start a new one."],
    backend_required: ["未检测到配对接口。请核对地址，确认使用支持扩展配对的 Server 版。", "The pairing API was not found. Check the address and use a Server edition that supports extension pairing."],
    local_edition: ["这是 Local 个人版，无法配对。请在使用指南查看 Server 部署说明。", "This Local edition cannot pair devices. See the Server deployment link in Getting started."],
    pairing_server_update: ["此 Server 缺少扩展配对接口。请升级 Server 后重试。", "This server lacks the pairing API. Upgrade the server and try again."],
    device_unauthorized: ["设备未授权、凭据过期或已撤销，请重新配对。", "This device is unpaired, expired or revoked. Pair again."],
    extensions_disabled: ["管理员已停用此实例的网页扩展。", "Extensions are disabled on this instance."],
    restricted_page: ["浏览器禁止扩展访问此页面。请把文字手动粘贴到译桌。", "Extensions cannot access this page. Paste the text into TransStack manually."],
    empty_input: ["请输入或粘贴要翻译的文字。", "Enter or paste text to translate."],
    quick_running: ["当前手动翻译仍在进行，请先停止或等待完成。", "A manual translation is still running. Stop or finish it first."],
    selection_not_enabled: ["请先在当前页手动启用划选按钮。", "Enable the selection button on this page first."],
    server_update_required: ["此译桌实例版本较旧，尚未开放这项学习功能。请更新服务器，或继续使用基础翻译。", "This TransStack instance is older and does not offer this learning feature. Update the server or continue with basic translation."],
    invalid_language: ["请选择受支持的语言。", "Choose a supported language."],
    no_selection: ["请在正文中选中文字，再发起划词翻译。", "Select text on the page before translating."],
    no_paragraph: ["指针或焦点不在可安全翻译的正文段上；可改用划词、右键或区域选择。",
      "The pointer or focus is not on a safe article paragraph. Use selection, the context menu or region selection."],
    not_paired: ["设备尚未配对，无法打开文档工作台。请先在扩展设置中完成配对。",
      "This device is not paired, so the document workbench cannot open. Pair in extension settings first."],
    article_running: ["请先停止或恢复当前正文任务。", "Stop or restore the current article task first."],
    cancelled: ["已停止。", "Stopped."],
    input_too_large: ["所选文字超出限制。请缩短选区后重试。", "The selected text exceeds the limit. Shorten the selection and try again."],
    quota_exceeded: ["已达到每日额度或同时翻译数量上限。", "The daily quota or concurrency limit has been reached."],
    rate_limited: ["操作过于频繁，请稍后再试。", "Too many attempts. Try again later."],
    no_models: ["管理员尚未开放公共模型。", "The administrator has not enabled any public models."],
    model_unavailable: ["该模型目前不可用。请在扩展设置中换一个模型。", "The model is unavailable. Select a different model in extension settings."],
    duplicate_request: ["该请求已提交。请检查状态后再决定是否重试。", "This request has already been submitted. Check the status before retrying."],
    offline: ["设备离线，请联网后重试。", "You are offline. Reconnect and try again."],
    network_error: ["未连接到译桌，请检查网络或实例地址。", "Could not reach TransStack. Check your connection or instance address."],
    interrupted: ["连接中断，无法确认结果。", "The connection ended before a result was confirmed."],
    upstream_empty: ["模型未返回译文。", "The model returned no translation."],
    first_timeout: ["等待模型响应超时。", "Timed out waiting for the model."],
    total_timeout: ["翻译超时。", "The translation timed out."],
    platform_unsupported: ["当前页面不在支持的多平台适配器范围内。", "This page is not covered by a supported platform adapter."],
    platform_private_unavailable: ["为避免读取私信或私密内容，此页面不提供平台翻译。", "Platform translation is unavailable on private or direct-message views."],
    platform_disabled: ["此平台的翻译已在扩展设置中关闭。", "Translation for this platform is disabled in extension settings."],
    nothing_to_translate: ["当前视图没有可翻译的可见正文。", "There is no visible content to translate in the current view."],
    sensitive_page: ["登录、支付、密码等敏感页面默认不启用网页翻译。", "Web translation is disabled on login, payment, password and other sensitive pages."],
    ocr_not_configured: ["未配置可用的 OCR 服务或视觉模型，请先在译桌设置中完成配置。",
      "No OCR service or vision model is configured. Configure one in TransStack settings first."],
    ocr_daily_limit: ["今日 OCR 页数已达上限。", "Today's OCR page limit has been reached."],
    ocr_batch_limit: ["本次图片数量超过 OCR 服务批量上限。", "This image batch exceeds the OCR service limit."],
    ocr_empty: ["图片中没有识别到可用文字。", "No usable text was recognized in the image."],
    ocr_timeout: ["OCR 识别超时，请稍后重试。", "OCR timed out. Try again later."],
    ocr_input_invalid: ["图片格式无效或无法读取。", "The image format is invalid or could not be read."],
    ocr_image_too_large: ["图片过大，请缩小后重试。", "The image is too large. Resize it and try again."],
    ocr_upstream_limit: ["OCR 服务当前限流，请稍后重试。", "The OCR service is rate limited. Try again later."],
    ocr_auth_failed: ["OCR 服务凭据无效，请检查译桌设置。", "The OCR service credentials were rejected. Check TransStack settings."],
    ocr_forbidden: ["当前账号无权使用此 OCR 服务。", "This account cannot use the configured OCR service."],
    ocr_disabled: ["当前 OCR 服务已停用。", "The configured OCR service is disabled."],
    ocr_key_missing: ["OCR 服务缺少密钥。", "The OCR service key is missing."],
    ocr_endpoint_invalid: ["OCR 服务地址无效或未被允许。", "The OCR service URL is invalid or not allowed."],
    ocr_upstream_error: ["OCR 服务返回错误，请稍后重试。", "The OCR service returned an error. Try again later."],
    no_matching_rule: ["当前页面没有匹配且已启用的网站规则。", "No enabled site rule matches this page."],
    no_rule_target: ["请先在目标网页打开扩展弹窗并点击“新建/管理规则”，再选择区域。", "Open the popup on the target page and choose Create or manage rules before picking a region."],
    invalid_selector: ["CSS 选择器无法识别，请检查后重试。", "The CSS selector is not valid. Check it and try again."],
    selector_too_broad: ["选择器范围过大，请选择更具体的正文区域。", "The selector is too broad. Choose a more specific content region."],
    selector_too_long: ["选择器过长，请改用更简洁的区域选择器。", "The selector is too long. Use a shorter region selector."],
    sensitive_selector: ["代码、表单、密码或支付区域不会参与翻译。", "Code, form, password and payment regions are excluded from translation."],
    selector_not_found: ["当前页面没有匹配该选择器的区域。", "No region on this page matches the selector."],
    too_many_matches: ["匹配区域过多，请缩小范围后重新选择。", "Too many regions match. Narrow the selection and try again."],
    invalid_host: ["请填写有效的域名，例如 example.com。", "Enter a valid domain such as example.com."],
    invalid_path: ["请填写有效的路径前缀，例如 /docs。", "Enter a valid path prefix such as /docs."],
    invalid_rule_id: ["规则编号无效。", "The rule identifier is invalid."],
    invalid_rule: ["规则内容不完整。", "The rule is incomplete."],
    invalid_rules: ["规则列表格式无效。", "The rule list is invalid."],
    duplicate_rule: ["规则编号重复，请检查后重试。", "A rule identifier is duplicated. Check the file and try again."],
    too_many_rules: ["网站规则数量已达上限。", "The website rule limit has been reached."],
    invalid_import: ["导入文件不是有效的规则 JSON。", "The imported file is not valid rule JSON."],
    unsupported_import: ["此规则文件版本不受支持。", "This rule file version is not supported."],
    import_too_large: ["导入文件过大。", "The import file is too large."],
    invalid_input: ["输入内容无效，请检查后重试。", "The input is invalid. Check it and try again."],
  };
  return l(...(messages[code] ?? ["翻译失败，请检查实例配置或重试。", "Translation failed. Check the instance or try again."]));
}
