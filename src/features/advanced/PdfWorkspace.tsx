import TranslationDownload from "./TranslationDownload";
import { label, labelFill } from "@/i18n/ui";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { localEdition } from "@/deployment";
import { HelpButton, HelpHint } from "@/components/common/HelpHint";
import { ApiError, humanError } from "@/lib/api";
import { createRequestId } from "@/lib/requestId";
import { requestTranslation } from "@/features/translate/services/requestTranslation";
import {
  MAX_DOCUMENT_CHARS, MAX_DOCUMENT_REQUESTS, MAX_OCR_IMAGE_BYTES, MAX_OCR_PAGE_CHARS, MAX_PDF_BYTES,
  type TextPart,
} from "../../../shared/fileLimits";
import type { TranslationRequest } from "../../../shared/contracts";
import { createDocumentPlanner } from "./documentPlan";
import type { Catalog } from "./catalog";
import { PreviewButton, TextPreview } from "./PreviewButton";
import { bilingualMarkdown, translatedTextExport } from "./pdfExport";
import { inspectPdf, openPdf, renderPdfPage, toPageState } from "./pdfEngine";
import {
  documentCharacters, pageIsReady, pageStatusLabel, readyParagraphs, sourceLabel, toParagraphs,
  type PdfDisplayMode, type PdfOcrMethod, type PdfOcrStrategy, type PdfPageKind, type PdfPageState, type PdfParagraph,
  type PdfParagraphSource,
} from "./pdfTypes";
import {
  chooseAiModel, effectiveOcrStrategy, localAiAvailable, ocrCapabilities, recognizeLocalAi,
  recognizeLocalDedicated, recognizeServer,
  type OcrCapabilities, type OcrImage, type OcrResultParagraph,
} from "./ocrClient";
import { normalizeForOcrCompare, type DedicatedOcrProvider } from "../../../shared/dedicatedOcr";

interface Props {
  automatic: boolean;
  file: File;
  filename: string;
  chinese: boolean;
  catalog?: Catalog;
  modelId: string;
  sourceLanguage: string;
  targetLanguage: string;
  onModelChange: (value: string) => void;
  onSourceChange: (value: string) => void;
  onTargetChange: (value: string) => void;
  refreshCatalog: () => Promise<void>;
}

interface CloudPending {
  method: "api" | "ai";
  language: string;
  modelId?: string;
  provider: string;
  providerId?: DedicatedOcrProvider;
  strategy?: PdfOcrStrategy;
  aiModelName?: string;
  images: OcrImage[];
}

type OcrPageOutcome = { paragraphs: OcrResultParagraph[] } | { error: string };

const localLanguageLabels: Record<string, string> = {
  auto: "Auto (English + 简体中文)", chn_eng: "简体中文 + English", eng: "English",
  deu: "Deutsch + English", fra: "Français + English",
};

function localLanguage(language: string, source: string) {
  if (language !== "auto") return { deu: "deu+eng", fra: "fra+eng", eng: "eng", chn_eng: "chi_sim+eng" }[language] ?? "eng";
  if (source === "de") return "deu+eng";
  if (source === "fr") return "fra+eng";
  if (source === "ja") return "jpn+eng";
  if (source === "zh" || source === "zh-TW") return source === "zh-TW" ? "chi_tra+eng" : "chi_sim+eng";
  return "eng";
}

function failureCode(error: unknown) {
  if (error instanceof ApiError) return error.code;
  if (error instanceof Error && error.name === "TimeoutError") return "ocr_timeout";
  if (error instanceof Error && /^[a-z][a-z0-9_]+$/u.test(error.message)) return error.message;
  return "ocr_upstream_error";
}

function ocrStrategyLabel(strategy: PdfOcrStrategy) {
  if (strategy === "api_only") return label("仅 OCR API", "OCR API only");
  if (strategy === "fallback") return label("OCR API 优先，AI 兜底", "OCR API first, AI fallback");
  return label("OCR API + AI 双识别复核", "OCR API + AI two-pass check");
}

function ocrErrorMessage(error: unknown, chinese: boolean) {
  const code = failureCode(error);
  return humanError(new ApiError(502, code), chinese);
}

function fileErrorMessage(error: unknown, chinese: boolean) {
  const code = error instanceof Error ? error.message : "invalid_file";
  if (error instanceof Error && error.name === "TimeoutError") return humanError(new ApiError(502, "total_timeout"), chinese);
  const messages: Record<string, [string, string]> = {
    invalid_file: ["无法读取此 PDF，文件可能损坏。", "Could not read this PDF. The file may be damaged."],
    invalid_pdf: ["无法读取此 PDF，文件可能损坏。", "Could not read this PDF. The file may be damaged."],
    encrypted_pdf: ["此 PDF 受密码保护。请先在本地移除密码，再重新打开。", "This PDF is password protected. Remove the password locally, then open it again."],
    too_many_pdf_pages: ["PDF 超过 40 页，请拆分后再处理。", "The PDF exceeds 40 pages. Split it before continuing."],
    document_too_long: ["PDF 可提取文字超过 60,000 字符，请拆分后再处理。", "Extracted text exceeds 60,000 characters. Split the PDF before continuing."],
    file_size: ["PDF 为空或超过 10 MiB。", "The PDF is empty or exceeds 10 MiB."],
  };
  const message = messages[code];
  return message ? label(message[0], message[1]) : label("处理 PDF 时失败，请重试。", "PDF processing failed. Try again.");
}

function pageTone(page: PdfPageState) {
  if (page.kind === "blank") return "blank";
  if (page.kind === "text") return "ready";
  if (page.ocrStatus === "failed") return "failed";
  if (page.ocrStatus === "recognized") return page.adopted ? "ready" : "review";
  return "attention";
}

function printMissing(paragraph: PdfParagraph, pageNumber: number) {
  if (paragraph.translationState === "done" && paragraph.translation.trim()) return undefined;
  return labelFill("［第 {page} 页 · 译文缺失］", "[Page {page} · translation missing]", { page: pageNumber });
}

