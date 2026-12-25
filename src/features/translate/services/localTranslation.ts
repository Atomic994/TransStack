import { LANGUAGES } from "@/constants/languages";
import { ApiError } from "@/lib/api";
import { localDomains, localEndpoint, localPreferences, modelKeys, personalDb } from "@/lib/localData";
import { detectLanguage } from "../../../../shared/language";
import { builtinActions, builtinPrompt } from "../../../../shared/learning";
import { languageGuidance } from "../../../../shared/translationGuidance";
import { mtRequest, mtResponse, mtOrigins, isMT } from "../../../../shared/mt.js";
import { readSSE } from "../../../../shared/sse";
import { normalizedTerm, portableHistory, type StoredHistory } from "../../../../shared/personalData";
import {
  alignTextLayout, lineStructureHint, LINE_REPAIR_LIMIT, needsLineLayout, parseTextLayout,
  translateLineLayout, type LineStructure,
} from "../../../../shared/textLayout";
import type { Result } from "./requestTranslation";

const label = (code: string | null) => LANGUAGES.find(language => language.code === code)?.promptName ?? "detect automatically";
const maxOutput = 200_000;

export async function saveLocalFavorite(result: Result) {
  try {
    const row = await localHistory(result, true);
    await personalDb.history.put(row);
    return row.id;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(503, "local_storage_failed");
  }
}

export async function saveLocalHistory(result: Result) {
  try {
    const row = await localHistory({ ...result, input: { ...result.input, saveHistory: true } }, false);
    await personalDb.history.put(row);
    return row.id;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(503, "local_storage_failed");
  }
}

async function localHistory(result: Result, favorite: boolean): Promise<StoredHistory> {
  const { input, detected, modelName, output } = result;
  const action = input.actionId ?? "builtin-translate";
  const actionName = (await personalDb.actions.get(action))?.name ?? null;
  const row = portableHistory.safeParse({
    source_text: input.text, output_text: output, source_language: input.sourceLanguage, detected_language: detected,
    target_language: input.targetLanguage, model_name: modelName, action_id: action, action_name: actionName,
    domain_id: input.domainId ?? "general", favorite: favorite ? 1 : 0,
    saved_automatically: input.saveHistory ? 1 : 0, created_at: Date.now(), format: result.format ?? "text",
  });
  if (!row.success || !result.modelId) throw new ApiError(400, "invalid_input");
  return { ...row.data, id: input.requestId, request_id: input.requestId, model_id: result.modelId };
}

