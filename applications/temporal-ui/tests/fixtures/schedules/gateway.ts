// Calls the application's own gateway mount with a session issued to the page, so a live spec can
// read what the server holds (a schedule listing) and stop what a command started, and leave the
// seeded server as it found it.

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

/** The ids of every schedule `schedule.list` holds in the namespace. */
export async function listedSchedules(
  call: GatewayCall,
  namespace: string,
): Promise<string[]> {
  const listed = await call('schedule.list', { namespace });
  return (
    (listed.data as { entries: { scheduleId: string }[] } | undefined)
      ?.entries ?? []
  ).map((entry) => entry.scheduleId);
}

/** Terminates a run a schedule started, so the trigger leaves no open workflow behind. */
export async function terminateRun(
  call: GatewayCall,
  connectionId: string,
  namespace: string,
  workflowId: string,
  runId: string,
): Promise<void> {
  await call('workflow.terminate', {
    execution: {
      kind: 'workflow-execution',
      connectionId,
      namespace,
      workflowId,
      runId,
    },
    reason: 'UI spec finished',
  });
}
