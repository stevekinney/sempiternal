import { describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  TemporalOperationError,
  type OperationError,
  type OperationTransport,
} from 'temporal-web';
import { planErrors } from '../../src/resources/plan-resource.svelte.js';
import PlanReviewHost from './fixtures/plan-review-host.svelte';

// Markup wraps long sentences, so compare text with whitespace collapsed.
const bodyText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ');
const digest = 'a'.repeat(64);
const plan = (expiresAt = Date.now() + 5 * 60_000) => ({
  version: 1,
  connectionId: 'local',
  request: {
    operation: 'schedule.delete',
    input: { namespace: 'default', scheduleId: 'nightly' },
  },
  selection: { type: 'exact', count: 1 },
  preconditions: [],
  preparedAt: Date.now(),
  expiresAt,
  limitations: ['Runs the schedule already started are not stopped.'],
  digest,
});

const failure = (
  code: OperationError['code'],
  message: string,
  outcome: OperationError['outcome'] = 'not-dispatched',
) =>
  new TemporalOperationError({
    code,
    operationId: 'plan.apply',
    message,
    retry: code === 'UNKNOWN_OUTCOME' ? 'reconcile-first' : 'do-not-retry',
    outcome,
  });

type Script = { apply?: () => unknown; expiresAt?: number };
function inMemoryTransport(script: Script = {}) {
  const calls: { id: string; input: unknown }[] = [];
  const transport = {
    context: { connectionId: 'local', authorizationKey: 'k' },
    async execute(
      operation: { descriptor: { id: string } },
      input: { plan?: unknown },
    ) {
      calls.push({ id: operation.descriptor.id, input });
      if (operation.descriptor.id === 'plan.prepare')
        return plan(script.expiresAt);
      if (operation.descriptor.id === 'plan.show') return input.plan;
      if (operation.descriptor.id === 'plan.apply') {
        const outcome = script.apply?.();
        if (outcome instanceof Error) throw outcome;
        return { outcome: 'accepted', observation: {} };
      }
      throw new Error(`unexpected ${operation.descriptor.id}`);
    },
  };
  return { calls, transport: transport as unknown as OperationTransport };
}

async function pressApplyWhenReady(screen: Awaited<ReturnType<typeof render>>) {
  await expect
    .element(
      screen.getByRole('button', { name: 'Apply plan: Delete schedule' }),
    )
    .toBeVisible();
  await pressApply(screen);
}

async function applyReady(screen: Awaited<ReturnType<typeof render>>) {
  await expect
    .element(
      screen.getByRole('button', { name: 'Apply plan: Delete schedule' }),
    )
    .toBeVisible();
}

async function pressApply(screen: Awaited<ReturnType<typeof render>>) {
  await screen
    .getByRole('button', { name: 'Apply plan: Delete schedule' })
    .click();
  await screen.getByRole('button', { name: /press again/i }).click();
}

