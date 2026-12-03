// Scratch endpoints for live specs, made and removed through the application's own gateway mount
// with a session issued to the page, so a spec leaves the seeded server as it found it.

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

type Endpoint = { id: string; version: string; name: string };

/** Every endpoint the server lists whose name starts with `prefix`. */
export async function endpointsNamed(
  call: GatewayCall,
  prefix: string,
): Promise<Endpoint[]> {
  const listed = await call('nexus-endpoint.list', {});
  const entries =
    (listed.data as { entries: Endpoint[] } | undefined)?.entries ?? [];
  return entries.filter((entry) => entry.name.startsWith(prefix));
}

export async function createEndpoint(
  call: GatewayCall,
  name: string,
  target: { namespace: string; taskQueue: string },
): Promise<Endpoint> {
  const created = await call('nexus-endpoint.create', {
    name,
    targetNamespace: target.namespace,
    taskQueue: target.taskQueue,
  });
  if (!created.ok)
    throw new Error(
      `Creating the scratch endpoint failed: ${created.error?.message}`,
    );
  return (created.data as { endpoint: Endpoint }).endpoint;
}

/** Removes any scratch endpoint with `prefix` still listed; the page's own delete removes the rest. */
export async function removeEndpointsNamed(
  call: GatewayCall,
  prefix: string,
): Promise<void> {
  for (const endpoint of await endpointsNamed(call, prefix))
    await call('nexus-endpoint.delete', {
      endpointId: endpoint.id,
      version: endpoint.version,
    });
}
