import {
  ApplicationFailure,
  condition,
  defineSignal,
  setHandler,
} from '@temporalio/workflow';

export const finishSignal = defineSignal('finish');

/** A workflow that waits to be told to finish, so a started scratch run stays open for a spec to inspect. */
export async function uiScratchWorkflow(): Promise<string> {
  let finished = false;
  setHandler(finishSignal, () => {
    finished = true;
  });
  await condition(() => finished, '1 hour');
  return 'finished';
}

/**
 * A workflow that fails at once with an application failure that cannot be retried, so a scratch
 * run closes as failed with a failure of its own to read.
 */
export async function uiScratchFailingWorkflow(): Promise<string> {
  throw ApplicationFailure.nonRetryable('Card declined', 'CardDeclined');
}
