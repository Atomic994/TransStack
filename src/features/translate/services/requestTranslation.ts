import { ApiError, responseError } from "@/lib/api";
import { localEdition } from "@/deployment";
import type { TranslationRequest } from "../../../../shared/contracts";
import { readSSE } from "../../../../shared/sse";
import type { LineStructure } from "../../../../shared/textLayout";

export interface Result {
  input: TranslationRequest;
  output: string;
  status: "running" | "done" | "cancelled" | "truncated" | "error" | "preview";
  modelName: string;
  modelId?: string;
  detected: string | null;
  historyId?: string;
  favorite?: boolean;
  failure?: ApiError;
  elapsed?: number;
  ttftMs?: number;
  format?: "text" | "markdown";
  lineStructure?: LineStructure;
}

export async function requestTranslation(input: TranslationRequest, signal: AbortSignal, onUpdate?: (result: Result) => void) {
  const started = performance.now();
  const state: Result = { input, output: "", status: "running", modelName: "", detected: null };
  const timeout = new AbortController();
  const transport = AbortSignal.any([signal, timeout.signal]);
  let timer: number | undefined;
  let hasOutput = false;
  function armTimeout(ms: number) {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => timeout.abort(), ms);
  }
  function progressed() {
    hasOutput = true;
    armTimeout(60_000);
  }
  // Allow the server's 60 s first-token deadline to report its own error first.
  armTimeout(localEdition ? 120_000 : 65_000);
  let frame = 0;
  const publish = () => onUpdate?.({ ...state });
  publish();
  try {
    if (localEdition) {
      const { translateLocal } = await import("./localTranslation");
      await translateLocal(state, transport, () => {
        if (state.output) progressed();
        publish();
      });
      transport.throwIfAborted();
      return state;
    }
    const response = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal: transport,
      credentials: "same-origin",
    });
    if (response.status === 401) window.dispatchEvent(new Event("translator-session-ended"));
    if (!response.ok) throw await responseError(response);
    if (!response.body || !response.headers.get("Content-Type")?.includes("text/event-stream")) {
      throw new ApiError(502, "upstream_disconnected");
    }
    let received = false;
    for await (const message of readSSE(response.body)) {
      transport.throwIfAborted();
      const event = JSON.parse(message.data);
      if (event.requestId !== input.requestId) continue;
      if (message.event === "meta") {
        state.modelId = event.modelId;
        state.modelName = event.modelName;
        state.detected = event.detectedLanguage;
        state.format = event.format;
        publish();
      } else if (message.event === "delta") {
        if (typeof event.text !== "string" || !event.text) continue;
        progressed();
        state.output += event.text;
        if (!received && state.output.trim()) {
          received = true;
          publish();
        } else if (onUpdate && !frame) {
          frame = requestAnimationFrame(() => {
            frame = 0;
            publish();
          });
        }
      } else if (["done", "error", "cancelled", "truncated"].includes(message.event)) {
        state.status = message.event as Result["status"];
        state.historyId = event.historyId;
        state.ttftMs = event.ttftMs;
        if (message.event === "done") {
          if (typeof event.translation === "string") state.output = event.translation;
          if (event.lineStructure) state.lineStructure = event.lineStructure;
        }
        if (event.code) state.failure = new ApiError(502, event.code);
        publish();
        break;
      }
    }
    if (state.status === "running") throw new ApiError(502, "upstream_disconnected");
  } catch (error) {
    state.status = signal.aborted ? "cancelled" : "error";
    state.failure = timeout.signal.aborted && !signal.aborted
      ? new ApiError(502, hasOutput ? "total_timeout" : "first_timeout")
      : error instanceof ApiError ? error : new ApiError(502, "network_error");
  } finally {
    window.clearTimeout(timer);
    if (frame) cancelAnimationFrame(frame);
    state.elapsed = Math.round(performance.now() - started);
    publish();
  }
  return state;
}
