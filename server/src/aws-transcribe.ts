const encoder = new TextEncoder();
const decoder = new TextDecoder();

let crcTable: Uint32Array | undefined;

export function crc32(bytes: Uint8Array) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let index = 0; index < 256; index++) {
      let value = index;
      for (let bit = 0; bit < 8; bit++) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      crcTable[index] = value >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function u16(value: number) {
  const bytes = new Uint8Array(2);
  new DataView(bytes.buffer).setUint16(0, value);
  return bytes;
}

function u32(value: number) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}

function header(name: string, value: string) {
  const key = encoder.encode(name);
  const data = encoder.encode(value);
  return Uint8Array.from([key.length, ...key, 7, ...u16(data.length), ...data]);
}

export function encodeAwsEvent(headers: Record<string, string>, payload: Uint8Array) {
  const encodedHeaders = Uint8Array.from(Object.entries(headers).flatMap(([name, value]) => Array.from(header(name, value))));
  const totalLength = 16 + encodedHeaders.length + payload.length;
  const prelude = Uint8Array.from([...u32(totalLength), ...u32(encodedHeaders.length)]);
  const withoutCrc = Uint8Array.from([...prelude, ...u32(crc32(prelude)), ...encodedHeaders, ...payload]);
  return Uint8Array.from([...withoutCrc, ...u32(crc32(withoutCrc))]);
}

export function encodeAudioEvent(payload: Uint8Array) {
  return encodeAwsEvent({
    ":content-type": "application/octet-stream",
    ":event-type": "AudioEvent",
    ":message-type": "event",
  }, payload);
}

export function decodeAwsEvent(message: Uint8Array): { headers: Record<string, string>; payload: Uint8Array } {
  if (message.length < 16) throw new Error("invalid AWS event stream message");
  const view = new DataView(message.buffer, message.byteOffset, message.byteLength);
  const totalLength = view.getUint32(0);
  const headersLength = view.getUint32(4);
  if (totalLength !== message.length || headersLength > totalLength - 16 ||
      view.getUint32(8) !== crc32(message.subarray(0, 8)) ||
      view.getUint32(totalLength - 4) !== crc32(message.subarray(0, totalLength - 4))) {
    throw new Error("invalid AWS event stream checksum");
  }
  const headers: Record<string, string> = {};
  let cursor = 12;
  const headersEnd = 12 + headersLength;
  while (cursor < headersEnd) {
    const nameLength = message[cursor++];
    if (cursor + nameLength + 3 > headersEnd) throw new Error("invalid AWS event stream header");
    const name = decoder.decode(message.subarray(cursor, cursor + nameLength));
    cursor += nameLength;
    const type = message[cursor++];
    if (type === 0 || type === 1) continue;
    const variable = type === 6 || type === 7;
    const valueLength = variable ? view.getUint16(cursor) : type === 2 ? 1 : type === 3 ? 2 : type === 4 ? 4 : type === 5 || type === 8 ? 8 : type === 9 ? 16 : -1;
    if (valueLength < 0 || cursor + (variable ? 2 : 0) + valueLength > headersEnd) throw new Error("invalid AWS event stream header");
    if (variable) cursor += 2;
    if (type === 7) headers[name] = decoder.decode(message.subarray(cursor, cursor + valueLength));
    cursor += valueLength;
  }
  return { headers, payload: message.subarray(headersEnd, totalLength - 4) };
}

function bytes(value: ArrayBuffer) {
  return new Uint8Array(value);
}

function hex(value: ArrayBuffer) {
  return Array.from(bytes(value), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function digest(value: string) {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

async function hmac(key: BufferSource, value: string) {
  const imported = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", imported, encoder.encode(value));
}

export async function amazonPresignedUrl(endpoint: string, accessKey: string, secretKey: string,
  languageCode: string, now = Date.now()) {
  const url = new URL(endpoint);
  const region = /^transcribestreaming\.([a-z0-9-]+)\.amazonaws\.com$/.exec(url.hostname)?.[1];
  if (!region || url.protocol !== "wss:" || url.port !== "8443" || url.pathname !== "/stream-transcription-websocket") {
    throw new Error("invalid Amazon Transcribe endpoint");
  }
  const date = new Date(now).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const day = date.slice(0, 8);
  const scope = `${day}/${region}/transcribe/aws4_request`;
  const query: [string, string][] = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${accessKey}/${scope}`],
    ["X-Amz-Date", date],
    ["X-Amz-Expires", "300"],
    ["X-Amz-SignedHeaders", "host"],
    ["language-code", languageCode],
    ["media-encoding", "pcm"],
    ["sample-rate", "16000"],
  ];
  const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, char => "%" + char.charCodeAt(0).toString(16).toUpperCase());
  const canonicalQuery = query.map(([key, value]) => `${encode(key)}=${encode(value)}`).join("&");
  const canonical = [
    "GET", url.pathname, canonicalQuery, `host:${url.host}\n`, "host", await digest(""),
  ].join("\n");
  const stringToSign = ["AWS4-HMAC-SHA256", date, scope, await digest(canonical)].join("\n");
  const dateKey = await hmac(encoder.encode("AWS4" + secretKey), day);
  const regionKey = await hmac(dateKey, region);
  const serviceKey = await hmac(regionKey, "transcribe");
  const signingKey = await hmac(serviceKey, "aws4_request");
  const signature = hex(await hmac(signingKey, stringToSign));
  return new URL(`${url.protocol}//${url.host}${url.pathname}?${canonicalQuery}&X-Amz-Signature=${signature}`);
}
