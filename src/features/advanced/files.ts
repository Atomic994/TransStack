import { siteAsset } from "@/deployment";
import {
  MAX_DOCUMENT_CHARS, MAX_DOCX_BYTES, MAX_OCR_PAGE_CHARS, MAX_PDF_BYTES, MAX_PDF_PAGES, MAX_TEXT_BYTES, ocrLanguages,
} from "../../../shared/fileLimits";

function textLimit(text: string) {
  if (!text.trim()) throw new Error("no_file_text");
  if ([...text].length > MAX_DOCUMENT_CHARS) throw new Error("document_too_long");
  return text;
}

async function docxText(file: File, signal: AbortSignal, capture?: (body: Element, paragraphs: string[]) => void) {
  const { BlobReader, ZipReader } = await import("@zip.js/zip.js");
  const zip = new ZipReader(new BlobReader(file), { useWebWorkers: false });
  try {
    let entries = 0;
    let total = 0;
    const names = new Set<string>();
    const parts = new Map<string, string>();
    const required = ["word/document.xml", "[Content_Types].xml"];
    for await (const entry of zip.getEntriesGenerator()) {
      signal.throwIfAborted();
      const name = entry.filename.toLowerCase();
      if (++entries > 200 || names.has(name) || /(?:^\/|^[a-z]:|\\|(?:^|\/)\.\.(?:\/|$))/.test(name) ||
          /vbaproject|vbadata|(?:^|\/)(?:activex|embeddings)\//.test(name) || entry.encrypted) {
        throw new Error("unsafe_docx");
      }
      names.add(name);
      total += entry.uncompressedSize;
      if (total > 20 * 1024 * 1024 || (entry.uncompressedSize > 512 * 1024 && entry.uncompressedSize > 200 * entry.compressedSize)) {
        throw new Error("unsafe_docx");
      }
      if (entry.directory || !required.includes(entry.filename)) continue;
      const limit = entry.filename === "word/document.xml" ? 2 * 1024 * 1024 : 96 * 1024;
      if (entry.uncompressedSize > limit) throw new Error("unsafe_docx");
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let xml = "";
      let size = 0;
      await entry.getData(new WritableStream<Uint8Array>({
        write(bytes) {
          signal.throwIfAborted();
          size += bytes.byteLength;
          if (size > limit) throw new Error("unsafe_docx");
          xml += decoder.decode(bytes, { stream: true });
        },
      }), { checkSignature: true, signal, useWebWorkers: false });
      xml += decoder.decode();
      if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) throw new Error("unsafe_docx");
      parts.set(entry.filename, xml);
    }
    const contentTypes = parts.get("[Content_Types].xml");
    const document = parts.get("word/document.xml");
    if (!document || !contentTypes || /macroenabled|vbaproject|oleobject|activex/i.test(contentTypes) ||
      !contentTypes.includes("wordprocessingml.document.main+xml")) throw new Error("unsafe_docx");
    const xml = new DOMParser().parseFromString(document, "application/xml");
    if (xml.querySelector("parsererror")) throw new Error("invalid_file");
    const namespace = xml.documentElement.namespaceURI;
    if (!["http://schemas.openxmlformats.org/wordprocessingml/2006/main", "http://purl.oclc.org/ooxml/wordprocessingml/main"].includes(namespace ?? "")) {
      throw new Error("invalid_file");
    }
    const body = xml.getElementsByTagNameNS(namespace, "body")[0];
    if (!body) throw new Error("invalid_file");
    const paragraphs = Array.from(body.getElementsByTagNameNS(namespace, "p"), paragraph => {
      let value = "";
      for (const node of paragraph.getElementsByTagNameNS(namespace, "*")) {
        if (node.localName === "t") value += node.textContent ?? "";
        if (node.localName === "tab") value += "\t";
        if (["br", "cr"].includes(node.localName)) value += "\n";
      }
      return value;
    });
    capture?.(body, paragraphs);
    return textLimit(paragraphs.join("\n\n"));
  } finally {
    await zip.close();
  }
}

async function pdfText(bytes: ArrayBuffer, signal: AbortSignal) {
  if (!new TextDecoder().decode(bytes.slice(0, 8)).startsWith("%PDF-")) throw new Error("invalid_file");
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
    maxImageSize: 0,
  });
  const stop = () => void task.destroy().catch(() => {});
  signal.addEventListener("abort", stop, { once: true });
  try {
    const document = await task.promise;
    if (document.numPages > MAX_PDF_PAGES) throw new Error("too_many_pdf_pages");
    const pages: string[] = [];
    let size = 0;
    for (let index = 1; index <= document.numPages; index++) {
      signal.throwIfAborted();
      const page = await document.getPage(index);
      const reader = page.streamTextContent().getReader();
      let text = "";
      try {
        for (;;) {
          signal.throwIfAborted();
          const { value, done } = await reader.read();
          if (done) break;
          for (const item of value.items) {
            if (!("str" in item)) continue;
            const whitespace = item.hasEOL ? "\n" : " ";
            size += [...item.str].length + whitespace.length;
            if (size > MAX_DOCUMENT_CHARS) throw new Error("document_too_long");
            text += item.str + whitespace;
          }
        }
      } finally {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
        page.cleanup();
      }
      pages.push(text.trim());
    }
    return textLimit(pages.join("\n\n"));
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException") throw new Error("encrypted_pdf");
    throw error;
  } finally {
    signal.removeEventListener("abort", stop);
    await task.destroy().catch(() => {});
  }
}

