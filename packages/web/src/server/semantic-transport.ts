import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import {
  SemanticEventSchema,
  type SemanticEvent,
} from '@lostgradient/backchannel/semantic-events';
import {
  SemanticEventV2Schema,
  type SemanticEventV2,
} from '@lostgradient/backchannel/semantic-events-v2';

const batchBytes = 256 * 1024;
const eventBytes = 16 * 1024;
const responseBytes = batchBytes + 8 * 1024;
const batchEvents = 64;
const maxInlineRetryWait = 2_000;
const prefix = '{"version":1,"events":[';
const suffix = ']}';
const acknowledgementSchema = z.strictObject({
  version: z.literal(1),
  acknowledgements: z
    .array(
      z.strictObject({
        eventId: z.string(),
        status: z.enum(['accepted', 'duplicate']),
      }),
    )
    .max(batchEvents),
});
const decoder = new TextDecoder();

type PendingEvent = {
  eventId: string;
  version: 1 | 2;
  json: string;
  bytes: number;
};
type PendingBatch = {
  events: PendingEvent[];
  body: string;
  attempts: number;
};
export type SemanticTransportLoss =
  | 'invalid-event'
  | 'event-too-large'
  | 'queue-full'
  | 'rejected-batch'
  | 'retry-exhausted';
type FlushReport = { delivered: number; dropped: number; remaining: number };

