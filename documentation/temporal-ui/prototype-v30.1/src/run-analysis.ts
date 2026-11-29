// Small derivations over a sample run, standing in for the kit's lens library.
import type { SampleEvent, SampleRun } from './sample';

type Raw = Record<string, unknown>;
const attributesOf = (event: SampleEvent): Raw => {
  const raw = event.attributes as Raw;
  const key = Object.keys(raw).find((name) => name.endsWith('EventAttributes'));
  return ((key ? raw[key] : raw.attributes) ?? {}) as Raw;
};

export function openAt(sample: SampleRun, t: number) {
  return sample.items.filter((item) => item.from <= t && item.to > t);
}
export function taskOpenAt(sample: SampleRun, t: number) {
  return sample.tasks.find((task) => task.scheduled <= t && (task.ended === null || task.ended > t)) ?? null;
}

export type CauseEntry = { kind: string; message: string; type: string; nonRetryable: boolean; source: string; stack: string };
function walk(failure: Raw | undefined): CauseEntry[] {
  const chain: CauseEntry[] = [];
  for (let current = failure; current; current = current.cause as Raw | undefined) {
    const infoKey = Object.keys(current).find((name) => name.endsWith('FailureInfo'));
    const info = (infoKey ? current[infoKey] : {}) as Raw;
    const kind = infoKey ? infoKey.replace(/FailureInfo$/, '') : 'unknown';
    const typeName = (info.type as string) || ((info.activityType as Raw)?.name as string) || ((info.workflowType as Raw)?.name as string) || '';
    chain.push({ kind, message: String(current.message ?? ''), type: typeName, nonRetryable: info.nonRetryable === true, source: String(current.source ?? ''), stack: String(current.stackTrace ?? '') });
  }
  return chain;
}
export function failureOf(sample: SampleRun) {
  const closing = sample.events.find((event) => [3, 4, 21, 27].includes(event.typeCode));
  if (!closing) return null;
  return { event: closing, chain: walk(attributesOf(closing).failure as Raw | undefined) };
}

export type PayloadEntry = { id: string; label: string; eventId: number; value: unknown; encoding: string };
export function payloadsOf(sample: SampleRun): PayloadEntry[] {
  const entries: PayloadEntry[] = [];
  const decode = (payloads: unknown): { value: unknown; encoding: string } => {
    const list = ((payloads as Raw)?.payloads ?? []) as Raw[];
    const first = list[0];
    if (!first) return { value: undefined, encoding: 'none' };
    const metadata = (first.metadata ?? {}) as Record<string, string>;
    const encoding = metadata.encoding ? atob(metadata.encoding) : 'unknown';
    try {
      return { value: JSON.parse(atob(String(first.data ?? ''))), encoding };
    } catch {
      return { value: String(first.data ?? ''), encoding };
    }
  };
  for (const event of sample.events) {
    const attributes = attributesOf(event);
    const add = (label: string, payloads: unknown) => {
      if (!payloads) return;
      const decoded = decode(payloads);
      if (decoded.value !== undefined) entries.push({ id: `${event.id}-${label}`, label, eventId: event.id, ...decoded });
    };
    if (event.typeCode === 1) add(`Workflow input, event #${event.id}`, attributes.input);
    if (event.typeCode === 2) add(`Workflow result, event #${event.id}`, attributes.result);
    if (event.typeCode === 10) add(`Input to ${(attributes.activityType as Raw)?.name}, event #${event.id}`, attributes.input);
    if (event.typeCode === 12) {
      // The completed event points at its scheduled event, which names the activity type.
      const scheduled = sample.events.find((candidate) => candidate.id === Number(attributes.scheduledEventId));
      const name = ((scheduled ? attributesOf(scheduled).activityType : undefined) as Raw | undefined)?.name ?? 'activity';
      add(`Result of ${name}, event #${event.id}`, attributes.result);
    }
    if (event.typeCode === 26) add(`Signal ${attributes.signalName}, event #${event.id}`, attributes.input);
  }
  return entries;
}

/** The retry policy's maximum attempts for an activity, from its scheduled event; 0 means unlimited. */
export function maximumAttempts(sample: SampleRun, activityName: string): number | null {
  for (const event of sample.events) {
    if (event.typeCode !== 10) continue;
    const attributes = attributesOf(event);
    if ((attributes.activityType as Raw)?.name !== activityName) continue;
    const policy = attributes.retryPolicy as Raw | undefined;
    return policy ? Number(policy.maximumAttempts ?? 0) : null;
  }
  return null;
}

/** The event that opened a timeline item: its scheduled, started or initiated event, the closest one in time. */
export function openingEventOf(sample: SampleRun, item: SampleRun['items'][number]): SampleEvent | undefined {
  const codes = item.kind === 'activity' ? [10] : item.kind === 'timer' ? [17] : [29];
  return sample.events.filter((event) => codes.includes(event.typeCode)).sort((a, b) => Math.abs(a.timeMs - item.from) - Math.abs(b.timeMs - item.from))[0];
}
