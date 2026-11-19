import { randomUUID } from 'node:crypto';
import { serviceHandler } from 'nexus-rpc';
import { startWorkflow, WorkflowRunOperationHandler } from '@temporalio/nexus';
import { echoService } from './nexus-service.ts';
import { nexusHandlerWorkflow } from './workflows.ts';

export function echoHandler(prefix: string) {
  return serviceHandler(echoService, {
    echo: async (_, value) => `sync:${value}`,
    delayed: new WorkflowRunOperationHandler<string, string>((context, value) =>
      startWorkflow(context, nexusHandlerWorkflow, {
        workflowId: `${prefix}-nexus-${randomUUID()}`,
        args: [value],
      }),
    ),
  });
}
