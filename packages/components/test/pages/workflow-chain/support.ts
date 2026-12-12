import type { OperationTransport } from 'sempiternal-web';

export const runId = (number: number) =>
  `c0ffee00-0000-4000-8000-c0ffee${String(number).padStart(6, '0')}`;

export const execution = (number: number, workflowId = 'account-1') => ({
  kind: 'workflow-execution' as const,
  connectionId: 'local',
  namespace: 'default',
  workflowId,
  runId: runId(number),
});

const time = (seconds: number) => ({ seconds: String(seconds), nanos: 0 });

export function describe(
  number: number,
  options: {
    workflowId?: string;
    status?: 'running' | 'completed' | 'continued-as-new';
    build?: string;
    events?: number;
  } = {},
) {
  const status = options.status ?? 'continued-as-new';
  return {
    execution: execution(number, options.workflowId),
    status,
    statusCode: status === 'running' ? 1 : status === 'completed' ? 2 : 6,
    workflowType: 'account',
    startTime: time(1_700_000_000 + number * 60),
    observation: {
      workflowExecutionInfo: {
        ...(options.events === undefined
          ? {}
          : { historyLength: String(options.events) }),
        ...(options.build === undefined
          ? {}
          : {
              versioningInfo: {
                deploymentVersion: {
                  deploymentName: 'accounts',
                  buildId: options.build,
                },
              },
            }),
      },
    },
    versioningOverride: { type: 'none' as const },
  };
}

export function scriptedTransport(
  answer: (id: string, input: any) => unknown,
): { transport: OperationTransport; calls: { id: string; input: any }[] } {
  const calls: { id: string; input: any }[] = [];
  const transport = {
    context: { connectionId: 'local', authorizationKey: 'k' },
    async execute(operation: { descriptor: { id: string } }, input: any) {
      calls.push({ id: operation.descriptor.id, input });
      const result = answer(operation.descriptor.id, input);
      if (result instanceof Error) throw result;
      return result;
    },
  };
  return { calls, transport: transport as unknown as OperationTransport };
}
