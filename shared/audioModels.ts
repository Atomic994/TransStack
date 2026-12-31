const ttsPattern = /(?:^|[-_/])(?:tts|speech|kokoro|cosyvoice|f5-tts|qwen3-tts|qwen-audio)(?:[-_/]|$)/;
const speechPattern = /(?:^|[-_/])(?:asr|whisper|voxtral|scribe|sensevoice|paraformer|funasr|wav2vec)(?:[-_/]|$)|transcrib|speech[-_/]?to[-_/]?text/;

export function isTtsModel(value: string) {
  return ttsPattern.test(value.trim().toLowerCase());
}

export function isSpeechRecognitionModel(value: string) {
  const id = value.trim().toLowerCase();
  return !ttsPattern.test(id) && speechPattern.test(id);
}
