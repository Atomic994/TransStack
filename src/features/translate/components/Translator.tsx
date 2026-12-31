import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Clipboard, Copy, Pause, Play, RotateCw, SlidersHorizontal, Square, Star, Volume2, X } from "lucide-react";
import { Popover } from "radix-ui";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { isChineseUi, label as uiLabel } from "@/i18n/ui";
import { LANGUAGES } from "@/constants/languages";
import { useSession } from "@/features/auth/session";
import { ApiError, humanError } from "@/lib/api";
import { personalRequest } from "@/lib/personalRequest";
import { localEdition } from "@/deployment";
import { defaultDomain, domainName } from "@/lib/domainName";
import { createRequestId } from "@/lib/requestId";
import { detectLanguage } from "../../../../shared/language";
import type { Domain, HistoryItem, PublicModel, TranslationRequest } from "../../../../shared/contracts";
import { builtinActions, type UserAction } from "../../../../shared/learning";
import type { LineStructure } from "../../../../shared/textLayout";
import { useAutoGrow } from "../hooks/useAutoGrow";
import useTranslate from "../hooks/useTranslate";
import type { Result } from "../services/requestTranslation";
import {
  applyIncremental, contentKey, planLayout, rememberAligned, reflowFormatOnly, type LineMemory,
} from "../services/translationMemory";
import LanguagePairPicker from "./LanguagePairPicker";
import VoiceInput from "./VoiceInput";
import { useTtsPlayback } from "@/features/tts/useTtsPlayback";

const SafeMarkdown = lazy(() => import("@/features/learning/SafeMarkdown"));
const DictionaryPanel = lazy(() => import("@/features/learning/DictionaryPanel"));

interface Catalog {
  models: PublicModel[]; defaultId: string | null; defaultFallback: boolean;
  site: { maxInput: number; autoTranslate: boolean; history?: boolean };
}

type TranslationConfig = {
  sourceLanguage: string; targetLanguage: string; domainId: string; actionId: string; modelId: string;
};

function resultMatches(result: Result | null, config: TranslationConfig): result is Result {
  return Boolean(result && result.input.sourceLanguage === config.sourceLanguage &&
    result.input.targetLanguage === config.targetLanguage && result.input.domainId === config.domainId &&
    result.input.actionId === config.actionId && (!result.modelId || result.modelId === config.modelId));
}

function iconLabel(label: string) { return { "aria-label": label, title: label }; }

