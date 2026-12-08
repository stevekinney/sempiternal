import {
  proxyActivities,
  proxySinks,
  type Sinks,
  type WorkflowInterceptorsFactory,
} from '@temporalio/workflow';

export interface ProbeSinks extends Sinks {
  probe: {
    observation(): void;
    diagnostic(): void;
  };
}

const { probe } = proxySinks<ProbeSinks>();
const { report } = proxyActivities<{ report(value: number): Promise<number> }>({
  startToCloseTimeout: '5 seconds',
  retry: { maximumAttempts: 1 },
});

export const interceptors: WorkflowInterceptorsFactory = () => ({
  inbound: [
    {
      execute(input, next) {
        probe.observation();
        probe.diagnostic();
        return next(input);
      },
    },
  ],
});

export async function sdkExtensionWorkflow(value: number): Promise<number> {
  return (await report(value)) + 1;
}
