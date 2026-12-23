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
