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

const historyEvent = z.object({
  id: z.string().regex(/^[1-9]\d*$/),
  event: z.string().min(1),
  time: z.iso.datetime(),
  raw: z.string(),
});

export const browserResponse = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  runResult,
  z.object({ type: z.literal('history'), events: z.array(historyEvent) }),
  z.object({ type: z.enum(['error', 'fatal']), message: z.string() }),
]);

export type RunResult = z.output<typeof runResult>;
export type HistoryEvent = z.output<typeof historyEvent>;
