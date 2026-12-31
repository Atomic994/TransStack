import {
  parseTextLayout, rebuildTextLayout, type LineStructure, type TextLayout,
} from "../../../../shared/textLayout.ts";

export type LineMemory = Map<string, string>;

export interface LayoutPlan {
  layout: TextLayout;
  values: (string | null)[];
  missing: number[];
  reused: number;
  output: string;
}

export interface IncrementalResult {
  output: string;
  values: (string | null)[];
  translatedLines: number;
  aligned: boolean;
}

export interface ReflowResult {
  output: string;
  lineStructure: LineStructure;
}

const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/u;
const BREAK_AFTER = /[\s,.;:!?，。；：！？、]/u;

export function contentKey(text: string): string {
  const parts: string[] = [];
  let last = "";
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.replace(/\s+/gu, " ").trim();
    if (!line) continue;
    // Reading the end of a growing concatenated string can flatten it on every line.
    if (last && last !== "-" && !(CJK.test(last) && CJK.test(line[0]))) parts.push(" ");
    parts.push(line);
    last = line[line.length - 1];
  }
  return parts.join("");
}

export function splitOutputLines(output: string): string[] {
  return output.split(/\r\n|\r|\n/).map(line => line.trim()).filter(Boolean);
}

function memoryKey(core: string): string {
  return core.trim();
}

function joinText(left: string, right: string): string {
  if (!left) return right;
  if (!right) return left;
  const last = left[left.length - 1] ?? "";
  const first = right[0] ?? "";
  return CJK.test(last) && CJK.test(first) ? left + right : `${left} ${right}`;
}

function splitTranslation(text: string, weights: readonly number[]): string[] {
  const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  if (weights.length <= 1 || total <= 0) return [text];
  const chars = Array.from(text);
  const parts: string[] = [];
  let start = 0;
  let remainingWeight = total;
  for (let index = 0; index < weights.length - 1; index++) {
    const weight = Math.max(0, weights[index] ?? 0);
    const remaining = chars.length - start;
    if (weight <= 0 || remainingWeight <= 0 || remaining <= 1) {
      parts.push("");
      remainingWeight -= weight;
      continue;
    }
    const ratio = weight / remainingWeight;
    remainingWeight -= weight;
    const target = Math.max(1, Math.min(remaining - 1, Math.round(remaining * ratio)));
    const window = Math.max(2, Math.round(target * 0.3));
    let boundary = target;
    let distance = Infinity;
    for (let offset = Math.max(1, target - window); offset <= Math.min(remaining - 1, target + window); offset++) {
      if (!BREAK_AFTER.test(chars[start + offset - 1] ?? "")) continue;
      const nextDistance = Math.abs(offset - target);
      if (nextDistance < distance) {
        boundary = offset;
        distance = nextDistance;
      }
    }
    parts.push(chars.slice(start, start + boundary).join("").trim());
    start += boundary;
    while (start < chars.length && /\s/u.test(chars[start] ?? "")) start++;
  }
  parts.push(chars.slice(start).join("").trim());
  return parts;
}

export function renderLayout(layout: TextLayout, values: readonly (string | null | undefined)[]): string {
  return rebuildTextLayout(layout, values.map(value => value ?? ""));
}

export function rememberAligned(memory: LineMemory, sourceText: string, translatedText: string): boolean {
  const layout = parseTextLayout(sourceText);
  const translated = splitOutputLines(translatedText);
  if (!layout.translatable.length || translated.length !== layout.translatable.length) return false;
  layout.translatable.forEach((lineIndex, position) => memory.set(memoryKey(layout.lines[lineIndex].core), translated[position]));
  return true;
}

export function planLayout(memory: LineMemory, sourceText: string): LayoutPlan {
  const layout = parseTextLayout(sourceText);
  const values = layout.lines.map(line => line.core ? memory.get(memoryKey(line.core)) ?? null : null);
  const missing = layout.translatable.filter(lineIndex => !values[lineIndex]);
  return {
    layout, values, missing, reused: layout.translatable.length - missing.length,
    output: renderLayout(layout, values),
  };
}

