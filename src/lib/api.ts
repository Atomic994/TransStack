import { localEdition } from "@/deployment";
import { label } from "@/i18n/ui";

export class ApiError extends Error {
  readonly status: number; readonly code: string;
  constructor(status: number, code: string) { super(code); this.status = status; this.code = code; }
}
export async function responseError(response: Response) {
  const data = await response.json().catch(() => null);
  return new ApiError(response.status, data?.error?.code ?? "network_error");
}
export interface ApiOptions { method?: string; body?: unknown; signal?: AbortSignal; headers?: HeadersInit }
export async function api<T>(path: string, options: ApiOptions = {}) {
  if (localEdition) throw new ApiError(404, "backend_required");
  const headers = new Headers(options.headers);
  const audio = options.body instanceof Blob ? options.body : undefined;
  if (options.body !== undefined && !audio) headers.set("Content-Type", "application/json");
  const response = await fetch("/api" + path, { method: options.method, signal: options.signal, credentials: "same-origin", headers,
    body: audio ?? (options.body === undefined ? undefined : JSON.stringify(options.body)) });
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new Event("translator-session-ended"));
    throw await responseError(response);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

const messages: Record<string, [string, string]> = {
  invalid_credentials: ["用户名或密码错误", "Incorrect username or password"],
  login_locked: ["登录失败次数过多，已暂时锁定，请稍后重试", "Too many failed sign-ins. Try again later"],
  invite_unavailable: ["邀请码无效、已用完、过期或撤销", "The invitation is unavailable"],
  username_unavailable: ["此用户名已被使用", "This username is taken"],
  password_mismatch: ["两次输入的密码不一致", "Passwords do not match"],
  new_password_required: ["请设置一个新密码", "Set a new password"],
  password_unchanged: ["新密码必须与当前密码不同", "Choose a password different from the current one"],
  admin_setup_unavailable: ["管理员初始化已完成，请重新登录", "Administrator setup is complete. Sign in again."],
  invalid_input: ["请检查字段格式和长度", "Check the format and length of the fields"],
  invalid_upstream: ["API 基址格式无效，请填写完整的 HTTP/HTTPS 地址", "Enter a valid HTTP/HTTPS API base URL"],
  invalid_key: ["API Key 格式无效，只能包含可见 ASCII 字符", "The API key contains unsupported characters"],
  invalid_key_change: ["不能同时填写新密钥和清除密钥", "Do not replace and clear the key at the same time"],
  quota_exceeded: ["已达每日或同时翻译上限", "Daily or concurrent translation limit reached"],
  rate_limited: ["操作过于频繁，请稍后再试", "Too many attempts. Try again later"],
  model_unavailable: ["模型已停用，请刷新模型列表", "This model is unavailable. Refresh the model list"],
  no_models: ["暂无可用模型，请联系管理员", "No models available. Contact your administrator"],
  input_too_large: ["原文超过长度上限", "Source text exceeds the input limit"],
  upstream_rejected: ["模型服务拒绝请求，请重试或联系管理员", "The model service rejected the request"],
  upstream_auth_failed: ["上游鉴权失败，请检查 API Key 和访问权限", "The upstream rejected authentication. Check the API key and access permissions"],
  upstream_not_found: ["上游未找到接口，请检查 API 基址和协议", "The upstream endpoint was not found. Check the API base URL and protocol"],
  upstream_rate_limited: ["上游请求达到限额，请稍后重试", "The upstream rate limit was reached. Try again later"],
  upstream_redirect: ["上游返回重定向，请填写最终 HTTPS 地址", "The upstream redirected. Enter the final HTTPS URL"],
  upstream_timeout: ["上游响应超时，请检查网络或超时设置", "The upstream timed out. Check the network or timeout setting"],
  upstream_unreachable: ["无法连接上游服务，请检查域名、HTTPS 和网络", "Could not reach the upstream. Check the domain, HTTPS and network"],
  upstream_model_list_invalid: ["上游返回的模型列表格式无效", "The upstream returned an invalid model list"],
  upstream_error: ["模型服务暂不可用", "The model service is unavailable"],
  upstream_disconnected: ["模型连接中断", "The model connection closed unexpectedly"],
  output_truncated: ["输出达到上限，当前结果不完整", "The output reached its limit and is incomplete"],
  first_timeout: ["等待模型响应超时", "Timed out waiting for the model"],
  total_timeout: ["翻译请求超时", "The translation timed out"],
  provider_key_missing: ["供应商未配置密钥", "The provider key is missing"],
  provider_key_unavailable: ["无法读取供应商密钥", "The provider key could not be read"],
  provider_missing: ["供应商不存在，请刷新列表", "The provider no longer exists. Refresh the list"],
  provider_missing_or_key_required: ["更改地址或协议时请重新输入或清除密钥", "Replace or clear the key when changing protocol or address"],
  upstream_origin_denied: ["此上游地址未被允许。请到「站点管理 → 可信域名」添加该 HTTPS origin，或在 UPSTREAM_ORIGINS 中配置后重新部署", "This upstream origin is not allowed. Add its HTTPS origin under Admin → Trusted origins, or set UPSTREAM_ORIGINS and redeploy"],
  invalid_trusted_origin: ["请输入有效的公网 HTTPS 域名（不支持 IP、端口、通配符、查询参数或本地地址）", "Enter a valid public HTTPS origin (no IP, port, wildcard, query or local host)"],
  trusted_origin_exists: ["该可信域名已存在", "This trusted origin already exists"],
  trusted_origin_missing: ["可信域名不存在，请刷新列表", "The trusted origin no longer exists. Refresh the list"],
  builtin_origin: ["内置域名由系统维护，不能修改或删除", "Built-in origins are managed by the system and cannot be changed or deleted"],
  upstream_address_denied: ["部署环境拒绝此上游地址", "The upstream address was denied"],
  speech_local: ["静态版可以用系统键盘的麦克风听写。", "In the static edition, use the microphone on your system keyboard."],
  speech_not_configured: ["此站点尚未启用语音识别。", "This site has not enabled speech recognition."],
  speech_https: ["录音需要通过 HTTPS 打开译桌。", "Open TransStack over HTTPS to record."],
  speech_unsupported: ["当前浏览器或页面无法使用麦克风录音。", "Microphone recording is unavailable on this browser or page."],
  speech_permission_denied: ["麦克风权限未开启。可在此网站的权限设置中允许访问。", "Microphone access is blocked. You can allow it in this site’s permission settings."],
  speech_no_microphone: ["未找到麦克风。请连接或启用设备。", "No microphone was found. Connect or enable a device."],
  speech_microphone_busy: ["无法打开麦克风。请检查是否被其他应用占用。", "The microphone could not be opened. Check whether another app is using it."],
  speech_interrupted: ["录音或识别已中断。请留在此页面重试。", "Recording or transcription was interrupted. Stay on this page and try again."],
  speech_changed: ["语音服务已变更，请重新确认服务。", "The speech service changed. Confirm the service again."],
  speech_empty: ["未识别到文字。请靠近麦克风再说一次。", "No speech text was recognized. Move closer to the microphone and try again."],
  speech_duration: ["录音超过 30 秒，请缩短后重录。", "The recording exceeds 30 seconds. Try a shorter recording."],
  speech_too_large: ["录音超过当前服务的大小限制，请缩短后重录。", "The recording exceeds this service’s size limit. Try a shorter recording."],
  speech_format: ["当前服务无法处理这段录音格式。可换浏览器或使用系统听写。", "This service cannot process the recording format. Try another browser or use system dictation."],
  speech_language_required: ["此服务需要在原文语言中选择可识别的语种，例如简体中文、粵語或英语。", "Choose a supported source language, such as Mandarin, Cantonese or English."],
  speech_upload_timeout: ["上传录音超时。请检查网络后重录。", "Uploading the recording timed out. Check the connection and record again."],
  speech_timeout: ["等待语音服务超时。请检查网络或稍后重试。", "The speech service timed out. Check the connection or try again later."],
  speech_upstream_auth: ["语音服务鉴权失败。请联系管理员检查服务密钥。", "The speech service rejected authentication. Ask the administrator to check its credentials."],
  speech_upstream_limit: ["语音服务限流或额度不足。请稍后重试或联系管理员。", "The speech service reached a rate or quota limit. Try again later or contact the administrator."],
  speech_upstream_failed: ["语音服务未能识别录音。请稍后重试或联系管理员。", "The speech service could not transcribe the recording. Try again later or contact the administrator."],
  speech_key_missing: ["语音服务缺少所需密钥。", "The speech service is missing required credentials."],
  speech_key_unavailable: ["无法读取语音服务密钥。", "The speech service credentials could not be read."],
  speech_transport_unavailable: ["当前部署不支持此语音接口的传输方式。", "This deployment does not support the speech provider's transport."],
  speech_model_missing: ["请填写实际上游模型 ID。", "Enter the actual upstream model ID."],
  speech_model_discovery_unsupported: ["当前语音服务不支持模型发现，请手工填写模型 ID。", "This speech provider does not support model discovery; enter the model ID manually."],
  speech_missing: ["语音配置已变更或不存在，请刷新。", "The speech configuration changed or no longer exists. Refresh and try again."],
  speech_disable_to_edit: ["请切换或关闭当前服务后编辑。配置已变更时请刷新。", "Switch or turn off the active service before editing. Refresh if the configuration changed."],
  reset_unavailable: ["重置令牌已失效", "The reset token is unavailable"],
  registration_paused: ["管理员已暂停注册", "Registration is paused"],
  last_admin: ["必须保留一名启用的管理员", "At least one active administrator is required"],
  constraint_conflict: ["保存失败，记录冲突或依赖已失效", "The record conflicts with another entry or has a missing dependency"],
  network_error: ["请求失败，请检查连接并重试", "Request failed. Check your connection and try again"],
  extensions_disabled: ["管理员已停用浏览器扩展", "The administrator has disabled browser extensions"],
  pairing_unavailable: ["配对已失效、已使用或达到设备上限。请在扩展中重新发起。", "The pairing has expired, was used, or reached the device limit. Start again in the extension."],
  device_unavailable: ["该设备已撤销、已到期或不属于当前账号，请刷新列表。", "This device was revoked, expired or belongs to another account. Refresh the list."],
  local_storage_failed: ["无法读取或保存本地资料。请检查浏览器存储权限与可用空间。", "Could not read or save browser data. Check storage permissions and available space."],
  local_network: ["浏览器无法连接供应商。请检查网络、API 地址及供应商的 CORS 设置。", "The browser could not connect to the provider. Check the connection, API URL and provider CORS settings."],
  mt_capability: ["此服务仅支持普通翻译，请更换模型或移除术语和自定义指令。", "This service only supports plain translation. Remove terms and custom instructions or change models."],
  mt_language: ["此服务未启用该语言。", "Language not enabled for this service."],
  local_model_key: ["模型缺少当前会话的 API Key，请在设置中重新填写。", "This model needs an API key for this session. Enter it in Settings."],
  local_model_rejected: ["供应商拒绝了认证，请检查 API Key 和访问权限。", "The provider rejected authentication. Check your API key and access."],
  local_endpoint: ["请输入安全且可由浏览器直连的 Chat Completions URL。", "Enter a secure Chat Completions URL reachable by your browser."],
  ocr_not_configured: ["尚未配置 OCR 服务。请到「设置 → OCR 服务」配置第三方 OCR，或配置支持图像的 AI 模型。", "No OCR service is configured. Configure a third-party provider under Settings → OCR services or configure a vision-capable AI model."],
  ocr_provider_changed: ["管理员已切换当前 OCR 服务，请刷新后重试。", "The active OCR service was changed. Refresh and try again."],
  ocr_disabled: ["此 OCR 服务未启用。", "This OCR service is not enabled."],
  ocr_forbidden: ["此账号不在该 OCR 服务的可用范围内。", "This account is not allowed to use this OCR service."],
  ocr_key_missing: ["该 OCR 服务尚未配置密钥。", "This OCR service has no configured key."],
  ocr_key_unavailable: ["无法读取该 OCR 服务的密钥。", "The OCR service key could not be read."],
  ocr_endpoint_missing: ["此 OCR 服务尚未配置服务地址。", "This OCR service has no configured endpoint."],
  ocr_endpoint_invalid: ["此 OCR 服务地址无效，请检查地址及部署环境允许的域名。", "This OCR endpoint is invalid. Check the URL and the hosts allowed by the deployment."],
  ocr_model_missing: ["此 OCR 服务尚未填写模型 ID。", "This OCR service has no configured model ID."],
  ocr_batch_limit: ["所选页数超过这批 OCR 的上限，请减少页数。", "The selected pages exceed this OCR batch limit."],
  ocr_daily_limit: ["今日 OCR 页数额度不足。", "Today's OCR page quota is insufficient."],
  ocr_image_too_large: ["渲染后的页图仍超过 OCR 大小或像素限制。", "The rendered page image still exceeds OCR size or pixel limits."],
  ocr_input_invalid: ["页图格式无效。", "The page image is invalid."],
  ocr_auth_failed: ["OCR 服务鉴权失败，请检查 API Key 和访问权限。", "OCR service authentication failed. Check the API key and access permissions."],
  ocr_upstream_limit: ["OCR 服务调用达到上限，请稍后重试。", "The OCR provider limit was reached. Try again later."],
  ocr_image_rejected: ["OCR 服务拒绝了页图，请调整旋转或清晰度后重试。", "The OCR provider rejected the page image. Adjust rotation or quality and retry."],
  ocr_timeout: ["OCR 服务响应超时，可只重试失败页。", "OCR timed out. Retry only the failed pages."],
  ocr_empty: ["OCR 没有识别出文字，请检查页图或更换路线。", "OCR found no text. Check the page image or choose another route."],
  ocr_upstream_error: ["OCR 服务暂时不可用，可只重试失败页。", "The OCR service is unavailable. Retry only the failed pages."],
  ocr_upstream_error_response: ["OCR 服务返回了无效结果。", "The OCR service returned an invalid result."],
  vision_model_unavailable: ["没有已配置且支持图像的模型，请配置 OCR 服务、添加视觉模型或联系管理员。", "No configured vision model is available. Configure an OCR service, add a vision model or contact an administrator."],
  vision_model_required: ["所选模型未声明支持图像输入。", "The selected model does not declare image input support."],
  ocr_assets: ["无法加载本机 OCR 资源，请检查静态资源后重试。", "Could not load local OCR assets. Check the static assets and try again."],
  ocr_language_assets: ["无法加载所选本机 OCR 语言包。", "Could not load the selected local OCR language data."],
  photo_prepare_failed: ["无法准备页图，请重试。", "Could not prepare the page image. Try again."],
  no_file_text: ["没有识别出文字，请调整旋转、清晰度或更换识别路线。", "No text was recognized. Adjust rotation or quality, or choose another route."],
  document_too_long: ["识别结果会使文档超过 60,000 字符上限。", "Recognition would make the document exceed the 60,000-character limit."],
  personal_invalid: ["资料文件格式或字段无效。", "The personal data file has an invalid format or fields."],
  personal_limits: ["资料文件超过记录数或字段长度限制。", "The personal data file exceeds a record or field limit."],
  personal_version: ["此版本的资料文件暂不支持。", "This personal data file version is unsupported."],
  personal_account_changed: ["目标账号或会话已变更，请重新预览。", "The destination account or session changed. Preview again."],
  personal_preview_required: ["预览已失效，请重新预览后确认。", "This preview is no longer valid. Preview the merge again."],
  body_too_large: ["文件超过可导入大小。", "The file is too large to import."],
  backend_required: ["此功能需要译桌服务器版。", "This feature requires the TransStack server edition."],
  tts_not_configured: ["尚未配置 AI 朗读服务，将使用浏览器语音。", "AI speech is not configured; browser speech will be used."],
  tts_model_not_found: ["所选 TTS 模型不可用，请刷新模型列表。", "The selected TTS model is unavailable. Refresh the model list."],
  tts_voice_not_found: ["所选 TTS 声音不可用，请重新选择声音。", "The selected TTS voice is unavailable. Choose another voice."],
  tts_unsupported: ["当前 TTS 服务不支持所请求的能力或参数。", "The TTS service does not support the requested capability or field."],
  tts_upstream_auth_failed: ["TTS 服务鉴权失败，请检查服务端密钥与权限。", "TTS authentication failed. Check the server-side key and permissions."],
  tts_upstream_not_found: ["TTS 接口或模型不存在，请检查 Base URL、路径和模型 ID。", "The TTS endpoint or model was not found. Check the base URL, path and model ID."],
  tts_upstream_rate_limited: ["TTS 服务触发限流或额度不足，请稍后重试。", "The TTS service is rate-limited or out of quota. Try again later."],
  tts_upstream_timeout: ["TTS 生成超时，可缩短文本或检查模型是否仍在加载。", "TTS generation timed out. Shorten the text or check whether the model is still loading."],
  tts_upstream_unreachable: ["无法连接 TTS 服务，请检查网络、进程和 Base URL。", "Could not reach the TTS service. Check the network, process and base URL."],
  tts_upstream_invalid_audio: ["TTS 服务返回的不是有效音频；JSON 错误不会被播放。", "The TTS service did not return valid audio; JSON errors are never played."],
  tts_upstream_response_too_large: ["TTS 返回的音频超过大小限制，请缩短文本。", "The TTS audio exceeds the size limit. Shorten the text."],
  tts_memory_exceeded: ["本地模型内存不足，请卸载其他模型、改用低内存模式或选择 Kokoro。", "The local model ran out of memory. Unload other models, use low-memory mode or choose Kokoro."],
  tts_cancelled: ["朗读已取消。", "Speech playback was cancelled."],
  tts_quota_exceeded: ["今日 TTS 请求或字符额度已用尽。", "Today's TTS request or character quota is exhausted."],
  tts_provider_disabled: ["TTS Provider 已停用或配置已变更，请刷新后重试。", "The TTS provider is disabled or changed. Refresh and try again."],
  tts_playback_blocked: ["浏览器阻止了音频播放，请再次点击朗读。", "The browser blocked audio playback. Click Read aloud again."],
};
export function humanError(error: unknown, _chinese = false) {
  void _chinese;
  const key = error instanceof ApiError ? error.code : "network_error";
  const message = messages[key] ?? messages[key.split(":", 1)[0]];
  if (message) return label(message[0], message[1]);
  return label("操作失败", "Request failed") + " (" + key + ")";
}
