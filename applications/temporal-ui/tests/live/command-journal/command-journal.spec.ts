import { expect, test, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import {
  liveProfilePath,
  root,
} from '../../../../../tooling/temporal-ui-live-state.ts';
import { reload, visit } from '../../support/navigation.ts';

const sessionCookie = 'temporal-ui-session';

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() =>
        typeof address === 'object' && address !== null
          ? resolve(address.port)
          : reject(new Error('No free port.')),
      );
    });
  });
}

async function waitForServer(origin: string): Promise<void> {
  await expect
    .poll(
      async () => {
        try {
          return (await fetch(`${origin}/connections`)).ok;
        } catch {
          return false;
        }
      },
      { intervals: [500], timeout: 15_000 },
    )
    .toBe(true);
}

async function startsWorkflow(
  page: Page,
  baseURL: string,
  workflowId: string,
): Promise<void> {
  await visit(page, '/connections');
  const cookies = await page.context().cookies();
  const session = cookies.find((cookie) => cookie.name === sessionCookie);
  expect(
    session,
    'the layout should have issued a session cookie',
  ).toBeDefined();
  const response = await page.request.post('/temporal/live', {
    headers: {
      origin: baseURL,
      cookie: `${session?.name}=${session?.value}`,
    },
    data: {
      version: 1,
      operation: 'workflow.start',
      context: { connectionId: 'live', authorizationKey: session?.value },
      input: {
        namespace: 'default',
        workflowId,
        workflowType: 'journalLive',
        taskQueue: 'journal-live',
        requestId: randomUUID(),
        executionTimeout: { seconds: '120', nanos: 0 },
        arguments: { encoding: 'application', values: [] },
      },
    },
  });
  const envelope = (await response.json()) as { ok: boolean };
  expect(envelope.ok, JSON.stringify(envelope)).toBe(true);
}

test('[command-journal] a workflow.start through the gateway appears as an accepted entry after reload and a second preview process over the same data directory lists it', async ({
  page,
  baseURL,
}) => {
  const workflowId = `journal-live-${randomUUID()}`;
  await startsWorkflow(page, baseURL ?? '', workflowId);

  await visit(page, '/connections/live/command-journal');
  const row = () =>
    page.getByRole('listitem').filter({
      has: page.locator('[data-journal-entry]'),
      hasText: `Start ${workflowId}`,
    });
  await expect(row()).toContainText('Accepted');
  await expect(row()).toContainText('Local receipt, run recorded');

  // A full reload reads the receipt again from the host, not from the page.
  await reload(page);
  await expect(row()).toContainText('Accepted');

  // The receipt directory is on disk, so a second preview process over the same data directory,
  // which has none of the first one's memory, lists the same receipt.
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  let server: ChildProcess | undefined;
  try {
    server = spawn(
      'pnpm',
      [
        '--filter',
        'temporal-ui',
        'exec',
        'vite',
        'preview',
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--strictPort',
      ],
      {
        cwd: root,
        detached: true,
        stdio: 'ignore',
        env: {
          ...process.env,
          TEMPORAL_UI_PROFILES_FILE: liveProfilePath,
          TEMPORAL_UI_DATA_DIRECTORY: `${root}/.toolkit/temporal-ui/data-live`,
        },
      },
    );
    await waitForServer(origin);
    await visit(page, `${origin}/connections/live/command-journal`);
    await expect(row()).toContainText('Accepted');
  } finally {
    if (server?.pid !== undefined) {
      try {
        process.kill(-server.pid, 'SIGTERM');
      } catch {
        // The process already exited.
      }
    }
  }
});
