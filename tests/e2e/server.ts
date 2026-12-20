import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { readFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { extname } from "node:path";
import { serve } from "@hono/node-server";
import ipaddr from "ipaddr.js";
import { api } from "../../server/src/app.ts";
import { bootstrap, bootstrapSQL } from "../../server/src/auth.ts";
import { sqlite } from "../../server/src/db/sqlite.ts";
import { nodeEgress } from "../../server/src/entry/node-egress.ts";
import { digest, encryptSecret, hashPassword } from "../../server/src/security.ts";
import { capabilities } from "../../server/src/providers.ts";
import { fixtureResponse, key, masterKey, mockOrigin, password } from "../fixtures.ts";
import {
  browserAdminSession,
  fixturePhoto,
  fixtureWebp,
  unsplashCdnOrigin,
  unsplashCollection,
  unsplashKey,
  unsplashOrigin,
} from "../unsplash-fixture.ts";

const preview = process.argv.includes("--preview");
const securePreview = preview && (process.argv.includes("--https") || process.env.TRANSLATOR_PREVIEW_HTTPS === "1");
const previewEgress = preview ? nodeEgress() : null;
const port = preview ? Number(process.env.TRANSLATOR_PREVIEW_PORT ?? 8687) : Number(process.env.TRANSLATOR_E2E_PORT ?? 5270);
const lanHost = preview ? process.env.TRANSLATOR_PREVIEW_LAN_IP?.trim() : undefined;
if (lanHost && (!isIPv4(lanHost) || ipaddr.parse(lanHost).range() !== "private")) {
  throw new Error("TRANSLATOR_PREVIEW_LAN_IP must be a private IPv4 address");
}
const { db } = sqlite(":memory:");
const provider = crypto.randomUUID();
const model = crypto.randomUUID();
if (preview) {
  // Seed the short password only in the local preview's disposable database.
  await db.run(bootstrapSQL, crypto.randomUUID(), "admin", await hashPassword("password"), Date.now());
  // The browser acceptance cases reuse this disposable account across profiles.
  await db.run("INSERT INTO site_settings (key,value) VALUES ('site',?)",
    JSON.stringify({ requestLimit: 3000, charLimit: 5_000_000, concurrentLimit: 8 }));
} else {
  await bootstrap(db, "e2e-admin", password);
  const fixtureTime = Date.now();
  const setupHash = await hashPassword(password);
  for (const browser of ["chromium", "firefox", "webkit"]) await db.run(
    "INSERT INTO users(id,username,password_hash,role,created_at,admin_setup) VALUES (?,?,?,'admin',?,2)",
    crypto.randomUUID(), `setup-${browser}`, setupHash, fixtureTime);
  await db.run("INSERT INTO sessions SELECT ?,id,?,?,? FROM users WHERE username='e2e-admin'",
    await digest(browserAdminSession), fixtureTime, fixtureTime, fixtureTime + 86400_000);
}
await db.batch([
  ["INSERT INTO providers(id,name,protocol,base_url,secret,enabled,timeout_ms) VALUES (?,?,?,?,?,1,5000)",
    provider, "Fixture gateway", "openai_completions", mockOrigin, await encryptSecret(masterKey, provider, key)],
  ["INSERT INTO models VALUES (?,?,?,?,1,1,0,10000,4096,?)", model, provider, "fixture", "Fixture Translator", JSON.stringify(capabilities)],
  ["INSERT INTO models VALUES (?,?,?,?,1,1,1,10000,4096,?)", crypto.randomUUID(), provider, "fixture-alt", "Fixture Translator B", JSON.stringify(capabilities)],
]);
const csp = readFileSync("dist/_headers", "utf8").match(/^\s*Content-Security-Policy: (.+)$/m)?.[1];
const types: Record<string, string> = {
  ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".txt": "text/plain", ".webp": "image/webp",
  ".svg": "image/svg+xml", ".png": "image/png", ".wav": "audio/wav",
};
const standaloneAssets = new Set(["/theme-init.js", "/favicon.svg", "/favicon-32.png", "/apple-touch-icon.png",
  "/extension-demo.html", "/extension-demo.css", "/voice-test.wav"]);
const batchRequests: { ids: string[]; lengths: number[]; excluded: boolean; slow: boolean; aborted: boolean }[] = [];
const extensionRequests: { path: string; body: unknown }[] = [];
const triedFailures = new Set<string>();

function textFixture(text: string) {
  return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
    { headers: { "Content-Type": "text/event-stream" } });
}

