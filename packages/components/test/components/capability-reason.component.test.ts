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

test('a call turned off for the connection says so in one sentence with the call as a monospace suffix', async () => {
  const screen = await render(CapabilityReason, {
    kind: 'disabled',
    operation: 'workflow.pause',
  });
  const callout = document.querySelector(
    '[data-capability-kind="disabled"] .cinder-callout',
  ) as HTMLElement;
  expect(callout.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Turned off for this connection Whoever runs the host or the server decides whether it is enabled. This page cannot change it. Operation workflow.pause',
  );
  const call = document.querySelector(
    '[data-capability-call="workflow.pause"]',
  ) as HTMLElement;
  expect(getComputedStyle(call).fontFamily).toContain('mono');
  // The word and the id wrap as one unit, and the id is set at the word's size.
  const suffix = call.parentElement as HTMLElement;
  expect(getComputedStyle(suffix).display).toBe('inline-block');
  expect(getComputedStyle(call).fontSize).toBe(
    getComputedStyle(suffix).fontSize,
  );
  await expect
    .element(screen.getByText('Turned off for this connection'))
    .toBeVisible();
});

test('a consequence follows the sentence inside the same notice and before the call', async () => {
  await render(CapabilityReason, {
    kind: 'disabled',
    operation: 'workflow.resume',
    consequence: 'The run stays paused.',
  });
  const callout = document.querySelector(
    '[data-capability-kind="disabled"] .cinder-callout',
  ) as HTMLElement;
  expect(callout.textContent?.replace(/\s+/g, ' ').trim()).toBe(
    'Turned off for this connection Whoever runs the host or the server decides whether it is enabled. This page cannot change it. The run stays paused. Operation workflow.resume',
  );
});

test('the time a result was checked stands apart from the call before it', async () => {
  await render(CapabilityReason, {
    kind: 'disabled',
    operation: 'workflow.pause',
    observedAt: Date.parse('2026-11-25T12:00:00Z'),
  });
  const callout = document.querySelector(
    '[data-capability-kind="disabled"] .cinder-callout',
  ) as HTMLElement;
  expect(callout.textContent?.replace(/\s+/g, ' ').trim()).toContain(
    'Operation workflow.pause checked ',
  );
});
