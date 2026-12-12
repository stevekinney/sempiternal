// What pressing `Decode with codec` did to one payload. The call is sent on the press and never
// again by the page itself (a second press, after a refusal, is a second call the person chose),
// and the answer is read as far as the page may: a payload is shown only once its location in the
// answer is the one that was asked for, and one larger than the inline limit is named, not drawn.

import type { OperationError, WirePayload } from 'sempiternal-web';
import type { CapabilityKind } from '../../../lib/capability.js';
import {
  byteSize,
  fieldPathOf,
  inlineLimitBytes,
  readingOf,
  type PayloadReading,
  type RecordedPayload,
} from '../../../lib/run/payload-list.js';

export type Attempt =
  | { state: 'decoding' }
  | { state: 'decoded'; reading: PayloadReading | undefined; bytes: number }
  | {
      state: 'refused';
      code: OperationError['code'];
    }
  | { state: 'failed'; code: OperationError['code']; message: string }
  | { state: 'held-back'; kind: CapabilityKind; code: OperationError['code'] };

/** The refusals the codec or the host's authorization makes, as opposed to a call that failed. */
export const refusalCodes: ReadonlySet<string> = new Set([
  'FORBIDDEN',
  'UNAUTHENTICATED',
]);

/** The codes that say the host does not offer decoding here, with the reason each gives. */
export const heldBackKinds: Partial<
  Record<OperationError['code'], CapabilityKind>
> = {
  UNSUPPORTED: 'unsupported',
  DISABLED: 'disabled',
  CAPABILITY_UNKNOWN: 'unknown',
};

/** What an operation error means for decoding. */
export function attemptOf(error: OperationError): Attempt {
  if (refusalCodes.has(error.code))
    return { state: 'refused', code: error.code };
  const kind = heldBackKinds[error.code];
  if (kind !== undefined) return { state: 'held-back', kind, code: error.code };
  return { state: 'failed', code: error.code, message: error.message };
}

/** What the codec returned, read the way a recorded payload is. */
export function decodedAttempt(decoded: WirePayload): Attempt {
  const bytes = byteSize(decoded);
  const reading = readingOf(decoded);
  return {
    state: 'decoded',
    reading:
      reading?.state === 'plain' && bytes > inlineLimitBytes
        ? { state: 'too-large', encoding: reading.encoding }
        : reading,
    bytes,
  };
}

/** Whether the answer is for the payload that was asked about: the same place in the same event. */
export function sameLocation(
  asked: Pick<RecordedPayload, 'eventType' | 'field' | 'index'>,
  answered: readonly (string | number)[],
): boolean {
  const path = fieldPathOf(asked);
  return (
    path.length === answered.length &&
    path.every((part, position) => answered[position] === part)
  );
}
