import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { isChineseUi, label } from "@/i18n/ui";
import { Link } from "react-router-dom";
import { Upload } from "lucide-react";
import { localEdition } from "@/deployment";
import { HelpHint } from "@/components/common/HelpHint";
import { useSession } from "@/features/auth/session";
import { useAutoGrow } from "@/features/translate/hooks/useAutoGrow";
import LanguagePairPicker from "@/features/translate/components/LanguagePairPicker";
import { requestTranslation } from "@/features/translate/services/requestTranslation";
import { ApiError, humanError } from "@/lib/api";
import { createRequestId } from "@/lib/requestId";
import { copyText } from "@/lib/copyText";
import { pairedText } from "./pairedText";
import TranslationDownload, { type Picture } from "./TranslationDownload";
import { MAX_OCR_IMAGE_EDGE, MAX_DOCUMENT_CHARS, type TextPart } from "../../../shared/fileLimits";
import type { TranslationRequest } from "../../../shared/contracts";
import type { Label } from "./components";
import { TextPreview } from "./PreviewButton";
import { useCatalog } from "./catalog";
import ImageFileButtons from "./ImageFileButtons";
import PhotoReview from "./PhotoReview";
import { createDocumentPlanner } from "./documentPlan";
import PdfWorkspace from "./PdfWorkspace";
import {
  apiOcrLanguage, canvasToOcrDataUrl, chooseAiModel, effectiveOcrStrategy, imageReadingBands, ocrCapabilities,
  recognizeAiImage, recognizeConfiguredImage, type OcrResultParagraph,
} from "./ocrClient";
import { normalizeForOcrCompare } from "../../../shared/dedicatedOcr";

interface Job {
  sourceText: string;
  chunkSize: number;
  parts: TextPart[];
  outputs: string[];
  index: number;
  request: Omit<TranslationRequest, "requestId" | "text">;
}

const errors: Record<string, [string, string]> = {
  unsupported_file: ["请选择支持的文件类型。", "Choose a supported file type."],
  file_size: ["文件为空或超出大小限制。", "The file is empty or exceeds the size limit."],
  image_dimensions: ["图片像素超过限制。", "The image exceeds the pixel limit."],
  invalid_image: ["无法读取图片，请使用 JPG、PNG 或 WebP。", "Could not read the image. Use JPG, PNG or WebP."],
  animated_image: ["请选择静态图片。", "Choose a still image."],
  no_file_text: ["未提取到文字。扫描版 PDF 可以逐页截图后用图片识别。", "No text was extracted. For a scanned PDF, try OCR on a screenshot of a page."],
  document_too_long: ["提取的文字超过 60,000 字符，请拆分文档。", "The text exceeds 60,000 characters. Split the document."],
  too_many_segments: ["文档需要超过 80 次翻译，请拆分文档或选择输入上限更高的模型。", "The document needs more than 80 requests. Split it or choose a model with a higher input limit."],
  unsafe_docx: ["无法读取此 DOCX。文件含受限内容、压缩异常或格式错误。", "Could not read this DOCX. It contains restricted content, irregular compression or a format error."],
  too_many_pdf_pages: ["PDF 超过 40 页，请拆分后再处理。", "The PDF exceeds 40 pages. Split it before continuing."],
  encrypted_pdf: ["请先在本地解锁 PDF。", "Unlock the PDF locally first."],
};

function fileError(error: unknown, l: Label) {
  if (error instanceof Error && error.name === "TimeoutError") return l("本地读取超时，请缩小文件后重试。", "Local processing timed out. Try a smaller file.");
  const pair = error instanceof Error ? errors[error.message] : undefined;
  return pair ? l(...pair) : l("无法读取文件，请检查格式。文本文件需采用 UTF-8。", "Could not read the file. Check its format. Text files must use UTF-8.");
}

