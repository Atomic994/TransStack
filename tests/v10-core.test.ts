import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_MODIFIER_CLICK, MAX_RULES, PLATFORM_IDS, RULE_SCHEMA, detectLanguage, hostMatches, isSensitiveUrl,
  contentFingerprint, itemSignature, matchRules, matchesModifierClick, normalizeCueText, normalizeGeneral,
  normalizeItemId, normalizePathPrefix, normalizeRule, normalizeRules, parseRuleImport, pathMatches,
  platformForUrl, preserveTechnicalTokens, selectorProblem, resolvePlatformPreferences, serializeRules,
  technicalTokens, updateCueTimeline,
} from "../extension/v10.js";

const languages = ["zh-CN", "zh-TW", "yue", "en", "ja", "ko", "fr", "de"];
const baseRule = {
  id: "docs-rule",
  name: "Documentation",
  host: "https://www.example.com/docs/intro",
  pathPrefix: "/docs",
  selector: "main article .docs-body",
  sourceLanguage: "auto",
  targetLanguage: "zh-CN",
  displayMode: "bilingual",
  scope: "region",
  enabled: true,
};

test("V10 platform adapters match the five requested sites and reject private views", () => {
  assert.equal(platformForUrl("https://x.com/example/status/1")?.id, "x");
  assert.equal(platformForUrl("https://x.com/messages/123"), null);
  assert.equal(platformForUrl("https://twitter.com/i/chat/456"), null);
  assert.equal(platformForUrl("https://www.youtube.com/watch?v=fixture")?.id, "youtube");
  assert.equal(platformForUrl("https://www.youtube.com/feed/history"), null);
  assert.equal(platformForUrl("https://github.com/Atomic994/TransStack/issues/1")?.id, "github");
  assert.equal(platformForUrl("https://github.com/settings/tokens"), null);
  assert.equal(platformForUrl("https://www.reddit.com/r/example/comments/1/post/")?.id, "reddit");
  assert.match(platformForUrl("https://www.reddit.com/r/example/comments/1/post/")?.textSelector ?? "",
    /h1\[slot="title"\]/);
  assert.equal(platformForUrl("https://www.reddit.com/message/messages/abc"), null);
  assert.equal(platformForUrl("https://discord.com/channels/123/456")?.id, "discord");
  assert.equal(platformForUrl("https://discord.com/channels/@me/456"), null);
  assert.equal(platformForUrl("https://discord.com/channels/@me/456", { allowFixture: false }), null);
  assert.equal(platformForUrl("http://localhost:8687/__fixtures/v10-github.html")?.id, undefined);
  assert.equal(platformForUrl("http://localhost:8687/__fixtures/v10-github.html", { allowFixture: true })?.id, "github");
});

test("V10 modifier click uses exact modifiers and leaves browser shortcuts untouched", () => {
  const click = { button: 0, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, defaultPrevented: false };
  assert.equal(matchesModifierClick(click, "ctrlOrMeta"), true);
  assert.equal(matchesModifierClick({ ...click, metaKey: true }, "ctrlOrMeta"), false);
  assert.equal(matchesModifierClick({ ...click, shiftKey: true }, "ctrlOrMeta"), false);
  assert.equal(matchesModifierClick({ ...click, ctrlKey: false, metaKey: true }, "ctrlOrMeta"), true);
  assert.equal(matchesModifierClick({ ...click, ctrlKey: false, altKey: true }, "alt"), true);
  assert.equal(matchesModifierClick({ ...click, ctrlKey: false, altKey: true, shiftKey: true }, "altShift"), true);
  assert.equal(matchesModifierClick(click, "off"), false);
  assert.equal(matchesModifierClick({ ...click, button: 1 }, "ctrlOrMeta"), false);
  assert.equal(matchesModifierClick({ ...click, defaultPrevented: true }, "ctrlOrMeta"), false);
  assert.equal(normalizeGeneral({ modifierClick: "invalid" }).modifierClick, DEFAULT_MODIFIER_CLICK);
  assert.equal(normalizeGeneral({ modifierClick: "altShift" }).modifierClick, "altShift");
});

