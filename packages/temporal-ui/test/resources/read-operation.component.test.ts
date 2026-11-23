import { flushSync } from 'svelte';
import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { OperationTransport } from 'temporal-web';
import {
  createControls,
  createControlledTransport,
} from './controls.svelte.js';
import ReadOperation from './fixtures/read-operation.svelte';

const text = (id: string) => page.getByTestId(id);
const read = (id: string) => () => text(id).element().textContent;

async function mount() {
  const controls = createControls();
  const { transport, requests } = createControlledTransport(controls);
  const screen = await render(ReadOperation, {
    controls,
    transport: transport as unknown as OperationTransport,
  });
  return { controls, requests, screen };
}

test('a scope change drops the previous result', async () => {
  const { controls } = await mount();
  await expect.poll(read('result')).toMatch(/"count":1/);
  controls.namespace = 'orders';
  // The result read under `default` is never shown under `orders`: it is replaced, not carried over.
  await expect.poll(read('result')).toMatch(/"count":2/);
  controls.authorizationKey = 'key-2';
  await expect.poll(read('result')).toMatch(/"count":2/);
});

test('a result read under another scope is not visible while the new read is pending', async () => {
  const { controls } = await mount();
  await expect.poll(read('result')).toMatch(/"count":1/);
  controls.connectionId = 'other';
  controls.namespace = 'orders';
  flushSync();
  const seen = new Set<string | null>();
  for (let index = 0; index < 20; index += 1) {
    seen.add(read('result')());
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect([...seen].some((value) => value?.includes('"count":1'))).toBe(false);
});

test('an authorization failure wipes the result', async () => {
  const { controls, screen } = await mount();
  await expect.poll(read('result')).toMatch(/"count":1/);
  controls.mode = 'forbidden';
  await screen.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(read('result')).toMatch(/^none$/);
});

test('a read error with a prior result becomes a refresh error and keeps the result', async () => {
  const { controls, screen } = await mount();
  await expect.poll(read('result')).toMatch(/"count":1/);
  controls.mode = 'internal';
  await screen.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(read('refresh-error')).toMatch(/INTERNAL/);
  expect(read('result')()).toMatch(/"count":1/);
  expect(read('initial-error')()).toMatch(/none/);
});
