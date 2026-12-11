// The gateway operations the Actions tab uses, and nothing else. Changing a run's priority is not
// here: the design draws no control for it. A reset goes through its own plan operations; cancel,
// terminate and delete go through `plan.prepare` or the host's direct path; pause, resume and the
// version change are direct commands with a read-back from the run's description.
import {
  deploymentOperations,
  resetPlanOperations,
  workerOperations,
  workflowControlOperations,
  workflowOperations,
  type OperationInput,
  type OperationOutput,
} from 'sempiternal-web';

export const discoverResetPoints = resetPlanOperations.discover;
export const resetWorkflow = workflowOperations.reset;
export const cancelWorkflow = workflowOperations.requestCancellation;
export const terminateWorkflow = workflowOperations.terminate;
export const deleteWorkflow = workflowControlOperations.delete;
export const pauseWorkflow = workflowControlOperations.pause;
export const resumeWorkflow = workflowControlOperations.resume;
export const changeVersion = workflowControlOperations.changeVersion;
export const readHistory = workflowOperations.history;
export const exportHistory = workflowOperations.exportHistory;
export const exportDiagnosticHistory =
  workflowOperations.exportDiagnosticHistory;
export const describeDeployment = deploymentOperations.describe;
export const readQueueSection = workerOperations.queueSection;

export type ResetPoints = OperationOutput<typeof discoverResetPoints>;
export type ResetPoint = ResetPoints['points'][number];
export type DeploymentDescription = OperationOutput<typeof describeDeployment>;
export type VersionOverride = OperationInput<typeof changeVersion>['override'];
