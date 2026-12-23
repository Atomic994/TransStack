import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import worker from "../server/src/entry/worker.ts";

test("Worker marks SPA HTML responses no-cache while preserving immutable assets", async () => {
  const env = {
    ASSETS: {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname;
        return path.startsWith("/assets/")
          ? new Response("console.log('asset');", {
            headers: { "Content-Type": "text/javascript", "Cache-Control": "public, max-age=31536000, immutable" },
          })
          : new Response("<!doctype html><title>SPA</title>", {
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
      },
    },
  } as Parameters<typeof worker.fetch>[1];
  const context = { waitUntil() {} };

  const route = await worker.fetch(new Request("https://translator.example/settings"), env, context);
  assert.equal(route.headers.get("Cache-Control"), "no-cache");
  assert.match(await route.text(), /SPA/);

  const index = await worker.fetch(new Request("https://translator.example/"), env, context);
  assert.equal(index.headers.get("Cache-Control"), "no-cache");

  const asset = await worker.fetch(new Request("https://translator.example/assets/index.js"), env, context);
  assert.equal(asset.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
});

test("static deployment headers keep the HTML entry fresh and hashed assets immutable", () => {
  const headers = readFileSync("public/_headers", "utf8");
  assert.match(headers, /^\/\r?\n {2}Cache-Control: no-cache$/m);
  assert.match(headers, /^\/index\.html\r?\n {2}Cache-Control: no-cache$/m);
  assert.match(headers, /^\/assets\/\*\r?\n {2}Cache-Control: public, max-age=31536000, immutable$/m);
  assert.match(headers, /^\/sw\.js\r?\n {2}Cache-Control: no-cache$/m);
  assert.match(headers, /^\/manifest\.webmanifest\r?\n {2}Cache-Control: no-cache$/m);
  assert.match(headers, /^\/theme-init\.js\r?\n {2}Cache-Control: no-cache$/m);
});
