/** Explicit correspondence between released RPCs and installed operation IDs. */
export const rpcImplementations: Record<string, string> = {
  UpdateTaskQueueConfig: 'task-queue.change-configuration',
  UpdateWorkerDeploymentVersionMetadata: 'deployment.update-version-metadata',
  ListArchivedWorkflowExecutions: 'archival.workflow-search',
  AddSearchAttributes: 'namespace.add-search-attributes',
  RemoveSearchAttributes: 'namespace.remove-search-attributes',
  DeleteNamespace: 'namespace.delete',
  AddOrUpdateRemoteCluster: 'cluster.connect',
  ListClusters: 'cluster.list',
  RemoveRemoteCluster: 'cluster.remove',
  DescribeWorkflowExecution:
    'workflow.describe, workflow.prepare-reset, attached-nexus.describe',
  ListWorkflowExecutions: 'workflow.search',
  CountWorkflowExecutions: 'workflow.count',
  GetWorkflowExecutionHistory:
    'history.page, history.follow, history.export, history.export-diagnostic, workflow.prepare-reset, attached-nexus.describe, workflow.result, workflow.trace',
  GetWorkflowExecutionHistoryReverse: 'history.reverse-page',
  StartWorkflowExecution: 'workflow.start',
  SignalWithStartWorkflowExecution: 'workflow.signal-with-start',
  QueryWorkflow: 'workflow.query, workflow.metadata, workflow.stack-trace',
  SignalWorkflowExecution: 'workflow.signal',
  UpdateWorkflowExecution: 'workflow.update',
  ExecuteMultiOperation: 'workflow.update-with-start',
  PollWorkflowExecutionUpdate: 'workflow.poll-update',
  RequestCancelWorkflowExecution: 'workflow.request-cancellation',
  TerminateWorkflowExecution: 'workflow.terminate',
  ResetWorkflowExecution: 'workflow.reset',
  PauseWorkflowExecution: 'workflow.pause',
  UnpauseWorkflowExecution: 'workflow.resume',
  DeleteWorkflowExecution: 'workflow.delete',
  UpdateWorkflowExecutionOptions:
    'workflow.change-priority, workflow.change-version',
  DescribeTaskQueue: 'task-queue.section',
  ListTaskQueuePartitions: 'task-queue.partitions',
  ListWorkers: 'worker.list',
  CountWorkers: 'worker.count',
  DescribeWorker: 'worker.describe',
  UpdateWorkerConfig: 'worker.update-configuration',
  ListWorkerDeployments: 'deployment.list',
  DescribeWorkerDeployment: 'deployment.describe',
  DescribeWorkerDeploymentVersion: 'deployment.describe-version',
  CreateWorkerDeployment: 'deployment.create',
  CreateWorkerDeploymentVersion: 'deployment.create-version',
  DeleteWorkerDeployment: 'deployment.delete',
  DeleteWorkerDeploymentVersion: 'deployment.delete-version',
  SetWorkerDeploymentManager: 'deployment.set-manager',
  SetWorkerDeploymentCurrentVersion: 'deployment.set-current',
  SetWorkerDeploymentRampingVersion: 'deployment.set-ramping',
  StartActivityExecution: 'standalone-activity.start',
  DescribeActivityExecution: 'standalone-activity.describe',
  PollActivityExecution: 'standalone-activity.result',
  ListActivityExecutions: 'standalone-activity.list',
  CountActivityExecutions: 'standalone-activity.count',
  RequestCancelActivityExecution: 'standalone-activity.cancel',
  TerminateActivityExecution: 'standalone-activity.terminate',
  DeleteActivityExecution: 'standalone-activity.delete',
  RecordActivityTaskHeartbeat: 'attached-activity.heartbeat',
  RecordActivityTaskHeartbeatById: 'attached-activity.heartbeat',
  RespondActivityTaskCompleted: 'attached-activity.complete',
  RespondActivityTaskCompletedById: 'attached-activity.complete',
  PauseActivityExecution: 'standalone-activity.pause',
  UnpauseActivityExecution: 'standalone-activity.resume',
  ResetActivityExecution: 'standalone-activity.reset',
  UpdateActivityExecutionOptions: 'standalone-activity.update-options',
  PauseActivity: 'attached-activity.pause',
  UnpauseActivity: 'attached-activity.resume',
  ResetActivity: 'attached-activity.reset',
  UpdateActivityOptions: 'attached-activity.update-options',
  RespondActivityTaskFailed: 'attached-activity.fail',
  RespondActivityTaskFailedById: 'attached-activity.fail',
  RespondActivityTaskCanceled: 'attached-activity.report-cancellation',
  RespondActivityTaskCanceledById: 'attached-activity.report-cancellation',
  CreateNexusEndpoint: 'nexus-endpoint.create',
  ListNexusEndpoints: 'nexus-endpoint.list',
  GetNexusEndpoint: 'nexus-endpoint.describe',
  UpdateNexusEndpoint: 'nexus-endpoint.update',
  DeleteNexusEndpoint: 'nexus-endpoint.delete',
  StartNexusOperationExecution: 'standalone-nexus.start',
  DescribeNexusOperationExecution: 'standalone-nexus.describe',
  ListNexusOperationExecutions: 'standalone-nexus.list',
  CountNexusOperationExecutions: 'standalone-nexus.count',
  PollNexusOperationExecution: 'standalone-nexus.result',
  RequestCancelNexusOperationExecution: 'standalone-nexus.cancel',
  TerminateNexusOperationExecution: 'standalone-nexus.terminate',
  DeleteNexusOperationExecution: 'standalone-nexus.delete',
  DescribeNamespace: 'namespace.describe',
  ListNamespaces: 'namespace.list',
  ListSearchAttributes: 'namespace.search-attributes',
  RegisterNamespace: 'namespace.register',
  UpdateNamespace: 'namespace.update',
  GetSystemInfo: 'server.system-info, advanced.system-info',
  GetClusterInfo: 'server.cluster-info',
  GetSearchAttributes:
    'server.index-search-attributes, advanced.search-attributes',
  GetWorkerBuildIdCompatibility: 'task-queue.build-id-compatibility',
  GetWorkerVersioningRules: 'task-queue.versioning-rules',
  GetWorkerTaskReachability: 'task-queue.build-id-reachability',
  UpdateWorkerBuildIdCompatibility: 'task-queue.update-build-id-compatibility',
  UpdateWorkerVersioningRules: 'task-queue.update-versioning-rules',
  DescribeWorkflowRule: 'workflow-rule.describe',
  ListWorkflowRules: 'workflow-rule.list',
  CreateWorkflowRule: 'workflow-rule.create',
  DeleteWorkflowRule: 'workflow-rule.delete',
  TriggerWorkflowRule: 'workflow-rule.trigger',
  DescribeSchedule: 'schedule.describe',
  ListScheduleMatchingTimes: 'schedule.matching-times',
  ListSchedules: 'schedule.list',
  CountSchedules: 'schedule.count',
  CreateSchedule: 'schedule.create',
  UpdateSchedule: 'schedule.update',
  PatchSchedule: 'schedule.patch',
  DeleteSchedule: 'schedule.delete',
  DescribeBatchOperation: 'batch.describe',
  ListBatchOperations: 'batch.list',
  StartBatchOperation: 'batch.start',
  StopBatchOperation: 'batch.stop',
};

