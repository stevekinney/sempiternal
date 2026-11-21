import { z } from 'zod';

export type BrowserRequest =
  | { type: 'boot'; baseURL: string }
  | { type: 'run' }
  | { type: 'history'; workflowId: string; runId: string };

const runResult = z.object({
  type: z.literal('run'),
  workflowId: z.string().min(1),
  runId: z.uuid(),
  result: z.string(),
});

const eventFields = z.looseObject({
  eventId: z.string().regex(/^[1-9]\d*$/),
  eventType: z.string().regex(/^EVENT_TYPE_[A-Z0-9_]+$/),
  eventTime: z.iso.datetime(),
});

const historyEvent = z
  .string()
  .transform((raw, context): unknown => {
    try {
      return JSON.parse(raw);
    } catch {
      context.addIssue({
        code: 'custom',
        message: 'Invalid Protobuf History event JSON',
      });
      return z.NEVER;
    }
  })
  .pipe(eventFields)
  .transform((event) => ({
    id: event.eventId,
    event: event.eventType
      .slice('EVENT_TYPE_'.length)
      .toLowerCase()
      .replace(/(?:^|_)([a-z])/g, (_, letter: string) => letter.toUpperCase()),
    time: event.eventTime,
    raw: JSON.stringify(event, null, 2),
  }));

export const browserResponse = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  runResult,
  z.object({ type: z.literal('history'), events: z.array(historyEvent) }),
  z.object({ type: z.enum(['error', 'fatal']), message: z.string() }),
]);

export type RunResult = z.output<typeof runResult>;
export type HistoryEvent = z.output<typeof historyEvent>;
