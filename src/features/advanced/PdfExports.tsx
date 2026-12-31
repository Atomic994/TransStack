import { memo, useMemo } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { label, labelFill } from "@/i18n/ui";
import { HelpHint } from "@/components/common/HelpHint";
import TranslationDownload from "./TranslationDownload";
import { PreviewButton, TextPreview } from "./PreviewButton";
import { bilingualMarkdown, translatedTextExport } from "./pdfExport";
import { pageIsReady, pageStatusLabel, type PdfPageState } from "./pdfTypes";

interface Props {
  filename: string;
  pages: PdfPageState[];
  selected: ReadonlySet<number>;
}

export default memo(function PdfExports({ filename, pages, selected }: Props) {
  const { i18n } = useTranslation();
  const l = label;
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
            ? <p dir="auto">{paragraph.translation}</p> : <p className="pdf-missing">{labelFill("［第 {page} 页 · 译文缺失］", "[Page {page} · translation missing]", { page: page.number })}</p>}</div>
        </div>)}
      </section>)}
    </article>, [pages, title, l, i18n.language]);

  return <>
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
    {createPortal(printDocument, document.body)}
  </>;
});
