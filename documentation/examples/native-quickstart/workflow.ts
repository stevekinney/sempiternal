import {
  allHandlersFinished,
  condition,
  defineSignal,
  defineUpdate,
  proxyActivities,
  setHandler,
} from '@temporalio/workflow';

const { report } = proxyActivities<{ report(): Promise<void> }>({
  startToCloseTimeout: '10 seconds',
});

const approve = defineUpdate<'approved', []>('approve');
const releaseApproval = defineSignal('releaseApproval');

export async function approvalWorkflow(): Promise<'approved'> {
  let released = false;
  let decision: 'approved' | undefined;

  setHandler(releaseApproval, () => {
    released = true;
  });
  setHandler(approve, async () => {
    await condition(() => released);
    decision = 'approved';
    return decision;
  });

  await report();
  await condition(() => decision !== undefined && allHandlersFinished());
  return 'approved';
}