async function handleRequest(request: Request, origin: string) {
  const path = new URL(request.url).pathname;
  if (/^\/__fixtures\/(?:help|v8|flow|region|stress|v10-[\w-]+)\.(?:html|js)$/.test(path)) {
    return new Response(readFileSync(`tests/extension/${path.split("/").pop()}`), {
      headers: { "Content-Type": types[extname(path)], "X-Content-Type-Options": "nosniff" },
    });
  }
  if (path === "/__fixtures/v10-youtube.webm") {
    const body = readFileSync("tests/fixtures/speech/english.webm");
    return new Response(body, {
      headers: {
        "Content-Type": "video/webm", "Content-Length": String(body.length),
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
      },
    });
  }
  if (path === "/__fixtures/v10-ocr.png") {
    const ocrFixturePng = readFileSync("tests/fixtures/v10-ocr.png");
    return new Response(ocrFixturePng, {
      headers: { "Content-Type": "image/png", "Content-Length": String(ocrFixturePng.length), "Cache-Control": "no-store" },
    });
  }
  if (path === "/__fixtures/batch-requests" && preview) return Response.json(batchRequests);
  if (path === "/__fixtures/extension-requests" && preview) {
    if (request.method === "DELETE") {
      extensionRequests.length = 0;
      return new Response(null, { status: 204 });
    }
    return Response.json(extensionRequests);
  }
  if (preview && request.method === "POST" && path === "/api/extension/v1/ocr") {
    return Response.json({
      status: "done", strategy: "api_only", usedAi: true, fallback: true, warning: "ocr_ai_only",
      results: [{ pageNumber: 1, paragraphs: [{ text: "OCR fixture text from the product diagram.", uncertain: false }] }],
      errors: [],
    });
  }
  let previewTrace: { path: string; body: unknown; status?: number } | undefined;
  if (preview && request.method === "POST" &&
      ["/api/extension/v1/translate", "/api/extension/v1/batch", "/api/extension/v1/vocabulary"].includes(path)) {
    previewTrace = { path, body: await request.clone().json() };
    extensionRequests.push(previewTrace as { path: string; body: unknown });
    if (extensionRequests.length > 300) extensionRequests.shift();
  }
  if (path.startsWith("/api/")) {
    const response = await api.fetch(request, { db, origin, masterKey,
      clientIp: incoming => incoming.headers.get("user-agent") ?? "browser-fixture",
      validateUpstream(url) {
        if (url.origin === mockOrigin || url.origin === unsplashOrigin || url.origin === unsplashCdnOrigin) return;
        if (previewEgress) return previewEgress.validateUpstream(url);
        throw new Error("unapproved fixture");
      },
      upstream: async (input, options) => {
      const url = new URL(String(input));
      if (url.origin === unsplashOrigin) {
        const headers = new Headers(options?.headers);
        if (headers.get("Authorization") !== `Client-ID ${unsplashKey}` || headers.get("Accept-Version") !== "v1") return new Response(null, { status: 401 });
        if (url.pathname === `/collections/${unsplashCollection}/photos`) {
          return Response.json([fixturePhoto(), fixturePhoto("fixture-cover-two")]);
        }
        const photo = /^\/photos\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
        if (photo) return Response.json(fixturePhoto(photo[1]));
        if (/^\/photos\/[A-Za-z0-9_-]+\/download$/.test(url.pathname)) return Response.json({ ok: true });
        return new Response(null, { status: 404 });
      }
      if (url.origin === unsplashCdnOrigin) {
        const bytes = url.pathname.includes("fixture-cover-two") ? fixtureWebp(1600, 2000) : fixtureWebp();
        return new Response(bytes, { headers: { "Content-Type": "image/webp", "Content-Length": String(bytes.length) } });
      }
      if (previewEgress && url.origin !== mockOrigin) {
        return await previewEgress.upstream(input, options) as unknown as Response;
      }
      const body = JSON.parse(String(options?.body ?? "{}"));
      const serialized = JSON.stringify(body);
      if (serialized.includes("Output only a JSON array of objects with the exact same id")) {
        const input = JSON.parse(body.messages.at(-1).content) as { id: string; text: string }[];
        const source = input.map(entry => entry.text).join("\n");
        const trace = {
          ids: input.map(entry => entry.id), lengths: input.map(entry => [...entry.text].length),
          excluded: /NOT FOR TRANSLATION/.test(source), slow: /Deliberate slow fixture/.test(source), aborted: false,
        };
        batchRequests.push(trace);
        if (batchRequests.length > 300) batchRequests.shift();
        if (trace.slow) {
          await new Promise<void>((resolve, reject) => {
            const signal = options?.signal;
            const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, 2000);
            function abort() {
              trace.aborted = true;
              clearTimeout(timer);
              reject(signal?.reason);
            }
            if (signal?.aborted) abort();
            else signal?.addEventListener("abort", abort, { once: true });
          });
        }
        const failed = (entry: { id: string; text: string }) => {
          const key = /^Fail once fixture ([a-f0-9-]{36})\.$/.exec(entry.text)?.[1];
          if (!key || triedFailures.has(key)) return false;
          triedFailures.add(key);
          return true;
        };
        return textFixture(JSON.stringify(input.filter(entry => !failed(entry))
          .map(entry => ({ id: entry.id, text: `测试译文 ${entry.id}` })).reverse()));
      }
      if (serialized.includes("Markdown rendering fixture")) {
        const text = "# Preview\n\n<img src=\"https://unapproved.example/image.png\" />\n\n![Blocked](https://unapproved.example/image.png)\n\n[Unsafe](javascript:void(0))\n\n```js\nconst answer = 42;\n```";
        return textFixture(text);
      }
      if (serialized.includes("LaTeX rendering fixture")) return textFixture("Energy:\n\n$$\nE=mc^2\n$$");
      if (serialized.includes("Write a short, natural story")) {
        return textFixture("## Sample practice story\n\nA translator kept a notebook of new words. Every morning, they practiced a sentence before work.");
      }
      if (body.model === "fixture-alt") return textFixture("您好，世界！");
      const delay = serialized.includes("Extension hold fixture") ? 3500 : serialized.includes("Slow fixture") ? 400 : 100;
      return fixtureResponse(new URL(String(input)).pathname, options?.signal ?? undefined, delay);
      },
    });
    if (previewTrace) {
      previewTrace.status = response.status;
    }
    return response;
  }
  const asset = path.startsWith("/assets/") || standaloneAssets.has(path)
    || /^\/(?:login-cover\/[\w-]+\.svg|favicon-[a-z]+\.(?:png|svg))$/.test(path);
  if (asset && !path.slice(1).split("/").every(part => /^[\w.-]+$/.test(part) && part !== "." && part !== "..")) {
    return new Response(null, { status: 404 });
  }
  const file = asset ? "dist" + path : "dist/index.html";
  const headers = new Headers({ "Content-Type": types[extname(file)] ?? "application/octet-stream", "X-Content-Type-Options": "nosniff" });
  if (csp) headers.set("Content-Security-Policy", csp);
  try { return new Response(readFileSync(file), { headers }); }
  catch { return new Response(null, { status: 404 }); }
}

function listen(hostname: string, originHost: string) {
  const origin = `${securePreview ? "https" : "http"}://${originHost}:${port}`;
  const transport = securePreview ? {
    createServer: createHttpsServer,
    serverOptions: {
      cert: readFileSync("tests/fixtures/https/cert.pem"),
      key: readFileSync("tests/fixtures/https/key.pem"),
    },
  } : { createServer };
  serve({ hostname, port, ...transport, fetch: request => handleRequest(request, origin) } as Parameters<typeof serve>[0], () => {
    if (preview) console.log(`Local translator preview: ${origin}`);
  });
}

listen("127.0.0.1", "localhost");
if (lanHost) listen(lanHost, lanHost);
