// A stack trace comes back as payloads. Plain text and JSON are read; anything else is named by its
// encoding and size and left encoded, because a payload is decoded on purpose and never guessed at.
import type { WirePayload } from 'sempiternal-web';

const plain = new Set(['json/plain', 'text/plain', 'plain/text']);

function bytesOf(encoded: string | undefined): Uint8Array | undefined {
  if (encoded === undefined) return new Uint8Array();
  try {
    return Uint8Array.from(atob(encoded), (character) =>
      character.charCodeAt(0),
    );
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

export type PayloadText =
  | { state: 'text'; text: string }
  | { state: 'encoded'; encoding: string; bytes: number }
  | { state: 'none' };

/** The text of a result's payloads, or the encoding that keeps it from being read. */
export function textOfPayloads(
  payloads: readonly WirePayload[] | undefined,
): PayloadText {
  if (payloads === undefined || payloads.length === 0) return { state: 'none' };
  const parts: string[] = [];
  for (const payload of payloads) {
    const encodingBytes = bytesOf(payload.metadata?.encoding);
    const encoding =
      encodingBytes === undefined ? undefined : utf8(encodingBytes);
    const data = bytesOf(payload.data);
    if (encoding === undefined || data === undefined)
      return {
        state: 'encoded',
        encoding: 'unknown',
        bytes: data?.length ?? 0,
      };
    if (!plain.has(encoding))
      return { state: 'encoded', encoding, bytes: data.length };
    const text = utf8(data);
    if (text === undefined)
      return { state: 'encoded', encoding, bytes: data.length };
    if (encoding === 'json/plain') {
      try {
        const value: unknown = JSON.parse(text);
        parts.push(
          typeof value === 'string' ? value : JSON.stringify(value, null, 2),
        );
        continue;
      } catch {
        return { state: 'encoded', encoding, bytes: data.length };
      }
    }
    parts.push(text);
  }
  return { state: 'text', text: parts.join('\n') };
}
