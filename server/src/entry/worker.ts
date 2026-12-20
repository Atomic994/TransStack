import { api } from "../app.ts";
import { cleanup, type UpstreamSocket } from "../common.ts";
import { d1, type D1Binding } from "../db/index.ts";
import { workerEgress } from "../providers.ts";
import { loadEnabledTrustedOrigins } from "../trusted-origins.ts";
import { SocketMessageQueue, UpstreamSocketError } from "../upstream-socket.ts";

interface Env {
  DB: D1Binding;
  ASSETS: { fetch(request: Request): Promise<Response> };
  PUBLIC_ORIGIN?: string;
  PROVIDER_MASTER_KEY?: string;
  UPSTREAM_ORIGINS?: string;
  ADMIN_USERNAME?: string;
  ADMIN_PASSWORD?: string;
}

async function openSpeechSocket(url: URL, headers: Record<string, string>, signal: AbortSignal): Promise<UpstreamSocket> {
  const endpoint = new URL(url);
  endpoint.protocol = endpoint.protocol === "wss:" ? "https:" : endpoint.protocol === "ws:" ? "http:" : endpoint.protocol;
  const response = await fetch(endpoint, { headers: { ...headers, Upgrade: "websocket" }, signal });
  const webSocket = (response as Response & { webSocket?: WebSocket }).webSocket;
  if (response.status !== 101 || !webSocket) {
    throw new UpstreamSocketError("speech websocket handshake failed", response.status);
  }
  (webSocket as WebSocket & { accept(): void }).accept();
  const queue = new SocketMessageQueue();
  const abort = () => webSocket.close(1000, "cancelled");
  signal.addEventListener("abort", abort, { once: true });
  webSocket.addEventListener("message", event => {
    const data: unknown = event.data;
    if (typeof data === "string") queue.push(data);
    else if (data instanceof ArrayBuffer) queue.push(new Uint8Array(data));
    else if (ArrayBuffer.isView(data)) queue.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    else queue.fail(new UpstreamSocketError("unsupported speech websocket message"));
  });
  webSocket.addEventListener("error", () => queue.fail(new UpstreamSocketError("speech websocket failed")));
  webSocket.addEventListener("close", () => {
    signal.removeEventListener("abort", abort);
    if (!signal.aborted) queue.fail(new UpstreamSocketError("speech websocket closed"));
  });
  return {
    send: data => webSocket.send(data),
    close: () => webSocket.close(1000),
    next: nextSignal => queue.next(nextSignal),
  };
}

export default {
  async fetch(request: Request, env: Env, context: { waitUntil(promise: Promise<unknown>): void }) {
    const url = new URL(request.url);
    if (url.pathname !== "/api" && !url.pathname.startsWith("/api/")) {
      const response = await env.ASSETS.fetch(request);
      const type = response.headers.get("Content-Type") ?? "";
      if (!url.pathname.startsWith("/assets/") && type.toLowerCase().includes("text/html")) {
        const headers = new Headers(response.headers);
        headers.set("Cache-Control", "no-cache");
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
      }
      return response;
    }
    const origin = env.PUBLIC_ORIGIN || (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ? url.origin : "");
    const db = d1(env.DB);
    const trustedOrigins = await loadEnabledTrustedOrigins(db).catch(() => []);
    return api.fetch(request, {
      db, origin, masterKey: env.PROVIDER_MASTER_KEY ?? "",
      initialAdmin: env.ADMIN_PASSWORD === undefined ? undefined : { username: env.ADMIN_USERNAME ?? "admin", password: env.ADMIN_PASSWORD },
      upstream: (input, init) => fetch(input, init),
      validateUpstream: workerEgress(env.UPSTREAM_ORIGINS, trustedOrigins),
      validateSpeechUpstream: workerEgress(env.UPSTREAM_ORIGINS, trustedOrigins,
        { includeSpeechBuiltins: true, includeSpeechDynamic: true }),
      openSpeechSocket,
      speechFrameDelayMs: 40,
      validateLoginPhotoUpstream: workerEgress("https://api.unsplash.com,https://images.unsplash.com", [], { includeBuiltins: false }),
      clientIp: () => request.headers.get("CF-Connecting-IP") ?? "local",
      waitUntil: promise => context.waitUntil(promise),
    });
  },
  scheduled(_event: unknown, env: Env, context: { waitUntil(promise: Promise<unknown>): void }) {
    context.waitUntil(cleanup(d1(env.DB)));
  },
};
