import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isChineseUi, label } from "@/i18n/ui";
import { Link } from "react-router-dom";
import { localEdition } from "@/deployment";
import { HelpHint } from "@/components/common/HelpHint";
import { useSession } from "@/features/auth/session";
import LanguagePairPicker from "@/features/translate/components/LanguagePairPicker";
import { requestTranslation, type Result } from "@/features/translate/services/requestTranslation";
import { humanError } from "@/lib/api";
import { createRequestId } from "@/lib/requestId";
import type { Label } from "./components";
import { TextPreview } from "./PreviewButton";
import { useCatalog } from "./catalog";
import { useAutoGrow } from "../translate/hooks/useAutoGrow";
import type { PublicModel, TranslationRequest } from "../../../shared/contracts";

export default function ComparePage() {
  const { i18n } = useTranslation();
  const chinese = isChineseUi(i18n.language);
  const l: Label = label;
  const { prefs } = useSession();
  const { catalog, failure, refresh } = useCatalog(chinese);
  const [source, setSource] = useState(prefs.sourceLanguage);
  const [target, setTarget] = useState(prefs.targetLanguage);
  const [text, setText] = useState("");
  const [selection, setSelection] = useState<string[]>([]);
  const [results, setResults] = useState<Record<string, Result>>({});
  const [notice, setNotice] = useState("");
  const requests = useRef(new Map<string, AbortController>());
  useEffect(() => {
    const active = requests.current;
    return () => {
      for (const controller of active.values()) controller.abort();
      active.clear();
    };
  }, []);

  const models = useMemo(() => (catalog?.models ?? []).filter(model => selection.includes(model.id)), [catalog, selection]);
  const sourceRef = useAutoGrow(text);
  const maxModels = Math.min(3, catalog?.quota.concurrency ?? 2);
  const maxInput = Math.min(catalog?.site.maxInput ?? 10_000, ...models.map(model => model.maxInput));
  const chars = useMemo(() => [...text].length, [text]);
  const running = Object.values(results).some(result => result.status === "running");
  const lacksQuota = !!catalog && (models.length > catalog.quota.requests || chars * models.length > catalog.quota.chars);
  const ready = models.length >= 2 && models.length <= maxModels && text.trim() && chars <= maxInput && !lacksQuota;

  function reset() {
    setResults({});
    setNotice("");
  }

  async function run(model: PublicModel, input: Omit<TranslationRequest, "requestId" | "modelId">) {
    if (requests.current.has(model.id)) return;
    const controller = new AbortController();
    requests.current.set(model.id, controller);
    try {
      await requestTranslation({ ...input, modelId: model.id, requestId: createRequestId() }, controller.signal, update => {
        if (requests.current.get(model.id) === controller) setResults(values => ({ ...values, [model.id]: update }));
      });
    } finally {
      if (requests.current.get(model.id) === controller) requests.current.delete(model.id);
    }
  }

  function compare() {
    if (!ready || requests.current.size) return;
    reset();
    const input = { text, sourceLanguage: source, targetLanguage: target, saveHistory: false };
    void Promise.all(models.map(model => run(model, input))).then(() => refresh());
  }

  return <section className="page-stack">
    <div className="heading-with-help">
      <h1>{l("多模型对照", "Compare models")}</h1>
      <HelpHint
        label={l("查看多模型对照说明", "About model comparison")}
        summary={l("选择 2–3 个模型对照同一份原文。", "Compare the same source text across two or three models.")}>
        <p>{localEdition
          ? l("每个直连模型都会分别收到这份原文，结果独立显示。", "Each browser-connected model receives the source text separately and shows its own result.")
          : l("每个公共模型单独收到原文、计入额度并显示结果。", "Each public model receives the text separately, uses its own request quota and shows its own result.")}</p>
      </HelpHint>
    </div>
    {failure && <p className="notice error" role="alert">{failure} <button onClick={() => void refresh()}>{l("刷新模型", "Refresh models")}</button></p>}
    {catalog && maxModels < 2 && <p className="notice" role="status">{l("此账号的并发上限为 1。管理员可以提高上限以启用对照。", "This account has one concurrent request. An administrator can raise the limit to enable comparison.")}</p>}
    {catalog && catalog.models.length < 2 && <p className="notice" role="status">{localEdition
      ? <Link to="/settings?section=translation">{l("在设置中添加至少两个直连模型。", "Add at least two browser-connected models in Settings.")}</Link>
      : l("对照需要至少两个启用的公共模型。", "Comparison needs at least two enabled public models.")}</p>}
    <fieldset className="surface settings-card form-stack" disabled={running || maxModels < 2}>
      <legend>{l("对照模型", "Models to compare")} · {models.length}/{maxModels}</legend>
      {catalog?.models.map(model => <label className="check" key={model.id}><input type="checkbox" checked={selection.includes(model.id)}
        disabled={!selection.includes(model.id) && models.length >= maxModels} onChange={event => {
          const ids = models.map(item => item.id);
          setSelection(event.target.checked ? [...ids, model.id] : ids.filter(id => id !== model.id));
          reset();
        }} />{model.displayName}</label>)}
    </fieldset>
    <div className="surface">
      <LanguagePairPicker source={source} target={target} recentSource={prefs.recentSource} recentTarget={prefs.recentTarget} disabled={running}
        onSourceChange={value => { setSource(value); reset(); }} onTargetChange={value => { setTarget(value); reset(); }} />
      <label className="translation-panel"><span className="sr-only">{l("原文", "Source text")}</span>
        <textarea ref={sourceRef} rows={5} dir="auto" disabled={running} maxLength={20_000} value={text}
          onChange={event => { setText(event.target.value); reset(); }} />
      </label>
    </div>
    <p className={chars > maxInput ? "over-limit" : "muted"}>{chars.toLocaleString()} / {maxInput.toLocaleString()}</p>
    {lacksQuota && <p className="notice" role="status">{l("今日剩余额度不足以运行这些模型。", "Today's remaining quota cannot cover all selected models.")}</p>}
    <div className="control-row">
      <button className="primary" disabled={!ready || running} onClick={compare}>{l("开始对照", "Compare translations")}</button>
      {running && <button onClick={() => { for (const controller of requests.current.values()) controller.abort(); }}>{l("全部停止", "Stop all")}</button>}
    </div>
    {notice && <p className="notice" role="status">{notice}</p>}
    {Object.keys(results).length > 0 && <div className="compare-grid">
      {models.map(model => {
        const result = results[model.id];
        if (!result) return null;
        const state = { running: l("翻译中…", "Translating…"), done: l("已完成", "Complete"), cancelled: l("已停止", "Stopped"),
          preview: "", error: l("失败", "Failed"), truncated: l("输出截断", "Output truncated") }[result.status];
        return <article className="surface settings-card page-stack" key={model.id}>
          <h2>{model.displayName}</h2>
          <p className="muted" role="status">{state}{result.elapsed !== undefined && ` · ${(result.elapsed / 1000).toFixed(2)} s`}</p>
          <textarea rows={7} readOnly dir="auto" aria-label={model.displayName + " " + l("译文", "translation")} value={result.output} />
          {result.failure && result.status !== "cancelled" && <p className="notice error">{humanError(result.failure, chinese)}</p>}
          <div className="control-row">
            {result.status === "running" && <button onClick={() => requests.current.get(model.id)?.abort()}>{l("停止", "Stop")}</button>}
            {["cancelled", "truncated", "error"].includes(result.status) && <button disabled={running} onClick={() => {
              void run(model, result.input).then(() => refresh());
            }}>{l("重试此模型", "Retry this model")}</button>}
            {result.output && <button onClick={() => void navigator.clipboard.writeText(result.output)
              .then(() => setNotice(l("已复制译文", "Translation copied")))
              .catch(() => setNotice(l("无法访问剪贴板", "Clipboard unavailable")))}>{l("复制", "Copy")}</button>}
            {result.status === "done" && <TextPreview text={result.output} name={"translation-" + model.id.slice(0, 8) + ".txt"}>{l("预览 TXT", "Preview TXT")}</TextPreview>}
          </div>
        </article>;
      })}
    </div>}
  </section>;
}
