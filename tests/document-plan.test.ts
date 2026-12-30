import assert from "node:assert/strict";
import test from "node:test";
import { createDocumentPlanner } from "../src/features/advanced/documentPlan.ts";

test("document plans reuse splits and count only untranslated Unicode characters and requests", () => {
  const plan = createDocumentPlanner(4, 2);
  const text = "😀abc\n\n end ";
  const first = plan(text);
  plan("other");
  assert.equal(plan(text), first);
  assert.deepEqual(first.remainingChars, [7, 3, 3, 0, 0]);
  assert.deepEqual(first.remainingRequests, [2, 1, 1, 0, 0]);
  assert.equal(plan("😀abcd").count, 2);
  assert.equal(createDocumentPlanner(5)("😀abcd").count, 1);
  assert.ok(plan("x".repeat(60001)).error);
  assert.equal(plan("").count, 0);
});

test("all resume positions match direct counts for a 60,000-code-point document", () => {
  const plan = createDocumentPlanner(2500);
  const text = "abc😀 ".repeat(12000);
  const result = plan(text);
  assert.equal(plan(text), result);
  assert.ok(result.parts);
  for (let i = 0; i <= result.parts.length; i++) {
    const pending = result.parts.slice(i).filter(part => part.translate);
    assert.equal(result.remainingRequests[i], pending.length);
    assert.equal(result.remainingChars[i], pending.reduce((sum, part) => sum + [...part.text].length, 0));
  }
});
