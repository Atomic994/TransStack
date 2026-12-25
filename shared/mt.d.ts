export type MtProtocol = "google_v2" | "azure_v3" | "deepl_free" | "deepl_pro";
export const mtOrigins: Readonly<Record<MtProtocol, string>>;
export function isMT(protocol: unknown): protocol is MtProtocol;
export function mtLanguage(protocol: MtProtocol, code: string, source?: boolean): string | undefined;
export function mtRequest(provider: {protocol: MtProtocol; baseUrl: string; apiKey: string; region?: string},
  texts: string[], from: string, to: string): {url: string; headers: Record<string,string>; body: string};
export function mtResponse(protocol: MtProtocol, payload: unknown, count: number): (string|null)[];
