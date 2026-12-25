import assert from "node:assert/strict";
import { test } from "node:test";
import type { Protocol } from "../shared/contracts.ts";
import type { Runtime } from "../server/src/common.ts";
import { generate, type ProviderEvent, type Resolved } from "../server/src/providers.ts";
import { encryptSecret } from "../server/src/security.ts";
import { key, masterKey } from "./fixtures.ts";

const image = { mimeType: "image/png" as const, base64: "aW1hZ2U=" };

async function inspect(protocol: Protocol, base: string, response: object, streaming = false) {
  const providerId = crypto.randomUUID();
  const row: Resolved = {
    id: crypto.randomUUID(), provider_id: providerId, upstream_model: "vision-model", display_name: "Vision",
    max_input: 10000, max_output: 1000, protocol, base_url: base, timeout_ms: 5000,
    secret: await encryptSecret(masterKey, providerId, key),
    capabilities: JSON.stringify({ streaming, systemInstruction: true, supportsUsage: true, vision: true, reasoningControl: false }),
  };
  let calls = 0;
  let requestUrl = "";
  let requestHeaders = new Headers();
  let requestBody: {
    store?: boolean;
    instructions?: string;
    input?: { content?: unknown[] }[];
    system?: string;
    messages?: { content?: unknown[] }[];
    contents?: { parts?: unknown[] }[];
    systemInstruction?: unknown;
  } = {};
  const runtime = {
    masterKey,
    validateUpstream: (url: URL) => assert.match(url.protocol, /^https:/),
    upstream: async (input: RequestInfo | URL, init?: RequestInit) => {
      calls++;
      requestUrl = String(input);
      requestHeaders = new Headers(init?.headers);
      requestBody = JSON.parse(String(init?.body));
      return new Response(JSON.stringify(response), { headers: { "Content-Type": "application/json" } });
    },
  } as unknown as Runtime;
  const events: ProviderEvent[] = [];
  for await (const event of generate(runtime, row, "Transcribe only", "Read the page", new AbortController().signal, image)) {
    events.push(event);
  }
  assert.equal(calls, 1);
  return { requestUrl, requestHeaders, requestBody, events };
}

test("a gateway returning JSON to a stream request does not cause another POST", async () => {
  const result = await inspect("openai_completions", "https://api.openai.com", {
    choices: [{ message: { content: "E27" }, finish_reason: "stop" }],
  }, true);
  assert.equal(Reflect.get(result.requestBody, "stream"), true);
  assert.deepEqual(result.events[0], { type: "delta", text: "E27" });
});

test("vision OCR request and response adapters cover Responses, Anthropic and Gemini protocols", async () => {
  const responses = await inspect("openai_responses", "https://api.openai.com", {
    status: "completed",
    output: [{ type: "message", content: [{ type: "output_text", text: "Texte transcrit" }] }],
    usage: { input_tokens: 11, output_tokens: 4 },
  });
  assert.equal(responses.requestUrl, "https://api.openai.com/v1/responses");
  assert.equal(responses.requestBody.store, false);
  assert.equal(responses.requestBody.instructions, "Transcribe only");
  assert.deepEqual(responses.requestBody.input[0].content, [
    { type: "input_text", text: "Read the page" },
    { type: "input_image", image_url: "data:image/png;base64,aW1hZ2U=" },
  ]);
  assert.equal(responses.requestHeaders.get("authorization"), `Bearer ${key}`);
  assert.deepEqual(responses.events.filter(event => event.type !== "usage"), [
    { type: "delta", text: "Texte transcrit" }, { type: "finish", reason: "stop" },
  ]);

  const anthropic = await inspect("anthropic_messages", "https://api.anthropic.com", {
    type: "message", content: [{ type: "text", text: "Größe 3000 K" }], stop_reason: "end_turn",
    usage: { input_tokens: 9, output_tokens: 5 },
  });
  assert.equal(anthropic.requestUrl, "https://api.anthropic.com/v1/messages");
  assert.equal(anthropic.requestBody.system, "Transcribe only");
  assert.deepEqual(anthropic.requestBody.messages[0].content[0], {
    type: "image", source: { type: "base64", media_type: image.mimeType, data: image.base64 },
  });
  assert.deepEqual(anthropic.requestBody.messages[0].content[1], { type: "text", text: "Read the page" });
  assert.equal(anthropic.requestHeaders.get("x-api-key"), key);
  assert.equal(anthropic.requestHeaders.get("anthropic-version"), "2023-06-01");
  assert.deepEqual(anthropic.events.filter(event => event.type !== "usage"), [
    { type: "delta", text: "Größe 3000 K" }, { type: "finish", reason: "stop" },
  ]);

  const gemini = await inspect("google_gemini_content", "https://generativelanguage.googleapis.com", {
    candidates: [{ content: { parts: [{ text: "Seite zwei" }] }, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3 },
  });
  assert.equal(gemini.requestUrl,
    "https://generativelanguage.googleapis.com/v1beta/models/vision-model:generateContent");
  assert.deepEqual(gemini.requestBody.contents[0].parts, [
    { inlineData: { mimeType: image.mimeType, data: image.base64 } }, { text: "Read the page" },
  ]);
  assert.deepEqual(gemini.requestBody.systemInstruction, { parts: [{ text: "Transcribe only" }] });
  assert.equal(gemini.requestHeaders.get("x-goog-api-key"), key);
  assert.deepEqual(gemini.events.filter(event => event.type !== "usage"), [
    { type: "delta", text: "Seite zwei" }, { type: "finish", reason: "stop" },
  ]);
});
