export const MAX_BATCH_SEGMENTS = 8;
export const MAX_SEGMENT_UTF16 = 4000;
export const DEFAULT_MAX_INPUT = 2000;
export const MAX_ROUND_SEGMENTS = 40;
export const MAX_ROUND_CHARS = 12_000;
export const MAX_ENTRY_CHARS = 20_000;

const sentenceEnd = /[.!?。！？\n]/u;
const whitespace = /\s/u;
const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

let segmenter;
if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
  segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
}

export function charCount(value) {
  return Array.from(value).length;
}

export function graphemes(value) {
  if (!value) return [];
  if (!segmenter) return Array.from(value);
  return Array.from(segmenter.segment(value), item => item.segment);
}

function splitUnits(value) {
  const result = [];
  let offset = 0;
  for (const segment of graphemes(value)) {
    result.push({ value: segment, start: offset, end: offset + segment.length });
    offset += segment.length;
  }
  return result;
}

function fragmentText(value, start, end, previousEnd) {
  let left = start, right = end;
  while (left < right && whitespace.test(value[left])) left++;
  while (right > left && whitespace.test(value[right - 1])) right--;
  if (left >= right) return null;
  const text = value.slice(left, right);
  const before = left > 0 ? value[left - 1] : "";
  const after = right < value.length ? value[right] : "";
  const spaced = Boolean(previousEnd && previousEnd < left);
  const joiner = !previousEnd ? ""
    : spaced || sentenceEnd.test(before) || (after && /[A-Za-z0-9]/.test(after) && !cjk.test(before))
      ? " " : cjk.test(before) && cjk.test(after) ? "" : "";
  return { text, joiner };
}

export function splitText(value, maxInput = DEFAULT_MAX_INPUT, maxUtf16 = MAX_SEGMENT_UTF16) {
  const limit = Math.max(1, Math.floor(maxInput));
  const utf16Limit = Math.max(1, Math.floor(maxUtf16));
  const units = splitUnits(String(value ?? ""));
  if (!units.length) return [];
  const output = [];
  let startIndex = 0;
  while (startIndex < units.length) {
    let count = 0, units16 = 0, index = startIndex;
    let sentenceCut = -1, spaceCut = -1;
    while (index < units.length) {
      const unit = units[index];
      const nextCount = count + charCount(unit.value);
      const nextUtf16 = units16 + unit.value.length;
      if (nextCount > limit || nextUtf16 > utf16Limit) break;
      count = nextCount;
      units16 = nextUtf16;
      index++;
      if (sentenceEnd.test(unit.value)) sentenceCut = index;
      if (whitespace.test(unit.value)) spaceCut = index;
    }
    if (index === startIndex) return null;
    let cut = index;
    if (index < units.length) {
      if (sentenceCut > startIndex) cut = sentenceCut;
      else if (spaceCut > startIndex) cut = spaceCut;
    }
    const rawStart = units[startIndex].start;
    const rawEnd = units[cut - 1].end;
    const previousEnd = output.length ? units[startIndex - 1]?.end ?? rawStart : 0;
    const fragment = fragmentText(String(value), rawStart, rawEnd, previousEnd);
    if (fragment) output.push(fragment);
    startIndex = cut;
  }
  return output;
}

export function fragmentId(entryId, index) {
  return `${entryId}-${index + 1}`;
}

export function prepareEntry(entry, maxInput = DEFAULT_MAX_INPUT) {
  const text = typeof entry?.text === "string" ? entry.text.trim() : "";
  if (!entry?.id || !/^[a-zA-Z0-9_-]{1,24}$/.test(entry.id) || !text) return null;
  const length = charCount(text);
  if (length > MAX_ENTRY_CHARS) return null;
  const pieces = splitText(text, maxInput, MAX_SEGMENT_UTF16);
  if (!pieces?.length) return null;
  return {
    id: entry.id, text, length,
    fragments: pieces.map((piece, index) => ({
      id: fragmentId(entry.id, index), text: piece.text, joiner: piece.joiner,
      length: charCount(piece.text), utf16: piece.text.length,
    })),
  };
}

export function packFragments(fragments, maxInput = DEFAULT_MAX_INPUT) {
  const limit = Math.max(1, Math.floor(maxInput));
  const batches = [];
  let batch = [], characters = 0;
  for (const fragment of fragments) {
    const size = charCount(fragment.text);
    if (size > limit || fragment.text.length > MAX_SEGMENT_UTF16) throw new Error("input_too_large");
    if (batch.length === MAX_BATCH_SEGMENTS || characters + size > limit) {
      if (batch.length) batches.push({ fragments: batch, characters });
      batch = [];
      characters = 0;
    }
    batch.push(fragment);
    characters += size;
  }
  if (batch.length) batches.push({ fragments: batch, characters });
  return batches;
}

export function normalizeSitePreferencePatch(value = {}) {
  const set = {};
  const remove = [];
  if (Object.hasOwn(value, "targetLanguage")) {
    if (value.targetLanguage === "" || value.targetLanguage === null || value.targetLanguage === undefined) {
      remove.push("targetLanguage");
    } else if (typeof value.targetLanguage === "string") {
      set.targetLanguage = value.targetLanguage;
    }
  }
  if (["original", "bilingual", "translation"].includes(value.displayMode)) set.displayMode = value.displayMode;
  if (typeof value.disableSelection === "boolean") set.disableSelection = value.disableSelection;
  if (typeof value.disablePlatform === "boolean") set.disablePlatform = value.disablePlatform;
  if (Object.hasOwn(value, "sourceLanguage")) {
    if (value.sourceLanguage === "" || value.sourceLanguage === "auto" ||
        value.sourceLanguage === null || value.sourceLanguage === undefined) {
      remove.push("sourceLanguage");
    } else if (typeof value.sourceLanguage === "string") set.sourceLanguage = value.sourceLanguage;
  }
  return { set, remove };
}

export function applySitePreferencePatch(existing = {}, patch) {
  const result = { ...existing, ...patch.set };
  for (const key of patch.remove) delete result[key];
  return result;
}

export function taskScope(current, directory) {
  return [current?.origin ?? "", current?.deviceId ?? "", directory?.account?.id ?? ""].join("|");
}

export function classifyBatchFailure(error) {
  const code = error?.message ?? "interrupted";
  if (error?.httpStatus) {
    if (error.httpStatus >= 400 && error.httpStatus < 500) {
      if (code === "duplicate_request") return "unknown";
      return "unsent";
    }
    if (error.httpStatus >= 500) return "unknown";
  }
  if (error?.terminal) {
    if (["cancelled", "interrupted"].includes(code)) return "unknown";
    return "failed";
  }
  if (["cancelled", "interrupted", "offline", "network_error", "total_timeout"].includes(code)) return "unknown";
  return "failed";
}
