import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alignTextLayout, lineStructureHint, needsLineLayout, normalizeSingleLine, parseTextLayout,
  rebuildTextLayout, translateLineLayout,
} from "../shared/textLayout.ts";

test("splits lines while preserving separators, blank lines and indentation", () => {
  const source = "  First line  \r\n\r\n\tSecond line\t\n\n\nThird\n";
  const layout = parseTextLayout(source);
  assert.deepEqual(layout.translatable, [0, 2, 5]);
  assert.equal(layout.lines[0].prefix, "  ");
  assert.equal(layout.lines[0].core, "First line");
  assert.equal(layout.lines[0].suffix, "  ");
  assert.equal(layout.lines[1].core, "");
  const rebuilt = rebuildTextLayout(layout, ["第一行", null, "第二行", null, null, "第三行"]);
  assert.equal(rebuilt, "  第一行  \r\n\r\n\t第二行\t\n\n\n第三行\n");
});

test("aligns translations by non-empty line and restores dropped blank lines", () => {
  const aligned = alignTextLayout("One\n\nTwo", "一\n二");
  assert.equal(aligned.aligned, true);
  assert.equal(aligned.expectedLines, 2);
  assert.equal(aligned.actualLines, 2);
  assert.equal(aligned.text, "一\n\n二");

  const extra = alignTextLayout("One\nTwo", "一\n\n二\n");
  assert.equal(extra.aligned, true);
  assert.equal(extra.text, "一\n二");
});

test("reports mismatched line counts without shifting text", () => {
  const merged = alignTextLayout("One\nTwo\nThree", "一二三");
  assert.equal(merged.aligned, false);
  assert.equal(merged.expectedLines, 3);
  assert.equal(merged.actualLines, 1);
  assert.equal(merged.text, "一二三");

  const split = alignTextLayout("One\nTwo", "一\n二\n三");
  assert.equal(split.aligned, false);
  assert.equal(split.actualLines, 3);
  assert.equal(split.text, "一\n二\n三");
});

test("only enables line mode for multi-line text with translatable lines", () => {
  assert.equal(needsLineLayout("Single line"), false);
  assert.equal(needsLineLayout("Single line\n"), true);
  assert.equal(needsLineLayout(" \n\t\n"), false);
  assert.equal(needsLineLayout("Hello\nWorld"), true);
  assert.match(lineStructureHint(parseTextLayout("One\n\nTwo\nThree")), /3 non-empty lines/);
});

test("normalizes single-line repair output and rebuilds on success", async () => {
  assert.equal(normalizeSingleLine(" 一\n二 "), "一 二");
  const layout = parseTextLayout("One\n\nTwo");
  const rebuilt = await translateLineLayout(layout, async line => `译:${line.core}`);
  assert.equal(rebuilt, "译:One\n\n译:Two");
  const failed = await translateLineLayout(layout, async line => line.core === "Two" ? "" : "ok");
  assert.equal(failed, null);
});

test("keeps Unicode margins and long internal column padding exactly", () => {
  const middle = "A" + " ".repeat(9998) + "B";
  const source = "\u3000\t" + middle + "\u00a0\r\n\t  \r\n  😀  \n";
  const layout = parseTextLayout(source);
  assert.deepEqual(layout.lines[0], { prefix: "\u3000\t", core: middle, suffix: "\u00a0" });
  assert.deepEqual(layout.lines[1], { prefix: "\t  ", core: "", suffix: "" });
  assert.deepEqual(layout.translatable, [0, 2]);
  assert.equal(rebuildTextLayout(layout, []), source);
});
