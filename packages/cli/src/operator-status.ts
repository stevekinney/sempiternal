import { setTimeout as delay } from 'node:timers/promises';
import { projectStatusOperation } from 'sempiternal-web';
import type { OperationEnvelope, ProjectStatus } from 'sempiternal-web';

const statusId = projectStatusOperation.descriptor.id;

export function statusWatchOptions(
  command: string,
  flags: {
    watch?: boolean;
    'watch-samples'?: string;
    'watch-interval-ms'?: string;
    output?: string;
  },
) {
  const supplied =
    flags.watch !== undefined ||
    flags['watch-samples'] !== undefined ||
    flags['watch-interval-ms'] !== undefined ||
    flags.output === 'ndjson';
  if (!supplied) return;
  if (command !== statusId || !flags.watch)
    throw new Error(
      'Watch options require sempiternal connection status --watch.',
    );
  if (flags.output !== undefined && flags.output !== 'ndjson')
    throw new Error('Status watch uses NDJSON output.');
  const parse = (value: string, min: number, max: number, flag: string) => {
    const parsed = Number(value);
    if (
      !/^\d+$/.test(value) ||
      !Number.isSafeInteger(parsed) ||
      parsed < min ||
      parsed > max
    )
      throw new Error(
        `--${flag} must be an integer from ${min} through ${max}.`,
      );
    return parsed;
  };
  return {
    samples: parse(flags['watch-samples'] ?? '10', 1, 120, 'watch-samples'),
    intervalMs: parse(
      flags['watch-interval-ms'] ?? '1000',
      100,
      60_000,
      'watch-interval-ms',
    ),
  };
}

export async function watchProjectStatus(
  options: { samples: number; intervalMs: number },
  observe: (signal: AbortSignal) => Promise<OperationEnvelope<unknown>>,
  output: (record: unknown) => void,
  signal: AbortSignal,
) {
  let sampled = 0;
  try {
    while (sampled < options.samples && !signal.aborted) {
      const result = await observe(signal);
      if (signal.aborted) break;
      sampled++;
      output({ version: 1, type: 'sample', sequence: sampled, result });
      if (!result.ok) {
        output({ version: 1, type: 'end', state: 'failed', samples: sampled });
        return 1;
      }
      if (sampled < options.samples)
        await delay(options.intervalMs, undefined, { signal });
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  }
  output({
    version: 1,
    type: 'end',
    state: signal.aborted ? 'canceled' : 'completed',
    samples: sampled,
  });
  return signal.aborted ? 130 : 0;
}

export function formatProjectStatus(report: ProjectStatus) {
  const connection =
    report.connection.state === 'observed'
      ? report.connection.data.ok
        ? 'healthy'
        : 'unhealthy'
      : report.connection.state;
  return [
    `Namespace ${JSON.stringify(report.namespace)}`,
    `Connection ${connection}`,
    ...report.queues.map(
      ({ queue, observation }) =>
        `Task Queue ${JSON.stringify(queue.taskQueue)} — ${observation.state === 'observed' ? JSON.stringify(observation.data.summary) : observation.state}`,
    ),
    ...report.executions.map(
      ({ execution, observation }) =>
        `Workflow ${JSON.stringify(execution.workflowId)} Run ${execution.runId} — ${observation.state === 'observed' ? observation.data.status : observation.state}`,
    ),
    '',
  ].join('\n');
}
