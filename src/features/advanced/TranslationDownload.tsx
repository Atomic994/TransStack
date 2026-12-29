import { useState } from "react";
import { label as l } from "@/i18n/ui";
import { PreviewButton, type Preview } from "./PreviewButton";
import WordPreview from "./WordPreview";

export type Pair = { source: string; translation: string };
export type Picture = {
  canvas: HTMLCanvasElement;
  boxes: ({ x: number; y: number; width: number; height: number } | null)[];
};

type Props = {
  pages: Pair[][];
  name: string;
  format: "png" | "pdf" | "docx" | "txt" | "md";
  picture?: Picture;
  word?: File;
};

export default function TranslationDownload({ pages, name, format, picture, word }: Props) {
  const [both, setBoth] = useState(false);
  const positioned = picture && picture.boxes.length === pages[0]?.length && picture.boxes.every(box => box && box.width > 0 && box.height > 0 && box.x < picture.canvas.width && box.y < picture.canvas.height);
  const disabled = !pages.length || pages.some(page => !page.length || page.some(row => !row.translation.trim()));
  function preview(extension: string, label: string) {
    const nameWithExtension = name + (both ? "-bilingual." : "-translated.") + extension;
    async function prepare(): Promise<Preview> {
      const color = getComputedStyle(document.documentElement).getPropertyValue("--primary").trim();
      const { renderTranslation } = await import("./renderTranslation");
      const images: Blob[] = [];
      let body: Element | undefined;
      const file = await renderTranslation(pages, both, color, extension, images, value => { body = value; }, positioned ? picture : undefined, word);
      if (extension === "png") return { file, images: [file] };
      if (extension === "pdf") return { file, images };
      if (body) return { file, content: <WordPreview body={body} /> };
      if (extension === "rtf") return { file, content: pages[0].map((row, i) => <section key={i}>
        {both && <p dir="auto">{row.source}</p>}
        <p dir="auto" style={{ color }}>{row.translation}</p>
      </section>) };
      return { file, content: <pre dir="auto">{await file.text()}</pre> };
    }
    return <PreviewButton name={nameWithExtension} prepare={prepare} disabled={disabled}>{label}</PreviewButton>;
  }
  return <>
    <select aria-label={l("下载内容", "Download content")} value={both ? "both" : "translation"}
      onChange={event => setBoth(event.target.value === "both")}>
      <option value="translation">{l("仅译文", "Translation only")}</option>
      <option value="both">{l("双语（原文在上）", "Bilingual (original first)")}</option>
    </select>
    {preview(format, l("预览", "Preview") + " " + format.toUpperCase())}
    {(format === "txt" || format === "md") && preview("rtf", l("预览彩色文本（RTF）", "Preview colored text (RTF)"))}
    {format === "png" && !positioned && <small>{l("文字位置不完整，将按段落重新排版。", "Missing text positions. The image will use paragraph layout.")}</small>}
    {format === "pdf" && <small>{l("所选页翻译完成后可下载按段落排版的 PDF，文字可选中、复制和搜索。", "Finish translating selected pages to download a reflowed PDF with selectable, searchable text.")}</small>}
  </>;
}
