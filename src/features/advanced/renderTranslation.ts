import type { TextLine } from "./pdfTextLayer";
import type { Pair, Picture } from "./TranslationDownload";

function surface(width: number, height: number) {
  if (width * height > 32000000 || height > 16384) throw new Error("canvas_limit");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  return ctx;
}

function encode(ctx: CanvasRenderingContext2D, type = "image/png") {
  return new Promise<Blob>((resolve, reject) =>
    ctx.canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("encode")), type, .94));
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, size: number) {
  ctx.font = size + "px system-ui, sans-serif";
  const lines: string[] = [];
  for (const paragraph of text.split(/\r\n?|\n/)) {
    let line = "";
    for (const token of paragraph.match(/\s+|[\p{Script=Latin}\d]+|\P{M}\p{M}*/gu) ?? []) {
      if (line && ctx.measureText(line + token).width > width) {
        lines.push(line.trimEnd());
        line = "";
      }
      if (ctx.measureText(token).width > width) {
        for (const char of token) {
          if (line && ctx.measureText(line + char).width > width) {
            lines.push(line);
            line = "";
          }
          line += char;
        }
      } else if (line || token.trim()) line += token;
    }
    lines.push(line);
  }
  return lines;
}

function draw(ctx: CanvasRenderingContext2D, line: string, x: number, y: number, width: number, size: number, color: string) {
  ctx.fillStyle = color;
  ctx.font = size + "px system-ui, sans-serif";
  ctx.textBaseline = "middle";
  ctx.direction = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(line) ? "rtl" : "ltr";
  ctx.fillText(line, ctx.direction === "rtl" ? x + width : x, y, width);
}

function pictureLayout(rows: Pair[], picture: Picture, both: boolean, color: string) {
  const { canvas, boxes } = picture;
  const { width, height } = canvas;
  const measure = surface(1, 1);
  const blocks = rows.map((row, i) => {
    const box = boxes[i]!;
    const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y));
    const bottom = Math.min(height, Math.ceil(box.y + box.height));
    const w = Math.min(width - x, Math.ceil(box.width) + 1);
    if (!(w > 0 && bottom > y)) throw new Error("invalid_box");
    let size = Math.max(10, Math.min(54, Math.floor((bottom - y) / row.source.split("\n").length * .8)));
    const lineWidth = both ? width - x : w;
    let lines = wrap(measure, row.translation, lineWidth, size);
    while (!both && size > 9 && lines.length * size * 1.25 > bottom - y) {
      lines = wrap(measure, row.translation, lineWidth, --size);
    }
    return { x, y, bottom, w, size, lines, lineWidth };
  }).sort((a, b) => a.y - b.y);
  // Insert space after an entire row so adjacent columns are never sliced apart.
  const groups: { bottom: number; blocks: typeof blocks; extra: number }[] = [];
  for (const block of blocks) {
    let group = groups.at(-1);
    if (!group || block.y >= group.bottom) {
      group = { bottom: block.bottom, blocks: [], extra: 0 };
      groups.push(group);
    }
    group.bottom = Math.max(group.bottom, block.bottom);
    group.blocks.push(block);
    const needed = Math.ceil(block.lines.length * block.size * 1.25);
    if (both) group.extra += needed + 8;
    else group.extra = Math.max(group.extra, needed - (block.bottom - block.y));
  }
  const ctx = surface(width, groups.reduce((h, group) => h + group.extra, height));
  let top = 0, shift = 0;
  for (const group of groups) {
    const h = group.bottom - top;
    ctx.drawImage(canvas, 0, top, width, h, 0, top + shift, width, h);
    let next = group.bottom + shift + 4;
    for (const b of group.blocks) {
      if (!both) {
        ctx.fillStyle = "#fff";
        ctx.fillRect(b.x, b.y + shift, b.w, b.bottom - b.y);
      }
      const start = both ? next : b.y + shift;
      b.lines.forEach((line, i) => draw(ctx, line, b.x, start + (i + .5) * b.size * 1.25, b.lineWidth, b.size, color));
      next += Math.ceil(b.lines.length * b.size * 1.25) + 8;
    }
    top = group.bottom;
    shift += group.extra;
  }
  if (top < height) ctx.drawImage(canvas, 0, top, width, height - top, 0, top + shift, width, height - top);
  return encode(ctx);
}

