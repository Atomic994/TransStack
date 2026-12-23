const databaseName = "transstack-tts-cache";
const storeName = "audio";
const maxEntries = 60;
const defaultMaxBytes = 64 * 1024 * 1024;

type CachedAudio = {
  key: string;
  scope: string;
  blob: Blob;
  mimeType: string;
  bytes: number;
  createdAt: number;
  lastUsedAt: number;
};

let opening: Promise<IDBDatabase> | undefined;

function open() {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("cache_unavailable"));
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(storeName)) database.createObjectStore(storeName, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function digest(value: string) {
  if (!globalThis.crypto?.subtle) throw new Error("cache_unavailable");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function webTtsCacheKey(input: {
  scope: string;
  text: string;
  language: string;
  provider: string;
  model: string;
  voice: string;
  speed: number;
  style?: string;
  format: string;
  version?: string;
}) {
  const textHash = await digest(input.text.normalize("NFC"));
  return digest(JSON.stringify([
    input.scope, textHash, input.language, input.provider, input.model, input.voice, input.speed,
    input.style ?? "", input.format, input.version ?? "v1",
  ]));
}

export async function getWebTtsAudio(key: string, scope: string) {
  try {
    const database = await open();
    const transaction = database.transaction(storeName, "readwrite");
    const store = transaction.objectStore(storeName);
    const record = await result(store.get(key)) as CachedAudio | undefined;
    if (!record || record.scope !== scope) return null;
    record.lastUsedAt = Date.now();
    store.put(record);
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    return record;
  } catch {
    return null;
  }
}

export async function putWebTtsAudio(
  record: Omit<CachedAudio, "createdAt" | "lastUsedAt" | "bytes">,
  limitBytes?: number,
) {
  try {
    const maxBytes = Math.max(8 * 1024 * 1024, Math.min(256 * 1024 * 1024, limitBytes ?? defaultMaxBytes));
    const database = await open();
    const transaction = database.transaction(storeName, "readwrite");
    const store = transaction.objectStore(storeName);
    const all = await result(store.getAll()) as CachedAudio[];
    const now = Date.now();
    store.put({ ...record, bytes: record.blob.size, createdAt: now, lastUsedAt: now });
    const kept = all.filter(item => item.key !== record.key).sort((left, right) => right.lastUsedAt - left.lastUsedAt);
    let bytes = record.blob.size + kept.reduce((total, item) => total + item.bytes, 0);
    for (const item of kept) {
      if (kept.length + 1 <= maxEntries && bytes <= maxBytes) break;
      store.delete(item.key);
      bytes -= item.bytes;
    }
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } catch {
    // Cache failure never blocks playback.
  }
}

export async function clearWebTtsCache(scope?: string) {
  try {
    const database = await open();
    const transaction = database.transaction(storeName, "readwrite");
    const store = transaction.objectStore(storeName);
    if (!scope) store.clear();
    else {
      const records = await result(store.getAll()) as CachedAudio[];
      for (const record of records) if (record.scope === scope) store.delete(record.key);
    }
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    return true;
  } catch {
    return false;
  }
}
