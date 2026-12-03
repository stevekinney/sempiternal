// What a run's own description says about the worker build it ran on. `workflow.describe` carries
// the Temporal response as an observation: the build is the deployment version of the run's
// versioning info, which the server leaves out until a workflow task has completed and for a run
// whose workers do not report a build.
import { z } from 'zod';

export type RunBuild = { deployment: string; buildId: string };

const text = z.string().min(1);
const versioningInfo = z.looseObject({
  deploymentVersion: z
    .looseObject({
      deploymentName: text.optional(),
      buildId: text.optional(),
    })
    .optional(),
  deployment: z
    .looseObject({ seriesName: text.optional(), buildId: text.optional() })
    .optional(),
});
const observation = z.looseObject({
  workflowExecutionInfo: z
    .looseObject({
      historyLength: z.string().optional(),
      versioningInfo: versioningInfo.optional(),
    })
    .optional(),
});

function parse(value: unknown) {
  const parsed = observation.safeParse(value);
  return parsed.success ? parsed.data.workflowExecutionInfo : undefined;
}

/** The build a run reports, or `undefined` when it reports none. */
export function buildOfObservation(value: unknown): RunBuild | undefined {
  const info = parse(value)?.versioningInfo;
  const version = info?.deploymentVersion;
  if (version?.buildId !== undefined)
    return {
      deployment: version.deploymentName ?? '',
      buildId: version.buildId,
    };
  const deployment = info?.deployment;
  if (deployment?.buildId !== undefined)
    return {
      deployment: deployment.seriesName ?? '',
      buildId: deployment.buildId,
    };
  return undefined;
}

/** How many events the run's History holds now, when the description says. */
export function historyLengthOfObservation(value: unknown): number | undefined {
  const length = parse(value)?.historyLength;
  if (length === undefined) return undefined;
  const count = Number(length);
  return Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}

export const buildKey = (build: RunBuild) =>
  `${build.deployment}\u0000${build.buildId}`;

/** The label of a build: its id, with the deployment too when the chain used more than one. */
export const buildLabel = (build: RunBuild, includeDeployment: boolean) =>
  includeDeployment && build.deployment !== ''
    ? `${build.deployment}:${build.buildId}`
    : build.buildId;
