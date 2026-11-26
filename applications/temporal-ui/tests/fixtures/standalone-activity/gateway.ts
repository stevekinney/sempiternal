// Scratch standalone activities for live specs, started and read through the application's own
// gateway mount with a session issued to the page, so a spec leaves the seeded server as it found it.

import { randomUUID } from 'node:crypto';
import type { APIRequestContext, Page } from '@playwright/test';

export type GatewayCall = (
  operation: string,
  input: unknown,
) => Promise<{
  ok: boolean;
  data?: unknown;
  error?: { code: string; message: string };
}>;

/** A caller bound to the connection, the page's session cookie and the application's origin. */
export async function gatewayFor(
  page: Page,
  request: APIRequestContext,
  baseURL: string,
  connectionId: string,
): Promise<GatewayCall> {
  const session = (await page.context().cookies()).find(
    (cookie) => cookie.name === 'temporal-ui-session',
  );
  if (session === undefined)
    throw new Error('The layout should have issued a session cookie.');
  return async (operation, input) => {
    const response = await request.post(`/temporal/${connectionId}`, {
      headers: {
        origin: baseURL,
        cookie: `${session.name}=${session.value}`,
      },
      data: {
        version: 1,
        operation,
        context: { connectionId, authorizationKey: session.value },
        input,
      },
    });
    return (await response.json()) as Awaited<ReturnType<GatewayCall>>;
  };
}

const seconds = (value: number) => ({ seconds: String(value), nanos: 0 });

export type ScratchActivity = {
  namespace: string;
  activityId: string;
  runId: string;
};

/**
 * Starts a standalone activity on a task queue no worker polls, so it stays scheduled on its first
 * attempt until the spec acts on it.
 */
export async function startActivity(
  call: GatewayCall,
  namespace: string,
  activityId: string,
): Promise<ScratchActivity> {
  const started = await call('standalone-activity.start', {
    namespace,
    activityId,
    requestId: randomUUID(),
    activityType: 'scratchActivity',
    taskQueue: `${activityId}-queue`,
    arguments: { encoding: 'application', values: [{ scratch: true }] },
    scheduleToCloseTimeout: seconds(300),
    retryPolicy: { maximumAttempts: 4, initialInterval: seconds(1) },
    conflictPolicy: 'fail',
  });
  if (!started.ok)
    throw new Error(
      `Starting the scratch activity failed: ${started.error?.code} ${started.error?.message}`,
    );
  return {
    namespace,
    activityId,
    runId: (started.data as { runId: string }).runId,
  };
}

/** The status word the server reports for a scratch activity, or the error code when it cannot be read. */
export async function activityStatus(
  call: GatewayCall,
  activity: ScratchActivity,
): Promise<string> {
  const described = await call('standalone-activity.describe', activity);
  return described.ok
    ? (described.data as { info: { status: string } }).info.status
    : (described.error?.code ?? 'unknown');
}

/** Ends and removes a scratch activity this spec left behind, whatever state it is in. */
export async function removeActivity(
  call: GatewayCall,
  activity: ScratchActivity,
): Promise<void> {
  const status = await activityStatus(call, activity);
  if (status === 'NOT_FOUND') return;
  if (status === 'running' || status === 'paused') {
    const ended = await call('standalone-activity.terminate', {
      ...activity,
      requestId: randomUUID(),
      reason: 'The live spec is cleaning up',
    });
    if (!ended.ok)
      throw new Error(
        `Ending the scratch activity failed: ${ended.error?.code} ${ended.error?.message}`,
      );
  }
  const removed = await call('standalone-activity.delete', activity);
  if (!removed.ok && removed.error?.code !== 'NOT_FOUND')
    throw new Error(
      `Removing the scratch activity failed: ${removed.error?.code} ${removed.error?.message}`,
    );
}
