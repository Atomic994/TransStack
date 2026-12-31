export interface TextLine {
  prefix: string;
  core: string;
  suffix: string;
}

export type TextLayoutToken =
  | { kind: "line"; index: number }
  | { kind: "separator"; value: string };

export interface TextLayout {
  tokens: TextLayoutToken[];
  lines: TextLine[];
  translatable: number[];
  hasLineBreak: boolean;
}

export interface LineStructure {
  aligned: boolean;
  expectedLines: number;
  actualLines: number;
}

export interface LineAlignment extends LineStructure {
  text: string;
  layout: TextLayout;
}

export const LINE_REPAIR_LIMIT = 24;

export function parseTextLayout(text: string): TextLayout {
  const pieces = text.split(/(\r\n|\r|\n)/);
  const tokens: TextLayoutToken[] = [];
  const lines: TextLine[] = [];
  const translatable: number[] = [];
  let hasLineBreak = false;
  for (let index = 0; index < pieces.length; index++) {
    if (index % 2 === 1) {
      hasLineBreak = true;
      tokens.push({ kind: "separator", value: pieces[index] });
      continue;
    }
    const raw = pieces[index];
    // Trim each edge once. Whitespace-only lines belong entirely to the prefix.
    const content = raw.trimStart();
    const core = content.trimEnd();
    const prefix = raw.slice(0, raw.length - content.length);
    const suffix = content.slice(core.length);
    const lineIndex = lines.length;
    lines.push({ prefix, core, suffix });
    if (core) translatable.push(lineIndex);
    tokens.push({ kind: "line", index: lineIndex });
  }
  return { tokens, lines, translatable, hasLineBreak };
}

export function rebuildTextLayout(layout: TextLayout, translations: readonly (string | null | undefined)[]): string {
  let result = "";
  for (const token of layout.tokens) {
    if (token.kind === "separator") {
      result += token.value;
      continue;
    }
    const line = layout.lines[token.index];
    result += line.prefix + (translations[token.index] ?? line.core) + line.suffix;
  }
  return result;
}

export function alignTextLayout(text: string, rawOutput: string): LineAlignment {
  const layout = parseTextLayout(text);
  const expectedLines = layout.translatable.length;
  const translated = rawOutput.split(/\r\n|\r|\n/).map(line => line.trim()).filter(Boolean);
  const actualLines = translated.length;
  if (expectedLines === 0) return { aligned: true, text, expectedLines, actualLines, layout };
  if (actualLines !== expectedLines) return { aligned: false, text: rawOutput, expectedLines, actualLines, layout };
  const values: (string | null)[] = layout.lines.map(() => null);
  layout.translatable.forEach((lineIndex, position) => { values[lineIndex] = translated[position]; });
  return { aligned: true, text: rebuildTextLayout(layout, values), expectedLines, actualLines, layout };
}

export function needsLineLayout(text: string): boolean {
  const layout = parseTextLayout(text);
  return layout.hasLineBreak && layout.translatable.length > 0;
}

export function lineStructureHint(layout: TextLayout): string {
  const count = layout.translatable.length;
  const noun = count === 1 ? "line" : "lines";
  return `Line structure: the source has ${count} non-empty ${noun}. Translate line by line and return exactly ${count} non-empty ${noun} in the same order. Preserve blank lines and line breaks; do not merge, split, reorder, add or remove lines.`;
}

export function normalizeSingleLine(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

export async function translateLineLayout(
  layout: TextLayout,
  translate: (line: TextLine, signal: AbortSignal) => Promise<string>,
  parentSignal?: AbortSignal,
  concurrency = 3,
): Promise<string | null> {
  const translations: (string | null)[] = layout.lines.map(() => null);
  const queue = [...layout.translatable];
  const repair = new AbortController();
  const signal = parentSignal ? AbortSignal.any([parentSignal, repair.signal]) : repair.signal;
  let failed = Boolean(parentSignal?.aborted);
  const worker = async () => {
    while (!failed && !signal.aborted) {
      const index = queue.shift();
      if (index === undefined) return;
      try {
        const value = normalizeSingleLine(await translate(layout.lines[index], signal));
        if (!value) throw new Error("empty_line");
        translations[index] = value;
      } catch {
        failed = true;
        repair.abort();
        return;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, () => worker()));
  if (failed || signal.aborted || layout.translatable.some(index => !translations[index])) return null;
  return rebuildTextLayout(layout, translations);
}
