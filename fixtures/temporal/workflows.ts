import {
  ActivityCancellationType,
  allHandlersFinished,
  ApplicationFailure,
  CancellationScope,
  CancelledFailure,
  condition,
  continueAsNew,
  createNexusServiceClient,
  defineQuery,
  defineSignal,
  defineUpdate,
  executeChild,
  getExternalWorkflowHandle,
  isCancellation,
  NexusOperationCancellationType,
  proxyActivities,
  setHandler,
  sleep,
  workflowInfo,
} from '@temporalio/workflow';
import { openApproval } from 'sempiternal-web/approval/workflow';
import type { ApprovalRequest } from 'sempiternal-web/approval/workflow';
import { echoService } from './nexus-service.ts';
import { approvalContract } from './approval-contract.ts';

export { workflowStreamFixture } from './workflow-stream-fixture.ts';

export const finishProbe = defineSignal<[string]>('finishProbe');
export const probeState = defineQuery<string>('probeState');

/** Wait for a Signal so the fixture can inspect a live execution before closing it. */
export async function probeWorkflow(initial: string): Promise<string> {
  let value = initial;
  let finished = false;
  setHandler(probeState, () => value);
  setHandler(finishProbe, (result) => {
    value = result;
    finished = true;
  });
  await condition(() => finished);
  return value;
}

const approval = approvalContract.messages;
type Decision = ReturnType<typeof approval.decide.output.parse>;
const allowDecision = defineSignal(approval.release.name);
const withdrawDecision = defineSignal(approval.withdraw.name);
const decide = defineUpdate<
  Decision,
  ReturnType<typeof approval.decide.input.parse>
>(approval.decide.name);
const decision = defineQuery<ReturnType<typeof approval.status.output.parse>>(
  approval.status.name,
);

/** Record the host application's decision protocol with an explicit acceptance gate. */
export async function approvalWorkflow(expiresAt: number) {
  let release: 'apply' | 'withdraw' | undefined;
  let current: Decision | undefined;
  let decisionVersion = 1;
  let reserved = false;
  setHandler(allowDecision, () => {
    release ??= 'apply';
  });
  setHandler(withdrawDecision, () => {
    release ??= 'withdraw';
  });
  setHandler(decision, () => ({
    version: decisionVersion,
    pending: reserved,
    decision: current,
  }));
  setHandler(
    decide,
    async (input) => {
      reserved = true;
      try {
        await condition(() => release !== undefined);
        if (release === 'withdraw')
          throw ApplicationFailure.nonRetryable(
            'Decision withdrawn before application',
            'DecisionWithdrawn',
          );
        current = input.decision;
        decisionVersion++;
        return current;
      } finally {
        reserved = false;
      }
    },
    {
      validator: (input) => {
        if (!approval.decide.input.safeParse([input]).success)
          throw ApplicationFailure.nonRetryable(
            'Malformed decision',
            'InvalidDecision',
          );
        if (Date.now() >= expiresAt)
          throw ApplicationFailure.nonRetryable(
            'Decision expired',
            'ExpiredDecision',
          );
        if (input.version !== decisionVersion || reserved || current)
          throw ApplicationFailure.nonRetryable(
            'Decision conflicts with current application state',
            'DecisionConflict',
          );
      },
    },
  );
  await condition(
    () =>
      (current !== undefined || release === 'withdraw') &&
      allHandlersFinished(),
  );
  return current ?? 'withdrawn';
}

export const reviseApproval =
  defineSignal<[Omit<ApprovalRequest, 'approvalId'>]>('reviseApproval');
export const withdrawApproval = defineSignal<[string]>('withdrawApproval');
export const finishApproval = defineSignal('finishApproval');

