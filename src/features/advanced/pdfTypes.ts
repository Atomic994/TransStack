import { label } from "../../i18n/ui.ts";

export type PdfDisplayMode = "original" | "bilingual" | "translation";
export type PdfPageKind = "text" | "needs_ocr" | "blank";
export type PdfOcrMethod = "api" | "ai" | "local";
export type PdfParagraphSource = "text" | PdfOcrMethod;
export type PdfOcrStrategy = "api_only" | "fallback" | "collab";
export type PdfTranslationState = "untranslated" | "pending" | "done" | "failed";

export interface PdfBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfParagraph {
  id: string;
  pageNumber: number;
  source: PdfParagraphSource;
  text: string;
  uncertain: boolean;
  confidence: number | null;
  bbox: PdfBox | null;
  partialOutputs?: string[];
  translation: string;
  translationState: PdfTranslationState;
  translationError: string;
}

export interface PdfOcrAlternative {
  source: PdfParagraphSource;
  provider: string;
  paragraphs: PdfParagraph[];
}

export interface PdfPageState {
  number: number;
  width: number;
  height: number;
  baseRotation: number;
  rotation: number;
  kind: PdfPageKind;
  reason: string;
  autoKind: PdfPageKind;
  autoReason: string;
  autoParagraphs: PdfParagraph[];
  paragraphs: PdfParagraph[];
  manual: boolean;
  ocrMethod?: PdfOcrMethod;
  ocrStatus: "none" | "recognized" | "failed";
  ocrError: string;
  ocrProvider?: string;
  ocrStrategy?: PdfOcrStrategy;
  ocrAlternative?: PdfOcrAlternative;
  adopted: boolean;
  autoAdopted?: boolean;
}

export interface PdfInspectionPage {
  number: number;
  width: number;
  height: number;
  baseRotation: number;
  kind: PdfPageKind;
  reason: string;
  paragraphs: Omit<PdfParagraph, "translation" | "translationState" | "translationError">[];
}

export function pageIsReady(page: PdfPageState) {
  return page.kind === "text" || (page.kind === "needs_ocr" && page.ocrStatus === "recognized" && page.adopted);
}

export function pageNeedsAttention(page: PdfPageState) {
  if (page.kind === "blank") return false;
  return !pageIsReady(page);
}

export function readyParagraphs(pages: PdfPageState[], selectedPages?: Set<number>) {
  return pages.flatMap(page => pageIsReady(page) && (!selectedPages || selectedPages.has(page.number)) ? page.paragraphs : []);
}

export function documentCharacters(pages: PdfPageState[]) {
  return pages.reduce((count, page) => count + page.paragraphs.reduce((total, paragraph) => total + [...paragraph.text].length, 0), 0);
}

export function pageHasOcrResult(page: PdfPageState) {
  return page.ocrStatus === "recognized";
}

export function sourceLabel(source: PdfParagraphSource, providerName?: string) {
  const labels: Record<PdfParagraphSource, [string, string]> = {
    text: ["文字层", "Text layer"], local: ["本机 OCR", "Local OCR"], ai: ["AI 识别", "AI OCR"],
    api: ["OCR API", "OCR API"],
  };
  return source === "api" && providerName ? providerName : label(labels[source][0], labels[source][1]);
}

export function pageStatusLabel(page: PdfPageState) {
  if (page.kind === "blank") return label("空白页（跳过）", "Blank (skipped)");
  if (page.kind === "text") return label("文字层", "Text layer");
  if (page.ocrStatus === "recognized") return page.adopted
    ? page.autoAdopted ? label("已自动采用", "Automatically adopted") : label("已校对并采用", "Proofread and adopted")
    : label("待校对采用", "Ready to proofread");
  if (page.ocrStatus === "failed") return label("识别失败", "Recognition failed");
  return page.reason === "page_number_only" ? label("疑似仅页码", "Likely page number only")
    : page.reason === "garbled_text" ? label("疑似乱码或缺字", "Likely garbled/incomplete text")
      : label("待识别", "Needs OCR");
}

export function toParagraphs(
  items: { text: string; uncertain?: boolean; confidence?: number | null; bbox?: PdfBox | null }[],
  pageNumber: number, source: PdfParagraphSource, prefix = "p",
): PdfParagraph[] {
  return items.map((item, index) => ({
    id: `${pageNumber}-${prefix}-${index + 1}`,
    pageNumber, source, text: item.text, uncertain: item.uncertain === true,
    confidence: item.confidence ?? null, bbox: item.bbox ?? null,
    translation: "", translationState: "untranslated", translationError: "",
  }));
}
