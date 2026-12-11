// What the deployments list says about one deployment, from its listing and, where the page read
// it, its description. The listing names the routing; which versions are draining is in the
// description only.
import type { OperationError } from 'sempiternal-web';
import type {
  DeploymentDescription,
  DeploymentSummary,
} from '../../deployments/operations.js';

export type Detail =
  | { kind: 'read'; description: DeploymentDescription }
  | { kind: 'failed'; error: OperationError };

export type DeploymentRow = {
  id: string;
  name: string;
  /** The current version's build, or the words for a routing that names none. */
  current: string;
  /** Whether `current` is a build (set in monospace) and not words. */
  currentIsBuild: boolean;
  ramping: { build: string; percentage: number } | undefined;
  /** The builds still draining, from the description. */
  draining: string[];
  /** The build the row's link opens: the ramping one, else the current one, else the first listed. */
  linkBuild: string | undefined;
  /** The code the description was refused with, when only the listing is known. */
  unread: string | undefined;
};

type Routing = DeploymentSummary['routing'];

function currentOf(routing: Routing): Pick<
  DeploymentRow,
  'current' | 'currentIsBuild'
> & {
  build: string | undefined;
} {
  const { current } = routing;
  if (current.type === 'version')
    return {
      current: current.buildId,
      currentIsBuild: true,
      build: current.buildId,
    };
  if (current.type === 'legacy-version')
    return { current: current.version, currentIsBuild: true, build: undefined };
  return { current: 'Unversioned', currentIsBuild: false, build: undefined };
}

/** One row from a listing and what reading its description gave. */
export function deploymentRow(
  summary: DeploymentSummary,
  detail: Detail,
): DeploymentRow {
  const routing =
    detail.kind === 'read' ? detail.description.routing : summary.routing;
  const current = currentOf(routing);
  const ramping =
    routing.ramp.type === 'active' && routing.ramp.target.type === 'version'
      ? {
          build: routing.ramp.target.buildId,
          percentage: routing.ramp.percentage,
        }
      : undefined;
  const summaries =
    detail.kind === 'read'
      ? detail.description.workerDeploymentInfo.versionSummaries
      : [];
  return {
    id: summary.name,
    name: summary.name,
    current: current.current,
    currentIsBuild: current.currentIsBuild,
    ramping,
    draining: summaries
      .filter((version) => version.status === 'draining')
      .map((version) => version.deploymentVersion.buildId),
    linkBuild:
      ramping?.build ??
      current.build ??
      summaries[0]?.deploymentVersion.buildId,
    unread: detail.kind === 'failed' ? detail.error.code : undefined,
  };
}
