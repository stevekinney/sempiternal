import type { WirePayload } from 'sempiternal-web';

/** The encodings whose data is plain text; anything else is left encoded. */
const textEncodings = new Set([
  'json/plain',
  'plain/text',
  'text/plain',
  'text/markdown',
]);

function decodeBase64(value: string): string | undefined {
  try {
    const binary = atob(value);
    return new TextDecoder('utf-8', { fatal: true }).decode(
      Uint8Array.from(binary, (character) => character.charCodeAt(0)),
    );
  } catch {
    return undefined;
  }
}

export type EndpointDescription =
  | { state: 'none' }
  | { state: 'text'; text: string }
  | { state: 'encoded'; encoding: string };

/**
 * An endpoint's description is a Temporal payload, not a string. A payload whose encoding says
 * plain text is read as text. Anything else stays encoded and is named by its encoding, because a
 * payload is decoded on purpose and never guessed at.
 */
export function describeDescription(
  payload: WirePayload | undefined,
): EndpointDescription {
  if (payload === undefined || payload.data === undefined)
    return { state: 'none' };
  const encoding = decodeBase64(payload.metadata?.encoding ?? '') || 'unknown';
  if (!textEncodings.has(encoding)) return { state: 'encoded', encoding };
  const text = decodeBase64(payload.data);
  if (text === undefined) return { state: 'encoded', encoding };
  if (encoding === 'json/plain') {
    try {
      const parsed: unknown = JSON.parse(text);
      return typeof parsed === 'string'
        ? parsed.trim() === ''
          ? { state: 'none' }
          : { state: 'text', text: parsed }
        : { state: 'encoded', encoding };
    } catch {
      return { state: 'encoded', encoding };
    }
  }
  return text.trim() === '' ? { state: 'none' } : { state: 'text', text };
}
