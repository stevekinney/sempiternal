// The gateway operations the deployment pages use, and nothing else. A deployment is read with
// `deployment.list`, `deployment.describe` and `deployment.describe-version`; the pinned-run counts
// come from `workflow.count`. The only changes are the ramp and the two reviewed deletes: promoting
// a version, creating a deployment or a version, naming a manager and editing a version's metadata
// are not here, because the design draws no control for them.
import {
  deploymentOperations,
  workflowOperations,
  type OperationInput,
  type OperationOutput,
} from 'sempiternal-web';

export const listDeployments = deploymentOperations.list;
export const describeDeployment = deploymentOperations.describe;
export const describeVersion = deploymentOperations.describeVersion;
export const setRamp = deploymentOperations.setRamping;
/** Named for the capability read and the plan request, which carry the operation's id. */
export const deleteDeployment = deploymentOperations.delete;
export const deleteVersion = deploymentOperations.deleteVersion;
export const countWorkflows = workflowOperations.count;

export type DeploymentSummary = OperationOutput<
  typeof listDeployments
>['entries'][number];
export type DeploymentDescription = OperationOutput<typeof describeDeployment>;
export type VersionDescription = OperationOutput<typeof describeVersion>;
export type VersionSummary =
  DeploymentDescription['workerDeploymentInfo']['versionSummaries'][number];
export type SetRampInput = OperationInput<typeof setRamp>;