const fixtureOperations: Record<string, string> = {
  AddOrUpdateRemoteCluster: 'fixtures/temporal/operator-parity.ts',
  ListClusters: 'fixtures/temporal/operator-parity.ts',
  RemoveRemoteCluster: 'fixtures/temporal/operator-parity.ts',
  UpdateWorkerConfig: 'fixtures/temporal/versioning.ts (unsupported)',
  CreateWorkerDeployment: 'fixtures/temporal/versioning.ts',
  CreateWorkerDeploymentVersion: 'fixtures/temporal/versioning.ts',
  ListWorkerDeployments: 'fixtures/temporal/versioning.ts',
  DescribeWorkerDeployment: 'fixtures/temporal/versioning.ts',
  DescribeWorkerDeploymentVersion: 'fixtures/temporal/versioning.ts',
  UpdateWorkerDeploymentVersionMetadata: 'fixtures/temporal/versioning.ts',
  SetWorkerDeploymentCurrentVersion: 'fixtures/temporal/versioning.ts',
  SetWorkerDeploymentRampingVersion: 'fixtures/temporal/versioning.ts',
  UpdateWorkflowExecutionOptions: 'fixtures/temporal/versioning.ts',
  DeleteWorkerDeployment: 'fixtures/temporal/versioning.ts',
  DeleteWorkerDeploymentVersion: 'fixtures/temporal/versioning.ts',
  SetWorkerDeploymentManager: 'fixtures/temporal/versioning.ts',
  DescribeWorkflowExecution: 'fixtures/temporal/workflow-assertions.ts',
  ListWorkflowExecutions:
    'fixtures/temporal/visibility-assertions.ts, fixtures/temporal/workflow-assertions.ts, fixtures/temporal/task-issue-assertions.ts',
  CountWorkflowExecutions: 'fixtures/temporal/visibility-assertions.ts',
  GetWorkflowExecutionHistory:
    'fixtures/temporal/workflow-assertions.ts, fixtures/temporal/workflow-relationship-assertions.ts, fixtures/temporal/stress.ts, fixtures/temporal/archival-assertions.ts, fixtures/temporal/workflow-result-parity.ts, fixtures/temporal/operator-diagnostics-parity.ts',
  ListArchivedWorkflowExecutions: 'fixtures/temporal/archival-assertions.ts',
  DescribeNamespace:
    'fixtures/temporal/operational-assertions.ts, fixtures/temporal/archival-assertions.ts',
  ListNamespaces: 'fixtures/temporal/operational-assertions.ts',
  RegisterNamespace:
    'fixtures/temporal/operational-assertions.ts, fixtures/temporal/archival-assertions.ts',
  UpdateNamespace: 'fixtures/temporal/archival-assertions.ts',
  DeleteNamespace: 'fixtures/temporal/operational-assertions.ts',
  AddSearchAttributes: 'fixtures/temporal/operational-assertions.ts',
  RemoveSearchAttributes: 'fixtures/temporal/operational-assertions.ts',
  GetWorkflowExecutionHistoryReverse:
    'fixtures/temporal/workflow-assertions.ts',
  StartWorkflowExecution:
    'fixtures/temporal/workflow-assertions.ts, fixtures/temporal/workflow-relationship-assertions.ts',
  RequestCancelWorkflowExecution: 'fixtures/temporal/workflow-lifecycle.ts',
  TerminateWorkflowExecution:
    'fixtures/temporal/workflow-lifecycle.ts, fixtures/temporal/workflow-relationship-assertions.ts, fixtures/temporal/visibility-assertions.ts',
  DeleteWorkflowExecution: 'fixtures/temporal/operational-assertions.ts',
  PauseWorkflowExecution: 'fixtures/temporal/workflow-lifecycle.ts',
  UnpauseWorkflowExecution: 'fixtures/temporal/workflow-lifecycle.ts',
  SignalWithStartWorkflowExecution: 'fixtures/temporal/workflow-lifecycle.ts',
  QueryWorkflow:
    'fixtures/temporal/held-update-assertions.ts, fixtures/temporal/workflow-stream-assertions.ts, fixtures/temporal/operator-diagnostics-parity.ts',
  SignalWorkflowExecution:
    'fixtures/temporal/workflow-assertions.ts, fixtures/temporal/held-update-assertions.ts',
  UpdateWorkflowExecution:
    'fixtures/temporal/held-update-assertions.ts, fixtures/temporal/workflow-stream-assertions.ts',
  ExecuteMultiOperation: 'fixtures/temporal/held-update-assertions.ts',
  PollWorkflowExecutionUpdate:
    'fixtures/temporal/held-update-assertions.ts, fixtures/temporal/workflow-stream-assertions.ts',
  ResetWorkflowExecution: 'fixtures/temporal/workflow-assertions.ts',
  DescribeTaskQueue:
    'fixtures/temporal/operational-assertions.ts, fixtures/temporal/fairness-assertions.ts, fixtures/temporal/worker-lifecycle-assertions.ts',
  ListTaskQueuePartitions: 'fixtures/temporal/fairness-assertions.ts',
  UpdateTaskQueueConfig: 'fixtures/temporal/fairness-assertions.ts',
  ListWorkers:
    'fixtures/temporal/versioning.ts, fixtures/temporal/worker-lifecycle-assertions.ts',
  CountWorkers: 'fixtures/temporal/versioning.ts',
  DescribeWorker: 'fixtures/temporal/worker-lifecycle-assertions.ts',
  StartActivityExecution: 'fixtures/temporal/standalone-activity-assertions.ts',
  DescribeActivityExecution:
    'fixtures/temporal/standalone-activity-assertions.ts',
  PollActivityExecution: 'fixtures/temporal/standalone-activity-assertions.ts',
  ListActivityExecutions: 'fixtures/temporal/standalone-activity-assertions.ts',
  CountActivityExecutions:
    'fixtures/temporal/standalone-activity-assertions.ts',
  RequestCancelActivityExecution:
    'fixtures/temporal/standalone-activity-assertions.ts',
  TerminateActivityExecution:
    'fixtures/temporal/standalone-activity-assertions.ts',
  DeleteActivityExecution:
    'fixtures/temporal/standalone-activity-assertions.ts',
  PauseActivityExecution: 'fixtures/temporal/standalone-activity-assertions.ts',
  UnpauseActivityExecution:
    'fixtures/temporal/standalone-activity-assertions.ts',
  ResetActivityExecution: 'fixtures/temporal/standalone-activity-assertions.ts',
  UpdateActivityExecutionOptions:
    'fixtures/temporal/standalone-activity-assertions.ts',
  RecordActivityTaskHeartbeat:
    'fixtures/temporal/attached-activity-assertions.ts',
  RecordActivityTaskHeartbeatById:
    'fixtures/temporal/attached-activity-assertions.ts',
  RespondActivityTaskCompleted:
    'fixtures/temporal/attached-activity-assertions.ts',
  RespondActivityTaskCompletedById:
    'fixtures/temporal/attached-activity-assertions.ts',
  PauseActivity: 'fixtures/temporal/attached-activity-assertions.ts',
  UnpauseActivity: 'fixtures/temporal/attached-activity-assertions.ts',
  ResetActivity: 'fixtures/temporal/attached-activity-assertions.ts',
  UpdateActivityOptions: 'fixtures/temporal/attached-activity-assertions.ts',
  RespondActivityTaskFailed:
    'fixtures/temporal/attached-activity-assertions.ts',
  RespondActivityTaskFailedById:
    'fixtures/temporal/attached-activity-assertions.ts',
  RespondActivityTaskCanceled:
    'fixtures/temporal/attached-activity-assertions.ts',
  RespondActivityTaskCanceledById:
    'fixtures/temporal/attached-activity-assertions.ts',
  CreateNexusEndpoint: 'fixtures/temporal/nexus-assertions.ts',
  ListNexusEndpoints: 'fixtures/temporal/nexus-assertions.ts',
  GetNexusEndpoint: 'fixtures/temporal/nexus-assertions.ts',
  UpdateNexusEndpoint: 'fixtures/temporal/nexus-assertions.ts',
  DeleteNexusEndpoint: 'fixtures/temporal/nexus-assertions.ts',
  StartNexusOperationExecution:
    'fixtures/temporal/nexus-assertions.ts, fixtures/temporal/standalone-nexus-assertions.ts',
  DescribeNexusOperationExecution:
    'fixtures/temporal/nexus-assertions.ts, fixtures/temporal/standalone-nexus-assertions.ts',
  PollNexusOperationExecution:
    'fixtures/temporal/standalone-nexus-assertions.ts',
  CountNexusOperationExecutions:
    'fixtures/temporal/standalone-nexus-assertions.ts',
  ListNexusOperationExecutions:
    'fixtures/temporal/standalone-nexus-assertions.ts',
  RequestCancelNexusOperationExecution:
    'fixtures/temporal/standalone-nexus-assertions.ts',
  TerminateNexusOperationExecution: 'fixtures/temporal/nexus-assertions.ts',
  DeleteNexusOperationExecution:
    'fixtures/temporal/standalone-nexus-assertions.ts',
  ListSearchAttributes: 'fixtures/temporal/operational-assertions.ts',
  GetSystemInfo:
    'fixtures/temporal/operational-assertions.ts, fixtures/temporal/operator-diagnostics-parity.ts',
  GetClusterInfo: 'fixtures/temporal/operational-assertions.ts',
  GetSearchAttributes:
    'fixtures/temporal/operational-assertions.ts, fixtures/temporal/operator-diagnostics-parity.ts',
  GetWorkerBuildIdCompatibility:
    'fixtures/temporal/operator-diagnostics-parity.ts',
  GetWorkerVersioningRules: 'fixtures/temporal/operator-diagnostics-parity.ts',
  GetWorkerTaskReachability: 'fixtures/temporal/operator-diagnostics-parity.ts',
  UpdateWorkerBuildIdCompatibility:
    'fixtures/temporal/operator-diagnostics-parity.ts',
  UpdateWorkerVersioningRules:
    'fixtures/temporal/operator-diagnostics-parity.ts',
  ListWorkflowRules: 'fixtures/temporal/workflow-rule-assertions.ts',
  CreateWorkflowRule: 'fixtures/temporal/workflow-rule-assertions.ts',
  DeleteWorkflowRule: 'fixtures/temporal/workflow-rule-assertions.ts',
  DescribeWorkflowRule: 'fixtures/temporal/workflow-rule-assertions.ts',
  TriggerWorkflowRule:
    'fixtures/temporal/workflow-rule-assertions.ts (unsupported in preview)',
  DescribeSchedule: 'fixtures/temporal/schedule-assertions.ts',
  ListScheduleMatchingTimes: 'fixtures/temporal/schedule-assertions.ts',
  ListSchedules: 'fixtures/temporal/schedule-assertions.ts',
  CountSchedules: 'fixtures/temporal/schedule-assertions.ts',
  CreateSchedule: 'fixtures/temporal/schedule-assertions.ts',
  UpdateSchedule: 'fixtures/temporal/schedule-assertions.ts',
  PatchSchedule: 'fixtures/temporal/schedule-assertions.ts',
  DeleteSchedule: 'fixtures/temporal/schedule-assertions.ts',
  DescribeBatchOperation:
    'fixtures/temporal/batch-assertions.ts, fixtures/temporal/standalone-activity-assertions.ts',
  ListBatchOperations: 'fixtures/temporal/batch-assertions.ts',
  StartBatchOperation:
    'fixtures/temporal/batch-assertions.ts, fixtures/temporal/standalone-activity-assertions.ts, fixtures/temporal/activity-assertions.ts (preview)',
  StopBatchOperation: 'fixtures/temporal/batch-assertions.ts',
};

export function rpcFixtureTests(method: string): string[] {
  return fixtureOperations[method]?.split(', ') ?? [];
}
