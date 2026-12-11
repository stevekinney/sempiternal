// The routing, limits and partitions of one queue and task type: the facts beside the statistics,
// as the `task-queue.section` routing and configuration sections and `task-queue.partitions` say them.
import type { DescriptionListItem } from '@lostgradient/cinder';
import type { OperationOutput, TaskQueueSection } from 'sempiternal-web';
import type { readPartitions } from '../operations.js';
import { rateText, type QueueTaskType } from './queue-facts.js';

type Routing = TaskQueueSection<'routing'>;
type Configuration = TaskQueueSection<'configuration'>;
type Partitions = OperationOutput<typeof readPartitions>;
type Target = Routing['current'];

/** Read result of one section that may be absent or refused, so the rail says each fact once. */
export type Part<Value> =
  | { state: 'loading' }
  | { state: 'ready'; value: Value }
  | { state: 'failed'; code: string };

export type ConfigurationInput = {
  routing: Part<Routing>;
  configuration: Part<Configuration>;
  partitions: Part<Partitions>;
  taskType: QueueTaskType;
  /** The page of a deployment version, when the host has one. */
  versionHref: (deployment: string, buildId: string) => string | undefined;
  deploymentHref: (deployment: string) => string | undefined;
};

const unread = (code: string) =>
  ({ type: 'empty', label: `Not read, ${code}` }) as const;
const unreported = { type: 'empty', label: 'Not reported' } as const;

export function targetWords(target: Target): string {
  return target.type === 'unversioned'
    ? 'Unversioned'
    : target.type === 'legacy-version'
      ? target.version
      : `${target.deployment}/${target.buildId}`;
}

function routingItems(
  routing: Part<Routing>,
  input: ConfigurationInput,
): DescriptionListItem[] {
  if (routing.state === 'loading') return [];
  if (routing.state === 'failed')
    return [{ term: 'Deployment', definition: unread(routing.code) }];
  const { current, ramp } = routing.value;
  const items: DescriptionListItem[] = [];
  if (current.type === 'unversioned')
    items.push({
      term: 'Deployment',
      definition: {
        type: 'empty',
        label: 'None, its workers are not versioned',
      },
    });
  else if (current.type === 'legacy-version')
    items.push({
      term: 'Current version',
      definition: { type: 'code', value: current.version },
    });
  else {
    const deployment = input.deploymentHref(current.deployment);
    const version = input.versionHref(current.deployment, current.buildId);
    items.push({
      term: 'Deployment',
      definition: { type: 'code', value: current.deployment },
      ...(deployment === undefined ? {} : { href: deployment }),
    });
    items.push({
      term: 'Current version',
      definition: { type: 'code', value: current.buildId },
      ...(version === undefined ? {} : { href: version }),
    });
  }
  if (current.type !== 'unversioned') {
    if (ramp.type === 'inactive')
      items.push({
        term: 'Ramp',
        definition: { type: 'empty', label: 'None' },
      });
    else {
      const href =
        ramp.target.type === 'version'
          ? input.versionHref(ramp.target.deployment, ramp.target.buildId)
          : undefined;
      items.push({
        term: 'Ramp',
        definition: { type: 'code', value: targetWords(ramp.target) },
        note: `at ${rateText(ramp.percentage)}%`,
        ...(href === undefined ? {} : { href }),
      });
    }
  }
  return items;
}

/** How many partitions the queue has for the page's task type; Nexus queues report none. */
export function partitionWords(
  partitions: Partitions,
  taskType: QueueTaskType,
): string | undefined {
  if (taskType === 'nexus') return undefined;
  const count = (
    taskType === 'activity'
      ? partitions.activityTaskQueuePartitions
      : partitions.workflowTaskQueuePartitions
  ).length;
  return count === 0 ? undefined : String(count);
}

export function configurationItems(
  input: ConfigurationInput,
): DescriptionListItem[] {
  const items = routingItems(input.routing, input);
  const { configuration, partitions } = input;
  if (configuration.state === 'failed')
    items.push({ term: 'Rate limit', definition: unread(configuration.code) });
  else if (configuration.state === 'ready') {
    const value = configuration.value;
    if (value.state === 'unreported')
      items.push({ term: 'Rate limit', definition: unreported });
    else {
      const effective = value.effectiveRateLimit;
      const configured = value.configuration.queueRateLimit;
      items.push({
        term: 'Rate limit',
        definition:
          effective !== undefined
            ? `${rateText(effective.requestsPerSecond)} per second`
            : configured.mode === 'limited'
              ? `${rateText(configured.requestsPerSecond)} per second`
              : { type: 'empty', label: 'None configured' },
      });
      const overrides = Object.keys(
        value.configuration.fairnessWeightOverrides,
      ).length;
      items.push({
        term: 'Fairness',
        definition:
          overrides === 0
            ? { type: 'empty', label: 'No weight overrides' }
            : `${overrides} weight ${overrides === 1 ? 'override' : 'overrides'}`,
      });
    }
  }
  if (partitions.state === 'failed')
    items.push({ term: 'Partitions', definition: unread(partitions.code) });
  else if (partitions.state === 'ready') {
    const words = partitionWords(partitions.value, input.taskType);
    items.push({
      term: 'Partitions',
      definition: words === undefined ? unreported : words,
    });
  }
  return items;
}
