import { changePin, type PinChange } from "../../shared/pinnedModels";
import Dexie, { type Table } from "dexie";
import { defaultPreferences, type Domain, type Preferences, type PublicModel } from "../../shared/contracts";
import type { DedicatedOcrProvider, OcrStrategy } from "../../shared/dedicatedOcr";
import type { UserAction } from "../../shared/learning";
import {
  glossaryForExport, historyForExport, importedHistory, personalBundle, planPersonalImport, preferencesForExport,
  vocabularyForExport, type Glossary, type PersonalBundle, type StoredHistory, type Vocabulary,
} from "../../shared/personalData";

export interface LocalModel {
  mt?: import("../../shared/mt").MtProtocol;
  region?: string;
  id: string;
  displayName: string;
  endpoint: string;
  upstream: string;
  vision?: boolean;
}

export interface LocalOcrService {
  id: DedicatedOcrProvider;
  enabled: boolean;
  endpoint?: string;
  key?: string;
  secondaryKey?: string;
  model?: string;
  strategy?: OcrStrategy;
  lastTestAt?: number;
  lastTestOk?: boolean;
}

class PersonalDatabase extends Dexie {
  declare settings: Table<{ id: string; value: Partial<Preferences> }, string>;
  declare history: Table<StoredHistory, string>;
  declare vocabulary: Table<Vocabulary, string>;
  declare glossary: Table<Glossary, string>;
  declare actions: Table<UserAction, string>;
  declare models: Table<LocalModel, string>;
  declare ocr: Table<LocalOcrService, string>;
  constructor() {
    super(`transstack-personal-v6:${import.meta.env.BASE_URL}`);
    this.version(1).stores({
      settings: "id", history: "id,created_at,&request_id", vocabulary: "id,updated_at",
      glossary: "id", actions: "id", models: "id",
    });
    this.version(2).stores({ ocr: "id" });
    this.version(3).stores({ ocr: "id" }).upgrade(async transaction => {
      const table = transaction.table<LocalOcrService, string>("ocr");
      const rows = await table.toArray();
      let active = false;
      await table.bulkPut(rows.map(row => {
        const strategy = row.strategy ?? "fallback";
        if (row.enabled && !active) {
          active = true;
          return { ...row, strategy };
        }
        return { ...row, enabled: false, strategy };
      }));
    });
  }
}
export const personalDb = new PersonalDatabase();
export const modelKeys = new Map<string, string>();
const preferencesId = "preferences";
export const localDomains: Domain[] = [
  { id: "general", name: "General" }, { id: "medical", name: "Medical" }, { id: "finance", name: "Finance" },
  { id: "education", name: "Education" }, { id: "legal", name: "Legal" }, { id: "it", name: "IT" },
  { id: "commerce", name: "E-commerce" },
];

export async function localPreferences(): Promise<Preferences> {
  return { ...defaultPreferences, ...(await personalDb.settings.get(preferencesId))?.value };
}
export async function saveLocalPreferences(update: Partial<Preferences>, pin?: PinChange) {
  return personalDb.transaction("rw", personalDb.settings, async () => {
    const current = await localPreferences();
    const value = { ...current, ...update };
    if (pin) value.pinned = changePin(current.pinned, pin);
    await personalDb.settings.put({ id: preferencesId, value });
    return value;
  });
}

export function localEndpoint(value: string) {
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
      url.origin === location.origin || url.username || url.password || url.hash || url.search) throw new Error("local_endpoint");
  if (!url.pathname.replace(/\/+$/, "").endsWith("/chat/completions")) throw new Error("local_endpoint");
  return url.href;
}

export async function localCatalog() {
  const rows = await personalDb.models.toArray();
  const models: PublicModel[] = rows.map(row => ({
    id: row.id, displayName: row.displayName, maxInput: 10_000, maxOutput: 4096,
    capabilities: { streaming: !row.mt, systemInstruction: !row.mt, supportsUsage: false, vision: !row.mt && row.vision === true, reasoningControl: false },
  }));
  return { models, defaultId: models[0]?.id ?? null, defaultFallback: false,
    site: { maxInput: 10_000, autoTranslate: true }, quota: { requests: Infinity, chars: Infinity, concurrency: 3 } };
}

async function localSnapshot(): Promise<PersonalBundle> {
  const [history, vocabulary, glossary, actions, preferences] = await Promise.all([
    personalDb.history.toArray(), personalDb.vocabulary.toArray(), personalDb.glossary.toArray(),
    personalDb.actions.toArray(), localPreferences(),
  ]);
  const names = new Map(actions.map(action => [action.id, action.name]));
  return personalBundle({
    history: history.map(row => historyForExport({ ...row, action_name: row.action_name ?? names.get(row.action_id) })),
    vocabulary: vocabulary.map(vocabularyForExport), glossary: glossary.map(glossaryForExport),
    preferences: preferencesForExport(preferences),
  });
}
export const exportLocal = () => personalDb.transaction("r", [personalDb.history, personalDb.vocabulary, personalDb.glossary,
  personalDb.actions, personalDb.settings], localSnapshot);

export async function importLocal(bundle: PersonalBundle, includePreferences: boolean, preview: boolean) {
  return personalDb.transaction(preview ? "r" : "rw", [personalDb.history, personalDb.vocabulary, personalDb.glossary,
    personalDb.actions, personalDb.settings], async () => {
    const { history, vocabulary, glossary, summary } = planPersonalImport(bundle, await localSnapshot());
    const preferences = includePreferences && !!bundle.preferences;
    if (!preview) {
      await personalDb.history.bulkAdd(history.map(row => importedHistory(row, crypto.randomUUID())));
      await personalDb.vocabulary.bulkAdd(vocabulary.map(row => ({ ...row, id: crypto.randomUUID() })));
      await personalDb.glossary.bulkAdd(glossary.map(row => ({ ...row, id: crypto.randomUUID() })));
      if (bundle.preferences && preferences) await saveLocalPreferences(bundle.preferences);
    }
    return { summary, preferences };
  });
}
