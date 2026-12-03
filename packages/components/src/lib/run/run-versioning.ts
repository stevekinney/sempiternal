// What a run's own description says about worker versioning: the deployment and build it runs on,
// whether it is pinned to that build or follows the current one, and an override somebody set.
// `workflow.describe` carries the server's response as an observation, and the override as a typed
// value; this reads both, and reports nothing the description does not hold.
import { z } from 'zod';
import type { WorkflowDescription } from './operations.js';

export type RunVersioning = {
  deployment: string | undefined;
  buildId: string | undefined;
  /** `pinned` stays on its build; `auto-upgrade` follows the current one. */
  behavior: 'pinned' | 'auto-upgrade' | undefined;
  override:
    | { type: 'none' }
    | { type: 'auto-upgrade' }
    | { type: 'pinned'; buildId: string }
    | { type: 'one-time'; buildId: string }
    | { type: 'pinned-to-current-build' }
    | { type: 'unknown' };
  /** Who set the override, when the description says. */
  overrideBy: string | undefined;
};

const text = z.string().min(1);
const versioningInfo = z.looseObject({
  behavior: z.union([z.number(), z.string()]).optional(),
  deploymentVersion: z
    .looseObject({
      deploymentName: text.optional(),
      buildId: text.optional(),
    })
    .optional(),
  deployment: z
    .looseObject({ seriesName: text.optional(), buildId: text.optional() })
    .optional(),
  versioningOverride: z.looseObject({ identity: text.optional() }).optional(),
});
const observation = z.looseObject({
  workflowExtendedInfo: z
    .looseObject({ resetRunId: text.optional() })
    .optional(),
  workflowExecutionInfo: z
    .looseObject({
      historyLength: z.string().optional(),
      versioningInfo: versioningInfo.optional(),
    })
    .optional(),
});

function infoOf(value: unknown) {
  const parsed = observation.safeParse(value);
  return parsed.success ? parsed.data.workflowExecutionInfo : undefined;
}

// Temporal's VersioningBehavior: 1 is pinned, 2 is auto-upgrade. Names arrive when the server
// serialises enums as strings.
const behaviorOf = (value: number | string | undefined) => {
  if (value === 1 || value === 'VERSIONING_BEHAVIOR_PINNED') return 'pinned';
  if (value === 2 || value === 'VERSIONING_BEHAVIOR_AUTO_UPGRADE')
    return 'auto-upgrade';
  return undefined;
};

export function versioningOf(
  description: Pick<WorkflowDescription, 'observation' | 'versioningOverride'>,
): RunVersioning {
  const info = infoOf(description.observation)?.versioningInfo;
  const version = info?.deploymentVersion;
  const legacy = info?.deployment;
  const deployment = version?.deploymentName ?? legacy?.seriesName;
  const buildId = version?.buildId ?? legacy?.buildId;
  const typed = description.versioningOverride;
  const override: RunVersioning['override'] =
    typed.type === 'pinned'
      ? { type: 'pinned', buildId: typed.version.buildId }
      : typed.type === 'one-time'
        ? { type: 'one-time', buildId: typed.version.buildId }
        : typed.type === 'auto-upgrade'
          ? { type: 'auto-upgrade' }
          : typed.type === 'existing-pin'
            ? { type: 'pinned-to-current-build' }
            : typed.type === 'unknown'
              ? { type: 'unknown' }
              : { type: 'none' };
  return {
    deployment,
    buildId,
    behavior: behaviorOf(info?.behavior),
    override,
    overrideBy:
      override.type === 'none' ? undefined : info?.versioningOverride?.identity,
  };
}

/** How many events the run's History holds now, when the description says. */
export function historyLengthOf(
  description: Pick<WorkflowDescription, 'observation'>,
): number | undefined {
  const length = infoOf(description.observation)?.historyLength;
  if (length === undefined) return undefined;
  const count = Number(length);
  return Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}

/** The run a reset of this run started, when the description says. */
export function resetRunIdOf(
  description: Pick<WorkflowDescription, 'observation'>,
): string | undefined {
  const parsed = observation.safeParse(description.observation);
  if (!parsed.success) return undefined;
  const { resetRunId: reset } = parsed.data.workflowExtendedInfo ?? {};
  return reset;
}