export default function Translator({ restored }: { restored?: HistoryItem }) {
  const { i18n, t } = useTranslation();
  const zh = isChineseUi(i18n.language);
  const dir = i18n.dir() === "rtl" ? "rtl" : "ltr";
  const l = uiLabel;
  const { user, prefs, save } = useSession();
  const navigate = useNavigate();
  const optionsPanel = useRef<HTMLDivElement>(null);
  const newPromptTemplate = "__new_prompt_template__";
  const [text, setText] = useState(restored?.source_text ?? "");
  const [sourceLanguage, setSource] = useState(restored?.source_language ?? prefs.sourceLanguage);
  const [targetLanguage, setTarget] = useState(restored?.target_language ?? prefs.targetLanguage);
  const [preferredModel, setPreferredModel] = useState(restored?.model_id ?? prefs.modelId);
  const [domainId, setDomain] = useState(restored?.domain_id ?? "general");
  const [actionId, setAction] = useState(restored?.action_id ?? "builtin-translate");
  const [viewingHistory, setViewingHistory] = useState(Boolean(restored));
  const [loadedActions, setActions] = useState<UserAction[]>();
  const [markdown, setMarkdown] = useState(false);
  const [selection, setSelection] = useState<{ word: string; context: string; language: string }>();
  const [dictionary, setDictionary] = useState<{ word: string; context: string; language: string }>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [domains, setDomains] = useState<Domain[]>([]);
  const [notice, setNotice] = useState("");
  const [limitDismissed, setLimitDismissed] = useState(false);
  const [composition, setComposition] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceReview, setVoiceReview] = useState(false);
  const voiceBarrier = useRef({ busy: false, review: false });
  const voiceDraftRevision = useRef(0);
  const lastEscape = useRef(0);
  const lastRequest = useRef({ key: "", time: 0 });
  const mounted = useRef(true);
  const { result, start, stop, clear, setResult } = useTranslate(restored);
  const textRef = useRef(text);
  textRef.current = text;
  const resultRef = useRef(result);
  resultRef.current = result;
  const memory = useRef<LineMemory>(new Map());
  const memorySignature = useRef("");
  const running = result?.status === "running";
  const catalogRevision = useRef(0);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (signal?.aborted || !mounted.current) return;
    const revision = ++catalogRevision.current;
    try {
      const data = await personalRequest<Catalog>("/models", { signal });
      if (revision === catalogRevision.current && !signal?.aborted && mounted.current) setCatalog(data);
    } catch (error) {
      if (revision === catalogRevision.current && !signal?.aborted && mounted.current) throw error;
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    const request = new AbortController();
    Promise.resolve().then(() => refresh(request.signal)).catch(error => { if (!request.signal.aborted) setNotice(humanError(error, zh)); });
    personalRequest<Domain[]>("/domains", { signal: request.signal }).then(setDomains).catch(() => {});
    personalRequest<UserAction[]>("/actions", { signal: request.signal }).then(setActions).catch(() => {});
    return () => { mounted.current = false; request.abort(); };
  }, [refresh, zh]);
  useEffect(() => {
    if (!("speechSynthesis" in window)) return;
    const speech = window.speechSynthesis;
    const update = () => setVoices(speech.getVoices());
    const timer = window.setTimeout(update, 0);
    speech.addEventListener("voiceschanged", update);
    return () => { window.clearTimeout(timer); speech.removeEventListener("voiceschanged", update); speech.cancel(); };
  }, []);
  const tts = useTtsPlayback({ preferences: prefs, userId: user.id, voices });
  useEffect(() => {
    if (tts.error) setNotice(humanError(new ApiError(400, tts.error), zh));
  }, [tts.error, zh]);

  const actions = loadedActions ?? [];
  const builtin = builtinActions.some(action => action.id === actionId);
  const customAction = actions.find(action => action.id === actionId);
  const effectiveAction = builtin || customAction ? actionId : "builtin-translate";
  const configuredActionModel = customAction?.model_id
    ?? (builtin ? prefs.templateModels?.[actionId] : null);
  const actionModel = catalog?.models.some(item => item.id === configuredActionModel) ? configuredActionModel : undefined;
  const requestedModel = actionModel || preferredModel;
  const modelId = catalog?.models.some(model => model.id === requestedModel) ? requestedModel : catalog?.defaultId ?? "";
  const model = catalog?.models.find(model => model.id === modelId);
  const max = Math.min(catalog?.site.maxInput ?? 10_000, model?.maxInput ?? 10_000);
  const chars = useMemo(() => [...text].length, [text]);
  const overflow = chars - max;
  const showLimitBar = overflow > 0 && !limitDismissed;
  const sourceRef = useAutoGrow(text);
  const outputRef = useAutoGrow(result?.output ?? "", !markdown);
  const detected = useMemo(() => sourceLanguage === "auto" ? detectLanguage(text) : sourceLanguage, [sourceLanguage, text]);
  const cacheSignature = useMemo(() => JSON.stringify([sourceLanguage, targetLanguage, modelId, domainId, effectiveAction]),
    [sourceLanguage, targetLanguage, modelId, domainId, effectiveAction]);
  const sourceKey = useMemo(() => contentKey(text), [text]);
  const resultText = result?.input.text;
  const resultKey = useMemo(() => resultText === undefined ? undefined : contentKey(resultText), [resultText]);
  const requestKey = useMemo(() => JSON.stringify([sourceKey, sourceLanguage, targetLanguage, modelId, domainId, effectiveAction]),
    [sourceKey, sourceLanguage, targetLanguage, modelId, domainId, effectiveAction]);
  const stale = result && (resultKey !== sourceKey || result.input.sourceLanguage !== sourceLanguage ||
    result.input.targetLanguage !== targetLanguage || !viewingHistory && result.modelId && result.modelId !== modelId ||
    result.input.domainId !== domainId || result.input.actionId !== actionId);
  const ready = Boolean(modelId && text.trim() && chars <= max && !composition && !voiceBusy && (builtin || loadedActions));
  const modelNameFallback = model?.displayName ?? "";
  const siteHistory = catalog?.site.history !== false;

  const launch = useCallback((isAuto = false, confirmedVoice = false) => {
    if (!ready || voiceBarrier.current.busy || (voiceBarrier.current.review && !confirmedVoice) ||
        (isAuto && lastRequest.current.key === requestKey)) return;
    if (confirmedVoice && voiceBarrier.current.review) {
      voiceBarrier.current.review = false;
      setVoiceReview(false);
    }
    setViewingHistory(false);
    if (actionId !== effectiveAction) setAction(effectiveAction);
    lastRequest.current = { key: requestKey, time: Date.now() };
    setNotice("");
    setSelection(undefined);
    const sourceText = text;
    const config: TranslationConfig = { sourceLanguage, targetLanguage, domainId, actionId: effectiveAction, modelId };
    const fullInput: TranslationRequest = {
      requestId: createRequestId(), text: sourceText, sourceLanguage, targetLanguage, modelId, domainId,
      actionId: effectiveAction, saveHistory: prefs.historyEnabled,
    };
    const previous = resultRef.current;
    const matchedPrevious = resultMatches(previous, config) ? previous : null;
    const reflowToCurrentText = (baseText: string, output: string) => {
      const latest = textRef.current;
      if (latest === baseText || contentKey(latest) !== contentKey(baseText)) return null;
      const reflowed = reflowFormatOnly(baseText, output, latest);
      return reflowed ? { text: latest, output: reflowed.output, lineStructure: reflowed.lineStructure } : null;
    };
    const syncMemory = () => {
      if (memorySignature.current === cacheSignature) return;
      memory.current.clear();
      memorySignature.current = cacheSignature;
    };
    let requested = false;
    const run = async () => {
      syncMemory();
      const forceFresh = !isAuto && matchedPrevious?.status === "done" &&
        contentKey(matchedPrevious.input.text) === contentKey(sourceText);
      if (effectiveAction === "builtin-translate" && !forceFresh && sourceText.trim()) {
        const plan = planLayout(memory.current, sourceText);
        const expectedLines = plan.layout.translatable.length;
        if (plan.reused > 0 && plan.missing.length === 0 && matchedPrevious) {
          const sameContent = contentKey(matchedPrevious.input.text) === contentKey(sourceText);
          setResult({
            input: { ...fullInput, requestId: matchedPrevious.input.requestId },
            output: plan.output,
            status: "done",
            modelName: matchedPrevious.modelName || modelNameFallback,
            modelId: matchedPrevious.modelId ?? modelId,
            detected: matchedPrevious.detected ?? (sourceLanguage === "auto" ? detectLanguage(sourceText) : sourceLanguage),
            historyId: sameContent ? matchedPrevious.historyId : undefined,
            favorite: sameContent ? matchedPrevious.favorite : false,
            elapsed: sameContent ? matchedPrevious.elapsed : undefined,
            ttftMs: sameContent ? matchedPrevious.ttftMs : undefined,
            format: matchedPrevious.format ?? "text",
            lineStructure: { aligned: true, expectedLines, actualLines: expectedLines },
          });
          return;
        }
        if (plan.reused > 0 && plan.missing.length > 0) {
          const subsetText = plan.missing.map(index => plan.layout.lines[index].core.trim()).join("\n");
          const subsetInput: TranslationRequest = {
            ...fullInput, requestId: createRequestId(), text: subsetText, saveHistory: false,
          };
          const transform = (update: Result): Result => {
            const applied = applyIncremental(plan, update.output);
            if (update.status === "running") {
              return {
                ...update,
                input: { ...fullInput, requestId: subsetInput.requestId },
                output: applied.output,
                modelName: update.modelName || matchedPrevious?.modelName || modelNameFallback,
                modelId: update.modelId || matchedPrevious?.modelId || modelId,
                detected: sourceLanguage === "auto" ? detectLanguage(sourceText) : sourceLanguage,
                historyId: undefined,
                favorite: false,
                lineStructure: undefined,
              };
            }
            let output = applied.output;
            let resultText = sourceText;
            const actualLines = applied.values.filter((value, index) =>
              plan.layout.lines[index].core && value && value.trim()).length;
            let lineStructure: LineStructure = {
              aligned: update.status === "done" && applied.aligned && update.lineStructure?.aligned !== false,
              expectedLines,
              actualLines,
            };
            const reflowed = reflowToCurrentText(sourceText, output);
            if (reflowed) {
              output = reflowed.output;
              resultText = reflowed.text;
              lineStructure = reflowed.lineStructure;
            }
            return {
              ...update,
              input: { ...fullInput, requestId: subsetInput.requestId, text: resultText },
              output,
              modelName: update.modelName || matchedPrevious?.modelName || modelNameFallback,
              modelId: update.modelId || matchedPrevious?.modelId || modelId,
              detected: sourceLanguage === "auto" ? detectLanguage(resultText) : sourceLanguage,
              historyId: undefined,
              favorite: false,
              lineStructure,
            };
          };
          requested = true;
          const final = await start(subsetInput, transform);
          if (final?.status === "done") {
            if (prefs.historyEnabled && siteHistory) {
              try {
                let historyId: string | undefined;
                if (localEdition) {
                  const { saveLocalHistory } = await import("../services/localTranslation");
                  historyId = await saveLocalHistory(final);
                } else {
                  const saved = await personalRequest<{ id: string }>("/history/save", { method: "POST", body: {
                    requestId: final.input.requestId, sourceText: final.input.text, outputText: final.output,
                    sourceLanguage: final.input.sourceLanguage, targetLanguage: final.input.targetLanguage,
                    detectedLanguage: final.detected, modelName: final.modelName,
                    actionId: final.input.actionId ?? "builtin-translate", domainId: final.input.domainId ?? "general",
                    format: final.format ?? "text",
                  } });
                  historyId = saved.id;
                }
                if (historyId) {
                  setResult(current => current?.input.requestId === final.input.requestId && current.status === "done"
                    ? { ...current, historyId } : current);
                }
              } catch (error) {
                if (mounted.current) setNotice(humanError(error, zh));
              }
            }
          }
          return;
        }
      }
      const transform = (update: Result): Result => {
        if (update.status !== "done") return update;
        const reflowed = reflowToCurrentText(update.input.text, update.output);
        return reflowed ? {
          ...update, input: { ...update.input, text: reflowed.text }, output: reflowed.output,
          lineStructure: reflowed.lineStructure,
        } : update;
      };
      requested = true;
      await start(fullInput, transform);
    };
    void run().then(() => requested ? refresh() : undefined).catch(() => {});
  }, [ready, requestKey, start, text, sourceLanguage, targetLanguage, modelId, domainId, actionId, effectiveAction,
    prefs.historyEnabled, refresh, cacheSignature, modelNameFallback, siteHistory, zh, setResult]);
  useEffect(() => {
    if (viewingHistory || voiceReview || !ready || !prefs.autoTranslate || !catalog?.site.autoTranslate || lastRequest.current.key === requestKey) return;
    const delay = Math.max(350, 1000 - (Date.now() - lastRequest.current.time));
    const timer = window.setTimeout(() => launch(true), delay);
    return () => clearTimeout(timer);
  }, [viewingHistory, voiceReview, ready, launch, requestKey, prefs.autoTranslate, catalog?.site.autoTranslate]);
  const completedInput = result?.status === "done" ? result.input : undefined;
  const completedOutput = result?.status === "done" ? result.output : undefined;
  const completedModel = result?.modelId;
  // Seed once for completed requests, restored history and format-only edits.
  useLayoutEffect(() => {
    if (!completedOutput || completedInput?.actionId !== "builtin-translate") return;
    if (completedInput.sourceLanguage !== sourceLanguage || completedInput.targetLanguage !== targetLanguage ||
        completedInput.domainId !== domainId || (completedModel && completedModel !== modelId)) return;
    if (memorySignature.current !== cacheSignature) {
      memory.current.clear();
      memorySignature.current = cacheSignature;
    }
    rememberAligned(memory.current, completedInput.text, completedOutput);
  }, [completedInput, completedOutput, completedModel, cacheSignature, sourceLanguage, targetLanguage, domainId, modelId]);

  const label = (code: string) => {
    const language = LANGUAGES.find(language => language.code === code);
    return language ? t(language.i18nKey, { defaultValue: language.nativeName }) : code;
  };
  function persist(update: Parameters<typeof save>[0]) { void save(update).catch(error => setNotice(humanError(error, zh))); }
  function editText(value: string) {
    if (value === text) return;
    textRef.current = value;
    voiceDraftRevision.current++;
    const nextKey = contentKey(value);
    const formatOnly = nextKey === sourceKey;
    setViewingHistory(false);
    setSelection(undefined);
    setLimitDismissed(false);
    if (formatOnly) {
      if (running) {
        setText(value);
        return;
      }
      if (result?.status === "done" && resultKey === sourceKey) {
        const config: TranslationConfig = { sourceLanguage, targetLanguage, domainId, actionId: effectiveAction, modelId };
        const reflowed = resultMatches(result, config) ? reflowFormatOnly(result.input.text, result.output, value) : null;
        if (reflowed) {
          lastRequest.current = { key: JSON.stringify([nextKey, sourceLanguage, targetLanguage, modelId, domainId, effectiveAction]), time: Date.now() };
          setResult({ ...result, input: { ...result.input, text: value }, output: reflowed.output, lineStructure: reflowed.lineStructure });
          setText(value);
          return;
        }
      }
    }
    if (running) stop();
    setText(value);
  }
  function clearWorkspace() {
    memory.current.clear();
    memorySignature.current = "";
    editText("");
    clear();
  }
  function showOverLimit() {
    const input = sourceRef.current;
    if (!input) return;
    let boundary = 0;
    let count = 0;
    for (const char of text) {
      if (count >= max) break;
      boundary += char.length;
      count += 1;
    }
    input.focus({ preventScroll: true });
    input.setSelectionRange(boundary, text.length);
    const rect = input.getBoundingClientRect();
    const ratio = boundary / Math.max(text.length, 1);
    const top = window.scrollY + rect.top + rect.height * ratio - window.innerHeight * 0.35;
    window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }
  function selectText(input: HTMLTextAreaElement, language: string) {
    const word = input.value.slice(input.selectionStart, input.selectionEnd).trim();
    if (!word || [...word].length > 120) return;
    const context = input.value.slice(Math.max(0, input.selectionStart - 800), input.selectionEnd + 800);
    setSelection({ word, context, language });
  }
  function selectLanguage(side: "source" | "target", value: string) {
    if (value === (side === "source" ? sourceLanguage : targetLanguage)) return;
    voiceDraftRevision.current++;
    if (running) stop();
    setViewingHistory(false);
    const recent = (values: string[]) => [value, ...values.filter(code => code !== value)].filter(code => code !== "auto").slice(0, 3);
    if (side === "source") { setSource(value); persist({ sourceLanguage: value, recentSource: recent(prefs.recentSource) }); }
    else { setTarget(value); persist({ targetLanguage: value, recentTarget: recent(prefs.recentTarget) }); }
  }
  function swap() {
    if (!detected || running) return;
    voiceDraftRevision.current++;
    setSource(targetLanguage);
    setTarget(detected);
    const completed = result?.status === "done" && !stale;
    const next = completed ? result.output : text;
    setViewingHistory(false);
    setLimitDismissed(false);
    setText(next);
    textRef.current = next;
    lastRequest.current = { key: JSON.stringify([contentKey(next), targetLanguage, detected, modelId, domainId, effectiveAction]), time: Date.now() };
    clear();
    if (completed) setResult({
      input: { ...result.input, text: next, sourceLanguage: targetLanguage, targetLanguage: detected },
      output: text, status: "preview", detected: targetLanguage, modelName: "",
    });
    persist({ sourceLanguage: targetLanguage, targetLanguage: detected });
  }

  function speak(value: string, locale: string | null) {
    if (!locale) { setNotice(l("没有可用的发音语言", "No speech language available")); return; }
    if (tts.speaking) tts.stop();
    else void tts.play(value, locale);
  }
  async function clipboard(action: "copy" | "paste") {
    try {
      if (action === "copy") { await navigator.clipboard.writeText(result?.output ?? ""); setNotice(l("已复制译文", "Translation copied")); }
      else editText(await navigator.clipboard.readText());
    } catch { setNotice(l("无法访问剪贴板，请使用系统快捷键", "Clipboard unavailable. Use your system shortcut")); }
  }
  async function favorite() {
    if (!result || stale || result.status !== "done") return;
    const { input, output, modelName, detected, historyId } = result;
    if (!result.favorite && !window.confirm(localEdition
      ? l("将当前原文和译文收藏在此浏览器？", "Save this source text and translation in this browser?")
      : l("将当前原文和译文保存到此账号的收藏？", "Save this source text and translation to your favorites?"))) return;
    try {
      const next = !result.favorite;
      let id = historyId;
      if (id) await personalRequest("/history/" + id, { method: "PATCH", body: { favorite: next } });
      else if (localEdition) id = await (await import("../services/localTranslation")).saveLocalFavorite(result);
      else id = (await personalRequest<{ id: string }>("/history/favorite", { method: "POST", body: {
        requestId: input.requestId, sourceText: input.text, outputText: output, sourceLanguage: input.sourceLanguage,
        targetLanguage: input.targetLanguage, detectedLanguage: detected, modelName, actionId: input.actionId ?? "builtin-translate",
        domainId: input.domainId ?? "general", format: result.format ?? "text",
      } })).id;
      setResult(current => current?.input.requestId === input.requestId ?
        { ...current, historyId: next || current.input.saveHistory ? id : undefined, favorite: next } : current);
    } catch (error) { setNotice(humanError(error, zh)); }
  }

  const workspaceClass = ["workspace", showLimitBar ? "has-limit-bar" : ""]
    .filter(Boolean).join(" ");
  return <section className={workspaceClass} onKeyDown={event => {
    if (event.repeat || event.nativeEvent.isComposing || composition || event.defaultPrevented) return;
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); launch(); }
    if (event.key === "Escape") {
      if (running) { stop(); lastEscape.current = 0; }
      else if (Date.now() - lastEscape.current < 550) { clearWorkspace(); lastEscape.current = 0; }
      else lastEscape.current = Date.now();
    }
  }}>
    <div className="workspace-tools">
      <h1>{l("文本翻译", "Text translation")}</h1>
      <div className="workspace-tool-actions">
        <Popover.Root>
        <Popover.Trigger className="quiet translation-options-trigger">
          <SlidersHorizontal size={17} aria-hidden="true" />{t("v3.workbench.tools")}
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content ref={optionsPanel} dir={dir} className="translation-options-menu" align="end" sideOffset={7} collisionPadding={10}
            tabIndex={-1} onOpenAutoFocus={event => {
              event.preventDefault();
              optionsPanel.current?.focus({ preventScroll: true });
            }}
            aria-label={t("v3.workbench.tools")}>
            <label>{l("提示词模板", "Prompt template")}<select aria-label={l("提示词模板", "Prompt template")} value={actionId}
              onChange={event => {
                if (event.target.value === newPromptTemplate) { navigate("/settings?section=translation&newAction=1"); return; }
                stop(); setViewingHistory(false); setAction(event.target.value);
              }}>
              {!builtinActions.some(item => item.id === actionId) && !actions.some(item => item.id === actionId) &&
                <option value={actionId}>{l("已删除的提示词模板", "Deleted prompt template")}</option>}
              {builtinActions.filter(item => !["builtin-dictionary", "builtin-memory-story"].includes(item.id)).map(item =>
                <option key={item.id} value={item.id}>{l(item.zh, item.name)}</option>)}
              {actions.map(item => <option key={item.id} value={item.id}>{item.pinned ? "★ " : ""}{item.name}</option>)}
              <option value={newPromptTemplate}>{l("新建提示词模板", "New prompt template")}</option>
            </select></label>
            <label>{l("模型", "Model")}<select aria-label={l("模型", "Model")} value={modelId} disabled={!catalog?.models.length || !!actionModel}
              onChange={event => { stop(); setViewingHistory(false); setPreferredModel(event.target.value); persist({ modelId: event.target.value }); }}>
              {!modelId && <option value="">{l("暂无可用模型", "No models available")}</option>}
              {catalog?.models.map(item => <option key={item.id} value={item.id}>{prefs.pinned.includes(item.id) ? "★ " : ""}{item.displayName}</option>)}
            </select></label>
            <label>{t("domains.label")}<select aria-label={t("domains.label")} value={domainId}
              onChange={event => { stop(); setViewingHistory(false); setDomain(event.target.value); }}>
              {(domains.length ? domains : [defaultDomain]).map(item =>
                <option key={item.id} value={item.id}>{domainName(item, t)}</option>)}
            </select></label>
            <button type="button" onClick={() => void refresh().catch(error => setNotice(humanError(error, zh)))}>
              <RotateCw size={15} aria-hidden="true" />{l("刷新模型", "Refresh models")}
            </button>
          </Popover.Content>
        </Popover.Portal>
        </Popover.Root>
      </div>
    </div>
    <div className="translation-card surface">
      <LanguagePairPicker quick source={sourceLanguage} target={targetLanguage} recentSource={prefs.recentSource} recentTarget={prefs.recentTarget}
        onSourceChange={value => selectLanguage("source", value)} onTargetChange={value => selectLanguage("target", value)}
        swap={{ onClick: swap, disabled: !detected || running }} />
      <div className="translation-columns">
        <div className="translation-panel">
          <textarea ref={sourceRef} dir="auto" aria-label={l("原文", "Source text")} placeholder={l("输入要翻译的文本", "Enter text to translate")} value={text}
            onSelect={event => selectText(event.currentTarget, detected ?? sourceLanguage)}
            onChange={event => editText(event.target.value)} onCompositionStart={() => setComposition(true)} onCompositionEnd={() => setComposition(false)} />
          <VoiceInput sourceLanguage={sourceLanguage}
            readDraft={() => ({ revision: voiceDraftRevision.current, text, source: sourceLanguage,
              caret: sourceRef.current?.selectionStart ?? text.length })}
            onBusy={busy => {
              voiceBarrier.current.busy = busy;
              setVoiceBusy(busy);
              if (busy) {
                stop();
                tts.stop();
              }
            }}
            onInsert={(next, caret) => {
              voiceBarrier.current.review = true;
              setVoiceReview(true);
              editText(next);
              window.requestAnimationFrame(() => {
                const input = sourceRef.current;
                if (input?.value !== next) return;
                input.focus({ preventScroll: true });
                input.setSelectionRange(caret, caret);
              });
            }}>
            <button type="button" className="quiet" disabled={!text} onClick={() => speak(text, detected)} aria-label={tts.speaking ? l("停止发音", "Stop speech") : l("朗读原文", "Speak source")}><Volume2 size={19} /></button>
            <button type="button" className="quiet" onClick={() => void clipboard("paste")} {...iconLabel(l("粘贴", "Paste"))}><Clipboard size={18} /></button>
            <button type="button" className="quiet" disabled={!text} onClick={clearWorkspace} {...iconLabel(l("清空", "Clear"))}><X size={18} /></button>
            <span className={chars > max ? "over-limit" : "muted"}>{chars.toLocaleString()} / {max.toLocaleString()}</span>
          </VoiceInput>
        </div>
        <div className="translation-panel translated">
          {markdown && result?.output ? <Suspense fallback={<p>{result.output}</p>}><SafeMarkdown>{result.output}</SafeMarkdown></Suspense>
            : <textarea ref={outputRef} readOnly dir="auto" aria-label={l("译文", "Translation")} placeholder={l("译文将显示在这里", "Your translation will appear here")}
              value={result?.output ?? ""} onSelect={event => selectText(event.currentTarget, result?.input.targetLanguage ?? targetLanguage)} />}
          <div className="text-tools">
            <button type="button" className="quiet" disabled={!result?.output} onClick={() => speak(result?.output ?? "", result?.input.targetLanguage ?? targetLanguage)} {...iconLabel(l("朗读译文", "Speak translation"))}><Volume2 size={19} /></button>
            {tts.speaking && tts.status === "playing" && <button type="button" className="quiet" onClick={tts.pause} {...iconLabel(l("暂停朗读", "Pause speech"))}><Pause size={18} /></button>}
            {tts.status === "paused" && <button type="button" className="quiet" onClick={tts.resume} {...iconLabel(l("继续朗读", "Resume speech"))}><Play size={18} /></button>}
            {["completed", "error"].includes(tts.status) && <button type="button" className="quiet" onClick={tts.replay} {...iconLabel(l("重播", "Replay speech"))}><RotateCw size={18} /></button>}
            <button type="button" className="quiet" disabled={!result?.output} onClick={() => void clipboard("copy")} {...iconLabel(l("复制译文", "Copy translation"))}><Copy size={18} /></button>
            <button type="button" className="quiet" disabled={stale || result?.status !== "done"} aria-pressed={!!result?.favorite} onClick={() => void favorite()} {...iconLabel(l("收藏译文", "Favorite translation"))}><Star size={18} fill={result?.favorite ? "currentColor" : "none"} /></button>
            {result?.output && <button type="button" className="quiet" aria-pressed={markdown} onClick={() => setMarkdown(value => !value)}>Markdown</button>}
            {result && !running && !voiceReview && !["done", "preview"].includes(result.status) && <button className="quiet" type="button" disabled={!ready} onClick={() => launch()}>{l("重试", "Retry")}</button>}
          </div>
        </div>
      </div>
    </div>
    <div className="translation-footer">
      <div role="status" aria-live="polite" className="muted">
        {sourceLanguage === "auto" && text.trim() && <span>{l("识别", "Detected")} · {detected ? label(detected) : l("未知", "Unknown")}</span>}
        {running && <span>{l("正在翻译…", "Translating…")}</span>}
        {stale && !running && <span>{l("输入或设置已更改，当前译文来自上次请求", "The translation is from the previous request")}</span>}
        {viewingHistory && result && <span>{l("已恢复历史译文", "Restored translation")} · {result.modelName}</span>}
        {result?.status === "cancelled" && <span>{l("已停止", "Stopped")}</span>}
        {result?.status === "done" && typeof result.elapsed === "number" && <span>{result.modelName} · {(result.elapsed / 1000).toFixed(1)}s</span>}
        {result?.status === "done" && result.lineStructure && !result.lineStructure.aligned
          && <span>{l("译文行数可能与原文不一致", "The translation may not match the source line count")}</span>}
      </div>
      {running ? <button className="primary" type="button" onClick={stop}><Square size={15} />{l("停止", "Stop")}</button>
        : <button className="primary" type="button" disabled={!ready} onClick={() => launch(false, true)}><Play size={15} />
          {viewingHistory ? t("v4.retranslate") : l("翻译", "Translate")}</button>}
    </div>
    {catalog && !model && <p className="notice" role="status">{localEdition
      ? <Link to="/settings?section=translation">{l("在设置中添加直连模型即可翻译。", "Add a browser-connected model in Settings to translate.")}</Link>
      : l("暂无可用公共模型，请联系管理员。", "No public models are available. Contact your administrator.")}</p>}
    {model && (catalog?.defaultFallback || !!preferredModel && preferredModel !== modelId) && <p className="notice">{l("首选模型已停用，已切换至可用模型。", "The preferred model is unavailable. An available model was selected.")}</p>}
    {((result?.failure && result.status !== "cancelled") || notice) && <p role="status" className="notice">{notice || humanError(result?.failure, zh)} <Link to="/settings">{l("设置", "Settings")}</Link></p>}
    <div className="control-row">
      <button type="button" aria-expanded={!!dictionary} onClick={() => {
        if (dictionary) setDictionary(undefined);
        else {
          const value = text.trim();
          const words = typeof Intl.Segmenter === "function" ? [...new Intl.Segmenter(detected ?? undefined, { granularity: "word" }).segment(value)]
            .filter(part => part.isWordLike).length : value.split(/\s+/).length;
          setDictionary({ word: words <= 8 && value.length <= 120 ? value : "", context: "", language: detected ?? sourceLanguage });
        }
      }}>{l("查词", "Dictionary")}</button>
      {selection && <button type="button" onClick={() => setDictionary(selection)}>{l("解释选中短语", "Explain selection")}</button>}
    </div>
    {dictionary && <Suspense fallback={<p role="status">{l("正在加载…", "Loading…")}</p>}>
      <DictionaryPanel key={JSON.stringify(dictionary)} selected={dictionary.word} context={dictionary.context}
        source={dictionary.language} target={dictionary.language === targetLanguage && detected ? detected : targetLanguage}
        modelId={modelId} onDone={refresh} speak={speak} />
    </Suspense>}
    {showLimitBar && <div className="limit-bar" role="region" aria-label={l("字符上限提示", "Character limit notice")}>
      <span role="status" aria-live="polite">
        {l(`已超出 ${overflow.toLocaleString()} 个字符，仅前 ${max.toLocaleString()} 个字符可翻译。`,
          `${overflow.toLocaleString()} ${overflow === 1 ? "character" : "characters"} over the limit. Only the first ${max.toLocaleString()} can be translated.`)}
      </span>
      <div className="limit-bar-actions">
        <button type="button" className="primary" onClick={showOverLimit}>{l("查看超限部分", "Show over-limit text")}</button>
        <button type="button" className="quiet" onClick={() => setLimitDismissed(true)}>{l("完成", "Done")}</button>
      </div>
    </div>}
  </section>;
}
