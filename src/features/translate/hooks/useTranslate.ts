import { useCallback, useEffect, useRef, useState } from "react";
import type { HistoryItem, TranslationRequest } from "../../../../shared/contracts";
import { requestTranslation, type Result } from "../services/requestTranslation";

export type { Result } from "../services/requestTranslation";
export default function useTranslate(restored?: HistoryItem) {
  const request = useRef<AbortController>(null);
  const [result, setResult] = useState<Result | null>(() => restored ? {
    input: { requestId: restored.request_id, text: restored.source_text, sourceLanguage: restored.source_language,
      targetLanguage: restored.target_language, domainId: restored.domain_id, actionId: restored.action_id, modelId: restored.model_id },
    output: restored.output_text, status: "done", modelName: restored.model_name, modelId: restored.model_id,
    detected: restored.detected_language, historyId: restored.id, favorite: Boolean(restored.favorite), format: restored.format,
  } : null);
  const stop = useCallback(() => request.current?.abort(), []);
  useEffect(() => stop, [stop]);

  const start = useCallback(async (input: TranslationRequest, transform?: (update: Result) => Result): Promise<Result | null> => {
    stop();
    const controller = new AbortController();
    request.current = controller;
    let latest: Result | null = null;
    await requestTranslation(input, controller.signal, update => {
      if (request.current !== controller) return;
      const mapped = transform ? transform(update) : update;
      latest = mapped;
      setResult(mapped);
    });
    if (request.current !== controller || controller.signal.aborted) return null;
    return latest;
  }, [stop]);
  function clear() {
    stop();
    request.current = null;
    setResult(null);
  }
  return { result, start, stop, clear, setResult };
}