describe('PlanReview', () => {
  test('prepares, shows, needs two presses, then applies with the digest as the confirmation', async () => {
    const { calls, transport } = inMemoryTransport();
    const screen = await render(PlanReviewHost, { transport });
    await expect
      .element(
        screen.getByRole('button', { name: 'Apply plan: Delete schedule' }),
      )
      .toBeVisible();
    expect(calls.map((call) => call.id)).toEqual(['plan.prepare', 'plan.show']);
    await screen
      .getByRole('button', { name: 'Apply plan: Delete schedule' })
      .click();
    expect(calls.map((call) => call.id)).not.toContain('plan.apply');
    await screen.getByRole('button', { name: /press again/i }).click();
    await expect
      .poll(() => calls.map((call) => call.id))
      .toEqual(['plan.prepare', 'plan.show', 'plan.apply']);
    expect(calls[2]?.input).toMatchObject({
      confirm: digest,
      plan: { digest },
    });
    await expect
      .poll(() => bodyText())
      .toMatch(/does not prove that this request caused it/);
  });

  test('an applied plan lists every check that held, each marked done', async () => {
    const { transport } = inMemoryTransport();
    const screen = await render(PlanReviewHost, { transport });
    await pressApplyWhenReady(screen);
    await expect.poll(() => bodyText()).toContain('Sent to Temporal');
    const text = bodyText();
    for (const row of [
      'Digest matches the reviewed plan',
      'Authorization checked again',
      'Current state compared with the plan',
    ])
      expect(text).toContain(row);
    expect(
      document.querySelectorAll('[aria-label="Apply progress"] li').length,
    ).toBe(5);
    expect(
      document.querySelectorAll(
        '[aria-label="Apply progress"] li[data-cinder-state="complete"]',
      ).length,
    ).toBe(5);
  });

  test('an expired plan renders the expired copy and is never sent', async () => {
    const { calls, transport } = inMemoryTransport({
      expiresAt: Date.now() + 250,
    });
    const screen = await render(PlanReviewHost, { transport });
    await expect
      .element(
        screen.getByRole('button', { name: 'Apply plan: Delete schedule' }),
      )
      .toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await pressApply(screen);
    await expect.poll(() => bodyText()).toContain(planErrors.expired);
    expect(bodyText()).toContain('Prepare a new plan and review it again.');
    // The design prints the code before Nothing was sent, as the changed copy does.
    expect(bodyText()).toContain('CONFLICT');
    expect(
      document.querySelectorAll('[aria-label="Apply progress"]').length,
    ).toBe(0);
    expect(calls.map((call) => call.id)).not.toContain('plan.apply');
  });

  test('a changed target renders the changed copy with a way to prepare a new plan', async () => {
    const { transport } = inMemoryTransport({
      apply: () => failure('CONFLICT', planErrors.changed),
    });
    const screen = await render(PlanReviewHost, { transport });
    await expect
      .element(
        screen.getByRole('button', { name: 'Apply plan: Delete schedule' }),
      )
      .toBeVisible();
    await pressApply(screen);
    await expect.poll(() => bodyText()).toContain(planErrors.changed);
    expect(bodyText()).toContain(
      'Prepare a new plan to review the state as it is now.',
    );
    await expect
      .element(screen.getByRole('button', { name: 'Prepare a new plan' }))
      .toBeVisible();
    // The sentence leads and the code follows it as a suffix, never the other way round.
    expect(bodyText()).toContain('Nothing was sent to Temporal');
    expect(bodyText()).not.toContain('CONFLICT. ');
    const code = document.querySelector('[data-error-code="CONFLICT"]');
    expect(code?.textContent).toBe('CONFLICT');
    expect(bodyText().indexOf('Nothing was sent to Temporal')).toBeLessThan(
      bodyText().indexOf('CONFLICT'),
    );
    expect(bodyText()).toContain('Digest matches the reviewed plan');
    expect(bodyText()).toContain('Authorization checked again');
    expect(bodyText()).not.toContain('Sent to Temporal');
  });

  test('the review has one filled primary: Apply plan trails, the direct command is quiet', async () => {
    await page.viewport(1280, 800);
    const { transport } = inMemoryTransport();
    const screen = await render(PlanReviewHost, {
      transport,
      direct: { dispatch: 'direct' as const, run: async () => ({}) },
    });
    await applyReady(screen);
    const apply = screen
      .getByRole('button', { name: 'Apply plan: Delete schedule' })
      .element() as HTMLElement;
    const directButton = screen
      .getByRole('button', { name: 'Run it directly' })
      .element() as HTMLElement;
    // Apply is the one filled button: the destructive two-press face (Cinder draws it soft at rest
    // and solid once armed). The direct command is a ghost button, so it can never out-weigh it.
    expect(apply.className).toMatch(/button-variant-(soft-danger|danger)/);
    expect(directButton.className).toContain('button-variant-ghost');
    expect(
      document.querySelectorAll(
        '.review .button-variant-primary, .review .button-variant-danger, .review .button-variant-soft-danger',
      ),
    ).toHaveLength(1);
    expect(apply.getBoundingClientRect().left).toBeGreaterThan(
      directButton.getBoundingClientRect().left,
    );
    expect(apply.getBoundingClientRect().top).toBeCloseTo(
      directButton.getBoundingClientRect().top,
      -1,
    );
  });

  test('on a phone the primary is on top of the stack', async () => {
    await page.viewport(390, 844);
    const { transport } = inMemoryTransport();
    const screen = await render(PlanReviewHost, {
      transport,
      direct: { dispatch: 'direct' as const, run: async () => ({}) },
    });
    await applyReady(screen);
    const apply = screen
      .getByRole('button', { name: 'Apply plan: Delete schedule' })
      .element()
      .getBoundingClientRect();
    const directRect = screen
      .getByRole('button', { name: 'Run it directly' })
      .element()
      .getBoundingClientRect();
    expect(apply.bottom).toBeLessThanOrEqual(directRect.top);
    expect(apply.width).toBeCloseTo(directRect.width, 0);
  });

  test('the armed labels say what the second press does', async () => {
    const { transport } = inMemoryTransport();
    const screen = await render(PlanReviewHost, {
      transport,
      direct: { dispatch: 'direct' as const, run: async () => ({}) },
    });
    await applyReady(screen);
    await screen.getByRole('button', { name: 'Run it directly' }).click();
    await expect
      .element(
        screen.getByRole('button', {
          name: 'Press again to run it directly',
        }),
      )
      .toBeVisible();
    await screen
      .getByRole('button', { name: 'Apply plan: Delete schedule' })
      .click();
    await expect
      .element(screen.getByRole('button', { name: 'Press again to apply' }))
      .toBeVisible();
    expect(bodyText()).not.toContain('Press again to confirm');
  });

  test('the prepared and expiry times read as local 12-hour times without a zone', async () => {
    const { transport } = inMemoryTransport();
    const screen = await render(PlanReviewHost, { transport });
    await applyReady(screen);
    expect(bodyText()).toMatch(
      /\d{1,2}:\d{2} [AP]M, expires \d{1,2}:\d{2} [AP]M/,
    );
    expect(bodyText()).not.toContain('UTC');
  });

  test('a FORBIDDEN plan-required refusal of the direct command renders the refusal copy', async () => {
    const { transport } = inMemoryTransport();
    const direct = {
      dispatch: 'direct' as const,
      run: async () => {
        throw failure(
          'FORBIDDEN',
          'This host requires a verified operation plan.',
        );
      },
    };
    const screen = await render(PlanReviewHost, { transport, direct });
    await expect
      .element(screen.getByRole('button', { name: 'Run it directly' }))
      .toBeVisible();
    await screen.getByRole('button', { name: 'Run it directly' }).click();
    await screen.getByRole('button', { name: /press again/i }).click();
    await expect.poll(() => bodyText()).toContain('Direct call refused');
    expect(bodyText()).toContain(
      'Nothing was sent to Temporal (outcome: not-dispatched).',
    );
    expect(
      document.querySelector('[data-error-code="FORBIDDEN"]')?.textContent,
    ).toBe('FORBIDDEN');
  });

  test('UNKNOWN_OUTCOME links to the command journal and offers no button and no retry', async () => {
    const { calls, transport } = inMemoryTransport({
      apply: () =>
        failure('UNKNOWN_OUTCOME', 'The answer was lost.', 'unknown'),
    });
    const screen = await render(PlanReviewHost, { transport });
    await expect
      .element(
        screen.getByRole('button', { name: 'Apply plan: Delete schedule' }),
      )
      .toBeVisible();
    await pressApply(screen);
    const link = screen.getByRole('link', {
      name: 'See it in the command journal',
    });
    await expect.element(link).toBeVisible();
    expect(link.element().getAttribute('href')).toBe(
      '/connections/local/command-journal',
    );
    expect(page.getByRole('button').elements()).toHaveLength(0);
    expect(bodyText()).not.toMatch(/retry|try again/i);
    expect(calls.filter((call) => call.id === 'plan.apply')).toHaveLength(1);
  });
});
