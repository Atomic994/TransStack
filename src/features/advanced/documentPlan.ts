import { MAX_DOCUMENT_CHARS, splitDocument, type TextPart } from "../../../shared/fileLimits.ts";

interface DocumentPlan {
  parts?: TextPart[];
  error?: unknown;
  count: number;
  remainingRequests: number[];
  remainingChars: number[];
}

function buildPlan(text: string, chunkSize: number): DocumentPlan {
  try {
    const parts = splitDocument(text, chunkSize);
    const remainingRequests = new Array<number>(parts.length + 1).fill(0);
    const remainingChars = new Array<number>(parts.length + 1).fill(0);
    for (let i = parts.length - 1; i >= 0; i--) {
      const part = parts[i];
      remainingRequests[i] = remainingRequests[i + 1] + Number(part.translate);
      remainingChars[i] = remainingChars[i + 1] + (part.translate ? [...part.text].length : 0);
    }
    return { parts, count: remainingRequests[0], remainingRequests, remainingChars };
  } catch (error) {
    return { error, count: 0, remainingRequests: [0], remainingChars: [0] };
  }
}

// One entry for the editor, or a bounded set of paragraphs for one PDF.
export function createDocumentPlanner(chunkSize: number, capacity = 1) {
  const cache = new Map<string, DocumentPlan>();
  let units = 0;
  return (text: string) => {
    const hit = cache.get(text);
    if (hit) return hit;
    const plan = buildPlan(text, chunkSize);
    cache.set(text, plan);
    units += text.length;
    while (cache.size > 1 && (cache.size > capacity || units > MAX_DOCUMENT_CHARS * 2)) {
      const oldest = cache.keys().next().value!;
      units -= oldest.length;
      cache.delete(oldest);
    }
    return plan;
  };
}

export function pendingCost(plan: DocumentPlan, outputs?: string[]) {
  let requests = plan.count;
  let chars = plan.remainingChars[0];
  if (outputs && plan.parts) {
    for (let i = 0; i < outputs.length && i < plan.parts.length; i++) {
      if (outputs[i] === undefined || !plan.parts[i].translate) continue;
      requests--;
      chars -= plan.remainingChars[i] - plan.remainingChars[i + 1];
    }
  }
  return { requests, chars };
}
