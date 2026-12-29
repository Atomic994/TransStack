import { useCallback, useEffect, useState } from "react";
import { humanError } from "@/lib/api";
import { personalRequest } from "@/lib/personalRequest";
import type { PublicModel } from "../../../shared/contracts";

export interface Catalog {
  models: PublicModel[];
  defaultId: string | null;
  site: { maxInput: number; autoTranslate: boolean };
  quota: { requests: number; chars: number; concurrency: number };
}

export function useCatalog(chinese: boolean) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [failure, setFailure] = useState("");
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await personalRequest<Catalog>("/models", { signal });
      if (!signal?.aborted) {
        setCatalog(next);
        setFailure("");
      }
    } catch (error) {
      if (!signal?.aborted) setFailure(humanError(error, chinese));
    }
  }, [chinese]);
  useEffect(() => {
    const request = new AbortController();
    void Promise.resolve().then(() => refresh(request.signal));
    return () => request.abort();
  }, [refresh]);
  return { catalog, failure, refresh };
}

export function downloadText(text: string, filename: string, type = "text/plain;charset=utf-8") {
  downloadFile(new Blob([text], { type }), filename);
}

export function downloadFile(file: Blob, filename: string) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