export async function translateLocal(state: Result, signal: AbortSignal, publish: () => void) {
  const { input } = state;
  const started = performance.now();
  let model;
  let privateAction;
  let terms;
  let preferences;
  try {
    [model, privateAction, terms, preferences] = await Promise.all([
      input.modelId ? personalDb.models.get(input.modelId) : personalDb.models.toCollection().first(),
      input.actionId ? personalDb.actions.get(input.actionId) : undefined,
      personalDb.glossary.toArray(), localPreferences(),
    ]);
  } catch { throw new ApiError(503, "local_storage_failed"); }
  const boundTemplateModel = builtinActions.some(action => action.id === input.actionId)
    ? preferences.templateModels?.[input.actionId ?? ""] : null;
  const boundModel = boundTemplateModel ? await personalDb.models.get(boundTemplateModel) : undefined;
  if (boundModel) model = boundModel;
  if (!model) throw new ApiError(404, "no_models");
  const key = modelKeys.get(model.id);
  if (!key) throw new ApiError(401, "local_model_key");
  if ([...input.text].length > 10_000 || !input.text.trim()) throw new ApiError(413, "input_too_large");
  const builtin = builtinActions.find(action => action.id === input.actionId) ?? builtinActions[0];
  const detected = input.sourceLanguage === "auto" ? detectLanguage(input.text) : input.sourceLanguage;
  const source = label(detected);
  const target = label(input.targetLanguage);
  const content = normalizedTerm(input.text);
  const glossary = terms.filter(term => term.source_lang === detected && term.target_lang === input.targetLanguage &&
    (term.case_sensitive ? content : content.toLowerCase()).includes(term.case_sensitive ? normalizedTerm(term.source_term) : normalizedTerm(term.source_term).toLowerCase()))
    .sort((a, b) => b.source_term.length - a.source_term.length).slice(0, 20)
    .map(term => [term.source_term, term.target_term]);
  const guidance = languageGuidance(input.targetLanguage);
  const variables: Record<string, string> = { text: input.text, sourceLanguage: source, targetLanguage: target };
  const task = (privateAction?.instruction ?? builtinPrompt(builtin.id)).replace(/{{(text|sourceLanguage|targetLanguage)}}/g, (_, name: string) => variables[name]);
  const domain = localDomains.find(candidate => candidate.id === input.domainId)?.name ?? "General";
  let endpoint: string;
  const mt = model.mt;
  if (mt && (!isMT(mt) || model.endpoint !== mtOrigins[mt])) throw new ApiError(400, "local_endpoint");
  if (mt && (privateAction || input.actionId && input.actionId !== "builtin-translate" || input.contextText ||
      input.domainId && input.domainId !== "general" || glossary.length)) throw new ApiError(400, "mt_capability");
  try { endpoint = mt ? model.endpoint : localEndpoint(model.endpoint); } catch { throw new ApiError(400, "local_endpoint"); }
  const lineLayout = !mt && input.preserveLineBreaks !== false && !privateAction && builtin.id === "builtin-translate" && !input.contextText && needsLineLayout(input.text)
    ? parseTextLayout(input.text) : null;
  const baseSystem = `${task}\nSource: ${source}. Target: ${target}. Domain: ${domain}.` +
    (guidance ? `\n${guidance}` : "") +
    (glossary.length ? `\nPreferred terminology: ${JSON.stringify(glossary)}` : "");
  const system = baseSystem + (lineLayout ? `\n${lineStructureHint(lineLayout)}` : "");
  const lineSystem = baseSystem + "\nTranslate the single line in the user message into the requested target language. Return only the translation on one line, without line breaks.";
  const activeModel = model;
  const activeEndpoint = endpoint;
  state.modelId = model.id;
  state.modelName = model.displayName;
  state.format = privateAction?.format ?? builtin.format;
  state.detected = detected;
  publish();
  const deadline = AbortSignal.timeout(120_000);
  const combined = AbortSignal.any([signal, deadline]);

  async function stream(systemPrompt: string, userContent: string, streamSignal: AbortSignal, onDelta?: (text: string) => void) {
    if (mt) {
      let request;
      try {
        request = mtRequest({ protocol: mt, baseUrl: activeEndpoint, apiKey: key!, region: activeModel.region },
          [userContent], input.sourceLanguage, input.targetLanguage);
      } catch { throw new ApiError(400, "mt_language"); }
      const response = await fetch(request.url, { method: "POST", headers: request.headers, body: request.body,
        signal: streamSignal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store" });
      if (!response.ok) throw new ApiError(response.status, [401, 403].includes(response.status) ? "local_model_rejected" : "upstream_rejected");
      const [text] = mtResponse(mt, await response.json(), 1);
      streamSignal.throwIfAborted();
      if (!text) throw new ApiError(502, "upstream_error");
      onDelta?.(text);
      return { text, truncated: false };
    }
    const response = await fetch(activeEndpoint, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: activeModel.upstream, stream: true, messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userContent },
      ] }), credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal: streamSignal,
    });
    if ([401, 403].includes(response.status)) throw new ApiError(response.status, "local_model_rejected");
    if (!response.ok) throw new ApiError(response.status, "upstream_rejected");
    if (response.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() === "application/json") {
      const choice = (await response.json())?.choices?.[0];
      const text = choice?.message?.content;
      streamSignal.throwIfAborted();
      if (typeof text !== "string" || !text.trim()) throw new ApiError(502, "upstream_error");
      onDelta?.(text.slice(0, maxOutput));
      return { text: text.slice(0, maxOutput), truncated: text.length > maxOutput || choice.finish_reason === "length" };
    }
    if (!response.body || !response.headers.get("Content-Type")?.includes("text/event-stream")) {
      throw new ApiError(502, "upstream_disconnected");
    }
    let completed = false;
    let output = "";
    for await (const event of readSSE(response.body)) {
      streamSignal.throwIfAborted();
      if (event.data === "[DONE]") { completed = true; break; }
      const payload = JSON.parse(event.data);
      if (payload.error) throw new ApiError(502, "upstream_error");
      const choice = payload.choices?.[0];
      const text = choice?.delta?.content;
      if (typeof text === "string" && text) {
        output += text;
        onDelta?.(text);
      }
      if (choice?.finish_reason === "length" || output.length >= maxOutput) {
        return { text: output.slice(0, maxOutput), truncated: true };
      }
      if (choice?.finish_reason === "stop") { completed = true; break; }
    }
    if (!completed || !output.trim()) throw new ApiError(502, "upstream_disconnected");
    return { text: output, truncated: false };
  }

  try {
    const main = await stream(system, input.contextText ? JSON.stringify({ selectedPhrase: input.text, surroundingText: input.contextText }) : input.text, combined, text => {
      state.ttftMs ??= Math.round(performance.now() - started);
      state.output = (state.output + text).slice(0, maxOutput);
      publish();
    });
    if (main.truncated) { state.status = "truncated"; return; }
  } catch (error) {
    if (signal.aborted || error instanceof ApiError) throw error;
    if (deadline.aborted) throw new ApiError(502, "total_timeout");
    throw new ApiError(502, "local_network");
  }
  if (lineLayout) {
    const aligned = alignTextLayout(input.text, state.output);
    let lineStructure: LineStructure = { aligned: aligned.aligned, expectedLines: aligned.expectedLines, actualLines: aligned.actualLines };
    if (aligned.aligned) {
      state.output = aligned.text;
    } else if (aligned.expectedLines <= LINE_REPAIR_LIMIT && !combined.aborted) {
      const repaired = await translateLineLayout(aligned.layout,
        async (line, lineSignal) => {
          const result = await stream(lineSystem, line.core, lineSignal);
          if (result.truncated) throw new ApiError(502, "output_truncated");
          return result.text;
        },
        combined);
      if (repaired) {
        state.output = repaired;
        lineStructure = { aligned: true, expectedLines: aligned.expectedLines, actualLines: aligned.expectedLines };
      }
    }
    state.lineStructure = lineStructure;
    publish();
  }
  state.status = "done";
  if (input.saveHistory && preferences.historyEnabled) {
    try {
      const row = await localHistory(state, false);
      await personalDb.history.put(row);
      state.historyId = row.id;
    } catch { state.failure = new ApiError(503, "local_storage_failed"); }
  }
}
