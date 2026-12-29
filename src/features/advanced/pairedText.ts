import type { TextPart } from "../../../shared/fileLimits";
import type { Pair } from "./TranslationDownload";

// Only source delimiters define paragraph boundaries. A model may add its own line breaks.
export function pairedText(parts: TextPart[], outputs: string[]) {
  const rows: Pair[] = [];
  let source = "", translation = "";
  function flush() {
    if (source.trim()) rows.push({ source: source.trim(), translation: translation.trim() });
    source = translation = "";
  }
  parts.forEach((part, i) => {
    if (!part.translate && /\n[ \t\r]*\n|\r[ \t]*\r/.test(part.text)) flush();
    else {
      source += part.text;
      translation += outputs[i];
    }
  });
  flush();
  return rows;
}