export async function readDocument(file: File, cancellation: AbortSignal) {
  const extension = file.name.split(".").pop()?.toLowerCase();
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(45_000)]);
  const limit = extension === "docx" ? MAX_DOCX_BYTES : extension === "pdf" ? MAX_PDF_BYTES : MAX_TEXT_BYTES;
  if (!extension || !["txt", "md", "docx", "pdf"].includes(extension)) throw new Error("unsupported_file");
  if (!file.size || file.size > limit) throw new Error("file_size");
  if (extension === "docx") return docxText(file, signal);
  const bytes = await file.arrayBuffer();
  signal.throwIfAborted();
  if (extension === "pdf") return pdfText(bytes, signal);
  return textLimit(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

export interface LocalOcrParagraph {
  text: string;
  uncertain: boolean;
  confidence: number | null;
  bbox: { x: number; y: number; width: number; height: number } | null;
}

function ocrParagraphs(result: { text?: unknown; confidence?: unknown; blocks?: unknown }, fallbackConfidence: number | null) {
  const blocks = Array.isArray(result.blocks) ? result.blocks : [];
  const paragraphs: LocalOcrParagraph[] = [];
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    const items = (block as { paragraphs?: unknown }).paragraphs;
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const paragraph = item as { text?: unknown; confidence?: unknown; bbox?: unknown };
      const value = typeof paragraph.text === "string" ? paragraph.text.replace(/[ \t]+\n/gu, "\n").trim() : "";
      if (!value) continue;
      const confidence = typeof paragraph.confidence === "number" && Number.isFinite(paragraph.confidence)
        ? Math.max(0, Math.min(1, paragraph.confidence / 100)) : null;
      const raw = paragraph.bbox && typeof paragraph.bbox === "object"
        ? paragraph.bbox as { x0?: unknown; y0?: unknown; x1?: unknown; y1?: unknown } : undefined;
      const x0 = Number(raw?.x0), y0 = Number(raw?.y0), x1 = Number(raw?.x1), y1 = Number(raw?.y1);
      const bbox = [x0, y0, x1, y1].every(Number.isFinite)
        ? { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) } : null;
      paragraphs.push({
        text: value.slice(0, MAX_OCR_PAGE_CHARS),
        uncertain: (confidence !== null && confidence < 0.6) || /[\uFFFD\u25A1]/u.test(value),
        confidence, bbox,
      });
    }
  }
  if (paragraphs.length) return paragraphs;
  const text = typeof result.text === "string" ? result.text.trim() : "";
  return text.split(/\n\s*\n/u).map(value => value.replace(/\s+/gu, " ").trim()).filter(Boolean).map(value => ({
    text: value.slice(0, MAX_OCR_PAGE_CHARS),
    uncertain: (fallbackConfidence !== null && fallbackConfidence < 0.6) || /[\uFFFD\u25A1]/u.test(value),
    confidence: fallbackConfidence, bbox: null,
  }));
}

async function encodePhoto(source: HTMLCanvasElement | string, signal: AbortSignal) {
  signal.throwIfAborted();
  if (typeof source === "string") {
    const match = /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/]+=*)$/u.exec(source);
    if (!match) throw new Error("photo_prepare_failed");
    const binary = atob(match[1]);
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    return bytes.buffer;
  }
  const listener = new AbortController();
  try {
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { signal: listener.signal });
      source.toBlob(blob => {
        if (signal.aborted) return;
        if (!blob) { reject(new Error("photo_prepare_failed")); return; }
        void blob.arrayBuffer().then(resolve, reject);
      });
    });
  } finally {
    listener.abort();
  }
}

