type Exposure =
  | 'public'
  | 'server-only'
  | 'worker-runtime'
  | 'test-internal'
  | 'deprecated'
  | 'deferred';
type Behavior = 'read' | 'command' | 'wait';

type Group = {
  service: 'WorkflowService' | 'OperatorService';
  family: string;
  behavior: Behavior;
  disposition: Exposure;
  methods: string;
  requirement?: string;
};

const workflow = (
  family: string,
  behavior: Behavior,
  disposition: Exposure,
  methods: string,
  requirement?: string,
): Group => ({
  service: 'WorkflowService',
  family,
  behavior,
  disposition,
  methods,
  requirement,
});

const operator = (
  family: string,
  behavior: Behavior,
  disposition: Exposure,
  methods: string,
): Group => ({
  service: 'OperatorService',
  family,
  behavior,
  disposition,
  methods,
});

/** Explicit decisions for all RPCs in the SDK's released API. */
export const groups = [
  workflow('namespace', 'read', 'public', 'DescribeNamespace ListNamespaces'),
  workflow(
    'namespace',
    'command',
    'server-only',
    'RegisterNamespace UpdateNamespace',
  ),
  workflow(
    'namespace',
    'command',
    'deprecated',
    'DeprecateNamespace',
    'Use UpdateNamespace for lifecycle settings.',
  ),
  workflow(
    'workflow',
    'read',
    'public',
    'DescribeWorkflowExecution ListWorkflowExecutions CountWorkflowExecutions QueryWorkflow',
  ),
  workflow(
    'workflow',
    'command',
    'public',
    'StartWorkflowExecution ExecuteMultiOperation RequestCancelWorkflowExecution SignalWorkflowExecution SignalWithStartWorkflowExecution ResetWorkflowExecution TerminateWorkflowExecution UpdateWorkflowExecutionOptions DeleteWorkflowExecution',
  ),
  workflow(
    'workflow',
    'command',
    'public',
    'PauseWorkflowExecution',
    'Requires frontend.WorkflowPauseEnabled for the target namespace.',
  ),
  workflow(
    'workflow',
    'command',
    'public',
    'UnpauseWorkflowExecution',
    'Resumes an already paused exact execution.',
  ),
  workflow(
    'workflow',
    'command',
    'public',
    'UpdateWorkflowExecution',
    'Acceptance and completion are distinct stages.',
  ),
  workflow('workflow', 'wait', 'public', 'PollWorkflowExecutionUpdate'),
  workflow(
    'history',
    'read',
    'public',
    'GetWorkflowExecutionHistory GetWorkflowExecutionHistoryReverse',
    'Forward history may also be used as a long poll.',
  ),
  workflow(
    'archival',
    'read',
    'public',
    'ListArchivedWorkflowExecutions',
    'Requires configured archival and archive visibility.',
  ),
  workflow(
    'workflow',
    'read',
    'deprecated',
    'ListOpenWorkflowExecutions ListClosedWorkflowExecutions ScanWorkflowExecutions',
    'Use Visibility list and count APIs.',
  ),
  workflow('workflow-task', 'wait', 'worker-runtime', 'PollWorkflowTaskQueue'),
  workflow(
    'workflow-task',
    'command',
    'worker-runtime',
    'RespondWorkflowTaskCompleted RespondWorkflowTaskFailed RespondQueryTaskCompleted ResetStickyTaskQueue ShutdownWorker',
  ),
  workflow('activity-task', 'wait', 'worker-runtime', 'PollActivityTaskQueue'),
  workflow(
    'attached-activity',
    'command',
    'public',
    'RecordActivityTaskHeartbeat RecordActivityTaskHeartbeatById RespondActivityTaskCompleted RespondActivityTaskCompletedById RespondActivityTaskFailed RespondActivityTaskFailedById RespondActivityTaskCanceled RespondActivityTaskCanceledById',
    'Explicit async completion authorization and exact identity or independently authorized opaque task token.',
  ),
  workflow(
    'attached-activity',
    'command',
    'public',
    'UpdateActivityOptions PauseActivity UnpauseActivity ResetActivity',
    'Check operator controls separately from async completion.',
  ),
  workflow(
    'task-queue',
    'read',
    'public',
    'DescribeTaskQueue ListTaskQueuePartitions',
  ),
  workflow(
    'task-queue',
    'command',
    'server-only',
    'UpdateTaskQueueConfig',
    'Check priority/fairness profile and queue-admin policy.',
  ),
  workflow('server', 'read', 'server-only', 'GetClusterInfo'),
  workflow(
    'server',
    'read',
    'server-only',
    'GetSearchAttributes',
    'Connection-level index schema. Use OperatorService.ListSearchAttributes for namespace schema.',
  ),
  workflow('server', 'read', 'public', 'GetSystemInfo'),
  workflow(
    'schedule',
    'command',
    'public',
    'CreateSchedule UpdateSchedule PatchSchedule DeleteSchedule',
  ),
  workflow(
    'schedule',
    'read',
    'public',
    'DescribeSchedule ListSchedules CountSchedules ListScheduleMatchingTimes',
  ),
  workflow(
    'legacy-versioning',
    'command',
    'deprecated',
    'SetCurrentDeployment',
    'Deprecated APIs are outside the modern deployments adapter.',
  ),
  workflow(
    'legacy-versioning',
    'read',
    'deprecated',
    'DescribeDeployment ListDeployments GetDeploymentReachability GetCurrentDeployment',
    'Deprecated APIs are outside the modern deployments adapter.',
  ),
  workflow(
    'legacy-versioning',
    'read',
    'deprecated',
    'GetWorkerBuildIdCompatibility GetWorkerTaskReachability',
    'Requires frontend.workerVersioningDataAPIs. These legacy operations are separate from Worker Deployments.',
  ),
  workflow(
    'legacy-versioning',
    'command',
    'deprecated',
    'UpdateWorkerBuildIdCompatibility',
    'Requires frontend.workerVersioningDataAPIs.',
  ),
  workflow(
    'legacy-versioning',
    'read',
    'deprecated',
    'GetWorkerVersioningRules',
    'Requires frontend.workerVersioningRuleAPIs.',
  ),
  workflow(
    'legacy-versioning',
    'command',
    'deprecated',
    'UpdateWorkerVersioningRules',
    'Requires frontend.workerVersioningRuleAPIs and a native conflict token.',
  ),
  workflow(
    'deployment',
    'read',
    'public',
    'DescribeWorkerDeploymentVersion DescribeWorkerDeployment ListWorkerDeployments',
  ),
  workflow(
    'deployment',
    'command',
    'public',
    'SetWorkerDeploymentCurrentVersion SetWorkerDeploymentRampingVersion UpdateWorkerDeploymentVersionMetadata',
    'Record propagation separately from acknowledgements.',
  ),
  workflow(
    'deployment',
    'command',
    'server-only',
    'CreateWorkerDeployment CreateWorkerDeploymentVersion DeleteWorkerDeployment DeleteWorkerDeploymentVersion SetWorkerDeploymentManager',
    'Requires modern Worker Deployments. Version deletion checks drainage unless the operator explicitly overrides it.',
  ),
  workflow(
    'deployment-compute',
    'command',
    'deferred',
    'UpdateWorkerDeploymentVersionComputeConfig ValidateWorkerDeploymentVersionComputeConfig',
    'Managed compute and provider provisioning are outside scope.',
  ),
  workflow(
    'batch',
    'command',
    'public',
    'StartBatchOperation StopBatchOperation',
    'Each batch action has its own prerequisite.',
  ),
  workflow(
    'batch',
    'read',
    'public',
    'DescribeBatchOperation ListBatchOperations',
  ),
  workflow('nexus-task', 'wait', 'worker-runtime', 'PollNexusTaskQueue'),
  workflow(
    'nexus-task',
    'command',
    'worker-runtime',
    'RespondNexusTaskCompleted RespondNexusTaskFailed',
  ),
  workflow(
    'workflow-rule',
    'command',
    'server-only',
    'CreateWorkflowRule DeleteWorkflowRule',
    'Requires frontend.workflowRulesAPIsEnabled in Server 1.32.2.',
  ),
  workflow(
    'workflow-rule',
    'command',
    'server-only',
    'TriggerWorkflowRule',
    'Server 1.32.2 always rejects manual triggering as unimplemented.',
  ),
  workflow(
    'workflow-rule',
    'read',
    'public',
    'DescribeWorkflowRule ListWorkflowRules',
    'Requires frontend.workflowRulesAPIsEnabled in Server 1.32.2.',
  ),
  workflow('worker', 'command', 'worker-runtime', 'RecordWorkerHeartbeat'),
  workflow(
    'worker',
    'read',
    'public',
    'ListWorkers CountWorkers DescribeWorker',
    'Requires Worker inventory support and client heartbeats.',
  ),
  workflow('worker', 'read', 'worker-runtime', 'FetchWorkerConfig'),
  workflow(
    'worker',
    'command',
    'server-only',
    'UpdateWorkerConfig',
    'Server 1.32.2 rejects UpdateWorkerConfig as unimplemented even with frontend.WorkerCommandsEnabled enabled.',
  ),
  workflow(
    'standalone-activity',
    'command',
    'public',
    'StartActivityExecution RequestCancelActivityExecution TerminateActivityExecution',
  ),
  workflow(
    'standalone-activity',
    'command',
    'public',
    'DeleteActivityExecution',
  ),
  workflow(
    'standalone-activity',
    'command',
    'public',
    'PauseActivityExecution ResetActivityExecution UnpauseActivityExecution UpdateActivityExecutionOptions',
    'Requires activity.enableStandalone and history.enableStandaloneActivityOperatorCommands in Server 1.32.2.',
  ),
  workflow(
    'standalone-activity',
    'read',
    'public',
    'DescribeActivityExecution ListActivityExecutions CountActivityExecutions',
  ),
  workflow('standalone-activity', 'wait', 'public', 'PollActivityExecution'),
  workflow(
    'standalone-nexus',
    'command',
    'public',
    'StartNexusOperationExecution RequestCancelNexusOperationExecution TerminateNexusOperationExecution DeleteNexusOperationExecution',
    'Preview, with separately configured capability.',
  ),
  workflow(
    'standalone-nexus',
    'read',
    'public',
    'DescribeNexusOperationExecution ListNexusOperationExecutions CountNexusOperationExecutions',
    'Preview, with separately configured capability.',
  ),
  workflow(
    'standalone-nexus',
    'wait',
    'public',
    'PollNexusOperationExecution',
    'Preview, with separately configured capability.',
  ),
  workflow(
    'time-skipping',
    'wait',
    'test-internal',
    'PollWorkflowExecutionTimeSkipping',
    'Time-skipping test server protocol.',
  ),
  operator(
    'namespace',
    'command',
    'server-only',
    'AddSearchAttributes RemoveSearchAttributes DeleteNamespace',
  ),
  operator('namespace', 'read', 'server-only', 'ListSearchAttributes'),
  operator(
    'cluster',
    'command',
    'server-only',
    'AddOrUpdateRemoteCluster RemoveRemoteCluster',
  ),
  operator('cluster', 'read', 'server-only', 'ListClusters'),
  operator(
    'nexus-endpoint',
    'read',
    'public',
    'GetNexusEndpoint ListNexusEndpoints',
  ),
  operator(
    'nexus-endpoint',
    'command',
    'server-only',
    'CreateNexusEndpoint UpdateNexusEndpoint DeleteNexusEndpoint',
  ),
];
