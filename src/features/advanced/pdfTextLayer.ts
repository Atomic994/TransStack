import {
  beginText, endText, PDFHexString, setFontAndSize, setTextMatrix, setTextRenderingMode, showText,
  TextRenderingMode, type PDFPage,
} from "pdf-lib";

export type TextLine = { text: string; x: number; baseline: number; width: number };

const hex = (n: number) => n.toString(16).padStart(4, "0");

// The visible glyphs come from the browser. Map each page-local character ID
// to UTF-16BE and give it the measured advance for selection and search.
export function addTextLayer(page: PDFPage, lines: TextLine[], ctx: CanvasRenderingContext2D, size: number) {
  if (!lines.length) return;
  const context = page.doc.context;
  const ids = new Map<string, number>();
  const widths: number[] = [];
  const mappings: string[] = [];
  ctx.font = size + "px system-ui, sans-serif";
  for (const { text } of lines) {
    for (const char of text) {
      if (ids.has(char)) continue;
      const id = ids.size + 1;
      ids.set(char, id);
      widths.push(Math.round(ctx.measureText(char).width * 1000 / size));
      const unicode = char.split("").map(unit => hex(unit.charCodeAt(0))).join("");
      mappings.push("<" + hex(id) + "> <" + unicode + ">");
    }
  }
  const cmap = [
    "/CIDInit /ProcSet findresource begin", "12 dict begin", "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /TransStack-UCS def", "/CMapType 2 def",
    "1 begincodespacerange", "<0000> <FFFF>", "endcodespacerange",
  ];
  for (let i = 0; i < mappings.length; i += 100) {
    const batch = mappings.slice(i, i + 100);
    cmap.push(batch.length + " beginbfchar", ...batch, "endbfchar");
  }
  cmap.push("endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end");
  const descriptor = context.register(context.obj({
    Type: "FontDescriptor", FontName: "TransStackText", Flags: 4, FontBBox: [0, -200, 1000, 800],
    ItalicAngle: 0, Ascent: 800, Descent: -200, CapHeight: 700, StemV: 80,
  }));
  const descendant = context.register(context.obj({
    Type: "Font", Subtype: "CIDFontType2", BaseFont: "TransStackText",
    CIDSystemInfo: { Registry: PDFHexString.of("41646F6265"), Ordering: PDFHexString.of("4964656E74697479"), Supplement: 0 },
    FontDescriptor: descriptor, CIDToGIDMap: "Identity", W: [1, widths],
  }));
  const font = page.node.newFontDictionary("Selection", context.register(context.obj({
    Type: "Font", Subtype: "Type0", BaseFont: "TransStackText", Encoding: "Identity-H",
    DescendantFonts: [descendant], ToUnicode: context.register(context.flateStream(cmap.join("\n"))),
  })));
  const scale = page.getWidth() / ctx.canvas.width;
  page.pushOperators(beginText(), setFontAndSize(font, size * scale), setTextRenderingMode(TextRenderingMode.Invisible));
  for (const line of lines) {
    const codes = Array.from(line.text, char => ids.get(char)!);
    const natural = codes.reduce((sum, id) => sum + widths[id - 1], 0) * size / 1000;
    page.pushOperators(
      setTextMatrix(natural ? line.width / natural : 1, 0, 0, 1, line.x * scale, page.getHeight() - line.baseline * scale),
      showText(PDFHexString.of(codes.map(hex).join(""))),
    );
  }
  page.pushOperators(endText());
}