test("V10 custom rules normalize, match domain/path and reject broad or sensitive selectors", () => {
  const rule = normalizeRule(baseRule, { languages, now: 100 });
  assert.equal(rule.host, "example.com");
  assert.equal(rule.pathPrefix, "/docs");
  assert.equal(normalizePathPrefix("docs/guide/?q=1#x"), "/docs/guide");
  assert.equal(hostMatches(rule.host, "docs.example.com"), true);
  assert.equal(hostMatches(rule.host, "badexample.com"), false);
  assert.equal(pathMatches("/docs", "/docs/intro"), true);
  assert.equal(pathMatches("/docs", "/documentation"), false);
  assert.equal(matchRules([rule], "https://docs.example.com/docs/intro")[0].id, "docs-rule");
  assert.equal(matchRules([rule], "https://example.com/checkout/docs").length, 0);
  assert.equal(selectorProblem("div"), "selector_too_broad");
  assert.equal(selectorProblem("input[type=password]"), "sensitive_selector");
  assert.equal(selectorProblem("main form .field"), "sensitive_selector");
  assert.equal(selectorProblem("main { color:red }"), "invalid_selector");
  assert.equal(selectorProblem("main article .docs-body"), "");
  assert.deepEqual(normalizeRules([rule], { languages, now: 200 })[0].createdAt, 100);
  assert.throws(() => normalizeRule({ ...baseRule, targetLanguage: "auto" }, { languages }), /invalid_language/);
  assert.throws(() => normalizeRule({ ...baseRule, selector: "body" }, { languages }), /selector_too_broad/);
  assert.throws(() => normalizeRule({ ...baseRule, host: "not a host" }, { languages }), /invalid_host/);
});

test("V10 rule JSON export/import validates atomically and enforces the rule limit", () => {
  const rules = normalizeRules([baseRule], { languages, now: 100 });
  const exported = serializeRules(rules, 123456);
  assert.equal(JSON.parse(exported).schema, RULE_SCHEMA);
  assert.equal(parseRuleImport(exported, { languages, now: 200 })[0].id, "docs-rule");
  assert.throws(() => parseRuleImport('{"schema":"wrong","rules":[]}', { languages }), /unsupported_import/);
  const duplicate = { schema: RULE_SCHEMA, version: 1, rules: [baseRule, baseRule] };
  assert.throws(() => parseRuleImport(JSON.stringify(duplicate), { languages }), /duplicate_rule/);
  const tooMany = Array.from({ length: MAX_RULES + 1 }, (_, index) => ({ ...baseRule, id: `r${index}` }));
  assert.throws(() => parseRuleImport(JSON.stringify({ schema: RULE_SCHEMA, version: 1, rules: tooMany }), { languages }),
    /too_many_rules/);
  assert.throws(() => parseRuleImport("not json", { languages }), /invalid_import/);
});

test("V10 language detection covers Chinese, English, Japanese, Korean, French and German", () => {
  assert.equal(detectLanguage("这是一段中文说明，介绍台灯的安装方法和注意事项。"), "zh-CN");
  assert.equal(detectLanguage("This is an English paragraph explaining how to install the lamp safely."), "en");
  assert.equal(detectLanguage("これはランプの取り付け方法を説明する日本語の文章です。"), "ja");
  assert.equal(detectLanguage("이것은 램프 설치 방법을 설명하는 한국어 문장입니다."), "ko");
  assert.equal(detectLanguage("Ceci est un paragraphe français qui explique l'installation de la lampe."), "fr");
  assert.equal(detectLanguage("Dieser deutsche Absatz erklärt die sichere Installation der Lampe."), "de");
  assert.equal(detectLanguage("E27 · 220–240 V · LS325"), null);
  assert.deepEqual(technicalTokens("E27 fixture supports 220–240 V and LS325 driver."),
    ["E27", "220–240 V", "LS325"]);
  const translated = preserveTechnicalTokens("E27 fixture supports 220–240 V and LS325 driver.", "灯具说明");
  assert.ok(translated.includes("E27") && translated.includes("220–240 V") && translated.includes("LS325"));
});

test("V10 YouTube cue timeline reuses cues across seek and ignores empty or hidden text", () => {
  assert.equal(normalizeCueText("  hello\n  world  "), "hello world");
  let state = { sequence: 0, activeId: "", entries: {} };
  let step = updateCueTimeline(state, { text: "こんにちは", currentTime: 1 });
  assert.equal(step.changed, true);
  assert.equal(step.active.id, "c1");
  assert.equal(step.active.contentHash, contentFingerprint("こんにちは"));
  state = step.timeline;
  step = updateCueTimeline(state, { text: "こんにちは", currentTime: 0.5 });
  assert.equal(step.changed, false);
  state = { ...step.timeline, entries: { ...step.timeline.entries, c1: { ...step.timeline.entries.c1, state: "done", output: "你好" } } };
  step = updateCueTimeline(state, { text: "次の字幕", currentTime: 2 });
  assert.equal(step.active.id, "c2");
  assert.equal(step.timeline.entries.c1.endTime, 2);
  state = step.timeline;
  step = updateCueTimeline(state, { text: "", currentTime: 3 });
  assert.equal(step.active, null);
  assert.equal(step.timeline.entries.c2.endTime, 2);
  step = updateCueTimeline(step.timeline, { text: "こんにちは", currentTime: 8 });
  assert.equal(step.active.id, "c1");
  assert.equal(step.reused, true);
  assert.equal(step.changed, false);
});