async function reflow(pages: Pair[][], both: boolean, color: string, images?: Blob[]) {
  const doc = images ? await (await import("pdf-lib")).PDFDocument.create() : undefined;
  const measure = surface(1, 1);
  for (const page of pages) {
    const blocks = page.map(row => [
      ...(both ? [{ lines: wrap(measure, row.source, 1020, 30), ink: "#253041" }] : []),
      { lines: wrap(measure, row.translation, 1020, 30), ink: color },
    ]);
    const height = doc ? 1684 : 156 + blocks.reduce((sum, block) =>
      sum + 26 + block.reduce((n, item) => n + item.lines.length * 48 + 8, 0), 0);
    const ctx = surface(1190, height);
    const textLines: TextLine[] = [];
    async function finish() {
      if (!doc) return;
      const jpeg = await encode(ctx, "image/jpeg");
      images!.push(jpeg);
      const img = await doc.embedJpg(await jpeg.arrayBuffer());
      const output = doc.addPage([595, 842]);
      output.drawImage(img, { width: 595, height: 842 });
      const { addTextLayer } = await import("./pdfTextLayer");
      addTextLayer(output, textLines, ctx, 30);
      textLines.length = 0;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, 1190, height);
    }
    let y = 78;
    for (const block of blocks) {
      const needed = block.reduce((n, item) => n + item.lines.length * 48 + 8, 0);
      if (needed <= height - 156 && y + needed > height - 78) {
        await finish();
        y = 78;
      }
      for (const { lines, ink } of block) {
        for (const line of lines) {
          if (y + 48 > height - 78) {
            await finish();
            y = 78;
          }
          draw(ctx, line, 85, y + 24, 1020, 30, ink);
          if (doc && line.trim()) {
            const width = Math.min(1020, ctx.measureText(line).width);
            textLines.push({ text: line, width, x: ctx.direction === "rtl" ? 1105 - width : 85, baseline: y + 33 });
          }
          y += 48;
        }
        y += 8;
      }
      y += 26;
    }
    if (!doc) return encode(ctx);
    await finish();
  }
  return new Blob([new Uint8Array(await doc!.save())], { type: "application/pdf" });
}

export async function renderTranslation(pages: Pair[][], both: boolean, color: string, format: string, images: Blob[], preview: (body: Element) => void, picture?: Picture, word?: File) {
  if (format === "rtf") return coloredText(pages[0], both, color);
  if (format === "pdf") return reflow(pages, both, color, images);
  if (format === "png") return picture ? pictureLayout(pages[0], picture, both, color) : reflow(pages, both, color);
  if (format === "docx" && word) return (await import("./files")).translatedWord(word, pages[0], both, color, preview);
  return new Blob([pages[0].map(row => both ? row.source + "\n" + row.translation : row.translation).join("\n\n")],
    { type: "text/plain;charset=utf-8" });
}

// RTF Unicode escapes are signed 16-bit values, including each half of a surrogate pair.
function rtfText(text: string) {
  return text.replace(/\r\n?|\n|\t|[\\{}]|[^\x20-\x7e]/g, char => {
    if (char === "\t") return "\\tab ";
    if (char === "\\" || char === "{" || char === "}") return "\\" + char;
    if (char.startsWith("\r") || char === "\n") return "\\line ";
    const unit = char.charCodeAt(0);
    return "\\u" + (unit > 32767 ? unit - 65536 : unit) + "?";
  });
}

function coloredText(rows: Pair[], both: boolean, color: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  const table = "{\\colortbl;\\red37\\green48\\blue65;\\red" + r + "\\green" + g + "\\blue" + b + ";}";
  const body = rows.map(row =>
    (both ? "\\cf1\\sa80 " + rtfText(row.source) + "\\par\n" : "") +
    "\\cf2\\sa260 " + rtfText(row.translation) + "\\par\n").join("");
  return new Blob(["{\\rtf1\\ansi\\uc1", table, "\\fs24 ", body, "}"], { type: "application/rtf" });
}
