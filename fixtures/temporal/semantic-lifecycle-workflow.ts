import {
  condition,
  continueAsNew,
  defineQuery,
  defineSignal,
  proxyActivities,
  setHandler,
} from '@temporalio/workflow';

const { record } = proxyActivities<{
  record(label: string): Promise<void>;
}>({
  startToCloseTimeout: '10 seconds',
  retry: { maximumAttempts: 2, initialInterval: '50 milliseconds' },
});

export const semanticReady = defineQuery<boolean>('semantic-ready');
export const semanticAdvance = defineSignal('semantic-advance');

export async function semanticLifecycle(
  stage: 'first' | 'successor' | 'cancel',
): Promise<'finished'> {
  if (stage === 'successor') {
    await record('successor');
    return 'finished';
  }
  let ready = false;
  let advance = false;
  setHandler(semanticReady, () => ready);
  setHandler(semanticAdvance, () => {
    advance = true;
  });
  if (stage === 'first') {
    await record('retry');
    for (let index = 0; index < 24; index++) await record('repeat');
  } else {
    await record('cancel-setup');
  }
  ready = true;
  await condition(() => advance);
  return continueAsNew<typeof semanticLifecycle>('successor');
}

const { invoke } = proxyActivities<{ invoke(): Promise<string> }>({
  startToCloseTimeout: '10 seconds',
  retry: { maximumAttempts: 1 },
});

export async function semanticRevisionTwo(): Promise<string> {
  return invoke();
}

type ModelActivity = (prompt: string) => Promise<string>;

// Three attempts: one fails before sending, one loses a stream, one succeeds.
const { modelCalls } = proxyActivities<{ modelCalls: ModelActivity }>({
  startToCloseTimeout: '30 seconds',
  retry: {
    maximumAttempts: 3,
    initialInterval: '50 milliseconds',
    backoffCoefficient: 1,
  },
});
const { modelCall } = proxyActivities<{ modelCall: ModelActivity }>({
  startToCloseTimeout: '30 seconds',
  retry: { maximumAttempts: 1 },
});
// Attempt 1 is meant to time out while it keeps running on its Worker.
const { overlappingModelCall } = proxyActivities<{
  overlappingModelCall: ModelActivity;
}>({
  startToCloseTimeout: '10 seconds',
  retry: { maximumAttempts: 2, initialInterval: '50 milliseconds' },
});
// The heartbeat timeout is how the server notices that a killed process is gone.
const { replacedModelCall } = proxyActivities<{
  replacedModelCall: ModelActivity;
}>({
  startToCloseTimeout: '60 seconds',
  heartbeatTimeout: '5 seconds',
  retry: { maximumAttempts: 2, initialInterval: '50 milliseconds' },
});

export async function semanticModelCalls(prompt: string): Promise<string> {
  return modelCalls(prompt);
}

export async function semanticModelCall(prompt: string): Promise<string> {
  return modelCall(prompt);
}

export async function semanticModelOverlap(prompt: string): Promise<string> {
  return overlappingModelCall(prompt);
}

export async function semanticModelReplacement(
  prompt: string,
): Promise<string> {
  return replacedModelCall(prompt);
}
