import { tick } from 'svelte';
import { taskQueueSections } from './task-queue-scenario.js';
import {
  createAttachedNexusResource,
  createHistoryResource,
  createNexusEndpointResource,
  createStandaloneNexusResource,
  createWorkflowSearchResource,
} from 'temporal-svelte';
import { TemporalOperationError } from 'temporal-gateway';
import type {
  HistoryPage,
  OperationError,
  WorkflowExecution,
} from 'temporal-gateway';
import { createFakeTransport } from 'temporal-gateway/testing';
import { loadMoreWhenVisible } from 'temporal-svelte/attachments';

const execution: WorkflowExecution = {
  kind: 'workflow-execution',
  connectionId: 'fixture',
  namespace: 'fixture',
  workflowId: 'test',
  runId: '78caa35c-2265-4b78-bccf-b3bfaac620cc',
};
const context = {
  connectionId: execution.connectionId,
  authorizationKey: 'first',
};
const firstCursor = 'MQ==';
const secondCursor = 'Mg==';

function check(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

function failure(
  operationId: string,
  code: OperationError['code'],
  retry: OperationError['retry'] = 'do-not-retry',
) {
  return new TemporalOperationError({
    operationId,
    code,
    message: code,
    retry,
    outcome: 'not-dispatched',
  });
}

async function reject(operation: Promise<void>, code: OperationError['code']) {
  try {
    await operation;
  } catch (error) {
    check(
      error instanceof TemporalOperationError && error.detail.code === code,
      `Expected ${code}, got ${String(error)}`,
    );
    return;
  }
  throw new Error(`Expected the operation to reject with ${code}`);
}

function history(
  entries: string[],
  cursor?: string,
  target = execution,
): HistoryPage {
  return {
    execution: target,
    source: 'history',
    entries: entries.map((eventId) => ({
      eventId,
      type: 'unknown',
      attributes: null,
      metadata: {},
    })),
    cursor,
  };
}

function searchPage(target = execution, cursor?: string) {
  return { entries: [{ execution: target, observation: {} }], cursor };
}

async function revokedContinuations() {
  let error: OperationError['code'] = 'UNAVAILABLE';
  const transport = createFakeTransport(context, ({ input, operation }) => {
    if ((input as { cursor?: string }).cursor) throw failure(operation, error);
    return operation === 'workflow.search'
      ? searchPage(execution, firstCursor)
      : history(['1'], firstCursor);
  });
  const search = createWorkflowSearchResource({
    transport: () => transport,
    readCriteria: () => ({ namespace: execution.namespace, query: '' }),
    commitCriteria() {},
  });
  const events = createHistoryResource({
    transport: () => transport,
    readExecution: () => execution,
  });
  try {
    await search.refresh();
    await events.read.refresh();
    search.setSelected(execution, true);
    await reject(search.loadMore(), 'UNAVAILABLE');
    await reject(events.loadMore(), 'UNAVAILABLE');
    check(
      search.result?.data.cursor === firstCursor &&
        events.read.result?.data.cursor === firstCursor,
      'A recoverable page error changed the accepted cursor',
    );
    check(
      search.selection.length === 1,
      'A recoverable page error lost selection',
    );
    error = 'FORBIDDEN';
    await reject(search.loadMore(), 'FORBIDDEN');
    await reject(events.loadMore(), 'FORBIDDEN');
    check(
      search.result === undefined && events.read.result === undefined,
      'Authorization failure left protected results visible',
    );
    check(
      search.paginationError?.code === 'FORBIDDEN' &&
        events.paginationError?.code === 'FORBIDDEN',
      'Authorization failure was not recorded as a page error',
    );
    await search.refresh();
    await events.read.refresh();
    check(
      [...search.selection].length === 0,
      'A successful read restored revoked selection',
    );
  } finally {
    search.dispose();
    events.dispose();
  }
}

async function staleSearchAndLeases() {
  const first = Promise.withResolvers<ReturnType<typeof searchPage>>();
  const firstStarted = Promise.withResolvers<void>();
  const afterDisposal = Promise.withResolvers<ReturnType<typeof searchPage>>();
  const disposalReadStarted = Promise.withResolvers<void>();
  const originalTransport = createFakeTransport(context, () => {
    firstStarted.resolve();
    return first.promise;
  });
  const nextTransport = createFakeTransport(
    { ...context, authorizationKey: 'second' },
    ({ input }) => {
      const query = (input as { criteria: { query: string } }).criteria.query;
      if (query === 'dispose') {
        disposalReadStarted.resolve();
        return afterDisposal.promise;
      }
      return searchPage({ ...execution, workflowId: query }, firstCursor);
    },
  );
  let transport = $state.raw(originalTransport);
  let criteria = $state.raw({ namespace: execution.namespace, query: 'first' });
  const search = createWorkflowSearchResource({
    transport: () => transport,
    readCriteria: () => criteria,
    commitCriteria(next) {
      criteria = next;
    },
    keepPrevious: true,
  });
  check(originalTransport.calls.length === 0, 'Construction dispatched a read');
  const releaseFirst = search.activate();
  const releaseSecond = search.activate();
  const priorRead = reject(search.refresh(), 'CANCELED');
  try {
    await firstStarted.promise;
    releaseFirst();
    releaseFirst();
    check(
      originalTransport.calls.length === 1 &&
        !originalTransport.calls[0]?.options?.signal?.aborted,
      'Releasing one lease stopped or duplicated a shared read',
    );
    transport = nextTransport;
    criteria = { namespace: execution.namespace, query: 'second' };
    await tick();
    await search.refresh();
    first.resolve(searchPage());
    await priorRead;
    check(
      search.result?.data.entries[0]?.execution.workflowId === 'second' &&
        nextTransport.calls.length === 1,
      'A superseded scope changed the result or dispatched a duplicate read',
    );
    search.setSelected({ ...execution, workflowId: 'second' }, true);
    criteria = { namespace: execution.namespace, query: 'third' };
    await tick();
    await search.refresh();
    check(
      search.selection.length === 0 &&
        search.result?.data.criteria.query === 'third',
      'Committed criteria did not reset selection',
    );
    criteria = { namespace: execution.namespace, query: 'dispose' };
    await disposalReadStarted.promise;
    const stoppedRead = reject(search.refresh(), 'CANCELED');
    releaseSecond();
    check(
      nextTransport.calls.at(-1)?.options?.signal?.aborted,
      'The last lease left its read running',
    );
    search.dispose();
    afterDisposal.resolve(searchPage());
    await stoppedRead;
    check(
      search.result === undefined,
      'A disposed resource published a result',
    );
  } finally {
    first.resolve(searchPage());
    afterDisposal.resolve(searchPage());
    search.dispose();
  }
}

async function historyOwnershipAndReconnect() {
  const oldPage = Promise.withResolvers<HistoryPage>();
  const finiteStarted = Promise.withResolvers<void>();
  const requestedCursors: (string | undefined)[] = [];
  let follows = 0;
  const transport = createFakeTransport(context, ({ operation, input }) => {
    if (operation === 'history.page') {
      finiteStarted.resolve();
      return oldPage.promise;
    }
    check(operation === 'history.follow', `Unexpected operation ${operation}`);
    const target = input as { execution: WorkflowExecution; cursor?: string };
    check(
      target.execution.runId === execution.runId,
      'History cursor moved to a different Run ID',
    );
    requestedCursors.push(target.cursor);
    follows++;
    if (follows === 1) return history(['1', '2'], firstCursor);
    if (follows === 2)
      throw failure(operation, 'DEADLINE_EXCEEDED', 'safe-to-retry');
    if (follows === 3) throw failure(operation, 'UNAVAILABLE');
    if (follows === 4) return history(['2', '3'], secondCursor);
    if (follows === 5) return history(['5', '6', '7'], firstCursor);
    throw new Error('History read past a missing event');
  });
  const events = createHistoryResource({
    transport: () => transport,
    readExecution: () => execution,
    retention: 2,
  });
  const oldRead = reject(events.read.refresh(), 'CANCELED');
  try {
    await finiteStarted.promise;
    await reject(events.connect(), 'UNAVAILABLE');
    check(
      transport.calls[0]?.options?.signal?.aborted,
      'The live owner did not abort a competing finite read',
    );
    oldPage.resolve(history(['1']));
    await oldRead;
    check(
      events.read.result?.data.events.map(({ eventId }) => eventId).join() ===
        '1,2',
      'The stale finite page replaced live history',
    );
    await events.connect();
    check(
      requestedCursors.join() ===
        [undefined, firstCursor, firstCursor, firstCursor, secondCursor].join(),
      'Live retry/reconnect did not use the last accepted cursor',
    );
    check(
      events.connectionState === 'gap',
      'A missing event did not stop live history',
    );
    const snapshot = events.read.result?.data;
    check(
      snapshot?.events.map(({ eventId }) => eventId).join() === '6,7' &&
        snapshot.truncated &&
        snapshot.gaps[0]?.from === '4',
      'A bounded snapshot lost evidence of a missing event',
    );
    await events.connect();
    check(follows === 5, 'Reconnect crossed a gap without a fresh traversal');
  } finally {
    oldPage.resolve(history(['1']));
    events.dispose();
  }
}

async function historyReferenceChanges() {
  const firstPoll = Promise.withResolvers<HistoryPage>();
  const firstPollStarted = Promise.withResolvers<void>();
  const nextExecution = {
    ...execution,
    runId: 'c5f05ca3-6138-4bf4-aa87-58f227880899',
  };
  let currentExecution = $state.raw(execution);
  const transport = createFakeTransport(context, ({ operation, input }) => {
    const { execution } = input as { execution: WorkflowExecution };
    if (operation === 'history.page')
      return history(['1'], firstCursor, execution);
    if (execution.runId !== nextExecution.runId) {
      firstPollStarted.resolve();
      return firstPoll.promise;
    }
    throw failure(operation, 'UNAUTHENTICATED');
  });
  const events = createHistoryResource({
    transport: () => transport,
    readExecution: () => currentExecution,
  });
  const releaseFirst = events.activate();
  const releaseSecond = events.activate();
  const first = events.connect();
  try {
    await firstPollStarted.promise;
    await tick();
    check(
      transport.calls.length === 1 &&
        transport.calls[0]?.operation === 'history.follow',
      'Activation dispatched a competing finite read',
    );
    releaseFirst();
    check(
      !transport.calls[0]?.options?.signal?.aborted,
      'Releasing one consumer closed its shared observation',
    );
    currentExecution = nextExecution;
    await tick();
    await events.read.refresh();
    check(
      transport.calls[0]?.options?.signal?.aborted,
      'Changing Run ID left its old observation alive',
    );
    firstPoll.resolve(history(['1', '2']));
    await first;
    check(
      events.read.result?.data.execution.runId === nextExecution.runId &&
        events.read.result.data.events.length === 1,
      'The old Run ID overwrote the replacement',
    );
    await reject(events.connect(), 'UNAUTHENTICATED');
    check(
      events.connectionState === 'error' &&
        events.connectionError?.code === 'UNAUTHENTICATED',
      'Live authorization denial was not recorded',
    );
    check(
      events.read.result === undefined,
      'Live authorization denial retained the protected snapshot',
    );
    check(
      transport.calls.every(
        ({ operation }) =>
          operation === 'history.page' || operation === 'history.follow',
      ),
      'An observation dispatched a workflow command',
    );
  } finally {
    firstPoll.resolve(history(['1']));
    releaseSecond();
    events.dispose();
  }
}

async function nexusIdentitiesAndScope() {
  const permitted = createFakeTransport(context, ({ operation }) =>
    operation === 'attached-nexus.describe'
      ? { historyIncomplete: false, events: [] }
      : operation === 'standalone-nexus.describe'
        ? { runId: execution.runId, info: {}, completionCallbacks: [] }
        : { observation: operation },
  );
  const changedSession = createFakeTransport(
    { ...context, authorizationKey: 'second' },
    ({ operation }) => {
      if (operation === 'nexus-endpoint.describe')
        throw failure(operation, 'FORBIDDEN');
      return { historyIncomplete: true, events: [] };
    },
  );
  let transport = permitted;
  const endpointTarget = { endpointId: 'registry-id' };
  const attachedTarget = { execution, scheduledEventId: '9007199254740993' };
  const standaloneTarget = {
    namespace: 'handler',
    operationId: 'standalone-id',
    runId: execution.runId,
  };
  const endpoint = createNexusEndpointResource({
    transport: () => transport,
    readTarget: () => endpointTarget,
  });
  const attached = createAttachedNexusResource({
    transport: () => transport,
    readTarget: () => attachedTarget,
  });
  const standalone = createStandaloneNexusResource({
    transport: () => transport,
    readTarget: () => standaloneTarget,
  });
  const resources = [endpoint, attached, standalone];
  try {
    check(!permitted.calls.length, 'Construction started a Nexus read');
    await Promise.all(resources.map((resource) => resource.refresh()));
    const expected = [
      ['nexus-endpoint.describe', endpointTarget],
      ['attached-nexus.describe', attachedTarget],
      [
        'standalone-nexus.describe',
        { ...standaloneTarget, includeOutcome: true },
      ],
    ];
    check(
      JSON.stringify(
        permitted.calls.map(({ operation, input }) => [operation, input]),
      ) === JSON.stringify(expected),
      'Nexus reads mixed endpoint, exact caller event, or standalone identities',
    );
    check(
      endpoint.result?.data.observation === 'nexus-endpoint.describe' &&
        attached.result?.data.historyIncomplete === false &&
        standalone.result?.data.runId === execution.runId,
      'A Nexus resource did not expose its own observation',
    );
    transport = changedSession;
    check(
      resources.every((resource) => resource.result === undefined),
      'Nexus resources exposed data from the previous authorization scope',
    );
    await Promise.all([
      reject(endpoint.refresh(), 'FORBIDDEN'),
      attached.refresh(),
    ]);
    check(
      endpoint.initialError?.code === 'FORBIDDEN' &&
        attached.result?.data.historyIncomplete === true,
      'A denied endpoint read interfered with the authorized attached operation',
    );
  } finally {
    for (const resource of resources) resource.dispose();
  }
}

async function intersectionAttachmentCleanup() {
  const sentinel = document.createElement('div');
  sentinel.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px';
  const firstPageRequested = Promise.withResolvers<void>();
  let pageRequests = 0;
  const attach = loadMoreWhenVisible({
    async loadMore() {
      pageRequests++;
      firstPageRequested.resolve();
    },
  });
  document.body.append(sentinel);
  const cleanup = attach(sentinel);
  try {
    await firstPageRequested.promise;
  } finally {
    if (typeof cleanup === 'function') cleanup();
    sentinel.remove();
  }

  const intersectingAgain = Promise.withResolvers<void>();
  const viewport = new IntersectionObserver(([entry]) => {
    if (entry?.isIntersecting) intersectingAgain.resolve();
    else document.body.append(sentinel);
  });
  viewport.observe(sentinel);
  try {
    await intersectingAgain.promise;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    check(pageRequests === 1, 'A detached intersection requested another page');
  } finally {
    viewport.disconnect();
    sentinel.remove();
  }
}

export const resourceScenarios = {
  revokedContinuations,
  staleSearchAndLeases,
  historyOwnershipAndReconnect,
  historyReferenceChanges,
  nexusIdentitiesAndScope,
  intersectionAttachmentCleanup,
  taskQueueSections,
};
