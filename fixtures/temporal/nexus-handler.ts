import { randomUUID } from 'node:crypto';
import { ApplicationFailure } from '@temporalio/common';
import { HandlerError, serviceHandler } from 'nexus-rpc';
import { startWorkflow, WorkflowRunOperationHandler } from '@temporalio/nexus';
import { echoService } from './nexus-service.ts';
import { nexusHandlerWorkflow, nexusHeldWorkflow } from './workflows.ts';

export function echoHandler(prefix: string, releaseRetry: Promise<void>) {
  const attempted = new Set<string>();
  return serviceHandler(echoService, {
    echo: async (_, value) => `sync:${value}`,
    retry: async (_, value) => {
      if (!attempted.has(value)) {
        attempted.add(value);
        throw new HandlerError('INTERNAL', 'Fixture transient handler error');
      }
      await releaseRetry;
      return `retried:${value}`;
    },
    fail: async () => {
      throw new HandlerError('BAD_REQUEST', 'Fixture terminal handler error', {
        cause: ApplicationFailure.nonRetryable(
          'Invalid fixture value',
          'FixtureNexusInput',
        ),
      });
    },
    delayed: new WorkflowRunOperationHandler<string, string>((context, value) =>
      startWorkflow(context, nexusHandlerWorkflow, {
        workflowId: `${prefix}-nexus-${randomUUID()}`,
        args: [value],
      }),
    ),
    hold: new WorkflowRunOperationHandler<string, string>((context, value) =>
      startWorkflow(context, nexusHeldWorkflow, {
        workflowId: `${prefix}-nexus-held-${value}`,
        args: [value],
      }),
    ),
  });
}
