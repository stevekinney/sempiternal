import type { WirePayload } from 'sempiternal-web';

/** The encodings whose bytes are plain text. Anything else is left encoded and named. */
const plainEncodings = new Set(['json/plain', 'text/plain', 'plain/text']);

function decodeBase64(value: string): Uint8Array | undefined {
  try {
    return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
  } catch {
    return undefined;
  }
}

const utf8 = (bytes: Uint8Array) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
};

export type PayloadView =
  | { state: 'none' }
  | { state: 'value'; value: unknown }
  | { state: 'encoded'; encoding: string; bytes: number };

function readOne(payload: WirePayload): PayloadView | { state: 'skip' } {
  const metadata = payload.metadata ?? {};
  const encodingBytes =
    metadata.encoding === undefined
      ? undefined
      : decodeBase64(metadata.encoding);
  const encoding =
    encodingBytes === undefined ? undefined : utf8(encodingBytes);
  const data =
    payload.data === undefined ? new Uint8Array() : decodeBase64(payload.data);
  if (encoding === 'binary/null') return { state: 'value', value: null };
  if (encoding === undefined || data === undefined)
    return { state: 'encoded', encoding: 'unknown', bytes: data?.length ?? 0 };
  if (!plainEncodings.has(encoding))
    return { state: 'encoded', encoding, bytes: data.length };
  const text = utf8(data);
  if (text === undefined)
    return { state: 'encoded', encoding, bytes: data.length };
  if (encoding !== 'json/plain') return { state: 'value', value: text };
  try {
    return { state: 'value', value: JSON.parse(text) as unknown };
  } catch {
    return { state: 'encoded', encoding, bytes: data.length };
  }
}

/**
 * What to show for the payloads of an input or a result. Plain text and JSON are read, because
 * they are not encoded in any sense that needs a codec. Anything else stays encoded and is named
 * by its encoding and size, because a payload is decoded on purpose and never guessed at. One
 * payload shows as its value and several show as a list of values.
 */
export function viewPayloads(
  payloads: readonly WirePayload[] | undefined,
): PayloadView {
  if (payloads === undefined || payloads.length === 0) return { state: 'none' };
  const views = payloads.map(readOne);
  const encoded = views.find((view) => view.state === 'encoded');
  if (encoded !== undefined && encoded.state === 'encoded') return encoded;
  const values = views.flatMap((view) =>
    view.state === 'value' ? [view.value] : [],
  );
  return { state: 'value', value: values.length === 1 ? values[0] : values };
}
