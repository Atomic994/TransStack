import type { TextPart } from "../../../shared/fileLimits";
import type { TranslationRequest } from "../../../shared/contracts";
import { ApiError } from "@/lib/api";
import { createRequestId } from "@/lib/requestId";
import { requestTranslation } from "../translate/services/requestTranslation";

interface Section {
  parts: TextPart[];
  // Outputs are indexed by source position. A missing entry is unfinished.
  outputs: string[];
}

export function firstPending(outputs: string[], length: number) {
  let index = 0;
  while (index < length && outputs[index] !== undefined) index++;
  return index;
}

export async function translateSections<T extends Section>(
  sections: T[], request: Omit<TranslationRequest, "requestId" | "text">,
  concurrency: number, signal: AbortSignal,
  snapshot: (section: T, error?: ApiError) => void,
  stream: (section: T, output: string) => void,
) {
  const queue: { section: T; index: number; text: string }[] = [];
  for (const section of sections) {
    const start = queue.length;
    section.parts.forEach((part, index) => {
      if (!part.translate) section.outputs[index] = part.text;
      else if (section.outputs[index] === undefined) queue.push({ section, index, text: part.text });
    });
    if (queue.length === start) snapshot(section);
  }
  let cursor = 0;
  let failure: ApiError | undefined;
  const errors = new Map<T, ApiError>();
  const partial = new Map<T, Map<number, string>>();
  function preview(section: T) {
    const index = firstPending(section.outputs, section.parts.length);
    stream(section, partial.get(section)?.get(index) ?? "");
  }
  async function worker() {
    while (!failure && !signal.aborted && cursor < queue.length) {
      const { section, index, text } = queue[cursor++];
      if (!partial.has(section)) {
        partial.set(section, new Map());
        snapshot(section);
      }
      const active = partial.get(section)!;
      try {
        const response = await requestTranslation({ ...request, requestId: createRequestId(), text }, signal, update => {
          if (signal.aborted || update.status !== "running") return;
          active.set(index, update.output);
          if (index === firstPending(section.outputs, section.parts.length)) preview(section);
        });
        if (response.status !== "done" || !response.output.trim()) {
          throw response.failure ?? new ApiError(502, signal.aborted ? "cancelled" : "upstream_disconnected");
        }
        section.outputs[index] = response.output.trim();
      } catch (error) {
        const reason = error instanceof ApiError ? error : new ApiError(502, "network_error");
        errors.set(section, reason);
        failure ??= reason;
      }
      active.delete(index);
      snapshot(section, errors.get(section));
      preview(section);
    }
  }
  // On failure drain only already dispatched requests, keeping their successful results.
  await Promise.all(Array.from({ length: Math.min(queue.length, concurrency >= 2 ? 2 : 1) }, worker));
  signal.throwIfAborted();
  if (failure) throw failure;
}
