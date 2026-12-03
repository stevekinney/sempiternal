// The worker-version change: the four overrides the gateway takes, what each means for the next
// workflow task, and what `workflow.describe` must show for the page to say it saw the change.
import type { RunVersioning } from '../../../lib/run/run-versioning.js';
import type { VersionOverride } from '../operations.js';

export type OverrideType = 'pinned' | 'one-time' | 'auto-upgrade' | 'clear';

export const needsBuild = (type: OverrideType) =>
  type === 'pinned' || type === 'one-time';

export type Preview = {
  /** The build the next workflow task runs on after the change. */
  next: string | undefined;
  /** One sentence of consequence. */
  after: string;
};

/** What each kind of override does, as one sentence and the build the next workflow task uses. */
export function previewOf(
  type: OverrideType,
  build: string | undefined,
  version: RunVersioning,
  current: string | undefined,
): Preview {
  switch (type) {
    case 'pinned':
      return {
        next: build,
        after: `Stays on ${build ?? 'that build'} until it closes, whatever the deployment routes.`,
      };
    case 'one-time':
      return {
        next: build,
        after:
          version.behavior === 'pinned'
            ? `Moves once, then stays pinned to ${build ?? 'that build'}.`
            : 'Moves once, then follows the current build again.',
      };
    case 'auto-upgrade':
      return {
        next: current,
        after: 'Follows whichever build is current, on every workflow task.',
      };
    case 'clear':
      return {
        next: version.behavior === 'pinned' ? version.buildId : current,
        after: `Goes back to the behavior the worker declared: ${version.behavior ?? 'not reported'}.`,
      };
  }
}

/** The gateway's override for a choice, or `undefined` while a build is needed and none is chosen. */
export function overrideOf(
  type: OverrideType,
  deployment: string | undefined,
  build: string | undefined,
): VersionOverride | undefined {
  if (type === 'clear') return { type: 'clear' };
  if (type === 'auto-upgrade') return { type: 'auto-upgrade' };
  if (deployment === undefined || build === undefined) return undefined;
  return { type, deployment, buildId: build };
}

/**
 * Whether a description shows what the override asked for. A one-time move is seen once it has
 * cleared itself, which happens when a workflow task runs on the build.
 */
export function showsOverride(
  type: OverrideType,
  build: string | undefined,
  version: RunVersioning,
): boolean {
  const { override } = version;
  switch (type) {
    case 'pinned':
      return override.type === 'pinned' && override.buildId === build;
    case 'auto-upgrade':
      return override.type === 'auto-upgrade';
    case 'clear':
      return override.type === 'none';
    case 'one-time':
      return override.type === 'none' && version.buildId === build;
  }
}

/** The words of an override as the Now line says them. */
export function overrideText(version: RunVersioning): string {
  const { override } = version;
  switch (override.type) {
    case 'none':
      return 'No override';
    case 'auto-upgrade':
      return 'Override: upgrade automatically';
    case 'pinned':
      return `Override: pinned to ${override.buildId}`;
    case 'one-time':
      return `Override: move once to ${override.buildId}`;
    case 'pinned-to-current-build':
      return 'Override: pinned to its current build';
    case 'unknown':
      return 'Override: not recognised';
  }
}

/** Whether a poller of the task queue is on a build, from what the poller's own record says. */
export function pollerBuild(observation: unknown): string | undefined {
  if (typeof observation !== 'object' || observation === null) return undefined;
  const record = observation as Record<string, unknown>;
  const options = record.deploymentOptions ?? record.workerVersionCapabilities;
  if (typeof options !== 'object' || options === null) return undefined;
  const build = (options as { buildId?: unknown }).buildId;
  return typeof build === 'string' && build !== '' ? build : undefined;
}
