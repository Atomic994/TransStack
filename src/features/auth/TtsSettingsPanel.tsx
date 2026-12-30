import { useEffect, useMemo, useState } from "react";
import { Pause, Play, RotateCw, Square, Volume2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { label as l } from "@/i18n/ui";
import { localEdition } from "@/deployment";
import { ApiError, api, humanError } from "@/lib/api";
import { HelpHint } from "@/components/common/HelpHint";
import type { Identity, Preferences } from "../../../shared/contracts";
import type { TtsProviderProfile } from "../../../shared/tts";
import { useTtsPlayback } from "@/features/tts/useTtsPlayback";
import SpeechPreview from "./SpeechPreview";
import WebStandaloneTtsSettings from "./WebStandaloneTtsSettings";

type Catalog = { enabled: boolean; providers: TtsProviderProfile[] };

export default function TtsSettingsPanel({
  values, update, voices, user,
}: {
  values: Preferences;
  update: (change: Partial<Preferences>) => Promise<boolean>;
  voices: SpeechSynthesisVoice[];
  user: Identity;
}) {
  const { t } = useTranslation();
  const [catalog, setCatalog] = useState<Catalog>();
  const [catalogError, setCatalogError] = useState("");
  const [sample, setSample] = useState(l("这是译桌统一语音能力的试听文本。", "This is a preview of TransStack speech."));
  const playback = useTtsPlayback({ preferences: values, userId: user.id, voices });
  const profile = catalog?.providers[0];
  const connectedAvailable = !localEdition && catalog?.enabled === true && Boolean(profile);
  const enabled = values.ttsEnabled !== false;
  const connectedSelected = enabled && values.ttsProvider === "connected" && connectedAvailable;
  const standaloneSelected = enabled && values.ttsProvider === "standalone";
  const formats = useMemo(() => profile?.capabilities.formats ?? (["wav"] as Preferences["ttsFormat"][]), [profile]);
  const model = profile?.models.includes(values.ttsModel) ? values.ttsModel : profile?.models[0] ?? "";
  const voice = profile?.voices.includes(values.ttsVoice) ? values.ttsVoice : profile?.voices[0] ?? "";

  useEffect(() => {
    if (!enabled || localEdition) return;
    const controller = new AbortController();
    api<Catalog>("/tts/options", { signal: controller.signal }).then(value => {
      setCatalog(value);
    }).catch(error => { if (!controller.signal.aborted) setCatalogError(humanError(error)); });
    return () => controller.abort();
  }, [enabled]);
  useEffect(() => {
    if (!connectedSelected || !profile || formats.includes(values.ttsFormat)) return;
    if (formats[0]) void update({ ttsFormat: formats[0] });
  }, [connectedSelected, formats, profile, update, values.ttsFormat]);
  useEffect(() => {
    if (connectedSelected && profile && values.ttsServiceId !== profile.id) {
      void update({ ttsServiceId: profile.id });
    }
  }, [connectedSelected, profile, update, values.ttsServiceId]);
  useEffect(() => {
    if (connectedSelected && profile && !profile.capabilities.voices && values.ttsVoice) {
      void update({ ttsVoice: "" });
    }
  }, [connectedSelected, profile, update, values.ttsVoice]);

  return <>
    <div className="surface settings-card form-stack">
      <h3>{l("朗读与 TTS Provider", "Reading & TTS provider")}</h3>
      <p className="muted">
        {l("浏览器系统语音始终可用且不产生云端费用。AI 朗读只在你点击朗读后发送文本，不自动朗读或上传网页。",
          "Browser system speech is always available at no cloud cost. AI speech sends text only after you click Read aloud and never reads or uploads pages automatically.")}
      </p>
      <label className="check"><input type="checkbox" checked={values.ttsEnabled !== false}
        onChange={event => {
          if (!event.target.checked) playback.stop();
          void update({ ttsEnabled: event.target.checked });
        }} />
        {l("启用 AI 朗读（关闭时始终使用浏览器语音）", "Enable AI speech (browser speech is always used when off)")}</label>
      {enabled && <>
        <label>{l("默认朗读方式", "Default reading method")}
          <select value={connectedSelected ? "connected" : standaloneSelected ? "standalone" : "browser"} onChange={event => {
            const provider = event.target.value === "connected" && connectedAvailable ? "connected"
              : event.target.value === "standalone" ? "standalone" : "browser";
            void update({
              ttsProvider: provider, ttsEnabled: provider === "browser" ? values.ttsEnabled : true,
              ...(provider === "connected" && model ? { ttsModel: model } : {}),
              ...(provider === "connected" && profile?.capabilities.voices && voice ? { ttsVoice: voice } : {}),
            });
          }}>
            <option value="browser">{l("浏览器 SpeechSynthesis（免费兜底）", "Browser SpeechSynthesis (free fallback)")}</option>
            {connectedAvailable && <option value="connected">{profile?.name} · {profile?.provider}</option>}
            <option value="standalone">{l("Standalone TTS（当前浏览器直连）", "Standalone TTS (direct from this browser)")}</option>
          </select>
        </label>
        {(connectedSelected || standaloneSelected) &&
          <p className="notice">{l("AI 合成语音可能产生费用。只有点击朗读或试听后才会发送当前文本，不会自动播放。",
            "AI-generated speech may cost money. The current text is sent only after you click Read or Play and is never autoplayed.")}</p>}
        {!localEdition && catalog && !connectedAvailable && <p className="muted">
          {l("当前实例未启用 Connected TTS。管理员可在站点管理中配置 OpenAI-compatible、oMLX 或云端 Provider。",
            "Connected TTS is not enabled on this instance. An administrator can configure OpenAI-compatible, oMLX or cloud providers in site administration.")}
        </p>}
        {catalogError && <p className="notice error" role="alert">{catalogError}</p>}
        {connectedSelected && profile && <>
          <label>{l("TTS 模型", "TTS model")}<select value={model} onChange={event => void update({ ttsModel: event.target.value })}>
            {profile.models.map(item => <option key={item} value={item}>{item}</option>)}
          </select></label>
          {profile.capabilities.voices && <label>{l("声音", "Voice")}<select value={voice}
            onChange={event => void update({ ttsVoice: event.target.value })}>
            {profile.voices.map(item => <option key={item} value={item}>{item}</option>)}
          </select></label>}
          <label>{l("输出格式", "Output format")}<select value={formats.includes(values.ttsFormat) ? values.ttsFormat : formats[0]}
            onChange={event => void update({ ttsFormat: event.target.value as Preferences["ttsFormat"] })}>
            {formats.map(item => <option key={item} value={item}>{item.toUpperCase()}</option>)}
          </select></label>
          {values.ttsLanguage && !profile.capabilities.languages && <p className="notice">
            {l("此 Connected Provider 未声明支持 language 字段；发送该字段会返回 tts_unsupported:language。清空默认朗读语言可由模型自动识别。",
              "This Connected Provider does not declare language support; sending it returns tts_unsupported:language. Clear the default reading language to let the model auto-detect.")}
          </p>}
        </>}
        {standaloneSelected &&
          <WebStandaloneTtsSettings userId={user.id} values={values} update={update} />}
        {(connectedSelected || standaloneSelected) && <>
          <label>{l("默认朗读语言", "Default reading language")}<input value={values.ttsLanguage} maxLength={20}
            placeholder="zh-CN / en / ja / ko" onChange={event => void update({ ttsLanguage: event.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={values.ttsAllowCloud}
            onChange={event => void update({ ttsAllowCloud: event.target.checked })} />
            {l("允许将朗读文本发送到云端或 OpenAI 兼容服务", "Allow reading text to be sent to a cloud or OpenAI-compatible provider")}</label>
          <label className="check"><input type="checkbox" checked={values.ttsFallbackBrowser}
            onChange={event => void update({ ttsFallbackBrowser: event.target.checked })} />
            {l("AI 朗读失败时回退到浏览器语音", "Fall back to browser speech when AI speech fails")}</label>
          <label className="check"><input type="checkbox" checked={values.ttsCacheEnabled}
            onChange={event => void update({ ttsCacheEnabled: event.target.checked })} />
            {l("在当前设备缓存合成音频（不跨账号、不上传服务器）", "Cache synthesized audio on this device (not shared across accounts or uploaded)")}</label>
          {values.ttsCacheEnabled && <label>{l("音频缓存上限（MB）", "Audio cache limit (MB)")}<input type="number" min={8} max={256} step={8}
            value={values.ttsCacheLimitMb} onChange={event => void update({
              ttsCacheLimitMb: Math.max(8, Math.min(256, Number(event.target.value) || 64)),
            })} /></label>}
          <label className="check"><input type="checkbox" checked={values.ttsLowMemory}
            onChange={event => void update({ ttsLowMemory: event.target.checked })} />
            {l("低内存模式（短句、串行生成、不预生成）", "Low-memory mode (shorter sentences, serial generation, no prefetch)")}</label>
          {values.ttsCacheEnabled && <div className="control-row">
            <button type="button" onClick={() => void playback.clearCache()}>{l("清除此设备音频缓存", "Clear this device's audio cache")}</button>
          </div>}
          <label>{l("TTS 试听文本", "TTS preview text")}<textarea rows={3} maxLength={1000} value={sample}
            onChange={event => setSample(event.target.value)} /></label>
          <div className="control-row">
            <button type="button" className="primary" disabled={!sample.trim() || playback.speaking}
              onClick={() => void playback.play(sample, document.documentElement.lang || navigator.language)}>
              <Volume2 size={16} aria-hidden="true" />{l("试听 AI 语音", "Play AI speech")}</button>
            {playback.status === "playing" && <button type="button" onClick={playback.pause}><Pause size={16} />{l("暂停", "Pause")}</button>}
            {playback.status === "paused" && <button type="button" onClick={playback.resume}><Play size={16} />{l("继续", "Resume")}</button>}
            {playback.speaking && <button type="button" onClick={playback.stop}><Square size={16} />{l("停止", "Stop")}</button>}
            {["completed", "error"].includes(playback.status) && <button type="button" onClick={playback.replay}><RotateCw size={16} />{l("重播", "Replay")}</button>}
          </div>
          <p className="muted" role="status" aria-live="polite">
            {playback.status === "loading" ? l("正在生成音频…", "Generating audio…")
              : playback.status === "playing" ? l("正在播放", "Playing")
                : playback.status === "paused" ? l("已暂停", "Paused")
                  : playback.status === "completed" ? l("播放完成", "Playback completed") : ""}
          </p>
          {playback.error && <p className="notice error" role="alert">{humanError(new ApiError(400, playback.error), false)}</p>}
        </>}
      </>}
    </div>

    <div className="surface settings-card form-stack">
      <h3>{t("v3.settings.groups.voice")}</h3>
      <div className="field-block">
        <div className="field-head">
          <label htmlFor="speech-voice">{t("v3.settings.voice")}</label>
          <HelpHint
            label={l("查看语音隐私说明", "About speech privacy")}
            summary={l("浏览器朗读可能使用网络语音服务。", "Browser speech playback may use an online voice service.")}>
            <p>{t("v3.settings.speechPrivacy")} {l("文本会交给浏览器或系统选择的语音合成服务处理。", "Text is handled by the speech synthesis service selected by your browser or operating system.")}</p>
          </HelpHint>
        </div>
        <select id="speech-voice" value={values.speechVoice} onChange={event => void update({ speechVoice: event.target.value })}>
          <option value="">{t("v3.settings.autoVoice")}</option>
          {values.speechVoice && !voices.some(voice => voice.voiceURI === values.speechVoice) &&
            <option value={values.speechVoice}>{t("v3.speechPreview.savedVoiceUnavailable")}</option>}
          {voices.map(voice => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} · {voice.lang}</option>)}
        </select>
      </div>
      {!voices.length && <p className="muted">{t("v3.settings.noVoices")}</p>}
      <label>{t("v3.settings.speechRate")}<select value={values.speechRate}
        onChange={event => void update({ speechRate: Number(event.target.value) })}>
        {[0.5, 0.75, 1, 1.25, 1.5, 2].map(speed => <option key={speed} value={speed}>{speed}</option>)}
      </select></label>
      <SpeechPreview key={user.id} voices={voices} voiceId={values.speechVoice} rate={values.speechRate} />
    </div>
  </>;
}
