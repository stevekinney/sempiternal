import { artifactOperations } from 'sempiternal-web';
import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Host from './fixtures/run-artifacts-host.svelte';

const run = {
  namespace: 'default',
  workflowId: 'order-1',
  runId: '3f0c2f49-2d6a-4a3c-9a52-6f2f3b6f6f10',
};
const id = 'b1d0a2b4-8d3f-4b8e-8f43-0a8b0f4c1a11';
const descriptor = {
  namespace: 'default',
  artifactId: id,
  kind: 'incident',
  sizeBytes: 9,
  sha256: 'a'.repeat(64),
  workflowId: run.workflowId,
  runId: run.runId,
  connectionId: 'local',
  mediaType: 'application/json',
  encoding: 'utf-8',
  createdAt: 1_000,
  expiresAt: 2_000,
  resourceUri: `temporal-artifact:/default/${id}/0`,
};

test('the run view shows the preview, reads only when Open is pressed, and then shows the contents', async () => {
  const reads: unknown[] = [];
  const screen = await render(Host, {
    run,
    execute: async (
      operation: { descriptor: { id: string } },
      input: unknown,
    ) => {
      if (operation.descriptor.id === artifactOperations.list.descriptor.id)
        return { artifacts: [descriptor] };
      reads.push(input);
      return {
        artifact: descriptor,
        offset: 0,
        data: btoa('{"a":"b"}'),
        nextOffset: undefined,
      };
    },
  } as never);
  await expect.element(screen.getByText('Finalized')).toBeVisible();
  expect(screen.container.textContent).toContain('a'.repeat(64));
  expect(screen.container.querySelector('pre')).toBeNull();
  expect(reads).toHaveLength(0);
  await screen.getByRole('button', { name: 'Open artifact' }).click();
  await expect.element(screen.getByText('{"a":"b"}')).toBeVisible();
  expect(reads).toHaveLength(1);
});

test('a failed list shows no contents and says why', async () => {
  const screen = await render(Host, {
    run,
    execute: async () => {
      throw new Error('unreachable');
    },
  } as never);
  await expect
    .poll(() => screen.container.innerHTML)
    .toContain('The artifact could not be read.');
  expect(screen.container.querySelector('pre')).toBeNull();
});
