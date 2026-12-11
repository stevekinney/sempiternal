// What a query answered, read the way a payload is read: JSON is shown, and anything else is named
// by its encoding and size and left encoded, because a payload is decoded on purpose and never
// guessed at.
import type { WirePayload } from 'sempiternal-web';

export type Answer =
  | { state: 'value'; value: unknown }
  | { state: 'encoded'; encoding: string; bytes: number }
  | { state: 'empty' };

const bytesOf = (encoded: string | undefined): Uint8Array | undefined => {
  if (encoded === undefined) return new Uint8Array();
  try {
    return Uint8Array.from(atob(encoded), (character) =>
      character.charCodeAt(0),
    );
  } catch {
    return undefined;
  }
};
const utf8 = (bytes: Uint8Array) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
};

export function answerOf(payloads: readonly WirePayload[]): Answer {
  if (payloads.length === 0) return { state: 'empty' };
  const values: unknown[] = [];
  for (const payload of payloads) {
    const encodingBytes = bytesOf(payload.metadata?.encoding);
    const data = bytesOf(payload.data);
    const encoding =
      encodingBytes === undefined ? undefined : utf8(encodingBytes);
    if (encoding === undefined || data === undefined)
      return {
        state: 'encoded',
        encoding: 'unknown',
        bytes: data?.length ?? 0,
      };
    if (encoding === 'binary/null') {
      values.push(null);
      continue;
    }
    const text = encoding === 'json/plain' ? utf8(data) : undefined;
    if (text === undefined)
      return { state: 'encoded', encoding, bytes: data.length };
    try {
      values.push(JSON.parse(text));
    } catch {
      return { state: 'encoded', encoding, bytes: data.length };
    }
  }
  return { state: 'value', value: values.length === 1 ? values[0] : values };
}