export function applyIncremental(plan: LayoutPlan, rawOutput: string): IncrementalResult {
  const translated = splitOutputLines(rawOutput);
  const values = [...plan.values];
  for (let position = 0; position < plan.missing.length; position++) {
    values[plan.missing[position]] = translated[position] ?? null;
  }
  if (plan.missing.length && translated.length > plan.missing.length) {
    const lastIndex = plan.missing[plan.missing.length - 1];
    const merged = translated.slice(plan.missing.length - 1).reduce((left, right) => joinText(left, right));
    values[lastIndex] = merged;
  }
  const aligned = translated.length === plan.missing.length &&
    plan.layout.translatable.every(lineIndex => Boolean(values[lineIndex]?.trim()));
  return {
    output: renderLayout(plan.layout, values),
    values,
    translatedLines: translated.length,
    aligned,
  };
}

export function reflowFormatOnly(previousSource: string, previousOutput: string, nextSource: string): ReflowResult | null {
  if (!previousSource.trim() || !nextSource.trim()) return null;
  if (contentKey(previousSource) !== contentKey(nextSource)) return null;
  const oldLayout = parseTextLayout(previousSource);
  const newLayout = parseTextLayout(nextSource);
  const oldTranslated = splitOutputLines(previousOutput);
  if (!oldLayout.translatable.length || oldTranslated.length !== oldLayout.translatable.length) return null;
  const units = oldLayout.translatable.map((lineIndex, position) => ({
    stripped: oldLayout.lines[lineIndex].core.replace(/\s+/gu, ""),
    text: oldTranslated[position],
  }));
  const fragments: { newIndex: number; length: number }[][] = units.map(() => []);
  const piecesByLine: { unit: number; fragment: number }[][] = newLayout.lines.map(() => []);
  let unitIndex = 0;
  let offset = 0;
  for (const newIndex of newLayout.translatable) {
    const need = newLayout.lines[newIndex].core.replace(/\s+/gu, "");
    let consumed = 0;
    while (consumed < need.length) {
      while (unitIndex < units.length && offset >= units[unitIndex].stripped.length) {
        unitIndex++;
        offset = 0;
      }
      if (unitIndex >= units.length) return null;
      const available = units[unitIndex].stripped.length - offset;
      const take = Math.min(available, need.length - consumed);
      if (units[unitIndex].stripped.slice(offset, offset + take) !== need.slice(consumed, consumed + take)) return null;
      const fragment = fragments[unitIndex].length;
      fragments[unitIndex].push({ newIndex, length: take });
      piecesByLine[newIndex].push({ unit: unitIndex, fragment });
      consumed += take;
      offset += take;
      if (offset >= units[unitIndex].stripped.length) {
        unitIndex++;
        offset = 0;
      }
    }
  }
  while (unitIndex < units.length && offset >= units[unitIndex].stripped.length) {
    unitIndex++;
    offset = 0;
  }
  if (unitIndex !== units.length) return null;
  const unitPieces = units.map((unit, index) => {
    const parts = fragments[index];
    return parts.length <= 1 ? [unit.text] : splitTranslation(unit.text, parts.map(part => part.length));
  });
  const values: (string | null)[] = newLayout.lines.map(line => (line.core ? null : ""));
  for (const newIndex of newLayout.translatable) {
    let value = "";
    for (const piece of piecesByLine[newIndex]) {
      value = joinText(value, unitPieces[piece.unit][piece.fragment] ?? "");
    }
    if (!value.trim()) return null;
    values[newIndex] = value;
  }
  const expectedLines = newLayout.translatable.length;
  return {
    output: renderLayout(newLayout, values),
    lineStructure: { aligned: true, expectedLines, actualLines: expectedLines },
  };
}
