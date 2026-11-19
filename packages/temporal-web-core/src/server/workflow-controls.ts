import proto from '@temporalio/proto';
import { workflowControlOperations as controls } from '../operations/workflow-controls.js';
import type { TemporalConnection } from './connection.js';
import { normalizeMessage } from './protobuf.js';
import { accepted, createRpcAdapters } from './rpc.js';

const service = proto.temporal.api.workflowservice.v1;
export function createWorkflowControlOperations(
  { workflowService: rpc, connection }: TemporalConnection,
  identity: string,
) {
  const { command } = createRpcAdapters(connection);
  return [
    command(controls.pause, async ({ execution, requestId, reason }, _, send) =>
      accepted(
        normalizeMessage(
          service.PauseWorkflowExecutionResponse,
          await send(() =>
            rpc.pauseWorkflowExecution({
              namespace: execution.namespace,
              workflowId: execution.workflowId,
              runId: execution.runId,
              identity,
              requestId,
              reason,
            }),
          ),
        ),
        requestId,
      ),
    ),
    command(
      controls.resume,
      async ({ execution, requestId, reason }, _, send) =>
        accepted(
          normalizeMessage(
            service.UnpauseWorkflowExecutionResponse,
            await send(() =>
              rpc.unpauseWorkflowExecution({
                namespace: execution.namespace,
                workflowId: execution.workflowId,
                runId: execution.runId,
                identity,
                requestId,
                reason,
              }),
            ),
          ),
          requestId,
        ),
    ),
    command(controls.delete, async ({ execution }, _, send) =>
      accepted(
        normalizeMessage(
          service.DeleteWorkflowExecutionResponse,
          await send(() =>
            rpc.deleteWorkflowExecution({
              namespace: execution.namespace,
              workflowExecution: execution,
            }),
          ),
        ),
      ),
    ),
    command(controls.changePriority, async ({ execution, change }, _, send) => {
      const priority =
        change.type === 'set'
          ? {
              priorityKey: change.priorityKey,
              fairnessKey: change.fairnessKey,
              fairnessWeight: change.fairnessWeight,
            }
          : undefined;
      return accepted(
        normalizeMessage(
          service.UpdateWorkflowExecutionOptionsResponse,
          await send(() =>
            rpc.updateWorkflowExecutionOptions({
              namespace: execution.namespace,
              workflowExecution: execution,
              identity,
              workflowExecutionOptions: { priority },
              updateMask: { paths: ['priority'] },
            }),
          ),
        ),
      );
    }),
    command(
      controls.changeVersion,
      async ({ execution, override }, _, send) => {
        const version =
          'deployment' in override
            ? { deploymentName: override.deployment, buildId: override.buildId }
            : undefined;
        const versioningOverride =
          override.type === 'auto-upgrade'
            ? { autoUpgrade: true }
            : override.type === 'pinned'
              ? { pinned: { version } }
              : override.type === 'one-time'
                ? { oneTime: { targetDeploymentVersion: version } }
                : undefined;
        return accepted(
          normalizeMessage(
            service.UpdateWorkflowExecutionOptionsResponse,
            await send(() =>
              rpc.updateWorkflowExecutionOptions({
                namespace: execution.namespace,
                workflowExecution: execution,
                identity,
                workflowExecutionOptions: { versioningOverride },
                updateMask: { paths: ['versioning_override'] },
              }),
            ),
          ),
        );
      },
    ),
  ];
}
