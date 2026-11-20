import { TemporalOperationError } from 'temporal-gateway';
import { createFakeTransport } from 'temporal-gateway/testing';
import { createTaskQueueResource } from 'temporal-svelte';

export async function taskQueueSections() {
  const transport = createFakeTransport(
    { connectionId: 'fixture', authorizationKey: 'fixture' },
    ({ operation, input }) => {
      if ((input as { section: string }).section === 'statistics')
        throw new TemporalOperationError({
          code: 'FORBIDDEN',
          operationId: operation,
          message: 'Statistics denied',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        });
      return {
        section: 'routing',
        current: { type: 'unversioned' },
        ramp: { type: 'inactive' },
      };
    },
  );
  const resource = createTaskQueueResource({
    transport: () => transport,
    readQueue: () => ({
      kind: 'task-queue',
      connectionId: 'fixture',
      namespace: 'fixture',
      taskQueue: 'fixture',
      taskType: 'workflow',
    }),
  });
  try {
    await resource.refresh('routing');
    await Promise.allSettled([resource.refresh('statistics')]);
    const routing = resource.section('routing');
    if (
      routing.state !== 'ready' ||
      routing.result.data.current.type !== 'unversioned' ||
      resource.section('statistics').state !== 'forbidden' ||
      resource.section('pollers').state !== 'not-requested'
    )
      throw new Error(
        'Queue sections did not preserve independent observations',
      );
  } finally {
    resource.dispose();
  }
}