export async function recognizeImage(source: HTMLCanvasElement | string, language: string, cancellation: AbortSignal, progress: (percent: number) => void) {
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(90_000)]);
  let worker: Worker | undefined;
  try {
    if (!ocrLanguages.some(item => item.id === language)) throw new Error("unsupported_file");
    const buffer = await encodePhoto(source, signal);
    signal.throwIfAborted();
    const origin = new URL(siteAsset("assets/ocr-v7/"), location.href).href;
    const engine = new Worker(origin + "worker.min.js");
    worker = engine;
    const langs = language.split("+");
    // Keep ownership of the pinned Tesseract.js worker from its first resource fetch.
    const job = (action: string, payload: object, transfer: Transferable[] = []) => {
      signal.throwIfAborted();
      const controller = new AbortController();
      const failure = () => new Error(action === "loadLanguage" ? "ocr_language_assets" : "ocr_assets");
      return new Promise<{ text?: unknown; confidence?: unknown; blocks?: unknown }>((resolve, reject) => {
        const options = { signal: controller.signal };
        signal.addEventListener("abort", () => reject(signal.reason), options);
        engine.addEventListener("error", () => reject(failure()), options);
        engine.addEventListener("messageerror", () => reject(failure()), options);
        engine.addEventListener("message", ({ data }) => {
          if (data.jobId !== action) return;
          if (data.status === "resolve") resolve(data.data);
          else if (data.status === "reject") reject(failure());
          else if (data.data?.status === "recognizing text") progress(Math.round(data.data.progress * 100));
        }, options);
        engine.postMessage({ workerId: "image-ocr", jobId: action, action, payload }, transfer);
      }).finally(() => controller.abort());
    };
    await job("load", { options: { lstmOnly: true, corePath: origin } });
    await job("loadLanguage", { langs, options: { langPath: origin.slice(0, -1), cacheMethod: "none", lstmOnly: true } });
    await job("initialize", { langs, oem: 1 });
    signal.throwIfAborted();
    progress(0);
    const result = await job("recognize", { image: new Uint8Array(buffer), options: {}, output: { text: true, blocks: true } }, [buffer]);
    if (typeof result?.text !== "string") throw new Error("ocr_assets");
    const confidence = typeof result.confidence === "number" ? result.confidence / 100 : null;
    const paragraphs = ocrParagraphs(result, confidence);
    return {
      text: textLimit(result.text),
      lowConfidence: typeof result.confidence === "number" && result.confidence < 60,
      paragraphs,
    };
  } finally {
    worker?.terminate();
  }
}

export async function translatedWord(file: File, rows: { source: string; translation: string }[], both: boolean, color: string, preview: (body: Element) => void) {
  const { BlobReader, BlobWriter, ZipReader, ZipWriter, TextReader } = await import("@zip.js/zip.js");
  const signal = AbortSignal.timeout(45000);
  let documentXml = "";
  await docxText(file, signal, (body, values) => {
    const xml = body.ownerDocument;
    const ns = xml.documentElement.namespaceURI!;
    const make = (tag: string) => xml.createElementNS(ns, "w:" + tag);
    const paragraphs = Array.from(body.getElementsByTagNameNS(ns, "p")).filter((_, i) => values[i].trim());
    const originals = values.filter(value => value.trim());
    const aligned = paragraphs.length === rows.length;
    if (!aligned) {
      const section = Array.from(body.children).find(child => child.localName === "sectPr");
      body.replaceChildren(...(section ? [section] : []));
    }
    rows.forEach((row, i) => {
      const p = aligned ? paragraphs[i] : make("p");
      if (!aligned) body.insertBefore(p, body.getElementsByTagNameNS(ns, "sectPr")[0] ?? null);
      const texts = Array.from(p.getElementsByTagNameNS(ns, "t"));
      const style = p.getElementsByTagNameNS(ns, "rPr")[0];
      const keep = both && aligned && originals[i].trim() === row.source;
      if (!keep) {
        for (const node of texts) node.remove();
        for (const tag of ["tab", "br", "cr"]) {
          for (const node of Array.from(p.getElementsByTagNameNS(ns, tag))) {
            if (node.parentElement?.localName === "r" && !node.hasAttributeNS(ns, "type")) node.remove();
          }
        }
      }
      function append(value: string, translated: boolean) {
        const run = make("r");
        const props = (style?.cloneNode(true) as Element | undefined) ?? make("rPr");
        if (translated) {
          props.getElementsByTagNameNS(ns, "color")[0]?.remove();
          const ink = make("color");
          ink.setAttributeNS(ns, "w:val", color.slice(1).toUpperCase());
          props.append(ink);
        }
        run.append(props);
        if (both && translated) run.append(make("br"));
        for (const part of value.split(/(\n|\t)/)) {
          if (part === "\n" || part === "\t") run.append(make(part === "\n" ? "br" : "tab"));
          else {
            const text = make("t");
            text.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
            text.textContent = part;
            run.append(text);
          }
        }
        p.append(run);
      }
      if (both && !keep) append(row.source, false);
      append(row.translation, true);
    });
    preview(body);
    documentXml = new XMLSerializer().serializeToString(xml);
  });
  const reader = new ZipReader(new BlobReader(file), { useWebWorkers: false });
  const writer = new ZipWriter(new BlobWriter("application/vnd.openxmlformats-officedocument.wordprocessingml.document"), { useWebWorkers: false });
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      if (entry.directory) continue;
      const data = entry.filename === "word/document.xml" ? new TextReader(documentXml)
        : new BlobReader(await entry.getData(new BlobWriter(), { signal, checkSignature: true }));
      await writer.add(entry.filename, data, { signal });
    }
    return await writer.close();
  } finally {
    await reader.close();
  }
}