export default function FileTranslationPage({ mode }: { mode: "image" | "document" }) {
  const image = mode === "image";
  const { i18n, t } = useTranslation();
  const chinese = isChineseUi(i18n.language);
  const l: Label = label;
  const { prefs } = useSession();
  const { catalog, failure, refresh } = useCatalog(chinese);
  const [source, setSource] = useState(prefs.sourceLanguage);
  const [target, setTarget] = useState(prefs.targetLanguage);
  const [modelChoice, setModel] = useState(prefs.modelId);
  const [picture, setPicture] = useState<Picture>();
  const [word, setWord] = useState<File>();
  const [filename, setFilename] = useState("");
  const [pdfFile, setPdfFile] = useState<File>();
  const [photo, setPhoto] = useState<{ file: File; id: number }>();
  const [pickerVersion, setPickerVersion] = useState(0);
  const photoNumber = useRef(0);
  const [text, setText] = useState("");
  const [notice, setNotice] = useState("");
  const [activity, setBusy] = useState<"reading" | "translating">();
  const [recognizing, setRecognizing] = useState(false);
  const busy = recognizing ? "reading" : activity;
  const recognition = useRef<AbortController>(null);
  const [trigger, setTrigger] = useState<"ocr" | "edit">();
  const [composing, setComposing] = useState(false);
  const automatic = prefs.autoTranslate && !!catalog?.site.autoTranslate;
  const [ocrNotice, setOcrNotice] = useState("");
  const [ocrProgress, setOcrProgress] = useState<number>();
  const [photoReview, setPhotoReview] = useState<"proofread" | "lowConfidence">();
  const [savedJob, setJob] = useState<Job>();
  const [delta, setDelta] = useState("");
  const task = useRef<AbortController>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => { recognition.current?.abort(); recognition.current = null; task.current?.abort(); task.current = null; }, []);

  const model = catalog?.models.find(item => item.id === modelChoice) ?? catalog?.models.find(item => item.id === catalog.defaultId);
  const chunkSize = Math.min(2500, catalog?.site.maxInput ?? 2500, model?.maxInput ?? 2500);
  const makePlan = useMemo(() => createDocumentPlanner(chunkSize), [chunkSize]);
  const plan = useMemo(() => makePlan(text), [makePlan, text]);
  const [partialOcr, setPartialOcr] = useState(false);
  // Catalog refreshes can change the effective model or its limit without a UI change.
  const job = savedJob && savedJob.chunkSize === chunkSize && savedJob.request.modelId === model?.id
    && savedJob.request.sourceLanguage === source && savedJob.request.targetLanguage === target ? savedJob : undefined;
  // A quota refresh must not hide a finished download if the provider changes its limits.
  const completedJob = !partialOcr && !recognizing && savedJob?.sourceText === text &&
    savedJob.index === savedJob.parts.length ? savedJob : undefined;
  const finished = !!completedJob;
  const visibleJob = completedJob ?? job;
  const output = useMemo(() => visibleJob?.outputs.join("") ?? "", [visibleJob]);
  const displayedOutput = output + delta;
  const sourceRef = useAutoGrow(text, !pdfFile);
  const outputRef = useAutoGrow(displayedOutput, !pdfFile);
  const totalSegments = useMemo(() => completedJob
    ? completedJob.parts.filter(part => part.translate).length : plan.count, [completedJob, plan.count]);
  const nextIndex = job?.index ?? 0;
  const completedSegments = finished ? totalSegments : totalSegments - (plan.remainingRequests[nextIndex] ?? 0);
  const pendingChars = plan.remainingChars[nextIndex] ?? 0;
  const lacksQuota = !!catalog && (totalSegments - completedSegments > catalog.quota.requests || pendingChars > catalog.quota.chars);
  const safeName = ((photo?.file.name || filename || (image ? "image" : "document")).replace(/\.[^.]+$/, "")
    .replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 80) || "document") + "-translated." + (/\.md$/i.test(filename) ? "md" : "txt");

  const runAutomatic = useEffectEvent(() => { void translate(); });
  useEffect(() => {
    if (partialOcr || !automatic || !trigger || composing || activity || !model || !plan.count || lacksQuota || finished) return;
    const timer = window.setTimeout(runAutomatic, trigger === "ocr" ? 0 : 350);
    return () => window.clearTimeout(timer);
  }, [partialOcr, automatic, trigger, composing, activity, model, plan, lacksQuota, finished]);

  function stopAll() {
    setTrigger(undefined);
    recognition.current?.abort();
    task.current?.abort();
  }

  function resetResult() {
    setTrigger(undefined);
    setJob(undefined);
    setDelta("");
    setNotice("");
  }

  function editSource(value: string) {
    if (task.current) {
      task.current.abort();
      task.current = null;
      setBusy(undefined);
    }
    setText(value);
    resetResult();
    setTrigger("edit");
    if (!job?.index) return;
    // Reuse only the unchanged, completed prefix in this language/model pair.
    const { parts } = makePlan(value);
    if (!parts) return;
    let index = 0;
    while (index < job.index && parts[index]?.text === job.parts[index].text &&
      parts[index].translate === job.parts[index].translate) index++;
    if (index && parts.some(part => part.translate)) {
      setJob({ ...job, sourceText: value, parts, index, outputs: job.outputs.slice(0, index) });
    }
  }

  function replacePhoto(file?: File) {
    stopAll();
    recognition.current = null;
    setRecognizing(false);
    setOcrNotice("");
    task.current = null;
    setBusy(undefined);
    setPicture(undefined);
    setPartialOcr(false);
    setPhoto(file ? { file, id: ++photoNumber.current } : undefined);
    if (!file) setPickerVersion(version => version + 1);
    setPhotoReview(undefined);
    setText("");
    resetResult();
  }

  async function readPhoto(pixels: HTMLCanvasElement, language: string) {
    if (recognition.current || task.current) { pixels.width = pixels.height = 0; return; }
    const controller = new AbortController();
    recognition.current = controller;
    setRecognizing(true);
    setTrigger(undefined);
    setOcrNotice("");
    let published = false;

    function remember(items: Pick<OcrResultParagraph, "bbox" | "text">[]) {
      const boxes = items.filter(item => item.text.trim()).map(item => item.bbox);
      setPicture({ canvas: pixels, boxes });
    }
    function publish(items: OcrResultParagraph[]) {
      controller.signal.throwIfAborted();
      const value = items.map(item => item.text.trim()).filter(Boolean).join("\n\n");
      if (!value) throw new ApiError(502, "ocr_empty");
      if ([...value].length > MAX_DOCUMENT_CHARS) throw new ApiError(413, "document_too_long");
      if (!published) resetResult();
      setPartialOcr(false);
      remember(items);
      published = true;
      setText(value);
      setTrigger("ocr");
    }
    setOcrProgress(undefined);
    setPhotoReview(undefined);
    try {
      const progress = (percent: number) => {
        if (recognition.current === controller && !controller.signal.aborted) setOcrProgress(percent);
      };
      const capabilities = await ocrCapabilities(controller.signal);
      const aiModel = chooseAiModel(capabilities, model?.id ?? modelChoice);
      const strategy = effectiveOcrStrategy(capabilities.strategy, aiModel);
      const active = capabilities.active;
      const apiLanguage = apiOcrLanguage(language);
      let paragraphs: OcrResultParagraph[] = [];
      let notice = "";
      let apiError: unknown;
      let image: { pageNumber: number; dataUrl: string } | undefined;
      const imagePayload = () => image ??= { pageNumber: 1, dataUrl: canvasToOcrDataUrl(pixels) };

      if (active) {
        if (!active.available) {
          apiError = new ApiError(403, active.reason ?? "ocr_disabled");
        } else {
          progress(10);
          try {
            const bands = automatic && model && strategy === "api_only" && (active.remaining ?? Infinity) >= 2
              ? imageReadingBands(pixels) : undefined;
            const readBand = async (index: number) => {
              const band = bands?.[index];
              const items = await recognizeConfiguredImage(active.id, band?.image ?? imagePayload(), apiLanguage, controller.signal);
              const scale = Math.max(1, Math.max(pixels.width, band?.height ?? pixels.height) / MAX_OCR_IMAGE_EDGE);
              return items.map(item => {
                const box = item.bbox;
                return { ...item, bbox: box && {
                  x: box.x * scale, y: box.y * scale + (band?.top ?? 0),
                  width: box.width * scale, height: box.height * scale,
                } };
              });
            };
            const primary = await readBand(0);
            if (bands) {
              publish(primary);
              progress(50);
              primary.push(...await readBand(1));
            }
            progress(strategy === "collab" && aiModel ? 55 : 90);
            if (strategy === "collab" && aiModel) {
              try {
                if (automatic) publish(primary);
                const check = await recognizeAiImage(aiModel.id, imagePayload(), apiLanguage, controller.signal);
                if (normalizeForOcrCompare(primary) === normalizeForOcrCompare(check)) {
                  paragraphs = primary;
                } else {
                  paragraphs = primary.map(item => ({ ...item, uncertain: true }));
                  notice = l("OCR API 与 AI 复核结果不一致，已保留 OCR API 原文并标为疑难，请重点校对。",
                    "OCR API and AI verification differed. The OCR API text is kept and marked uncertain; proofread it carefully.");
                }
              } catch (error) {
                if (controller.signal.aborted) throw error;
                paragraphs = primary;
                notice = l("OCR API 已识别成功，但 AI 复核失败，请校对 OCR API 结果。",
                  "OCR API succeeded, but AI verification failed. Proofread the OCR API result carefully.");
              }
            } else {
              paragraphs = primary;
            }
          } catch (error) {
            if (controller.signal.aborted || published) throw error;
            apiError = error;
          }
        }
        if (!paragraphs.length) {
          if (strategy !== "api_only" && aiModel) {
            progress(60);
            try {
              paragraphs = await recognizeAiImage(aiModel.id, imagePayload(), apiLanguage, controller.signal);
              notice = strategy === "collab"
                ? label("OCR API 调用失败，已改用 AI 识别结果，请重点校对。", "OCR API failed, so the AI recognition result is used instead. Proofread it carefully.")
                : label("OCR API 识别失败或为空，已由 AI 兜底一次，请校对结果。", "OCR API failed or returned no text, so AI ran once as fallback. Proofread the result.");
            } catch (error) {
              if (controller.signal.aborted) throw error;
              throw apiError ?? error;
            }
          } else {
            throw apiError ?? new ApiError(403, "ocr_not_configured");
          }
        }
      } else if (aiModel) {
        progress(25);
        paragraphs = await recognizeAiImage(aiModel.id, imagePayload(), apiLanguage, controller.signal);
        notice = l("当前未配置第三方 OCR 服务，已使用 AI OCR。",
          "No third-party OCR service is configured, so AI OCR was used.");
      } else {
        const files = await import("./files");
        const local = await files.recognizeImage(pixels, language, controller.signal, progress);
        if (recognition.current !== controller || controller.signal.aborted) return;
        resetResult();
        setPartialOcr(false);
        remember(local.paragraphs);
        published = true;
        const grouped = local.paragraphs.map(item => item.text).join("\n\n");
        setText(grouped.replace(/\s/g, "") === local.text.replace(/\s/g, "") ? grouped : local.text);
        setTrigger("ocr");
        setOcrNotice(l("未配置 OCR API 或视觉模型，已使用本机离线 OCR。",
          "No OCR API or vision model is configured, so local offline OCR was used."));
        setPhotoReview(local.lowConfidence ? "lowConfidence" : "proofread");
        return;
      }

      if (recognition.current !== controller || controller.signal.aborted) return;
      const cleaned = paragraphs.map(item => ({ ...item, text: item.text.trim() })).filter(item => item.text);
      if (!published || strategy !== "collab") publish(cleaned);
      if (notice) setOcrNotice(notice);
      setPhotoReview(cleaned.some(item => item.uncertain || (item.confidence !== null && item.confidence < 0.6))
        ? "lowConfidence" : "proofread");
    } catch (error) {
      if (recognition.current !== controller) return;
      if (published) {
        setPartialOcr(true);
        stopAll();
        setOcrNotice(l("仅识别了部分图片，请重新识别。", "Only part of the image was recognized. Retry recognition."));
      } else if (controller.signal.aborted) {
        setOcrNotice(t("v4.camera.errors.stopped"));
      } else if (error instanceof ApiError) {
        setOcrNotice(humanError(error, chinese));
      } else {
        const code = error instanceof Error
          ? error.name === "TimeoutError" ? "timeout" : error.message : "ocr_assets";
        const translated = t(`v4.camera.errors.${code}`, { defaultValue: "" });
        setOcrNotice(translated || humanError(error, chinese));
      }
    } finally {
      if (!published) pixels.width = pixels.height = 0;
      if (recognition.current === controller) {
        recognition.current = null;
        setRecognizing(false);
      }
    }
  }

  async function read(file: File) {
    if (task.current) return;
    if (!image && file.name.toLowerCase().endsWith(".pdf")) {
      setBusy(undefined);
      setFilename(file.name);
      setText("");
      setPickerVersion(version => version + 1);
      setPdfFile(file);
      resetResult();
      return;
    }
    setPdfFile(undefined);
    const controller = new AbortController();
    task.current = controller;
    setBusy("reading");
    resetResult();
    setFilename(file.name);
    setText("");
    try {
      const files = await import("./files");
      const value = await files.readDocument(file, controller.signal);
      if (!controller.signal.aborted && task.current === controller) {
        setWord(/\.docx$/i.test(file.name) ? file : undefined);
        setText(value);
        setTrigger("ocr");
      }
    } catch (error) {
      if (task.current === controller) setNotice(controller.signal.aborted ? l("已取消读取。", "Reading stopped.") : fileError(error, l));
    } finally {
      if (task.current === controller) {
        task.current = null;
        setBusy(undefined);
      }
    }
  }

  async function translate() {
    if (partialOcr || task.current || !model || lacksQuota || !plan.parts || !plan.count) return;
    const controller = new AbortController();
    task.current = controller;
    setTrigger(undefined);
    const next: Job = job && !finished ? { ...job, sourceText: text, parts: plan.parts, outputs: [...job.outputs] } : {
      sourceText: text, chunkSize, parts: plan.parts,
      outputs: [],
      index: 0,
      request: { modelId: model.id, sourceLanguage: source, targetLanguage: target, saveHistory: false, preserveLineBreaks: false },
    };
    setBusy("translating");
    setNotice("");
    setDelta("");
    setJob({ ...next });
    try {
      while (next.index < next.parts.length) {
        controller.signal.throwIfAborted();
        const part = next.parts[next.index];
        if (part.translate) {
          const response = await requestTranslation({ ...next.request, requestId: createRequestId(), text: part.text },
            controller.signal, result => {
              if (task.current === controller && !controller.signal.aborted) setDelta(result.output);
            });
          if (task.current !== controller) return;
          if (controller.signal.aborted || response.status !== "done") {
            setTrigger(undefined);
            setNotice(controller.signal.aborted
              ? l("已停止。可以从当前片段继续。", "Stopped. Resume from this section when ready.")
              : humanError(response.failure, chinese));
            break;
          }
          next.outputs.push(response.output.trim());
        } else next.outputs.push(part.text);
        next.index++;
        if (task.current === controller) {
          setDelta("");
          setJob({ ...next, outputs: [...next.outputs] });
        }
      }
    } catch (error) {
      if (task.current === controller) setNotice(controller.signal.aborted
        ? l("已停止。可以从当前片段继续。", "Stopped. Resume from this section when ready.")
        : humanError(error, chinese));
    } finally {
      if (task.current === controller) {
        task.current = null;
        setDelta("");
        setBusy(undefined);
        void refresh();
      }
    }
  }

  const filePrivacy = <HelpHint
    label={l("查看文件隐私说明", "About file privacy")}
    summary={!image && automatic
      ? l("开启自动翻译后，读取的文档文字和选中页的识别结果会发送给翻译模型。", "Auto-translate sends extracted text and selected OCR results to the translation model.")
      : image
      ? l("点击识别后，开启自动翻译会将识别文字发送给翻译模型。长图可能分两次识别并计费。", "With auto-translate enabled, recognition sends text to the translation model. Long images may use two billed OCR calls.")
      : localEdition
      ? l("文件在本机处理，配置与密钥只保存在当前浏览器。", "Files are processed locally; settings and keys stay in this browser.")
      : l("文件在本机解析，云端识别与翻译发送前会明确确认。", "Files are parsed locally; cloud recognition and translation are confirmed before sending.")}>
    <p>{image || automatic ? l("可在翻译偏好中关闭自动翻译后先校对。", "Turn off auto-translate in preferences to proofread first.") : localEdition
      ? l("只有你在设置中启用的 OCR 服务、确认发送的页图或翻译文本会直连对应供应商。当前会话结果仅留在本页。",
        "Only the OCR service you enable in Settings, confirmed page images or translation text are sent directly to the corresponding provider. Session results stay on this page.")
      : l("云端识别会先展示页图并要求确认；翻译只发送已校对采用的文字并计入额度。当前会话内容仅留在本页。",
        "Cloud recognition previews page images and asks for confirmation; translation sends only proofread, adopted text and uses quota. Session content stays on this page.")}</p>
  </HelpHint>;

  return <section className="page-stack" onPaste={event => {
    if (!image) return;
    const file = Array.from(event.clipboardData.files).find(item => item.type.startsWith("image/"));
    if (file) {
      event.preventDefault();
      replacePhoto(file);
    }
  }}>
    <div className="heading-with-help">
      <h1>{image ? l("图片翻译", "Image translation") : l("文档翻译", "Document translation")}</h1>
      <HelpHint
        label={image ? l("查看图片 OCR 说明", "About image OCR") : l("查看文档处理说明", "About document processing")}
        summary={image
          ? l("支持 JPG、PNG、WebP；优先使用全站 OCR，未配置时用 AI 或本机离线。", "JPG, PNG or WebP; uses site-wide OCR first, or AI/local OCR when none is configured.")
          : l("支持 TXT、MD、DOCX、PDF；扫描页可先识别、校对，再翻译导出。", "TXT, MD, DOCX or PDF; recognize and proofread scanned pages before translating and exporting.")}>
        <p>{image
          ? l("可上传或粘贴图片。默认使用「设置 → OCR 服务」中的当前服务；未配置时使用 AI 视觉模型，两者都未配置时退回本机离线识别。单张最多 8 MiB、1200 万像素。",
            "Upload or paste an image. The current service under Settings → OCR services is used first, then a vision model, and local offline OCR only when neither is configured. Up to 8 MiB and 12 megapixels.")
          : localEdition
            ? l("支持 UTF-8 TXT/MD、DOCX 和 PDF。PDF 可按页检查文字层，扫描页可使用 OCR API、AI 或本机离线识别，校对后翻译并导出。",
              "Open UTF-8 TXT/MD, DOCX or PDF. Inspect each page's text layer, then use the unified OCR API, AI or local offline OCR for scanned pages before proofreading, translating and exporting.")
            : l("支持 UTF-8 TXT/MD、DOCX 和 PDF。PDF 可按页检查文字层，扫描页可使用当前 OCR 服务、AI 或本机离线识别，校对后翻译并导出。",
              "Open UTF-8 TXT/MD, DOCX or PDF. Inspect each page's text layer, then use the current OCR service, AI or local offline OCR for scanned pages before proofreading, translating and exporting.")}</p>
      </HelpHint>
    </div>
    {image ? <div className="photo-import-row"><ImageFileButtons key={pickerVersion} onFile={replacePhoto} />{filePrivacy}</div> : <div className="surface settings-card document-file-picker">
      <input ref={fileInput} hidden type="file" disabled={!!busy} aria-label={l("选择文件", "Choose file")}
        accept=".txt,.md,.docx,.pdf"
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void read(file);
        }} />
      <button type="button" className="document-file-button" disabled={!!busy} onClick={() => {
        const input = fileInput.current;
        if (!input) return;
        input.value = "";
        input.click();
      }}><Upload size={18} aria-hidden="true" />{filename ? l("更换文件", "Replace file") : l("选择文件", "Choose file")}</button>
      <div className="document-file-meta">
        <div className="field-head">
          <strong dir="auto">{filename || l("尚未选择文件", "No file selected")}</strong>
          {filePrivacy}
        </div>
        <span className="muted">{l("支持 UTF-8 TXT、MD、DOCX、PDF", "UTF-8 TXT, MD, DOCX or PDF")}</span>
      </div>
      {busy === "reading" && <span role="status">{l("读取中…", "Extracting…")}</span>}
    </div>}
    {photo && <PhotoReview key={photo.id} file={photo.file} busy={!!busy} onRemove={() => replacePhoto()} onRead={readPhoto}
      onStop={busy === "reading" ? stopAll : undefined}
      phase={busy === "reading" ? t(ocrProgress === undefined ? "v4.camera.loading" : "v4.camera.recognizing", { percent: ocrProgress })
        : photoReview && !busy ? t(`v4.camera.${photoReview}`) : ""} />}
    {failure && <p className="notice error" role="alert">{failure} <button onClick={() => void refresh()}>{l("刷新模型", "Refresh models")}</button></p>}
    {localEdition && catalog && !model && <p className="notice"><Link to="/settings?section=translation">
      {l("先提取或校对文字，也可在设置中添加直连模型。", "You can extract and edit text now. Add a browser-connected model in Settings to translate.")}</Link></p>}
    {!image && automatic && !pdfFile && <span className="muted">{l("自动翻译已开启，选取文件后会将提取的文字发送给翻译模型。", "Auto-translate is on. Choosing a file sends extracted text to the translation model.")}</span>}
    {!image && pdfFile ? <PdfWorkspace key={pickerVersion} automatic={automatic} file={pdfFile} filename={filename} chinese={chinese} catalog={catalog}
      modelId={modelChoice} sourceLanguage={source} targetLanguage={target}
      onModelChange={value => setModel(value)} onSourceChange={value => setSource(value)}
      onTargetChange={value => setTarget(value)} refreshCatalog={refresh} /> : <>
    <fieldset className="control-row" disabled={!!busy}>
      <label>{l("模型", "Model")}<select aria-label={l("模型", "Model")} value={model?.id ?? ""} onChange={event => { setModel(event.target.value); resetResult(); }}>
        {!model && <option value="">{localEdition ? l("暂无直连模型", "No browser-connected models") : l("暂无公共模型", "No public models")}</option>}
        {catalog?.models.map(item => <option key={item.id} value={item.id}>{item.displayName}</option>)}
      </select></label>
    </fieldset>
    <div className="surface">
      <LanguagePairPicker source={source} target={target} recentSource={prefs.recentSource} recentTarget={prefs.recentTarget} disabled={!!busy}
        onSourceChange={value => { setSource(value); resetResult(); }} onTargetChange={value => { setTarget(value); resetResult(); }} />
      <div className="translation-columns advanced-results">
        <label className="translation-panel"><span>{l("可编辑原文", "Editable source")}</span>
          <textarea ref={sourceRef} dir="auto" value={text} readOnly={busy === "reading"} maxLength={MAX_DOCUMENT_CHARS * 2}
            onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
            onChange={event => editSource(event.target.value)} />
        </label>
        <label className="translation-panel translated"><span>{l("译文", "Translation")}</span>
          <textarea ref={outputRef} dir="auto" readOnly value={displayedOutput} />
        </label>
      </div>
    </div>
    {!finished && plan.error != null && <p role="alert" className="notice error">{fileError(plan.error, l)}</p>}
    {lacksQuota && !finished && <p role="status" className="notice">{l("今日剩余额度不足以翻译剩余片段。可减少原文，或等待额度重置。", "Today's quota cannot cover the remaining sections. Shorten the text or wait for the quota to reset.")}</p>}
    {ocrNotice && <p className="notice" role="status">{ocrNotice}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <div className="control-row">
      {busy ? (image && busy === "reading" ? null
        : <button className="primary" type="button" onClick={stopAll}>{l("停止", "Stop")}</button>)
        : <button className="primary" type="button" disabled={partialOcr || !model || !plan.count || lacksQuota || finished} onClick={() => void translate()}>
          {job ? l("继续翻译", "Resume translation") : l("开始翻译", "Translate")}</button>}
      {completedJob && <TranslationDownload pages={[pairedText(completedJob.parts, completedJob.outputs)]} picture={picture} word={word}
        format={image ? "png" : word ? "docx" : /\.md$/i.test(filename) ? "md" : "txt"}
        name={safeName.replace(/-translated\.\w+$/, "")} />}
      {finished && <TextPreview text={output} name={safeName}>{l("预览 UTF-8", "Preview UTF-8")}</TextPreview>}
      {image && finished && <button type="button" onClick={() => void copyText(output)
        .then(() => setNotice(t("v4.copy.done")), () => setNotice(t("v4.copy.failed")))}>{t("v4.copy.translation")}</button>}
      {text && <span className="muted" role="status">{visibleJob ? `${completedSegments} / ${totalSegments}` : totalSegments} {l("个片段", "sections")}</span>}
    </div>
    </>}
  </section>;
}
