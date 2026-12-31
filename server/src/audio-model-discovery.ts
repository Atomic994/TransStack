import { Fault, type Runtime } from "./common.ts";

const maxModelListBytes = 1_048_576;
const maxModels = 500;

async function readBounded(response: Response, signal: AbortSignal) {
  const declared = Number(response.headers.get("Content-Length") ?? 0);
  if (Number.isFinite(declared) && declared > maxModelListBytes) {
    void response.body?.cancel().catch(() => {});
    throw new Fault(413, "upstream_model_list_invalid");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Fault(502, "upstream_model_list_invalid");
  const chunks: Uint8Array[] = [];
  let size = 0;
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", abort, { once: true });
  if (signal.aborted) abort();
  try {
    for (;;) {
      signal.throwIfAborted();
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxModelListBytes) {
        void reader.cancel().catch(() => {});
        throw new Fault(413, "upstream_model_list_invalid");
      }
      chunks.push(part.value);
    }
  } finally {
    signal.removeEventListener("abort", abort);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export function parseModelList(payload: unknown) {
  const rows = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object"
      ? (() => {
        const value = payload as { data?: unknown; models?: unknown };
        return Array.isArray(value.data) ? value.data : Array.isArray(value.models) ? value.models : null;
      })()
      : null;
  if (!rows) throw new Fault(502, "upstream_model_list_invalid");
  const names = rows.flatMap(row => {
    if (typeof row === "string") return [row];
    if (!row || typeof row !== "object") return [];
    const value = row as { id?: unknown; model_id?: unknown; name?: unknown };
    const model = value.id ?? value.model_id ?? value.name;
    return typeof model === "string" ? [model] : [];
  }).map(name => name.trim()).filter(name => name.length > 0 && name.length <= 200);
  return [...new Set(names)].slice(0, maxModels);
}

export async function discoverAudioModels(
  runtime: Runtime,
  url: URL,
  authorization: Record<string, string>,
  signal: AbortSignal,
  statusFault: (status: number) => Fault,
) {
  const response = await runtime.upstream(url, {
    method: "GET",
    headers: { Accept: "application/json", ...authorization },
    signal,
    redirect: "manual",
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw statusFault(response.status);
  }
  try {
    return parseModelList(JSON.parse(await readBounded(response, signal)) as unknown);
  } catch (error) {
    if (error instanceof Fault) throw error;
    throw new Fault(502, "upstream_model_list_invalid");
  }
}