async function readAcknowledgements(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return;
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > responseBytes) return;
      chunks.push(value);
    }
    const result = acknowledgementSchema.safeParse(
      JSON.parse(decoder.decode(Buffer.concat(chunks, bytes))),
    );
    return result.success ? result.data.acknowledgements : undefined;
  } catch {
    return;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

/** Explicit transport for a trusted HTTPS ingest endpoint. Each flush sends at most one batch. */
export function createNativeSemanticTransport(options: {
  endpoint: string | URL;
  token: string;
  onLoss: (reason: SemanticTransportLoss, count: number) => void;
  fetch?: typeof globalThis.fetch;
  retryDelayMs?: number;
  requestTimeoutMs?: number;
}): {
  accept(event: SemanticEvent | SemanticEventV2): boolean;
  flush(): Promise<FlushReport>;
} {
  const endpoint = new URL(options.endpoint);
  if (
    endpoint.protocol !== 'https:' ||
    endpoint.username ||
    endpoint.password
  ) {
    throw new TypeError(
      'Semantic ingest requires an HTTPS endpoint without URL credentials.',
    );
  }
  const token = options.token;
  if (!/^[A-Za-z0-9._~+/=-]+$/.test(token)) {
    throw new TypeError('Semantic ingest requires a bearer token.');
  }
  const send = options.fetch ?? globalThis.fetch;
  const retryDelayMs = options.retryDelayMs ?? 100;
  const requestTimeoutMs = options.requestTimeoutMs ?? 5_000;
  if (
    !Number.isInteger(retryDelayMs) ||
    retryDelayMs < 0 ||
    retryDelayMs > maxInlineRetryWait
  ) {
    throw new TypeError('Invalid semantic ingest retry delay.');
  }
  if (
    !Number.isInteger(requestTimeoutMs) ||
    requestTimeoutMs < 1 ||
    requestTimeoutMs > 30_000
  ) {
    throw new TypeError('Invalid semantic ingest request timeout.');
  }

  const limit = batchBytes * 2;
  const pending = new Map<string, PendingEvent>();
  let pendingBytes = 0;
  let running: Promise<FlushReport> | undefined;
  let currentBatch: PendingBatch | undefined;
  let retryNotBefore = 0;
  function reportLoss(reason: SemanticTransportLoss, count: number) {
    try {
      options.onLoss(reason, count);
    } catch {
      // A caller's notification hook cannot change Workflow or Activity behavior.
    }
  }

  function accept(event: SemanticEvent | SemanticEventV2) {
    const schema =
      event?.version === 2 ? SemanticEventV2Schema : SemanticEventSchema;
    const checked = schema.safeParse(event);
    if (!checked.success) {
      reportLoss('invalid-event', 1);
      return false;
    }
    const json = JSON.stringify(checked.data);
    const bytes = Buffer.byteLength(json);
    const eventId = checked.data.eventId;
    const existing = pending.get(eventId);
    if (existing) {
      if (existing.json === json) return true;
      reportLoss('invalid-event', 1);
      return false;
    }
    if (bytes > eventBytes) {
      reportLoss('event-too-large', 1);
      return false;
    }
    if (pending.size === batchEvents * 2 || pendingBytes + bytes > limit) {
      reportLoss('queue-full', 1);
      return false;
    }
    pending.set(eventId, {
      eventId,
      version: checked.data.version,
      json,
      bytes,
    });
    pendingBytes += bytes;
    return true;
  }

  function takeBatch(): PendingBatch | undefined {
    const events: PendingEvent[] = [];
    let bytes = prefix.length + suffix.length;
    for (const event of pending.values()) {
      // A batch holds one event revision, so a receiver that refuses one keeps the other.
      if (events[0] && event.version !== events[0].version) break;
      const nextSize = bytes + event.bytes + Number(events.length > 0);
      if (events.length === batchEvents || nextSize > batchBytes) break;
      events.push(event);
      bytes = nextSize;
    }
    if (events.length === 0) return;
    return {
      events,
      body: prefix + events.map((event) => event.json).join(',') + suffix,
      attempts: 0,
    };
  }

  async function drain(): Promise<FlushReport> {
    const idle = { delivered: 0, dropped: 0, remaining: pending.size };
    if (Date.now() < retryNotBefore) return idle;
    const batch = (currentBatch ??= takeBatch());
    if (!batch) return idle;
    let loss: SemanticTransportLoss | undefined = 'retry-exhausted';
    while (batch.attempts < 3) {
      batch.attempts++;
      let wait = retryDelayMs * batch.attempts;
      try {
        const response = await send(endpoint.href, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
          },
          body: batch.body,
          redirect: 'error',
          signal: AbortSignal.timeout(requestTimeoutMs),
        });
        if (response.status === 200) {
          const acknowledgements = await readAcknowledgements(response);
          if (
            acknowledgements?.length === batch.events.length &&
            acknowledgements.every(
              ({ eventId }, index) => eventId === batch.events[index]?.eventId,
            )
          ) {
            loss = undefined;
            break;
          }
        } else {
          await response.body?.cancel().catch(() => {});
          if (
            response.status < 500 &&
            response.status !== 408 &&
            response.status !== 429
          ) {
            loss = 'rejected-batch';
            break;
          }
          const retryAfter = response.headers.get('retry-after');
          if (retryAfter) {
            const now = Date.now();
            const deadline = /^\d+$/.test(retryAfter)
              ? now + Number(retryAfter) * 1000
              : Date.parse(retryAfter);
            if (Number.isSafeInteger(deadline)) {
              retryNotBefore = deadline;
              wait = Math.max(wait, deadline - now);
            }
          }
        }
      } catch {
        // A failed request can have committed. Keep the exact body and event IDs for retry.
      }
      if (batch.attempts === 3) break;
      if (retryNotBefore - Date.now() > maxInlineRetryWait) {
        return { delivered: 0, dropped: 0, remaining: pending.size };
      }
      if (wait > 0) await delay(Math.min(wait, maxInlineRetryWait));
    }
    for (const event of batch.events) {
      pending.delete(event.eventId);
      pendingBytes -= event.bytes;
    }
    currentBatch = undefined;
    if (loss) reportLoss(loss, batch.events.length);
    return {
      delivered: loss ? 0 : batch.events.length,
      dropped: loss ? batch.events.length : 0,
      remaining: pending.size,
    };
  }
  return {
    accept,
    flush() {
      return (running ??= Promise.resolve()
        .then(drain)
        .finally(() => {
          running = undefined;
        }));
    },
  };
}