export default function PdfWorkspace({
  automatic, file, filename, chinese, catalog, modelId, sourceLanguage, targetLanguage,
  onModelChange, onSourceChange, onTargetChange, refreshCatalog,
}: Props) {
  const { i18n } = useTranslation();
  const l = label;
  const documentRef = useRef<Awaited<ReturnType<typeof openPdf>> | null>(null);
  const ocrTask = useRef<AbortController | null>(null);
  const translationTask = useRef<AbortController | null>(null);
  const previewTask = useRef<AbortController | null>(null);
  const paragraphSequence = useRef(0);
  const [pages, setPages] = useState<PdfPageState[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [current, setCurrent] = useState(1);
  const [fromPage, setFromPage] = useState(1);
  const [toPage, setToPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [inspection, setInspection] = useState({ current: 0, total: 0 });
  const [fatal, setFatal] = useState("");
  const [preview, setPreview] = useState("");
  const [method, setMethod] = useState<PdfOcrMethod>("local");
  const methodChosen = useRef(false);
  const [ocrLanguage, setOcrLanguage] = useState("auto");
  const [capabilities, setCapabilities] = useState<OcrCapabilities>();
  const [capabilitiesError, setCapabilitiesError] = useState("");
  const [aiModelId, setAiModelId] = useState("");
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [cloudPending, setCloudPending] = useState<CloudPending>();
  const [notice, setNotice] = useState("");
  const [translationNotice, setTranslationNotice] = useState("");
  const [displayMode, setDisplayMode] = useState<PdfDisplayMode>("bilingual");
  const [paused, setPaused] = useState(false);
  const [composing, setComposing] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translationStarted, setTranslationStarted] = useState(false);
  const [delta, setDelta] = useState("");

  const model = catalog?.models.find(item => item.id === modelId)
    ?? catalog?.models.find(item => item.id === catalog.defaultId);
  const chunkSize = Math.max(1, Math.min(2500, catalog?.site.maxInput ?? 2500, model?.maxInput ?? 2500));
  const currentPage = pages.find(page => page.number === current);
  const selectedReady = useMemo(() => pages.filter(page => selected.has(page.number) && pageIsReady(page)), [pages, selected]);
  const editablePage = selectedReady.length === 1 ? selectedReady[0] : undefined;
  const editableSource = editablePage?.paragraphs.map(paragraph => paragraph.text).join("\n\n") ?? "";
  const visibleOutput = useMemo(() => selectedReady.flatMap(page => page.paragraphs)
    .map(paragraph => paragraph.translationState === "done" ? paragraph.translation : "").join("\n\n"), [selectedReady]);
  const outputWithDelta = !translating || !delta ? visibleOutput : visibleOutput + (visibleOutput ? "\n\n" : "") + delta;
  const busy = loading || ocrBusy || translating;

  const localAiModels = capabilities?.ai.models ?? [];
  const aiModel = capabilities ? chooseAiModel(capabilities, aiModelId || modelId) : undefined;
  const aiAvailable = Boolean(aiModel)
    && (localEdition ? localAiAvailable(localAiModels) : Boolean(capabilities?.ai.available));
  const aiReason = localEdition
    ? !localAiModels.length ? "vision_model_unavailable" : !aiAvailable ? "local_model_key" : null
    : capabilities?.ai.reason ?? null;
  const activeCapability = capabilities?.active ?? null;
  const apiAvailable = Boolean(activeCapability?.available);
  const apiReason = activeCapability?.reason ?? "ocr_not_configured";
  const apiStrategy: PdfOcrStrategy = effectiveOcrStrategy(activeCapability?.strategy ?? capabilities?.strategy,
    aiAvailable ? aiModel : undefined);
  const translationModelId = useRef(modelId);
  useEffect(() => { translationModelId.current = modelId; }, [modelId]);

  const reloadCapabilities = useCallback(async () => {
    try {
      const value = await ocrCapabilities();
      setCapabilities(value);
      setCapabilitiesError("");
      setAiModelId(previous => chooseAiModel(value, previous || translationModelId.current)?.id ?? "");
      const hasAi = localEdition ? localAiAvailable(value.ai.models) : Boolean(value.ai.available);
      const hasApi = Boolean(value.active?.available);
      if (!methodChosen.current) {
        setMethod(hasApi ? "api" : hasAi ? "ai" : "local");
      } else {
        setMethod(previous => previous === "api" && !hasApi ? (hasAi ? "ai" : "local")
          : previous === "ai" && !hasAi ? (hasApi ? "api" : "local") : previous);
      }
    } catch (error) {
      setCapabilitiesError(humanError(error, chinese));
    }
  }, [chinese]);

  useEffect(() => {
    document.body.classList.add("pdf-workspace-mounted");
    return () => document.body.classList.remove("pdf-workspace-mounted");
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let opened: Awaited<ReturnType<typeof openPdf>> | undefined;
    void (async () => {
      try {
        if (!file.size || file.size > MAX_PDF_BYTES) throw new Error("file_size");
        const bytes = await file.arrayBuffer();
        controller.signal.throwIfAborted();
        opened = await openPdf(bytes, controller.signal);
        if (controller.signal.aborted) {
          await opened.task.destroy().catch(() => {});
          return;
        }
        documentRef.current = opened;
        const result = await inspectPdf(opened.document, opened.pdf, controller.signal, (number, total) => {
          if (!controller.signal.aborted) setInspection({ current: number, total });
        });
        if (controller.signal.aborted) return;
        const next = result.pages.map(toPageState);
        setPages(next);
        setSelected(new Set(next.map(page => page.number)));
        setCurrent(next[0]?.number ?? 1);
        setFromPage(1);
        setToPage(next.length);
      } catch (error) {
        if (!controller.signal.aborted) setFatal(fileErrorMessage(error, chinese));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    void reloadCapabilities();
    return () => {
      controller.abort();
      previewTask.current?.abort();
      ocrTask.current?.abort();
      translationTask.current?.abort();
      const active = documentRef.current;
      documentRef.current = null;
      if (active) void active.task.destroy().catch(() => {});
      else if (opened) void opened.task.destroy().catch(() => {});
    };
  }, [chinese, file, reloadCapabilities]);

  useEffect(() => {
    if (!documentRef.current || !currentPage || fatal) return;
    const controller = new AbortController();
    previewTask.current?.abort();
    previewTask.current = controller;
    setPreview("");
    void renderPdfPage(documentRef.current.document, currentPage.number, currentPage.rotation, {
      targetEdge: 1150, mimeType: "image/jpeg", limitBytes: Math.floor(MAX_OCR_IMAGE_BYTES / 2),
      signal: controller.signal,
    }).then(value => {
      if (!controller.signal.aborted && previewTask.current === controller) setPreview(value.dataUrl);
    }).catch(() => {});
    return () => controller.abort();
  }, [currentPage, fatal]);

  function updatePage(number: number, update: (page: PdfPageState) => PdfPageState) {
    setPages(previous => previous.map(page => page.number === number ? update(page) : page));
  }

  function selectOnly(number: number) {
    setSelected(new Set([number]));
    setCurrent(number);
  }

  function selectRange() {
    const low = Math.max(1, Math.min(fromPage, toPage, pages.length));
    const high = Math.min(pages.length, Math.max(fromPage, toPage, 1));
    setSelected(new Set(Array.from({ length: high - low + 1 }, (_, index) => low + index)));
  }

  function setPageKind(kind: PdfPageKind) {
    if (!currentPage || busy) return;
    updatePage(currentPage.number, page => {
      if (kind === "text") return {
        ...page, kind, reason: "manual_text", manual: true, ocrStatus: "none", ocrMethod: undefined,
        ocrError: "", ocrProvider: undefined, ocrStrategy: undefined, ocrAlternative: undefined,
        adopted: true, paragraphs: page.autoParagraphs.map(item => ({ ...item })),
      };
      if (kind === "blank") return {
        ...page, kind, reason: "manual_blank", manual: true, ocrStatus: "none", ocrMethod: undefined,
        ocrError: "", ocrProvider: undefined, ocrStrategy: undefined, ocrAlternative: undefined,
        adopted: true, paragraphs: [],
      };
      return {
        ...page, kind, reason: "manual_ocr", manual: true, ocrStatus: "none", ocrMethod: undefined,
        ocrError: "", ocrProvider: undefined, ocrStrategy: undefined, ocrAlternative: undefined,
        adopted: false, paragraphs: [],
      };
    });
    setNotice("");
    setTranslationStarted(false);
  }

  function rotateCurrent() {
    if (!currentPage || busy) return;
    updatePage(currentPage.number, page => page.kind !== "needs_ocr" ? { ...page, rotation: (page.rotation + 90) % 360 } : {
      ...page, rotation: (page.rotation + 90) % 360, ocrStatus: "none", ocrMethod: undefined,
      ocrError: "", ocrProvider: undefined, ocrStrategy: undefined, ocrAlternative: undefined,
      adopted: false, paragraphs: [],
    });
    setNotice(l("旋转只影响预览和之后的页图；已有识别结果已清除，需要重新识别。",
      "Rotation changes the preview and later page images. Existing OCR was cleared and must be run again."));
  }

  function editParagraph(pageNumber: number, paragraphId: string, update: Partial<Pick<PdfParagraph, "text" | "uncertain">>) {
    if (busy) return;
    updatePage(pageNumber, page => ({
      ...page,
      adopted: page.kind === "needs_ocr" ? automatic : page.adopted,
      paragraphs: page.paragraphs.map(paragraph => paragraph.id === paragraphId ? {
        ...paragraph, ...update,
        ...(update.text !== undefined ? { partialOutputs: undefined, translation: "", translationState: "untranslated" as const, translationError: "" } : {}),
      } : paragraph),
    }));
    setTranslationStarted(false);
  }

  function addParagraph() {
    if (!currentPage || busy) return;
    const pageNumber = currentPage.number;
    const fallbackSource: PdfOcrMethod = apiAvailable ? "api" : aiAvailable ? "ai" : "local";
    const source: PdfParagraphSource = currentPage.kind === "text" ? "text" : currentPage.ocrMethod ?? fallbackSource;
    const existing = documentCharacters(pages);
    if (existing >= MAX_DOCUMENT_CHARS) {
      setNotice(l("文档已达到 60,000 字符上限。", "The document has reached the 60,000-character limit."));
      return;
    }
    updatePage(pageNumber, page => ({
      ...page, adopted: page.kind === "needs_ocr" ? automatic : page.adopted,
      paragraphs: [...page.paragraphs, {
        id: `${pageNumber}-manual-${++paragraphSequence.current}`, pageNumber, source, text: "",
        uncertain: false, confidence: null, bbox: null, translation: "", translationState: "untranslated", translationError: "",
      }],
    }));
    setTranslationStarted(false);
  }

  function removeParagraph(pageNumber: number, paragraphId: string) {
    if (busy) return;
    updatePage(pageNumber, page => ({
      ...page, adopted: page.kind === "needs_ocr" ? automatic : page.adopted,
      paragraphs: page.paragraphs.filter(paragraph => paragraph.id !== paragraphId),
    }));
    setTranslationStarted(false);
  }

  function replaceCombinedText(value: string) {
    if (!editablePage || busy) return;
    const values = value.split(/\n\s*\n/u).map(item => item.trim()).filter(Boolean);
    const pageNumber = editablePage.number;
    updatePage(pageNumber, page => {
      const source = page.paragraphs[0]?.source ?? (page.kind === "text" ? "text" : page.ocrMethod ?? "local");
      const paragraphs = values.map((text, index): PdfParagraph => {
        const previous = page.paragraphs[index];
        if (previous?.text === text) return previous;
        return {
          id: previous?.id ?? `${pageNumber}-manual-${++paragraphSequence.current}`, pageNumber, source, text,
          uncertain: false, confidence: previous?.confidence ?? null, bbox: previous?.bbox ?? null,
          translation: "", translationState: "untranslated", translationError: "",
        };
      });
      return { ...page, adopted: page.kind === "needs_ocr" ? automatic : page.adopted, paragraphs };
    });
    setTranslationStarted(false);
  }

  function adoptPage(pageNumber: number) {
    if (busy) return;
    updatePage(pageNumber, page => page.kind === "needs_ocr" && page.ocrStatus === "recognized" && page.paragraphs.some(item => item.text.trim())
      ? { ...page, adopted: true } : page);
    setNotice(l("已采用这一页的校对原文。翻译只会发送已采用的段落。", "Proofread text adopted. Translation sends only adopted paragraphs."));
  }

  function adoptAlternative(pageNumber: number) {
    if (busy) return;
    updatePage(pageNumber, page => page.ocrAlternative?.paragraphs.length ? {
      ...page,
      paragraphs: page.ocrAlternative.paragraphs.map(paragraph => ({ ...paragraph, pageNumber })),
      ocrAlternative: undefined,
      ocrMethod: page.ocrAlternative.source === "ai" ? "ai" : page.ocrMethod ?? "api",
      ocrProvider: page.ocrAlternative.provider,
      ocrStatus: "recognized", ocrError: "", adopted: false,
    } : page);
    setNotice(l("已采用另一识别结果，请校对后再采用本页。", "Alternative recognition adopted. Proofread and adopt this page before translating."));
  }

  function applyOcrResult(pageNumber: number, ocrMethod: PdfOcrMethod, items: OcrResultParagraph[],
    meta?: { provider?: string; strategy?: PdfOcrStrategy; alternative?: PdfPageState["ocrAlternative"] }) {
    const paragraphs = toParagraphs(items.map(item => ({
      text: item.text.trim().slice(0, MAX_OCR_PAGE_CHARS), uncertain: item.uncertain,
      confidence: item.confidence, bbox: item.bbox,
    })).filter(item => item.text), pageNumber, ocrMethod, "ocr");
    setPages(previous => previous.map(page => {
      if (page.number !== pageNumber) return page;
      const pageCharacters = paragraphs.reduce((total, paragraph) => total + [...paragraph.text].length, 0);
      const otherCharacters = previous.filter(item => item.number !== pageNumber)
        .reduce((total, item) => total + item.paragraphs.reduce((sum, paragraph) => sum + [...paragraph.text].length, 0), 0);
      if (!paragraphs.length) return { ...page, ocrMethod, ocrStatus: "failed", ocrError: "ocr_empty",
        ocrProvider: meta?.provider, ocrStrategy: meta?.strategy, ocrAlternative: undefined, adopted: false, paragraphs: [] };
      if (pageCharacters > MAX_OCR_PAGE_CHARS || otherCharacters + pageCharacters > MAX_DOCUMENT_CHARS) {
        return { ...page, ocrMethod, ocrStatus: "failed", ocrError: "document_too_long",
          ocrProvider: meta?.provider, ocrStrategy: meta?.strategy, ocrAlternative: undefined, adopted: false, paragraphs: [] };
      }
      return { ...page, ocrMethod, ocrStatus: "recognized", ocrError: "",
        ocrProvider: meta?.provider, ocrStrategy: meta?.strategy, ocrAlternative: meta?.alternative,
        adopted: automatic, autoAdopted: automatic, paragraphs };
    }));
  }

  function failOcrPage(pageNumber: number, ocrMethod: PdfOcrMethod, code: string) {
    updatePage(pageNumber, page => ({
      ...page, ocrMethod, ocrStatus: "failed", ocrError: code, ocrProvider: undefined, ocrStrategy: undefined,
      ocrAlternative: undefined, adopted: false, paragraphs: [],
    }));
  }

  function pendingOcrPages() {
    return pages.filter(page => selected.has(page.number) && page.kind === "needs_ocr"
      && page.ocrStatus !== "recognized").map(page => page.number);
  }

  async function prepareCloud(targetMethod: "ai" | "api", targets: number[]) {
    if (!documentRef.current || !capabilities) return;
    if (targetMethod === "ai" && !aiAvailable) {
      setNotice(humanError(new ApiError(400, aiReason ?? "vision_model_unavailable"), chinese));
      return;
    }
    if (targetMethod === "api") {
      if (!activeCapability) {
        setNotice(humanError(new ApiError(403, "ocr_not_configured"), chinese));
        return;
      }
      if (!activeCapability.available) {
        setNotice(humanError(new ApiError(403, activeCapability.reason ?? "ocr_disabled"), chinese));
        return;
      }
    }
    const capability = targetMethod === "api" ? activeCapability! : capabilities.ai;
    const strategy = targetMethod === "api" ? apiStrategy : undefined;
    if (capability.remaining !== null && targets.length > capability.remaining) {
      setNotice(humanError(new ApiError(429, "ocr_daily_limit"), chinese));
      return;
    }
    if (targetMethod === "api" && strategy === "collab"
        && capabilities.ai.remaining !== null && targets.length > capabilities.ai.remaining) {
      setNotice(humanError(new ApiError(429, "ocr_daily_limit"), chinese));
      return;
    }
    const controller = new AbortController();
    ocrTask.current = controller;
    setOcrBusy(true);
    setOcrProgress(0);
    setNotice("");
    try {
      const images: OcrImage[] = [];
      for (const [index, pageNumber] of targets.entries()) {
        const page = pages.find(item => item.number === pageNumber);
        if (!page) continue;
        const image = await renderPdfPage(documentRef.current.document, pageNumber, page.rotation, {
          targetEdge: 1800, mimeType: "image/jpeg", limitBytes: MAX_OCR_IMAGE_BYTES, signal: controller.signal,
        });
        images.push({ pageNumber, dataUrl: image.dataUrl });
        if (!controller.signal.aborted) setOcrProgress(Math.round((index + 1) / targets.length * 100));
      }
      controller.signal.throwIfAborted();
      const chosenModel = chooseAiModel(capabilities, aiModelId || modelId);
      const usesAi = targetMethod === "ai" || strategy === "fallback" || strategy === "collab";
      if (usesAi && !chosenModel) {
        setNotice(humanError(new ApiError(400, "vision_model_unavailable"), chinese));
        return;
      }
      setCloudPending({
        method: targetMethod, language: ocrLanguage, images,
        modelId: targetMethod === "ai" || strategy === "fallback" || strategy === "collab" ? chosenModel?.id : undefined,
        provider: targetMethod === "api" ? activeCapability!.provider
          : chosenModel?.displayName ?? l("AI 视觉模型", "AI vision model"),
        providerId: targetMethod === "api" ? activeCapability?.id : undefined,
        strategy,
        aiModelName: targetMethod === "api" && strategy !== "api_only"
          ? chosenModel?.displayName ?? l("AI 视觉模型", "AI vision model") : undefined,
      });
    } catch (error) {
      if (!controller.signal.aborted) setNotice(ocrErrorMessage(error, chinese));
    } finally {
      if (ocrTask.current === controller) {
        ocrTask.current = null;
        setOcrBusy(false);
        setOcrProgress(0);
      }
    }
  }

  async function runLocal(targets: number[]) {
    if (!documentRef.current) return;
    const controller = new AbortController();
    ocrTask.current = controller;
    setOcrBusy(true);
    setOcrProgress(0);
    setNotice("");
    const language = localLanguage(ocrLanguage, sourceLanguage);
    try {
      const { recognizeImage } = await import("./files");
      for (const [index, pageNumber] of targets.entries()) {
        controller.signal.throwIfAborted();
        const page = pages.find(item => item.number === pageNumber);
        if (!page) continue;
        try {
          const image = await renderPdfPage(documentRef.current.document, pageNumber, page.rotation, {
            targetEdge: 1900, mimeType: "image/jpeg", signal: controller.signal,
          });
          const result = await recognizeImage(image.dataUrl, language, controller.signal, percent => {
            if (!controller.signal.aborted) setOcrProgress(Math.round((index + percent / 100) / targets.length * 100));
          });
          applyOcrResult(pageNumber, "local", result.paragraphs);
        } catch (error) {
          if (controller.signal.aborted) break;
          failOcrPage(pageNumber, "local", failureCode(error));
        }
        if (!controller.signal.aborted) setOcrProgress(Math.round((index + 1) / targets.length * 100));
      }
      if (controller.signal.aborted) setNotice(l("本机离线识别已停止。已完成页保留，未完成页可重试。",
        "Local offline OCR stopped. Completed pages are kept; unfinished pages can be retried."));
    } finally {
      if (ocrTask.current === controller) {
        ocrTask.current = null;
        setOcrBusy(false);
        setOcrProgress(0);
      }
    }
  }

  async function recognizeActivePages(
    pending: CloudPending,
    signal: AbortController,
    onProgress: (value: number) => void,
  ) {
    const outcomes = new Map<number, OcrPageOutcome>();
    const providerId = pending.providerId;
    const capability = capabilities?.active;
    if (!providerId || !capability || capability.id !== providerId) {
      for (const image of pending.images) outcomes.set(image.pageNumber, { error: "ocr_disabled" });
      return outcomes;
    }
    const batchSize = localEdition || automatic ? 1 : Math.max(1, Math.min(4, capability.batchPages || 1));
    let processed = 0;
    for (let offset = 0; offset < pending.images.length; offset += batchSize) {
      if (signal.signal.aborted) break;
      const chunk = pending.images.slice(offset, offset + batchSize);
      if (localEdition) {
        for (const image of chunk) {
          if (signal.signal.aborted) break;
          try {
            const paragraphs = await recognizeLocalDedicated(providerId, image, pending.language, signal.signal);
            outcomes.set(image.pageNumber, { paragraphs });
          } catch (error) {
            if (signal.signal.aborted) break;
            outcomes.set(image.pageNumber, { error: failureCode(error) });
          }
          processed++;
          onProgress(processed / pending.images.length);
        }
      } else {
        try {
          const response = await recognizeServer("active", {
            requestId: createRequestId(), providerId, language: pending.language, images: chunk,
          }, signal.signal);
          for (const result of response.results) outcomes.set(result.pageNumber, { paragraphs: result.paragraphs });
          for (const error of response.errors) {
            if (error.code !== "cancelled") outcomes.set(error.pageNumber, { error: error.code });
          }
          if (signal.signal.aborted || response.errors.some(error => error.code === "cancelled")) break;
        } catch (error) {
          if (signal.signal.aborted) break;
          const code = failureCode(error);
          for (const image of chunk) outcomes.set(image.pageNumber, { error: code });
        }
        processed += chunk.length;
        onProgress(processed / pending.images.length);
      }
    }
    return outcomes;
  }

  async function recognizeAiPages(
    pending: CloudPending,
    images: OcrImage[],
    signal: AbortController,
    onProgress: (value: number) => void,
  ) {
    const outcomes = new Map<number, OcrPageOutcome>();
    if (!images.length) return outcomes;
    if (!pending.modelId) {
      for (const image of images) outcomes.set(image.pageNumber, { error: "vision_model_required" });
      return outcomes;
    }
    const batchSize = localEdition ? 1 : Math.max(1, Math.min(4, capabilities?.ai.batchPages || 1));
    let processed = 0;
    for (let offset = 0; offset < images.length; offset += batchSize) {
      if (signal.signal.aborted) break;
      const chunk = images.slice(offset, offset + batchSize);
      if (localEdition) {
        for (const image of chunk) {
          if (signal.signal.aborted) break;
          try {
            const paragraphs = await recognizeLocalAi(pending.modelId, image, signal.signal);
            outcomes.set(image.pageNumber, { paragraphs });
          } catch (error) {
            if (signal.signal.aborted) break;
            outcomes.set(image.pageNumber, { error: failureCode(error) });
          }
          processed++;
          onProgress(processed / images.length);
        }
      } else {
        try {
          const response = await recognizeServer("ai", {
            requestId: createRequestId(), language: pending.language, modelId: pending.modelId, images: chunk,
          }, signal.signal);
          for (const result of response.results) outcomes.set(result.pageNumber, { paragraphs: result.paragraphs });
          for (const error of response.errors) {
            if (error.code !== "cancelled") outcomes.set(error.pageNumber, { error: error.code });
          }
          if (signal.signal.aborted || response.errors.some(error => error.code === "cancelled")) break;
        } catch (error) {
          if (signal.signal.aborted) break;
          const code = failureCode(error);
          for (const image of chunk) outcomes.set(image.pageNumber, { error: code });
        }
        processed += chunk.length;
        onProgress(processed / images.length);
      }
    }
    return outcomes;
  }

  function recognitionSummary(count: number) {
    return automatic
      ? labelFill("已识别 {count} 页，请核对原文和译文。", "Recognized {count} pages. Check the source and translation.", { count })
      : labelFill("已收到 {count} 页识别结果，请逐页校对并采用后再翻译。", "Received {count} recognized pages. Proofread and adopt each page before translating.", { count });
  }

  async function runApiCloud(pending: CloudPending, controller: AbortController) {
    let completed = 0, fallbackUsed = 0, differences = 0, unverified = 0;
    let firstError = "";
    const size = automatic ? 1 : pending.images.length;
    for (let offset = 0; offset < pending.images.length; offset += size) {
      if (controller.signal.aborted) return;
      await processBatch({ ...pending, images: pending.images.slice(offset, offset + size) },
        percent => setOcrProgress(Math.round((offset + size * percent / 100) / pending.images.length * 100)));
    }
    if (controller.signal.aborted) return;
    if (completed) {
      let message = recognitionSummary(completed);
      if (fallbackUsed) message += " " + labelFill("其中 {count} 页由 AI 兜底。", "{count} page(s) used AI fallback.", { count: fallbackUsed });
      if (differences) message += " " + labelFill("有 {count} 页两种 OCR 结果不一致，已标为疑难并保留 AI 复核文本。", "{count} page(s) differed between the two OCRs and were marked uncertain with the AI result kept for comparison.", { count: differences });
      if (unverified) message += " " + labelFill("有 {count} 页 AI 复核未成功，保留 OCR API 结果。", "{count} page(s) could not be AI-verified; OCR API results were kept.", { count: unverified });
      setNotice(message);
    } else if (firstError) {
      setNotice(humanError(new ApiError(502, firstError), chinese));
    }

    async function processBatch(pending: CloudPending, report: (percent: number) => void) {
      const strategy = pending.strategy ?? "api_only";
      const usesAi = strategy !== "api_only";
      const apiOutcomes = await recognizeActivePages(pending, controller,
        progress => report(usesAi ? Math.round(progress * 45) : Math.round(progress * 100)));
      if (controller.signal.aborted) {
        setNotice(l("云端识别已停止。已完成页保留，未完成页需要你再次确认后才会重试。",
          "Cloud OCR stopped. Completed pages are kept; unfinished pages are retried only after you confirm again."));
        return;
      }
      const aiImages = strategy === "collab" ? pending.images
        : strategy === "fallback" ? pending.images.filter(image => {
          const outcome = apiOutcomes.get(image.pageNumber);
          return !outcome || "error" in outcome || outcome.paragraphs.length === 0;
        }) : [];
      let aiOutcomes = new Map<number, OcrPageOutcome>();
      if (aiImages.length) {
        aiOutcomes = await recognizeAiPages(pending, aiImages, controller,
          progress => report(45 + Math.round(progress * 55)));
      }
      if (controller.signal.aborted) {
        setNotice(l("云端识别已停止。已完成页保留，未完成页需要你再次确认后才会重试。",
          "Cloud OCR stopped. Completed pages are kept; unfinished pages are retried only after you confirm again."));
        return;
      }
      const aiName = pending.aiModelName ?? l("AI 视觉模型", "AI vision model");
      for (const image of pending.images) {
        const api = apiOutcomes.get(image.pageNumber);
        const ai = aiOutcomes.get(image.pageNumber);
        const apiOk = api && "paragraphs" in api && api.paragraphs.length > 0;
        const aiOk = ai && "paragraphs" in ai && ai.paragraphs.length > 0;
        if (apiOk) {
          if (strategy === "collab") {
            if (aiOk) {
              if (normalizeForOcrCompare(api.paragraphs) === normalizeForOcrCompare(ai.paragraphs)) {
                applyOcrResult(image.pageNumber, "api", api.paragraphs, {
                  provider: pending.provider, strategy,
                });
              } else {
                const primary = api.paragraphs.map(item => ({ ...item, uncertain: true }));
                const alternative = toParagraphs(ai.paragraphs.map(item => ({
                  text: item.text.trim().slice(0, MAX_OCR_PAGE_CHARS), uncertain: item.uncertain,
                  confidence: item.confidence, bbox: item.bbox,
                })).filter(item => item.text), image.pageNumber, "ai", "alt");
                applyOcrResult(image.pageNumber, "api", primary, {
                  provider: pending.provider, strategy,
                  alternative: { source: "ai", provider: aiName, paragraphs: alternative },
                });
                differences++;
              }
            } else {
              applyOcrResult(image.pageNumber, "api", api.paragraphs, {
                provider: pending.provider, strategy,
              });
              unverified++;
            }
          } else {
            applyOcrResult(image.pageNumber, "api", api.paragraphs, {
              provider: pending.provider, strategy,
            });
          }
          completed++;
        } else if (aiOk) {
          applyOcrResult(image.pageNumber, "ai", ai.paragraphs, { provider: aiName, strategy });
          completed++;
          fallbackUsed++;
        } else {
          const code = (api && "error" in api ? api.error : "")
            || (ai && "error" in ai ? ai.error : "") || "ocr_upstream_error";
          if (!firstError) firstError = code;
          failOcrPage(image.pageNumber, "api", code);
        }
      }
    }
  }

  async function runCloud(pending: CloudPending) {
    if (!capabilities || !documentRef.current) return;
    const controller = new AbortController();
    ocrTask.current = controller;
    setCloudPending(undefined);
    setOcrBusy(true);
    setOcrProgress(0);
    setNotice("");
    try {
      if (pending.method === "api") {
        await runApiCloud(pending, controller);
        return;
      }
      const capability = capabilities.ai;
      const batchSize = localEdition || automatic ? 1 : Math.max(1, Math.min(4, capability.batchPages || 1));
      let completed = 0;
      for (let offset = 0; offset < pending.images.length; offset += batchSize) {
        controller.signal.throwIfAborted();
        const images = pending.images.slice(offset, offset + batchSize);
        try {
          if (localEdition) {
            const image = images[0];
            if (!image || !pending.modelId) throw new ApiError(400, "vision_model_required");
            const paragraphs = await recognizeLocalAi(pending.modelId, image, controller.signal);
            applyOcrResult(image.pageNumber, "ai", paragraphs);
            completed++;
          } else {
            const response = await recognizeServer("ai", {
              requestId: createRequestId(), language: pending.language, modelId: pending.modelId, images,
            }, controller.signal);
            for (const result of response.results) applyOcrResult(result.pageNumber, "ai", result.paragraphs);
            for (const error of response.errors) {
              if (error.code !== "cancelled") failOcrPage(error.pageNumber, "ai", error.code);
            }
            completed += response.results.length;
            if (response.errors.some(error => error.code === "cancelled") || controller.signal.aborted) break;
          }
        } catch (error) {
          if (controller.signal.aborted) break;
          const code = failureCode(error);
          for (const image of images) failOcrPage(image.pageNumber, "ai", code);
          setNotice(ocrErrorMessage(error, chinese));
          break;
        }
        if (!controller.signal.aborted) setOcrProgress(Math.round((offset + images.length) / pending.images.length * 100));
      }
      if (controller.signal.aborted) setNotice(l("云端识别已停止。已完成页保留，未完成页需要你再次确认后才会重试。",
        "Cloud OCR stopped. Completed pages are kept; unfinished pages are retried only after you confirm again."));
      else if (completed) setNotice(recognitionSummary(completed));
    } finally {
      if (ocrTask.current === controller) {
        ocrTask.current = null;
        setOcrBusy(false);
        setOcrProgress(0);
        void reloadCapabilities();
      }
    }
  }

  function startRecognition() {
    if (loading || ocrBusy || (translating && !automatic) || !pages.length) return;
    const targets = pendingOcrPages();
    if (!targets.length) {
      setNotice(l("所选页中没有待识别或识别失败的页面。已完成的识别不会自动重发。",
        "No selected page needs OCR or is awaiting retry. Completed recognition is not sent again."));
      return;
    }
    setPaused(false);
    if (method === "local") void runLocal(targets);
    else void prepareCloud(method, targets);
    setTranslationStarted(false);
  }

  const config = JSON.stringify([model?.id, sourceLanguage, targetLanguage, chunkSize]);
  const previousConfig = useRef(config);
  useLayoutEffect(() => {
    if (previousConfig.current === config) return;
    previousConfig.current = config;
    if (!pages.some(page => page.paragraphs.some(p => p.translationState !== "untranslated" || p.partialOutputs))) return;
    translationTask.current?.abort();
    translationTask.current = null;
    setTranslating(false);
    setPaused(true);
    setTranslationStarted(false);
    setTranslationNotice("");
    setDelta("");
    setPages(current => current.map(page => ({
      ...page,
      paragraphs: page.paragraphs.map(p => ({
        ...p, partialOutputs: undefined, translation: "", translationError: "", translationState: "untranslated" as const,
      })),
    })));
  }, [config, pages]);

  const makePlan = useMemo(() => createDocumentPlanner(chunkSize, MAX_DOCUMENT_REQUESTS), [chunkSize]);
  const plan = useMemo(() => {
    const targets: { paragraph: PdfParagraph; parts: TextPart[] }[] = [];
    let requests = 0;
    let chars = 0;
    let tooLong = false;
    for (const paragraph of readyParagraphs(pages, selected)) {
      if (paragraph.translationState === "done" || !paragraph.text.trim()) continue;
      const partPlan = makePlan(paragraph.text);
      if (!partPlan.parts) {
        tooLong = true;
        continue;
      }
      const index = paragraph.partialOutputs?.length ?? 0;
      requests += partPlan.remainingRequests[index];
      chars += partPlan.remainingChars[index];
      targets.push({ paragraph, parts: partPlan.parts });
    }
    return { targets, requests, chars, tooLong };
  }, [makePlan, pages, selected]);
  const quotaShort = Boolean(catalog && (plan.requests > catalog.quota.requests || plan.chars > catalog.quota.chars));
  const tooManyRequests = plan.requests > MAX_DOCUMENT_REQUESTS || plan.tooLong;

  function updateTranslation(target: PdfParagraph, update: Partial<PdfParagraph>) {
    updatePage(target.pageNumber, page => ({
      ...page, paragraphs: page.paragraphs.map(p => p.id === target.id ? { ...p, ...update } : p),
    }));
  }

  const startAutomatic = useEffectEvent(() => { void translatePages(); });
  useEffect(() => {
    if (!automatic || paused || composing || loading || translating || cloudPending ||
      !model || !plan.targets.length || tooManyRequests || quotaShort) return;
    const timer = window.setTimeout(startAutomatic, ocrBusy ? 0 : 350);
    return () => window.clearTimeout(timer);
  }, [automatic, paused, composing, loading, translating, cloudPending, model, plan, tooManyRequests, quotaShort, ocrBusy]);

  async function translatePages() {
    if (translationTask.current || loading || (ocrBusy && !automatic) || !model || !plan.targets.length || tooManyRequests || quotaShort) return;
    const controller = new AbortController();
    translationTask.current = controller;
    setPaused(false);
    setTranslating(true);
    setTranslationStarted(true);
    setTranslationNotice("");
    setDelta("");
    const request: Omit<TranslationRequest, "requestId" | "text"> = {
      modelId: model.id, sourceLanguage, targetLanguage, saveHistory: false, preserveLineBreaks: false,
    };
    try {
      outer: for (const { paragraph: target, parts } of plan.targets) {
        controller.signal.throwIfAborted();
        const outputs = [...(target.partialOutputs ?? [])];
        for (let index = outputs.length; index < parts.length; index++) {
          controller.signal.throwIfAborted();
          const part = parts[index];
          if (!part.translate) {
            outputs.push(part.text);
            continue;
          }
          updateTranslation(target, { translationState: "pending", translationError: "", partialOutputs: [...outputs] });
          const response = await requestTranslation({ ...request, requestId: createRequestId(), text: part.text },
            controller.signal, result => {
              if (translationTask.current === controller && !controller.signal.aborted) setDelta(result.output);
            });
          if (translationTask.current !== controller) return;
          if (controller.signal.aborted || response.status !== "done") {
            const code = controller.signal.aborted || response.status === "cancelled"
              ? "cancelled" : response.failure?.code ?? "network_error";
            updateTranslation(target, { translationState: "failed", translationError: code });
            setTranslationNotice(controller.signal.aborted
              ? l("已停止。已完成片段与页面均保留，可从当前片段继续。", "Stopped. Completed sections and pages are kept. Resume from this section when ready.")
              : humanError(response.failure ?? new ApiError(502, code), chinese));
            setDelta("");
            setPaused(true);
            break outer;
          }
          outputs.push(response.output.trim());
          setDelta("");
        }
        const translation = outputs.join("").trim();
        updateTranslation(target, { translation, partialOutputs: undefined, translationState: "done", translationError: "" });
      }
    } catch (error) {
      if (translationTask.current !== controller) return;
      setPaused(true);
      if (controller.signal.aborted) {
        setTranslationNotice(l("已停止。已完成片段与页面均保留，可从当前片段继续。",
          "Stopped. Completed sections and pages are kept. Resume from this section when ready."));
      } else {
        setTranslationNotice(humanError(error, chinese));
      }
    } finally {
      if (translationTask.current === controller) {
        translationTask.current = null;
        setTranslating(false);
        setDelta("");
        void refreshCatalog();
      }
    }
  }

  function stopCurrent() {
    setPaused(true);
    ocrTask.current?.abort();
    translationTask.current?.abort();
  }

  const title = (filename.replace(/\.[^.]+$/u, "").replace(/[^\p{L}\p{N}._ -]/gu, "_").slice(0, 80) || "document");
  const markdownName = `${title}-bilingual.md`;
  const textName = `${title}-translated.txt`;

  const downloadPages = useMemo(() => pages.filter(page => selected.has(page.number) && page.kind !== "blank")
    .map(page => pageIsReady(page) ? page.paragraphs.filter(p => p.text.trim()).map(p => ({
      source: p.text, translation: p.translationState === "done" ? p.translation : "",
    })) : []), [pages, selected]);
  const printDocument = useMemo(() => <article className="pdf-print-document" lang={i18n.language}>
      <header><h1>{title}</h1><p>{l("译桌双语打印版 · 重新排版，不保留原 PDF 版式", "TransStack bilingual print edition · newly typeset, original PDF layout not preserved")}</p></header>
      {pages.map(page => <section className="pdf-print-page" key={page.number}>
        <h2>{labelFill("第 {page} 页", "Page {page}", { page: page.number })}</h2>
        {page.kind === "blank" && <p>{l("空白页，已跳过。", "Blank page, skipped.")}</p>}
        {page.kind !== "blank" && !pageIsReady(page) && <p className="pdf-missing">{l("此页尚未就绪：", "This page is not ready: ")}{pageStatusLabel(page)}</p>}
        {pageIsReady(page) && page.paragraphs.map((paragraph, index) => <div className="pdf-print-paragraph" key={paragraph.id}>
          <div><h3>{labelFill("原文 {index}", "Original {index}", { index: index + 1 })}</h3><p dir="auto">{paragraph.text}</p></div>
          <div><h3>{labelFill("译文 {index}", "Translation {index}", { index: index + 1 })}</h3>{paragraph.translationState === "done" && paragraph.translation.trim()
            ? <p dir="auto">{paragraph.translation}</p> : <p className="pdf-missing">{printMissing(paragraph, page.number)}</p>}</div>
        </div>)}
      </section>)}
    </article>, [pages, title, l, i18n.language]);

  if (fatal) return <div className="surface settings-card pdf-workspace" role="alert">
    <h2>{l("无法打开 PDF", "Could not open the PDF")}</h2>
    <p>{fatal}</p>
  </div>;

  if (loading) return <div className="surface settings-card pdf-workspace" role="status">
    <div className="heading-with-help">
      <strong>{l("正在本机检查文字层与页图…", "Inspecting text layers and page images locally…")}</strong>
      {!inspection.total && <HelpHint
        label={l("查看本地检查说明", "About local inspection")}
        summary={l("只读取结构，不调用 OCR 或模型。", "Structure is inspected locally without OCR or model calls.")}>
        <p>{l("检查与页图渲染都在当前设备完成，不会上传 PDF 或调用任何模型。",
          "Inspection and page rendering happen on this device without uploading the PDF or calling any model.")}</p>
      </HelpHint>}
    </div>
    {inspection.total && <p className="muted">{inspection.current} / {inspection.total}</p>}
    <progress max={inspection.total || undefined} value={inspection.current || undefined} />
  </div>;

  return <div className="pdf-workspace">
    <div className="surface settings-card pdf-intro">
      <div>
        <div className="heading-with-help">
          <strong>{labelFill("{count} 页已在本机分类", "{count} pages classified locally", { count: pages.length })}</strong>
          <HelpHint
            label={l("查看 PDF 分类说明", "About PDF classification")}
            summary={l("本机分类，未调用识别或翻译。", "Classified locally without recognition or translation calls.")}>
            <p>{l("文字层可直接校对；扫描页可使用当前 OCR API、AI OCR 或本机离线识别。",
              "Text layers are ready to proofread; scanned pages can use the current OCR API, AI OCR or local offline OCR.")}</p>
          </HelpHint>
        </div>
      </div>
      <div className="pdf-page-selection">
        <span>{selected.size} {l("页已选择", "pages selected")}</span>
        <button type="button" disabled={busy} onClick={() => selectOnly(current)}>{l("仅当前页", "Current page")}</button>
        <button type="button" disabled={busy} onClick={() => setSelected(new Set(pages.map(page => page.number)))}>{l("全部页", "All pages")}</button>
        <button type="button" disabled={busy} onClick={() => setSelected(new Set())}>{l("清除选择", "Clear")}</button>
      </div>
      <div className="control-row pdf-range">
        <label>{l("从", "From")}<input type="number" min={1} max={pages.length} value={fromPage}
          onChange={event => setFromPage(Number(event.target.value))} /></label>
        <label>{l("到", "To")}<input type="number" min={1} max={pages.length} value={toPage}
          onChange={event => setToPage(Number(event.target.value))} /></label>
        <button type="button" disabled={busy} onClick={selectRange}>{l("选择页码范围", "Select range")}</button>
      </div>
    </div>

    <nav className="pdf-page-nav" aria-label={l("PDF 页面", "PDF pages")}>
      {pages.map(page => <button type="button" key={page.number} className={`pdf-page-chip ${pageTone(page)}`}
        aria-current={page.number === current ? "page" : undefined} aria-label={`${labelFill("第 {page} 页", "Page {page}", { page: page.number })}: ${pageStatusLabel(page)}`}
        onClick={() => setCurrent(page.number)}>
        <span>{page.number}</span><small>{pageStatusLabel(page)}</small>
      </button>)}
    </nav>

    {automatic && <p className="muted">{l("自动翻译已开启。选中页识别完成后，文字会自动发送给翻译模型。", "Auto-translate is on. Recognized text from selected pages goes to the translation model as each page completes.")}</p>}
    <section className="surface settings-card pdf-ocr-panel" aria-labelledby="pdf-ocr-heading">
      <div className="pdf-ocr-head">
        <div className="heading-with-help">
          <h2 id="pdf-ocr-heading">{l("扫描页识别", "Recognize scanned pages")}</h2>
          <HelpHint
            label={l("查看扫描页识别说明", "About scanned-page recognition")}
            summary={l("只处理所选待识别页，发送云端前会确认。", "Only selected pages needing OCR are processed, with confirmation before cloud upload.")}>
            <p>{l("OCR API 始终使用「设置 → OCR 服务」中启用的当前服务商，识别策略也在那里统一设置。云端识别会在发送前展示页图并再次确认。",
              "OCR API always uses the active provider under Settings → OCR services, where the recognition strategy is configured. Cloud OCR previews page images and asks for confirmation before sending.")}</p>
          </HelpHint>
        </div>
        <Link to="/settings?section=ocr">{l("管理 OCR 服务", "Manage OCR services")}</Link>
      </div>
      <div className="pdf-method-grid" role="radiogroup" aria-label={l("识别路线", "Recognition route")}>
        <div className={method === "api" ? "pdf-method selected" : "pdf-method"}>
          <div className="pdf-method-head">
            <label className="pdf-method-choice">
              <input type="radio" name="pdf-ocr-method" value="api" checked={method === "api"} disabled={!apiAvailable}
                aria-label={l("OCR API", "OCR API")}
                onChange={() => { methodChosen.current = true; setMethod("api"); }} />
              <strong>{l("OCR API", "OCR API")}</strong>
            </label>
            <HelpButton label={l("查看 OCR API 路线说明", "About the OCR API route")}>
              <p>{l("OCR API 调用「设置 → OCR 服务」中当前启用的全站服务与识别策略；支持仅 API、AI 兜底和 AI 双识别复核。",
                "OCR API uses the active site-wide service and strategy under Settings → OCR services, supporting API-only, AI fallback and two-pass verification.")}</p>
            </HelpButton>
          </div>
          <small>{apiAvailable && activeCapability
            ? labelFill("当前：{provider} · {strategy}", "Current: {provider} · {strategy}", { provider: activeCapability.provider, strategy: ocrStrategyLabel(apiStrategy) })
            : activeCapability
              ? humanError(new ApiError(403, apiReason), chinese)
              : l("未配置 OCR 服务，可在设置中选择。", "No OCR service configured; choose one in Settings.")}</small>
        </div>
        <div className={method === "ai" ? "pdf-method selected" : "pdf-method"}>
          <div className="pdf-method-head">
            <label className="pdf-method-choice">
              <input type="radio" name="pdf-ocr-method" value="ai" checked={method === "ai"} disabled={!aiAvailable}
                aria-label={l("AI OCR", "AI OCR")}
                onChange={() => { methodChosen.current = true; setMethod("ai"); }} />
              <strong>{l("AI OCR", "AI OCR")}</strong>
            </label>
            <HelpButton label={l("查看 AI OCR 路线说明", "About the AI OCR route")}>
              <p>{l("由支持图像的视觉模型只做原文转录，不翻译或总结。发送前会展示页图并再次确认，调用计入 AI OCR 页数额度。",
                "A vision-capable model only transcribes the source text without translating or summarizing. Page images are previewed and confirmed before sending, and calls count toward AI OCR pages.")}</p>
            </HelpButton>
          </div>
          <small>{aiAvailable ? labelFill("视觉模型：{model}", "Vision model: {model}", { model: aiModel?.displayName ?? "" })
            : humanError(new ApiError(400, aiReason ?? "vision_model_unavailable"), chinese)}</small>
        </div>
        <div className={method === "local" ? "pdf-method selected" : "pdf-method"}>
          <div className="pdf-method-head">
            <label className="pdf-method-choice">
              <input type="radio" name="pdf-ocr-method" value="local" checked={method === "local"}
                aria-label={l("本机离线 OCR", "Local offline OCR")}
                onChange={() => { methodChosen.current = true; setMethod("local"); }} />
              <strong>{l("本机离线 OCR", "Local offline OCR")}</strong>
            </label>
            <HelpButton label={l("查看本机离线 OCR 说明", "About local offline OCR")}>
              <p>{l("Tesseract.js 在当前设备识别，页图不出网，语言包和引擎按需加载。旋转、小字号、多栏、表格和手写场景的准确率通常低于云端 OCR API，结果仍需校对。",
                "Tesseract.js runs on this device without uploading images, loading its engine and language data only on demand. Accuracy is usually lower than cloud OCR APIs on rotation, small text, multi-column layouts, tables and handwriting.")}</p>
            </HelpButton>
          </div>
          <small>{l("Tesseract.js 本机识别，页图不出网。", "Tesseract.js runs locally; images stay on this device.")}</small>
        </div>
      </div>
      <div className="control-row pdf-ocr-controls">
        <label>{l("识别语言", "OCR language")}<select value={ocrLanguage} onChange={event => setOcrLanguage(event.target.value)} disabled={busy}>
          {["auto", "chn_eng", "eng", "deu", "fra"].map(value => <option key={value} value={value}>
            {method === "local" ? localLanguageLabels[value] : value === "auto" ? l("自动检测", "Detect automatically")
              : value === "chn_eng" ? "CHN_ENG" : value.toUpperCase()}
          </option>)}
        </select></label>
        {method === "api" && activeCapability && <span className="muted">
          {labelFill("服务：{provider} · 策略：{strategy}（在设置中修改）", "Provider: {provider} · Strategy: {strategy} (change in Settings)", { provider: activeCapability.provider, strategy: ocrStrategyLabel(apiStrategy) })}
        </span>}
        {(method === "ai" || method === "api" && apiStrategy !== "api_only")
          && <label>{method === "ai" ? l("视觉模型", "Vision model") : l("AI 兜底 / 复核模型", "AI fallback / verification model")}
            <select aria-label={method === "ai" ? l("视觉模型", "Vision model") : l("AI 兜底 / 复核模型", "AI fallback / verification model")}
              value={aiModelId} onChange={event => setAiModelId(event.target.value)} disabled={busy}>
          {capabilities?.ai.models.filter(item => item.capabilities.vision).map(item =>
            <option key={item.id} value={item.id}>{item.displayName}</option>)}
        </select></label>}
        {method === "api" && activeCapability && <span className="muted">
          {activeCapability.dailyLimit === null ? l("不设本地日额度", "No local daily quota")
            : labelFill("OCR API 剩余 {remaining} / {total} 页", "{remaining} / {total} OCR API pages remaining", { remaining: activeCapability.remaining ?? "?", total: activeCapability.dailyLimit })}
        </span>}
        {method === "ai" && capabilities?.ai && <span className="muted">
          {capabilities.ai.dailyLimit === null ? l("不设本地日额度", "No local daily quota")
            : labelFill("剩余 {remaining} / {total} 页", "{remaining} / {total} pages remaining", { remaining: capabilities.ai.remaining ?? "?", total: capabilities.ai.dailyLimit })}
        </span>}
        {ocrBusy ? <button className="primary" type="button" onClick={stopCurrent}>{l("停止", "Stop")}</button>
          : <button className="primary" type="button" disabled={(translating && !automatic) || !pages.some(page => selected.has(page.number) && page.kind === "needs_ocr" && page.ocrStatus !== "recognized")}
            onClick={startRecognition}>{l("识别所选页", "Recognize selected pages")}</button>}
        {ocrBusy && <span role="status">{l("正在准备或识别", "Preparing or recognizing")} {ocrProgress}%</span>}
      </div>
      {capabilitiesError && <p className="notice">{capabilitiesError}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}
    </section>

    {currentPage && <div className="pdf-work-grid">
      <aside className="surface settings-card pdf-preview">
        <div className="pdf-preview-head"><strong>{labelFill("第 {page} 页", "Page {page}", { page: currentPage.number })}</strong>
          <span>{currentPage.width.toFixed(0)} × {currentPage.height.toFixed(0)} · {currentPage.rotation}°</span></div>
        {preview ? <img src={preview} alt={labelFill("第 {page} 页预览", "Page {page} preview", { page: currentPage.number })} />
          : <div className="pdf-preview-loading" role="status">{l("渲染本地预览…", "Rendering local preview…")}</div>}
        <div className="control-row">
          <button type="button" disabled={busy} onClick={rotateCurrent}>{l("顺时针旋转 90°", "Rotate 90° clockwise")}</button>
          <button type="button" disabled={busy || currentPage.number === 1} onClick={() => setCurrent(currentPage.number - 1)}>{l("上一页", "Previous")}</button>
          <button type="button" disabled={busy || currentPage.number === pages.length} onClick={() => setCurrent(currentPage.number + 1)}>{l("下一页", "Next")}</button>
        </div>
      </aside>

      <section className="surface settings-card pdf-page-editor" aria-label={labelFill("第 {page} 页校对", "Page {page} proofreading", { page: currentPage.number })}>
        <div className="pdf-editor-heading">
          <div><strong>{l("页型", "Page type")}：{pageStatusLabel(currentPage)}</strong>
            <p className="muted">{currentPage.manual ? l("已由你手动覆盖自动判断。", "Automatically classified, then overridden by you.")
              : currentPage.reason === "usable_text" ? l("检测到可用文字层，可直接校对。", "Usable text layer detected and ready to proofread.")
                : currentPage.reason === "blank" ? l("没有文字层或页图，作为空白页跳过。", "No text layer or page image; skipped as blank.")
                  : currentPage.reason === "page_number_only" ? l("只检测到页码，可能是扫描页。", "Only a page number was found; this may be scanned.")
                    : currentPage.reason === "garbled_text" ? l("文字层疑似乱码或缺字。", "The text layer appears garbled or incomplete.")
                      : l("未发现可用文字层。", "No usable text layer was found.")}</p></div>
          <label className="check"><input type="checkbox" checked={selected.has(currentPage.number)}
            onChange={event => {
              const next = new Set(selected);
              if (event.target.checked) next.add(currentPage.number);
              else next.delete(currentPage.number);
              setSelected(next);
            }} />{l("选择此页", "Select this page")}</label>
        </div>
        <div className="control-row pdf-kind-overrides" aria-label={l("手动覆盖页型", "Override page type")}>
          <span className="muted">{l("手动标记：", "Mark as:")}</span>
          <button type="button" className={currentPage.kind === "text" ? "selected" : ""} disabled={busy} onClick={() => setPageKind("text")}>{l("文字层", "Text")}</button>
          <button type="button" className={currentPage.kind === "needs_ocr" ? "selected" : ""} disabled={busy} onClick={() => setPageKind("needs_ocr")}>{l("待识别", "Needs OCR")}</button>
          <button type="button" className={currentPage.kind === "blank" ? "selected" : ""} disabled={busy} onClick={() => setPageKind("blank")}>{l("空白", "Blank")}</button>
        </div>
        {currentPage.ocrError && <p className="notice error" role="alert">{humanError(new ApiError(502, currentPage.ocrError), chinese)}</p>}
        <div className="pdf-paragraphs">
          {currentPage.paragraphs.length === 0 && <p className="muted pdf-empty-page">{currentPage.kind === "needs_ocr"
            ? l("此页尚无识别原文。选择识别路线并识别后，在这里逐段校对。", "This page has no recognized source yet. Choose a route and recognize it, then proofread here.")
            : l("此页没有文字。你可以手动添加段落。", "This page has no text. You can add a paragraph manually.")}</p>}
          {currentPage.paragraphs.map((paragraph, index) => <article className={`pdf-paragraph ${paragraph.uncertain ? "uncertain" : ""}`} key={paragraph.id}>
            <div className="pdf-paragraph-meta">
              <span>{index + 1} · {sourceLabel(paragraph.source, currentPage.ocrProvider)}</span>
              {paragraph.confidence !== null && <span>{Math.round(paragraph.confidence * 100)}%</span>}
              {paragraph.bbox && <span>bbox {Math.round(paragraph.bbox.x)}, {Math.round(paragraph.bbox.y)}</span>}
              <label className="check"><input type="checkbox" checked={paragraph.uncertain} disabled={busy}
                onChange={event => editParagraph(currentPage.number, paragraph.id, { uncertain: event.target.checked })} />
                {l("疑难", "Uncertain")}</label>
              <button type="button" disabled={busy} onClick={() => removeParagraph(currentPage.number, paragraph.id)}>{l("删除", "Remove")}</button>
            </div>
            <textarea dir="auto" aria-label={labelFill("第 {page} 页第 {index} 段原文", "Page {page} paragraph {index} source", { page: currentPage.number, index: index + 1 })}
              onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} value={paragraph.text} maxLength={MAX_OCR_PAGE_CHARS} disabled={busy}
              onChange={event => editParagraph(currentPage.number, paragraph.id, { text: event.target.value })} />
          </article>)}
        </div>
        {currentPage.ocrAlternative && <div className="pdf-ocr-alternative">
          <strong>{labelFill("{provider} 复核结果不一致", "{provider} verification differs", { provider: currentPage.ocrAlternative.provider })}</strong>
          <p className="muted">{l("当前保留 OCR API 原文并把本页标为疑难。可展开对照另一识别结果，或直接采用它。",
            "The OCR API text is kept and marked uncertain. Expand to compare the other result or adopt it.")}</p>
          <details>
            <summary>{labelFill("查看 {provider} 结果（{count} 段）", "View {provider} result ({count} paragraphs)", { provider: currentPage.ocrAlternative.provider, count: currentPage.ocrAlternative.paragraphs.length })}</summary>
            <ol>{currentPage.ocrAlternative.paragraphs.map(paragraph => <li key={paragraph.id} dir="auto">{paragraph.text}</li>)}</ol>
          </details>
          <button type="button" disabled={busy} onClick={() => adoptAlternative(currentPage.number)}>
            {labelFill("采用 {provider} 结果", "Adopt {provider} result", { provider: currentPage.ocrAlternative.provider })}</button>
        </div>}
        <div className="control-row">
          <button type="button" disabled={busy} onClick={addParagraph}>{l("添加段落", "Add paragraph")}</button>
          {currentPage.kind === "needs_ocr" && currentPage.ocrStatus === "recognized" && !currentPage.adopted &&
            <button className="primary" type="button" disabled={busy || !currentPage.paragraphs.some(item => item.text.trim())} onClick={() => adoptPage(currentPage.number)}>
              {l("校对完成，采用本页", "Proofread — adopt this page")}</button>}
          {currentPage.kind === "needs_ocr" && currentPage.adopted && <span className="pdf-adopted">{currentPage.autoAdopted ? l("已自动采用，请核对", "Automatically adopted. Please review.") : l("已采用，可翻译", "Adopted and ready to translate")}</span>}
        </div>
      </section>
    </div>}

    <section className="surface settings-card pdf-translation-panel" aria-labelledby="pdf-translation-heading">
      <div className="heading-with-help">
        <h2 id="pdf-translation-heading">{l("校对翻译", "Proofread and translate")}</h2>
        <HelpHint
          label={l("查看校对翻译说明", "About proofreading and translation")}
          summary={automatic ? l("选中页识别完成后自动采用并翻译，请核对疑难段落。", "Selected pages are adopted and translated as OCR completes. Review uncertain paragraphs.") : l("仅发送已采用页的选中段落，识别与翻译分别确认。", "Only selected paragraphs on adopted pages are sent; recognition and translation are confirmed separately.")}>
          <p>{l("停止或失败后，已完成的内容会保留。",
            "Completed work is kept after a stop or failure.")}</p>
        </HelpHint>
      </div>
      <fieldset className="control-row" disabled={translating || ocrBusy}>
        <label>{l("模型", "Model")}<select aria-label={l("PDF 翻译模型", "PDF translation model")} value={model?.id ?? ""} onChange={event => onModelChange(event.target.value)}>
          {!model && <option value="">{localEdition ? l("暂无直连模型", "No browser-connected models") : l("暂无公共模型", "No public models")}</option>}
          {catalog?.models.map(item => <option key={item.id} value={item.id}>{item.displayName}</option>)}
        </select></label>
        <label>{l("源语言", "Source language")}<select value={sourceLanguage} onChange={event => onSourceChange(event.target.value)}>
          <option value="auto">{l("自动检测", "Detect automatically")}</option>
          <option value="en">English</option><option value="zh">简体中文</option><option value="de">Deutsch</option>
          <option value="fr">Français</option><option value="ja">日本語</option>
        </select></label>
        <label>{l("目标语言", "Target language")}<select value={targetLanguage} onChange={event => onTargetChange(event.target.value)}>
          <option value="zh">简体中文</option><option value="en">English</option><option value="de">Deutsch</option>
          <option value="fr">Français</option><option value="ja">日本語</option>
        </select></label>
      </fieldset>
      <div className="pdf-editors">
        <label><span>{l("可编辑原文", "Editable source")}{editablePage ? ` · ${l("第", "page")} ${editablePage.number}` : ""}</span>
          <textarea dir="auto" aria-label={l("可编辑原文", "Editable source")} onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} value={editableSource} maxLength={MAX_DOCUMENT_CHARS}
            disabled={busy || !editablePage} placeholder={!editablePage && selectedReady.length > 1
              ? l("当前选择了多页。请在逐页校对区分别编辑，或只选择一页使用合并编辑。", "Multiple pages are selected. Edit each page above, or select one page for combined editing.")
              : l("选择一页已采用或文字层页面后可编辑。", "Select one ready or adopted page to edit.")}
            onChange={event => replaceCombinedText(event.target.value)} /></label>
        <label><span>{l("译文", "Translation")}</span>
          <textarea dir="auto" aria-label={l("译文", "Translation")} readOnly value={outputWithDelta}
            placeholder={l("译文会按页和段落填入。", "Translations appear here in page and paragraph order.")} /></label>
      </div>
      {tooManyRequests && <p className="notice error" role="alert">{l("所选校对文字需要超过 80 次翻译请求，请减少页数或选择输入上限更高的模型。",
        "The selected proofread text needs more than 80 translation requests. Select fewer pages or a model with a higher input limit.")}</p>}
      {quotaShort && !tooManyRequests && <p className="notice" role="status">{l("今日剩余翻译额度不足以完成所选段落。", "Today's remaining translation quota cannot cover the selected paragraphs.")}</p>}
      {translationNotice && <p className="notice" role="status">{translationNotice}</p>}
      <div className="control-row">
        {translating ? <button className="primary" type="button" onClick={stopCurrent}>{l("停止", "Stop")}</button>
          : <button className="primary" type="button" disabled={!model || !plan.targets.length || tooManyRequests || quotaShort} onClick={() => void translatePages()}>
            {translationStarted ? l("继续翻译", "Resume translation") : l("开始翻译", "Translate")}</button>}
        <span className="muted">{plan.targets.length} {l("段待翻译", "paragraphs pending")} · {plan.requests} {l("次请求", "requests")}</span>
      </div>
    </section>

    <section className="surface settings-card pdf-reader" aria-labelledby="pdf-reader-heading">
      <div className="pdf-reader-heading">
        <div className="heading-with-help">
          <h2 id="pdf-reader-heading">{l("双语阅读与导出", "Bilingual reading and export")}</h2>
          <HelpHint
            label={l("查看显示模式说明", "About display modes")}
            summary={l("切换显示模式不请求模型，也不扣额度。", "Changing display mode makes no model calls and uses no quota.")}>
            <p>{l("原文、双语和译文只读取当前会话中的同一份结果；未完成或失败页会保留明显标记。",
              "Original, bilingual and translated views read the same session results; incomplete and failed pages remain visibly marked.")}</p>
          </HelpHint>
        </div>
        <div className="control-row" role="group" aria-label={l("显示模式", "Display mode")}>
          {(["original", "bilingual", "translation"] as const).map(value => {
            const label = value === "original" ? l("原文", "Original") : value === "bilingual" ? l("双语", "Bilingual") : l("译文", "Translation");
            return <button type="button" key={value} className={displayMode === value ? "selected" : ""} aria-pressed={displayMode === value}
              onClick={() => setDisplayMode(value)}>{label}</button>;
          })}
        </div>
      </div>
      {currentPage && <div className={`pdf-reading-page mode-${displayMode}`}>
        <h3>{labelFill("第 {page} 页", "Page {page}", { page: currentPage.number })}</h3>
        {!pageIsReady(currentPage) && currentPage.kind !== "blank" && <p className="notice">
          {l("此页尚未就绪：", "This page is not ready: ")}{pageStatusLabel(currentPage)}</p>}
        {currentPage.paragraphs.map((paragraph, index) => <article className="pdf-reading-paragraph" key={paragraph.id}>
          {displayMode !== "translation" && <div className="pdf-original"><span>{labelFill("原文 {index}", "Original {index}", { index: index + 1 })}</span><p dir="auto">{paragraph.text}</p></div>}
          {displayMode !== "original" && <div className="pdf-translation"><span>{labelFill("译文 {index}", "Translation {index}", { index: index + 1 })}</span>
            {paragraph.translationState === "done" && paragraph.translation.trim()
              ? <p dir="auto">{paragraph.translation}</p>
              : <p className="pdf-missing">{paragraph.translationState === "failed" ? l("翻译失败，可明确重试。", "Translation failed; retry explicitly.")
                : paragraph.translationState === "pending" ? l("正在翻译或未完成。", "Translation is pending or incomplete.")
                  : l("此段尚未翻译。", "This paragraph has not been translated.")}</p>}
          </div>}
        </article>)}
      </div>}
      <div className="control-row pdf-export-actions">
        <TranslationDownload name={title} format="pdf" pages={downloadPages} />
        <TextPreview disabled={!pages.length} text={() => translatedTextExport(pages)} name={textName}>{l("预览 UTF-8", "Preview UTF-8")}</TextPreview>
        <TextPreview disabled={!pages.length} text={() => bilingualMarkdown(title, pages)} name={markdownName}>{l("预览双语 Markdown", "Preview bilingual Markdown")}</TextPreview>
        <span className="control-with-help">
          <PreviewButton name={title} disabled={!pages.length} print={printDocument}>{l("双语打印预览", "Bilingual print preview")}</PreviewButton>
          <HelpHint
            label={l("查看打印说明", "About printing")}
            summary={l("打印使用重新排版的双语文档，不覆盖原文件。", "Printing uses a newly typeset bilingual document and never overwrites the original file.")}>
            <p>{l("请在系统打印对话框选择“另存为 PDF”；缺失页和译文会明确标注。",
              "Choose “Save as PDF” in the system print dialog; missing pages and translations are clearly marked.")}</p>
          </HelpHint>
        </span>
      </div>
    </section>

    {cloudPending && <div className="pdf-confirm-backdrop" role="presentation">
      <section className="surface settings-card pdf-confirm" role="dialog" aria-modal="true" aria-labelledby="pdf-cloud-confirm">
        <h2 id="pdf-cloud-confirm">{l("确认发送页图", "Confirm page images to send")}</h2>
        {automatic && <p>{l("每页识别后自动翻译，消耗翻译额度。", "Each recognized page will be translated automatically using translation quota.")}</p>}
        <p>{cloudPending.method === "ai"
          ? labelFill("将向 {provider} 发送 {count} 张选中页图，并计入 AI OCR 页数。", "Send {count} selected page images to {provider}, counted toward AI OCR pages.", { provider: cloudPending.provider, count: cloudPending.images.length })
          : cloudPending.strategy === "api_only"
            ? labelFill("将向当前 OCR 服务 {provider} 发送 {count} 张选中页图，可能消耗 {count} 次 OCR 调用。", "Send {count} selected page images to the current OCR service {provider}, possibly consuming {count} OCR calls.", { provider: cloudPending.provider, count: cloudPending.images.length })
            : cloudPending.strategy === "fallback"
              ? labelFill("将先向当前 OCR 服务 {provider} 发送 {count} 张选中页图；识别失败或为空的页会再发送给 {model} 兜底一次。", "Send {count} selected page images to the current OCR service {provider} first; pages that fail or return no text will then be sent to {model} once as AI fallback.", { provider: cloudPending.provider, count: cloudPending.images.length, model: cloudPending.aiModelName ?? "" })
              : labelFill("将向当前 OCR 服务 {provider} 和 {model} 各发送 {count} 张选中页图，做两次识别与差异复核。", "Send {count} selected page images to both the current OCR service {provider} and {model} for two-pass recognition and difference checks.", { provider: cloudPending.provider, count: cloudPending.images.length, model: cloudPending.aiModelName ?? "" })}</p>
        <p className="muted">{l("只发送下方页图，不发送原始 PDF、文件名、路径或其他页。图片与结果仅在本页会话中保留，不写入译桌历史；第三方仍按其政策处理收到的请求。",
          "Only the page images below are sent: not the original PDF, filename, path or other pages. Images and results stay in this page session and are not written to TransStack history; the third party processes received requests under its own policy.")}</p>
        <div className="pdf-confirm-pages">{cloudPending.images.map(image => <figure key={image.pageNumber}>
          <img src={image.dataUrl} alt={labelFill("待发送第 {page} 页", "Page {page} to send", { page: image.pageNumber })} />
          <figcaption>{labelFill("第 {page} 页", "Page {page}", { page: image.pageNumber })}</figcaption>
        </figure>)}</div>
        <dl className="pdf-confirm-meta">
          <div><dt>{l("提供方 / 模型", "Provider / model")}</dt><dd>
            {cloudPending.method === "api" && cloudPending.strategy !== "api_only"
              ? `${cloudPending.provider} + ${cloudPending.aiModelName}` : cloudPending.provider}
          </dd></div>
          {cloudPending.method === "api" && <div><dt>{l("识别策略", "OCR strategy")}</dt><dd>
            {ocrStrategyLabel(cloudPending.strategy ?? "api_only")}
          </dd></div>}
          <div><dt>{l("页数", "Pages")}</dt><dd>{cloudPending.images.length}</dd></div>
          <div><dt>{l("语言", "Language")}</dt><dd>{cloudPending.language}</dd></div>
        </dl>
        <div className="control-row">
          <button className="primary" type="button" onClick={() => void runCloud(cloudPending)}>{l("确认并发送页图", "Confirm and send images")}</button>
          <button type="button" onClick={() => setCloudPending(undefined)}>{l("取消，不发送", "Cancel without sending")}</button>
        </div>
      </section>
    </div>}

    {createPortal(printDocument, document.body)}
  </div>;
}
