import { lookup } from "node:dns/promises";
import { Agent, fetch as pinnedFetch } from "undici";
import ipaddr from "ipaddr.js";
import WebSocket from "ws";
import { Fault, type UpstreamSocket } from "../common.ts";
import { SocketMessageQueue, UpstreamSocketError } from "../upstream-socket.ts";

export function nodeEgress(origins = "") {
  const allowed = new Set(origins.split(",").map(value => value.trim()).filter(Boolean));
  const hostname = (url: URL) => url.hostname.replace(/^\[|\]$/g, "");
  const validateUpstream = (url: URL) => {
    if (allowed.has(url.origin)) return;
    const host = hostname(url);
    if (url.protocol !== "https:" || url.port || !host.includes(".") || ipaddr.isValid(host)
      || /(?:^|\.)(localhost|local|internal|lan|home|invalid|arpa)$/.test(host)) throw new Fault(400, "upstream_origin_denied");
  };
  const upstream: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    validateUpstream(url);
    const host = hostname(url);
    const addresses = await lookup(host, { all: true });
    init?.signal?.throwIfAborted();
    if (!addresses.length || (!allowed.has(url.origin) && addresses.some(({ address }) => ipaddr.process(address).range() !== "unicast"))) {
      throw new Fault(400, "upstream_address_denied");
    }
    const dispatcher = new Agent({ connect: { lookup: (_host, options, callback) => {
      if (options.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    } } });
    try {
      const response = await pinnedFetch(url, { ...init, redirect: "manual", dispatcher } as Parameters<typeof pinnedFetch>[1]);
      // close() lets the active response finish before closing its connection.
      void dispatcher.close().catch(() => {});
      return response as unknown as Response;
    } catch (error) {
      void dispatcher.destroy();
      throw error;
    }
  };
  const openSpeechSocket = async (url: URL, headers: Record<string, string>, signal: AbortSignal) => {
    const networkUrl = new URL(url);
    if (networkUrl.protocol === "wss:") {
      networkUrl.protocol = "https:";
      if (networkUrl.port === "8443") networkUrl.port = "";
    }
    else if (networkUrl.protocol === "ws:") networkUrl.protocol = "http:";
    validateUpstream(networkUrl);
    const host = hostname(url);
    const addresses = await lookup(host, { all: true });
    signal.throwIfAborted();
    if (!addresses.length || (!allowed.has(networkUrl.origin) && addresses.some(({ address }) => ipaddr.process(address).range() !== "unicast"))) {
      throw new Fault(400, "upstream_address_denied");
    }
    return new Promise<UpstreamSocket>((resolve, reject) => {
      const queue = new SocketMessageQueue();
      const socket = new WebSocket(url, {
        headers,
        handshakeTimeout: 10_000,
        lookup: (_host, options, callback) => {
          if (options.all) callback(null, addresses);
          else callback(null, addresses[0].address, addresses[0].family);
        },
      });
      let opened = false;
      const fail = (error: Error) => {
        if (!opened) reject(error);
        else queue.fail(error);
      };
      const abort = () => socket.close(1000, "cancelled");
      signal.addEventListener("abort", abort, { once: true });
      socket.once("open", () => {
        opened = true;
        resolve({
          send: data => socket.send(data, { binary: typeof data !== "string" }),
          close: () => socket.close(1000),
          next: (nextSignal) => queue.next(nextSignal),
        });
      });
      socket.on("message", (data, binary) => {
        if (!binary) {
          queue.push(data.toString());
          return;
        }
        const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
        queue.push(new Uint8Array(bytes));
      });
      socket.on("unexpected-response", (_request, response) => {
        fail(new UpstreamSocketError("speech websocket handshake failed", response.statusCode));
        socket.terminate();
      });
      socket.on("error", () => fail(new UpstreamSocketError("speech websocket failed")));
      socket.on("close", () => {
        signal.removeEventListener("abort", abort);
        if (!signal.aborted) queue.fail(new UpstreamSocketError("speech websocket closed"));
      });
    });
  };
  return { upstream, validateUpstream, openSpeechSocket, speechFrameDelayMs: 40 };
}
