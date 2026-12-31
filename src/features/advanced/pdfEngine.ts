import { siteAsset } from "../../deployment";
import {
  MAX_DOCUMENT_CHARS, MAX_OCR_IMAGE_PIXELS, MAX_PDF_PAGES,
} from "../../../shared/fileLimits";
import type { PdfBox, PdfInspectionPage } from "./pdfTypes";
import {
  classifyExtractedText, joinText, paragraphsFromLines, visualOperationCount, type PdfTextLine,
} from "./pdfInspection";

export type PdfJs = typeof import("pdfjs-dist");
export type PdfDocument = import("pdfjs-dist").PDFDocumentProxy;

export async function openPdf(bytes: ArrayBuffer, signal: AbortSignal) {
  if (bytes.byteLength < 8 || !new TextDecoder().decode(new Uint8Array(bytes, 0, 8)).startsWith("%PDF-")) {
    throw new Error("invalid_file");
  }
  const [pdf, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  signal.throwIfAborted();
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdf.getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: new URL(siteAsset("assets/pdf-v6/cmaps/"), location.href).href,
    cMapPacked: true,
    useWorkerFetch: true,
    useWasm: false,
    useSystemFonts: false,
    disableFontFace: true,
    stopAtErrors: true,
    enableXfa: false,
    maxImageSize: 24_000_000,
  });
  const cancel = () => void task.destroy().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const document = await task.promise;
    if (document.numPages > MAX_PDF_PAGES) throw new Error("too_many_pdf_pages");
    signal.throwIfAborted();
    return { document, pdf };
  } catch (error) {
    signal.removeEventListener("abort", cancel);
    if (!signal.aborted) cancel();
    if (error instanceof Error && error.name === "PasswordException") throw new Error("encrypted_pdf");
    if (error instanceof Error && error.name === "InvalidPDFException") throw new Error("invalid_pdf");
    throw error;
  }
}

async function extractPage(document: PdfDocument, number: number, pdf: PdfJs, signal: AbortSignal): Promise<PdfInspectionPage> {
  const page = await document.getPage(number);
  try {
    const viewport = page.getViewport({ scale: 1 });
    const reader = page.streamTextContent().getReader();
    const lines: PdfTextLine[] = [];
    let current: PdfTextLine | undefined;
    const flush = () => {
      if (current?.text.trim()) lines.push({ ...current, text: current.text.trim() });
      current = undefined;
    };
    try {
      for (;;) {
        signal.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) break;
        for (const item of value.items) {
          if (!("str" in item) || !item.str.trim()) continue;
          const transform = item.transform;
          const height = Math.max(1, Math.hypot(Number(transform[2]) || 0, Number(transform[3]) || 0) || item.height || 10);
          const x = Number(transform[4]) || 0, y = Number(transform[5]) || 0, width = Number(item.width) || 0;
          const tolerance = Math.max(height, current?.height ?? height) * 0.45;
          const gap = current ? x - (current.x + current.width) : 0;
          const sameLine = current && Math.abs(y - current.y) <= tolerance && x >= current.x - height &&
            gap <= Math.max(height * 5, 36);
          if (!sameLine) {
            flush();
            current = { text: item.str.trim(), x, y, width, height };
          } else if (current) {
            current.text = joinText(current.text, item.str.trim(), Math.max(0, gap), height);
            current.width = Math.max(current.width, x + width - current.x);
          }
          if (item.hasEOL) flush();
        }
      }
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    flush();
    const operatorList = await page.getOperatorList();
    const text = paragraphsFromLines(lines).join("\n\n");
    const classification = classifyExtractedText(text, visualOperationCount(operatorList.fnArray, pdf));
    const paragraphs = text ? paragraphsFromLines(lines).map((paragraph, index) => ({
      id: `${number}-text-${index + 1}`, pageNumber: number, source: "text" as const,
      text: paragraph, uncertain: false, confidence: null, bbox: null,
    })) : [];
    return { number, width: viewport.width, height: viewport.height, baseRotation: page.rotate,
      kind: classification.kind, reason: classification.reason, paragraphs };
  } finally {
    page.cleanup();
  }
}

