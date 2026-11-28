import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import { openScratch } from '../../../../../fixtures/temporal/ui-scratch.ts';
import { readLiveState } from '../../../../../tooling/temporal-ui-live-state.ts';
import { visit } from '../../support/navigation.ts';

// The Payloads tab against the real, seeded Temporal server. The scratch run is started with no
// worker and no input, so it records no payload of its own; a Signal with an input is sent to it
// through the gateway, which records one.

async function gateway(
  page: Page,
  request: APIRequestContext,
  baseURL: string | undefined,
  operation: string,
  input: unknown,
) {
  const session = (await page.context().cookies()).find(
    (cookie) => cookie.name === 'temporal-ui-session',
  );
  expect(session, 'the layout issues the session cookie').toBeDefined();
  const response = await request.post('/temporal/live', {
    headers: {
      origin: baseURL ?? '',
      cookie: `${session?.name}=${session?.value}`,
    },
    data: {
      version: 1,
      operation,
      context: { connectionId: 'live', authorizationKey: session?.value },
      input,
    },
  });
  expect(response.status(), operation).toBe(200);
}

const path = (workflowId: string, runId: string, query = '') =>
  `/connections/live/namespaces/default/workflows/${encodeURIComponent(workflowId)}/runs/${runId}/payloads${query}`;

test('[run-payloads] a seeded run with no input says it has no payloads, and a Signal sent through the gateway is then listed with its encoding and size from the real History', async ({
  page,
  request,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const scratch = await openScratch(readLiveState().address, 'default');
  try {
    const { workflowId, runId } = await scratch.startWorkflow('payloads');
    await visit(page, path(workflowId, runId));
    await expect(page.locator('[data-run-header]')).toContainText('Running');
    await expect(page.locator('[data-payloads-empty]')).toContainText(
      'This run has no payloads',
    );
    await gateway(page, request, baseURL, 'workflow.signal', {
      execution: {
        kind: 'workflow-execution',
        connectionId: 'live',
        namespace: 'default',
        workflowId,
        runId,
      },
      requestId: `run-payloads-live-${Date.now()}`,
      name: 'note',
      arguments: { encoding: 'application', values: [{ text: 'ping' }] },
    });
    await visit(page, path(workflowId, runId));
    const list = page.getByRole('navigation', {
      name: /payloads? in this run$/,
    });
    await expect(list.getByRole('button')).toHaveCount(1, { timeout: 15_000 });
    await expect(list).toContainText('Signal note');
    const detail = page.locator('[data-run-payloads] [data-payload-id]');
    await expect(detail.locator('.chips .cinder-badge').first()).toHaveText(
      'json/plain',
    );
    await expect(detail.locator('.cinder-payload-inspector')).toContainText(
      'ping',
    );
    // The real host installs no payload operations, and a payload it can read needs none.
    await expect(
      page.getByRole('button', { name: 'Decode with codec' }),
    ).toHaveCount(0);
    // A second Signal carries a payload sealed by a codec. It stays encoded, and the real host,
    // which was given no `payloads` option, says decoding needs configuring and sends nothing.
    await gateway(page, request, baseURL, 'workflow.signal', {
      execution: {
        kind: 'workflow-execution',
        connectionId: 'live',
        namespace: 'default',
        workflowId,
        runId,
      },
      requestId: `run-payloads-live-sealed-${Date.now()}`,
      name: 'sealed',
      arguments: {
        encoding: 'wire',
        payloads: [
          {
            metadata: {
              encoding: Buffer.from('binary/encrypted').toString('base64'),
            },
            data: Buffer.from('sealed-by-a-codec').toString('base64'),
          },
        ],
      },
    });
    await visit(page, path(workflowId, runId));
    await expect(list.getByRole('button')).toHaveCount(2, { timeout: 15_000 });
    await list.getByRole('button', { name: /Signal sealed/ }).click();
    await expect(detail.locator('.chips .cinder-badge').first()).toHaveText(
      'binary/encrypted',
    );
    const reason = detail.locator('[data-capability-kind]');
    await expect(reason).toHaveAttribute(
      'data-capability-kind',
      'host-configuration',
    );
    await expect(reason).toHaveAttribute(
      'data-capability-operation',
      'payload.decode',
    );
    await expect(
      page.getByRole('button', { name: 'Decode with codec' }),
    ).toBeDisabled();
  } finally {
    await scratch.close();
  }
});