test("V10 content fingerprints and item signatures stay stable and invalidate on edits", () => {
  const hash = contentFingerprint("The E27 fixture supports 220–240 V.");
  assert.equal(hash, contentFingerprint("The E27 fixture supports 220–240 V."));
  assert.match(hash, /^[a-f0-9]{16}$/);
  assert.notEqual(hash, contentFingerprint("The E27 fixture supports 220–240 V and LS325."));
  assert.equal(normalizeItemId(" status:123/abc "), "status:123abc");
  const signature = itemSignature({
    platform: "x", itemId: "status:123", sourceLanguage: "auto", targetLanguage: "zh-CN",
    contentHash: hash, terminologyVersion: "glossary-v1",
  });
  assert.equal(signature, itemSignature({
    platform: "x", itemId: "status:123", sourceLanguage: "auto", targetLanguage: "zh-CN",
    contentHash: hash, terminologyVersion: "glossary-v1",
  }));
  assert.notEqual(signature, itemSignature({
    platform: "x", itemId: "status:123", sourceLanguage: "auto", targetLanguage: "zh-CN",
    contentHash: hash, terminologyVersion: "glossary-v2",
  }));
});

test("V10 sensitive URL detection excludes payment, password and login pages", () => {
  assert.equal(isSensitiveUrl("https://shop.example/checkout/cart"), true);
  assert.equal(isSensitiveUrl("https://example.com/account/password/reset"), true);
  assert.equal(isSensitiveUrl("https://example.com/login"), true);
  assert.equal(isSensitiveUrl("https://docs.example.com/payments/guide"), true);
  assert.equal(isSensitiveUrl("https://github.com/Atomic994/TransStack/issues/1"), false);
  assert.equal(isSensitiveUrl("not a url"), true);
});

test("V10 general settings normalize platform defaults and dynamic rule opt-in", () => {
  const general = normalizeGeneral({
    modifierClick: "alt",
    platforms: {
      x: {
        enabled: false, maxItems: 999, maxCharacters: 100, includeReplies: false,
        displayMode: "translation", skipCode: false, skipQuotes: false,
      },
      github: { sourceLanguage: "ja", targetLanguage: "de" },
    },
  });
  assert.deepEqual(PLATFORM_IDS, ["x", "youtube", "github", "reddit", "discord"]);
  assert.equal(general.modifierClick, "alt");
  assert.equal(general.platforms.x.enabled, false);
  assert.equal(general.platforms.x.maxItems, 60);
  assert.equal(general.platforms.x.maxCharacters, 500);
  assert.equal(general.platforms.x.includeReplies, false);
  assert.equal(general.platforms.x.skipCode, false);
  assert.equal(general.platforms.x.skipQuotes, false);
  assert.equal(general.platforms.github.skipCode, true);
  assert.equal(general.platforms.github.skipQuotes, true);
  assert.equal(general.platforms.github.sourceLanguage, "ja");
  assert.equal(general.platforms.github.targetLanguage, "de");
  assert.equal(general.platforms.youtube.enabled, true);
  assert.equal(general.platforms.youtube.maxItems, 60);
  const rule = normalizeRule({ ...baseRule, includeDynamic: false }, { languages, now: 100 });
  assert.equal(rule.includeDynamic, false);
});

test("V10 site preferences override platform defaults without erasing fallbacks", () => {
  const defaults = {
    sourceLanguage: "en", targetLanguage: "de", displayMode: "translation",
  };
  assert.deepEqual(resolvePlatformPreferences(defaults, {
    sourceLanguage: "ja", targetLanguage: "zh-CN", displayMode: "bilingual",
  }, { language: "fr" }, { target: "es" }), {
    sourceLanguage: "ja", targetLanguage: "zh-CN", displayMode: "bilingual",
  });
  assert.deepEqual(resolvePlatformPreferences(defaults, {}, { language: "fr" }, { target: "es" }), {
    sourceLanguage: "en", targetLanguage: "de", displayMode: "translation",
  });
  assert.deepEqual(resolvePlatformPreferences({}, {}, { language: "fr" }, { target: "es" }), {
    sourceLanguage: "auto", targetLanguage: "fr", displayMode: "bilingual",
  });
  assert.deepEqual(resolvePlatformPreferences({}, { displayMode: "original" }, {}, { target: "es" }), {
    sourceLanguage: "auto", targetLanguage: "es", displayMode: "original",
  });
});
