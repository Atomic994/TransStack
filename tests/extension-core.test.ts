import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_BATCH_SEGMENTS, MAX_ENTRY_CHARS, MAX_ROUND_CHARS, MAX_ROUND_SEGMENTS, MAX_SEGMENT_UTF16,
  applySitePreferencePatch, charCount, classifyBatchFailure, normalizeSitePreferencePatch, packFragments,
  prepareEntry, splitText, taskScope,
} from "../extension/core.js";

test("extension batches respect effective character and count limits without losing ids", () => {
  const entries = Array.from({ length: 9 }, (_, index) => ({
    id: `p${index + 1}`, text: String.fromCharCode(97 + index).repeat(500),
  })).map(entry => prepareEntry(entry, 2000));
  assert.ok(entries.every(Boolean));
  const fragments = entries.flatMap(entry => entry!.fragments.map(fragment => ({ ...fragment, text: fragment.text })));
  const batches = packFragments(fragments, 2000);
  assert.deepEqual(batches.map(batch => batch.fragments.length), [4, 4, 1]);
  assert.ok(batches.every(batch => batch.fragments.length <= MAX_BATCH_SEGMENTS && batch.characters <= 2000));
  const ids = batches.flatMap(batch => batch.fragments.map(fragment => fragment.id));
  assert.equal(new Set(ids).size, 9);
  assert.deepEqual(ids.sort(), entries.map(entry => entry!.fragments[0].id).sort());
});

test("three 800-character paragraphs split into legal batches instead of overflowing the 2000-character limit", () => {
  const entries = Array.from({ length: 3 }, (_, index) => prepareEntry({
    id: `p${index + 1}`, text: String.fromCharCode(97 + index).repeat(800),
  }, 2000));
  const batches = packFragments(entries.flatMap(entry => entry!.fragments), 2000);
  assert.equal(batches.length, 2);
  assert.deepEqual(batches.map(batch => batch.characters), [1600, 800]);
  assert.ok(batches.every(batch => batch.fragments.length <= 8 && batch.characters <= 2000));
});

test("1999/2000/2001 characters and smaller model limits split only when required", () => {
  for (const length of [1999, 2000]) {
    const fragments = splitText("a".repeat(length), 2000);
    assert.equal(fragments?.length, 1);
    assert.equal(charCount(fragments![0].text), length);
  }
  const overflow = splitText("a".repeat(2001), 2000);
  assert.equal(overflow?.length, 2);
  assert.deepEqual(overflow!.map(fragment => charCount(fragment.text)), [2000, 1]);
  const smaller = prepareEntry({ id: "p7", text: "b".repeat(1601) }, 800);
  assert.deepEqual(smaller?.fragments.map(fragment => charCount(fragment.text)), [800, 800, 1]);
  for (const fragment of smaller!.fragments) {
    assert.match(fragment.id, /^p7-\d+$/);
  }
});

test("Unicode grapheme clusters, emoji and combining marks stay intact", () => {
  const combining = "e\u0301".repeat(1000);
  const pieces = splitText(combining, 501);
  assert.ok(pieces && pieces.length > 1);
  assert.ok(pieces.every(piece => !/^\p{M}/u.test(piece.text)));
  assert.equal(pieces.map(piece => piece.text).join(""), combining);

  const families = "👩‍👩‍👧‍👦".repeat(1500);
  const entry = prepareEntry({ id: "emoji", text: families }, 2000);
  assert.ok(entry);
  for (const fragment of entry!.fragments) {
    assert.ok(charCount(fragment.text) <= 2000);
    assert.ok(fragment.text.length <= MAX_SEGMENT_UTF16);
    assert.ok(!fragment.text.startsWith("\u200d"));
    assert.ok(!fragment.text.endsWith("\u200d"));
    assert.equal(fragment.text, [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(fragment.text)]
      .map(item => item.segment).join(""));
  }
  assert.equal(splitText("e\u0301", 1), null);
});

test("entries beyond the page safety limit are rejected instead of silently truncated", () => {
  assert.equal(prepareEntry({ id: "huge", text: "x".repeat(MAX_ENTRY_CHARS + 1) }, 2000), null);
  assert.equal(prepareEntry({ id: "bad id!", text: "text" }, 2000), null);
  assert.equal(prepareEntry({ id: "empty", text: "   " }, 2000), null);
});

test("site preference patches clear account-language overrides and preserve unrelated fields", () => {
  const existing = { targetLanguage: "en", displayMode: "translation", disableSelection: true };
  const cleared = applySitePreferencePatch(existing, normalizeSitePreferencePatch({
    targetLanguage: "", displayMode: "bilingual", unknown: "ignored",
  }));
  assert.deepEqual(cleared, { displayMode: "bilingual", disableSelection: true });
  assert.equal(Object.hasOwn(cleared, "targetLanguage"), false);
  const disabled = applySitePreferencePatch(cleared, normalizeSitePreferencePatch({ disableSelection: false }));
  assert.deepEqual(disabled, { displayMode: "bilingual", disableSelection: false });
  const platformDisabled = applySitePreferencePatch(disabled, normalizeSitePreferencePatch({ disablePlatform: true }));
  assert.deepEqual(platformDisabled, { displayMode: "bilingual", disableSelection: false, disablePlatform: true });
  assert.deepEqual(normalizeSitePreferencePatch({ targetLanguage: null }).remove, ["targetLanguage"]);
});

test("task scopes change across instance, device and account", () => {
  const current = { origin: "https://a.example", deviceId: "d1" };
  const first = taskScope(current, { account: { id: "u1" } });
  assert.notEqual(first, taskScope(current, { account: { id: "u2" } }));
  assert.notEqual(first, taskScope({ ...current, deviceId: "d2" }, { account: { id: "u1" } }));
  assert.notEqual(first, taskScope({ ...current, origin: "https://b.example" }, { account: { id: "u1" } }));
});

test("batch failure classes separate unsent, returned failures and unknown outcomes", () => {
  const http = Object.assign(new Error("quota_exceeded"), { httpStatus: 429 });
  assert.equal(classifyBatchFailure(http), "unsent");
  const duplicate = Object.assign(new Error("duplicate_request"), { httpStatus: 409 });
  assert.equal(classifyBatchFailure(duplicate), "unknown");
  assert.equal(classifyBatchFailure(Object.assign(new Error("upstream_error"), { httpStatus: 503 })), "unknown");
  const terminal = Object.assign(new Error("upstream_empty"), { terminal: true });
  assert.equal(classifyBatchFailure(terminal), "failed");
  assert.equal(classifyBatchFailure(new Error("network_error")), "unknown");
  assert.equal(classifyBatchFailure(new Error("offline")), "unknown");
  assert.equal(MAX_ROUND_SEGMENTS, 40);
  assert.equal(MAX_ROUND_CHARS, 12_000);
});