/** Request one durable approval and report how it settled. */
export async function approvalRequestWorkflow(
  request: ApprovalRequest,
  options: { holdAfterDecision?: boolean } = {},
) {
  const approval = openApproval(request);
  setHandler(reviseApproval, (next) => approval.revise(next));
  setHandler(withdrawApproval, (reason) => approval.withdraw(reason));
  let finished = false;
  setHandler(finishApproval, () => {
    finished = true;
  });
  const settlement = await approval.settled;
  // Stand in for running the approved action, so the Run stays open after a decision.
  if (settlement.status === 'decided' && options.holdAfterDecision !== false)
    await condition(() => finished);
  await CancellationScope.nonCancellable(() => condition(allHandlersFinished));
  if (settlement.status === 'canceled' && settlement.workflowCancellation)
    throw new CancelledFailure('Approval canceled with the Workflow');
  return settlement;
}

export async function echoWorkflow(value: string) {
  return value;
}

export async function nexusHandlerWorkflow(value: string) {
  await sleep('100ms');
  return `async:${value}`;
}

export async function nexusHeldWorkflow(value: string) {
  let released = false;
  setHandler(finishProbe, () => {
    released = true;
  });
  try {
    await condition(() => released);
    return `held:${value}`;
  } catch (error) {
    if (isCancellation(error))
      await CancellationScope.nonCancellable(() => condition(() => released));
    throw error;
  }
}

export async function nexusCallerWorkflow(
  endpoint: string,
  operation: 'echo' | 'delayed' | 'hold' | 'retry' | 'fail',
  input: string,
  scheduleToCloseTimeout = 15_000,
) {
  const client = createNexusServiceClient({ endpoint, service: echoService });
  return client.executeOperation(operation, input, {
    scheduleToCloseTimeout,
    cancellationType:
      NexusOperationCancellationType.WAIT_CANCELLATION_COMPLETED,
  });
}

const { echoActivity } = proxyActivities<{
  echoActivity(value: string): Promise<string>;
}>({
  startToCloseTimeout: '5s',
  retry: { maximumAttempts: 1 },
});

export async function manyHistoryEvents(count: number) {
  const waveSize = 12;
  let completed = 0;
  while (completed < count) {
    const start = completed;
    const results = await Promise.all(
      Array.from({ length: Math.min(waveSize, count - start) }, (_, index) =>
        echoActivity(String(start + index)),
      ),
    );
    completed += results.length;
  }
  return completed;
}

export async function failureWorkflow() {
  throw ApplicationFailure.nonRetryable(
    'fixture execution failure',
    'FixtureFailure',
  );
}

export async function retryWorkflow() {
  if (workflowInfo().attempt === 1)
    throw ApplicationFailure.retryable('fixture first attempt', 'FixtureRetry');
  return workflowInfo().attempt;
}

export async function advancingWorkflow(remaining: number): Promise<number> {
  if (remaining > 0)
    return await continueAsNew<typeof advancingWorkflow>(remaining - 1);
  return 0;
}

export async function parentWorkflow() {
  return executeChild(echoWorkflow, { args: ['child'] });
}

export async function signalExactWorkflow(workflowId: string, runId: string) {
  await getExternalWorkflowHandle(workflowId, runId).signal(
    finishProbe,
    'external signal',
  );
}

export async function deferredActivityWorkflow(
  activityId: string,
  taskQueue: string,
  mode: 'single-attempt' | 'retry' | 'expire',
) {
  const { deferredActivity } = proxyActivities<{
    deferredActivity(): Promise<string>;
  }>({
    activityId,
    taskQueue,
    startToCloseTimeout: mode === 'expire' ? '2s' : '25s',
    ...(mode === 'expire' ? {} : { heartbeatTimeout: '15s' }),
    retry: { maximumAttempts: mode === 'retry' ? 2 : 1, initialInterval: '1s' },
    cancellationType: ActivityCancellationType.WAIT_CANCELLATION_COMPLETED,
  });
  return deferredActivity();
}

export async function activityTimeoutWorkflow(
  taskQueue: string,
  queued: boolean,
) {
  const { waitPastDeadline } = proxyActivities<{
    waitPastDeadline(): Promise<void>;
  }>({
    taskQueue,
    startToCloseTimeout: '1s',
    ...(queued && { scheduleToStartTimeout: '1s' }),
    retry: { maximumAttempts: 1 },
  });
  await waitPastDeadline();
}
