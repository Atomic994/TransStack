import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { extname, resolve, sep } from "node:path";
import { getMimeType } from "hono/utils/mime";

// Keep fixture listeners below the ephemeral port range used by CI browser connections.
export const localDemoOrigin = "http://localhost:15746";
export const providerOrigin = "http://localhost:15747";
export const pagesOrigin = "http://localhost:15748";
export const pagesPath = "/TransStack";
export const fixtureKey = "synthetic-local-key";

function serveStatic(port: number, directory: string, base = "", fallbackDirectory?: string) {
  const root = resolve(directory);
  const deployHeaders = JSON.parse(readFileSync("vercel.json", "utf8")).headers[0].headers as { key: string; value: string }[];
  createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    for (const { key, value } of deployHeaders) response.setHeader(key, value);
    const inside = !base || url.pathname.startsWith(`${base}/`);
    const assets = inside || !fallbackDirectory ? root : resolve(fallbackDirectory);
    const relative = inside ? url.pathname.slice(base.length) : url.pathname;
    if ((!inside && !fallbackDirectory) || /^\/api(?:\/|$)/.test(relative)) {
      response.writeHead(404, { "Content-Type": "text/html" }).end(readFileSync(resolve(assets, "404.html")));
      return;
    }
    const name = relative === "/" ? "index.html" : relative.slice(1);
    const file = resolve(assets, !base && !extname(name) ? `${name}.html` : name);
    if (file.startsWith(assets + sep)) {
      try {
        response.setHeader("Content-Type", getMimeType(file) ?? "application/octet-stream");
        response.end(readFileSync(file));
        return;
      } catch { /* Same status as a missing file on the static platform. */ }
    }
    response.writeHead(404, { "Content-Type": "text/html" }).end(readFileSync(resolve(assets, "404.html")));
  }).listen(port, "127.0.0.1");
}

if (import.meta.main) {
  const allowed = new Set([localDemoOrigin, pagesOrigin, process.env.TRANSLATOR_V6_LOCAL_ORIGIN ?? ""]);
  createServer((request, response) => {
    if (request.url === "/health") { response.writeHead(200).end(); return; }
    if (!request.headers.origin || !allowed.has(request.headers.origin)) { response.writeHead(403).end(); return; }
    response.setHeader("Access-Control-Allow-Origin", request.headers.origin);
    response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
    response.setHeader("Vary", "Origin");
    if (request.method === "OPTIONS") { response.writeHead(204).end(); return; }
    if (request.url === "/redirect/v1/chat/completions") {
      response.writeHead(307, { Location: localDemoOrigin + "/blocked" }).end();
      return;
    }
    if (request.url !== "/v1/chat/completions") { response.writeHead(404).end(); return; }
    if (request.headers.authorization !== `Bearer ${fixtureKey}`) { response.writeHead(401).end(); return; }
    let body = "";
    request.on("data", chunk => { body += chunk; });
    request.on("end", () => {
      const input = JSON.parse(body);
      const lastContent = input.messages.at(-1)?.content;
      if (input.model === "fixture-vision" && input.stream === false) {
        const hasImage = Array.isArray(lastContent) &&
          lastContent.some((part: { type?: string; image_url?: { url?: string } }) =>
            part.type === "image_url" && part.image_url?.url?.startsWith("data:image/jpeg;base64,"));
        if (!hasImage) {
          response.writeHead(422).end();
          return;
        }
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
          paragraphs: [{ text: "LOCAL VISION OCR 230 V", uncertain: false }],
        }) }, finish_reason: "stop" }] }));
        return;
      }
      if (!["fixture", "fixture-vision"].includes(input.model) || !input.stream || !lastContent) {
        response.writeHead(422).end(); return;
      }
      response.writeHead(200, { "Content-Type": "text/event-stream" });
      response.write('data: {"choices":[{"delta":{"content":"Lokale "}}]}\n\n');
      setTimeout(() => response.end('data: {"choices":[{"delta":{"content":"Übersetzung"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'), 90);
    });
  }).listen(Number(new URL(providerOrigin).port), "127.0.0.1");
  if (!process.env.TRANSLATOR_V6_LOCAL_ORIGIN || process.env.TRANSLATOR_V6_LOCAL_ORIGIN !== localDemoOrigin) serveStatic(Number(new URL(localDemoOrigin).port), "dist-local");
  serveStatic(Number(new URL(pagesOrigin).port), "dist-local-pages", pagesPath, "dist-local-pages-root");
}
