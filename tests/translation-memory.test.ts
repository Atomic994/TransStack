import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyIncremental, contentKey, planLayout, rememberAligned, reflowFormatOnly,
} from "../src/features/translate/services/translationMemory.ts";

test("remembers aligned paragraphs and only marks changed lines as missing", () => {
  const memory = new Map<string, string>();
  assert.equal(rememberAligned(memory, "One\n\nTwo\nThree", "一\n\n二\n三"), true);
  const unchanged = planLayout(memory, "One\n\nTwo\nThree");
  assert.deepEqual(unchanged.missing, []);
  assert.equal(unchanged.reused, 3);
  assert.equal(unchanged.output, "一\n\n二\n三");

  const changed = planLayout(memory, "One\n\nTwo changed\nThree");
  assert.deepEqual(changed.missing, [2]);
  assert.equal(changed.reused, 2);
  assert.equal(changed.output, "一\n\n\n三");

  const partial = applyIncremental(changed, "二改");
  assert.equal(partial.aligned, true);
  assert.equal(partial.output, "一\n\n二改\n三");
});

test("reuses complete translations without a request when lines are removed or reordered", () => {
  const memory = new Map<string, string>();
  rememberAligned(memory, "Alpha\nBeta\nGamma", "甲\n乙\n丙");
  const removed = planLayout(memory, "Alpha\nGamma");
  assert.deepEqual(removed.missing, []);
  assert.equal(removed.output, "甲\n丙");
  const reordered = planLayout(memory, "Gamma\nAlpha");
  assert.deepEqual(reordered.missing, []);
  assert.equal(reordered.output, "丙\n甲");
});

test("content identity keeps word boundaries while treating line breaks as formatting", () => {
  assert.notEqual(contentKey("therapist"), contentKey("the rapist"));
  assert.notEqual(contentKey("well-known"), contentKey("well known"));
  assert.equal(contentKey("First sentence. Second sentence."), contentKey("First sentence.\nSecond sentence."));
  assert.equal(contentKey("well-\nknown"), contentKey("well-known"));
  assert.equal(contentKey("你好世界"), contentKey("你好\n世界"));
  assert.equal(contentKey("a   b"), contentKey("a b"));
});

test("syncs blank lines, indentation and trailing breaks without translating", () => {
  const blank = reflowFormatOnly("First\nSecond\nThird", "第一\n第二\n第三", "First\n\nSecond\nThird");
  assert.equal(blank?.output, "第一\n\n第二\n第三");
  assert.deepEqual(blank?.lineStructure, { aligned: true, expectedLines: 3, actualLines: 3 });

  const format = reflowFormatOnly("  First\nSecond", "第一\n第二", "First\nSecond\n");
  assert.equal(format?.output, "第一\n第二\n");
});

test("splits and merges translated lines when only line breaks change", () => {
  assert.equal(contentKey("Hello world\nSecond"), contentKey("Hello\nworld\nSecond"));

  const split = reflowFormatOnly("Hello world\nSecond", "你好世界\n第二", "Hello\nworld\nSecond");
  assert.equal(split?.output, "你好\n世界\n第二");

  const sentence = reflowFormatOnly("First sentence. Second part", "第一句。第二段", "First sentence.\nSecond part");
  assert.equal(sentence?.output, "第一句。\n第二段");

  const merged = reflowFormatOnly("Hello\nWorld", "你好\n世界", "Hello World");
  assert.equal(merged?.output, "你好世界");
});

test("refuses to reflow when actual content changed", () => {
  assert.equal(reflowFormatOnly("Hello\nWorld", "你好\n世界", "Hello\nThere"), null);
});

test("keeps extra output text and reports misalignment for line repairs", () => {
  const memory = new Map<string, string>();
  rememberAligned(memory, "One\nTwo\nThree", "一\n二\n三");
  const plan = planLayout(memory, "One\nChanged A\nChanged B\nThree");
  const applied = applyIncremental(plan, "改 A\n改 B\n附加");
  assert.equal(applied.aligned, false);
  assert.equal(applied.translatedLines, 3);
  assert.match(applied.output, /改 A\n改 B 附加/u);
});

test("content keys preserve hyphen and CJK joins over thousands of mixed lines", () => {
  const text = "  well-\r\nknown\r\n\t中\n\n文\r😀 \t here\n";
  assert.equal(contentKey(text.repeat(1200)), Array(1200).fill("well-known 中文 😀 here").join(" "));
  assert.equal(contentKey("\r\n \t\r"), "");
});
