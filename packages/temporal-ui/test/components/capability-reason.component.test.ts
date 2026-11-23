import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import CapabilityReason from '../../src/components/capability-reason.svelte';
import { capabilityCopy, capabilityKinds } from '../../src/lib/capability.js';

const blocking = capabilityKinds.filter((kind) => capabilityCopy[kind].blocks);

test('the blocking kinds are the ones the prototype holds back', () => {
  expect(blocking).toEqual([
    'plan-required',
    'not-installed',
    'host-configuration',
    'unauthenticated',
    'forbidden',
    'invalid-input',
    'unsupported',
    'disabled',
    'runtime-forbidden',
  ]);
});

test.each(blocking)(
  '%s renders a disabled control with its reason and no select',
  async (kind) => {
    const screen = await render(CapabilityReason, {
      kind,
      operation: 'batch.start',
      control: 'Start a batch',
    });
    const control = screen
      .getByRole('button', { name: 'Start a batch' })
      .element() as HTMLButtonElement;
    expect(control.disabled).toBe(true);
    await expect
      .element(screen.getByText(capabilityCopy[kind].title))
      .toBeVisible();
    expect(
      screen.container?.querySelector('select') ??
        document.querySelector('select'),
    ).toBeNull();
  },
);

test.each(['available', 'authorization-unknown', 'unknown'] as const)(
  '%s holds nothing back',
  async (kind) => {
    const screen = await render(CapabilityReason, {
      kind,
      operation: 'batch.start',
      control: 'Start a batch',
    });
    expect(
      screen.getByRole('button', { name: 'Start a batch' }).elements(),
    ).toHaveLength(0);
  },
);