export async function inspectPdf(document: PdfDocument, pdf: PdfJs, signal: AbortSignal,
  progress?: (current: number, total: number) => void) {
  const total = document.numPages;
  const pages: PdfInspectionPage[] = [];
  let characters = 0;
  for (let number = 1; number <= total; number++) {
    signal.throwIfAborted();
    progress?.(number, total);
    const page = await extractPage(document, number, pdf, signal);
    characters += page.paragraphs.reduce((count, paragraph) => count + [...paragraph.text].length, 0);
    if (characters > MAX_DOCUMENT_CHARS) throw new Error("document_too_long");
    pages.push(page);
  }
  return { pages, characters };
}

function base64(bytes: Uint8Array) {
  let value = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    value += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(value);
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<Blob>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    try {
      canvas.toBlob(blob => {
        signal.removeEventListener("abort", abort);
        if (blob) resolve(blob);
        else reject(new Error("photo_prepare_failed"));
      }, type, quality);
    } catch (error) {
      signal.removeEventListener("abort", abort);
      reject(error);
    }
  });
}

export async function renderPdfPage(document: PdfDocument, pageNumber: number, userRotation: number, options: {
  targetEdge: number;
  mimeType?: "image/jpeg" | "image/png";
  limitBytes?: number;
  signal: AbortSignal;
}) {
  const page = await document.getPage(pageNumber);
  try {
    options.signal.throwIfAborted();
    const rotation = (page.rotate + userRotation) % 360;
    const base = page.getViewport({ scale: 1, rotation });
    const mimeType = options.mimeType ?? "image/jpeg";
    const qualities = mimeType === "image/png" ? [1] : [0.9, 0.8, 0.68, 0.54];
    let scale = Math.min(options.targetEdge / Math.max(base.width, base.height),
      Math.sqrt(MAX_OCR_IMAGE_PIXELS / Math.max(1, base.width * base.height)), 3.2);
    let blob: Blob | undefined, width = 0, height = 0;
    for (let attempt = 0; attempt < 8; attempt++) {
      const viewport = page.getViewport({ scale, rotation });
      width = Math.max(1, Math.floor(viewport.width));
      height = Math.max(1, Math.floor(viewport.height));
      const canvas = documentCanvas(width, height);
      try {
        const context = canvas.getContext("2d", { alpha: false });
        if (!context) throw new Error("photo_prepare_failed");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);
        const task = page.render({ canvas, canvasContext: context, viewport, background: "#ffffff" });
        const cancel = () => task.cancel();
        options.signal.addEventListener("abort", cancel, { once: true });
        try { await task.promise; }
        finally { options.signal.removeEventListener("abort", cancel); }
        for (const quality of qualities) {
          options.signal.throwIfAborted();
          const candidate = await canvasBlob(canvas, mimeType, quality, options.signal);
          if (!blob || candidate.size < blob.size) blob = candidate;
          if (!options.limitBytes || candidate.size <= options.limitBytes) {
            blob = candidate;
            break;
          }
        }
      } finally {
        canvas.width = canvas.height = 0;
      }
      if (!blob || !options.limitBytes || blob.size <= options.limitBytes) break;
      scale *= 0.84;
    }
    if (!blob || (options.limitBytes && blob.size > options.limitBytes)) throw new Error("ocr_image_too_large");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const encoded = base64(bytes);
    return { dataUrl: `data:${mimeType};base64,${encoded}`, base64: encoded, width, height, bytes: blob.size };
  } finally {
    page.cleanup();
  }
}

function documentCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function toPageState(page: PdfInspectionPage): import("./pdfTypes").PdfPageState {
  const autoParagraphs = page.paragraphs.map(paragraph => ({
    ...paragraph, translation: "", translationState: "untranslated" as const, translationError: "",
  }));
  return {
    number: page.number, width: page.width, height: page.height, baseRotation: page.baseRotation, rotation: 0,
    kind: page.kind, reason: page.reason, autoKind: page.kind, autoReason: page.reason, autoParagraphs,
    paragraphs: page.kind === "blank" ? [] : autoParagraphs.map(paragraph => ({ ...paragraph })),
    manual: false, ocrStatus: "none", ocrError: "", adopted: page.kind === "text",
  };
}

export function boxFromLine(line: PdfBox): PdfBox {
  return { x: line.x, y: line.y, width: line.width, height: line.height };
}
