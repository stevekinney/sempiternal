import { describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  TemporalOperationError,
  type OperationError,
  type OperationTransport,
} from 'sempiternal-web';
import { planErrors } from '../../src/resources/plan-resource.svelte.js';
import PlanReviewHost from './fixtures/plan-review-host.svelte';

// Markup wraps long sentences, so compare text with whitespace collapsed.
const bodyText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ');
const digest = 'a'.repeat(64);
const plan = (
  expiresAt = Date.now() + 5 * 60_000,
  limitations = ['Runs the schedule already started are not stopped.'],
) => ({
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
  limitations,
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

type Script = {
  apply?: () => unknown;
  expiresAt?: number;
  limitations?: string[];
};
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
        return plan(script.expiresAt, script.limitations);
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

  test('the review emphasizes Apply plan and keeps the direct command secondary', async () => {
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
      .getByRole('button', { name: 'Delete schedule without plan' })
      .element() as HTMLElement;
    // Apply is the one filled button: the destructive two-press face, a solid danger button. The
    // direct command is a secondary button, so it can never out-weigh it.
    expect(apply.className).toContain('button-variant-danger');
    expect(apply.className).not.toContain('soft-danger');
    expect(directButton.className).toContain('button-variant-secondary');
    expect(
      document.querySelectorAll(
        '[data-plan-review] .button-variant-primary, [data-plan-review] .button-variant-danger, [data-plan-review] .button-variant-soft-danger',
      ),
    ).toHaveLength(1);
  });

  test('both actions fit the footer in reading order', async () => {
    const { transport } = inMemoryTransport();
    const direct = { dispatch: 'direct' as const, run: async () => ({}) };
    for (const width of [1280, 390, 320]) {
      await page.viewport(width, 844);
      const screen = await render(PlanReviewHost, { transport, direct });
      await applyReady(screen);
      const applyButton = screen
        .getByRole('button', { name: 'Apply plan: Delete schedule' })
        .element();
      const directButton = screen
        .getByRole('button', { name: 'Delete schedule without plan' })
        .element();
      // A side drawer enters from outside the viewport. Wait for both actions to arrive.
      for (const button of [applyButton, directButton]) {
        await expect
          .poll(() => button.getBoundingClientRect().right, {
            message: `${width}px`,
          })
          .toBeLessThanOrEqual(width);
        expect(
          button.getBoundingClientRect().left,
          `${width}px`,
        ).toBeGreaterThanOrEqual(0);
      }
      const apply = applyButton.getBoundingClientRect();
      const directRect = directButton.getBoundingClientRect();
      if (width === 320 || directRect.bottom <= apply.top) {
        expect(directRect.bottom, `${width}px`).toBeLessThanOrEqual(apply.top);
      } else {
        expect(directRect.right, `${width}px`).toBeLessThanOrEqual(apply.left);
      }
      await screen.unmount();
    }
  });

  test('the review is a drawer: a non-modal panel at 900px and wider, a modal sheet below', async () => {
    const { transport } = inMemoryTransport();
    await page.viewport(1280, 800);
    const wide = await render(PlanReviewHost, { transport });
    await applyReady(wide);
    const panel = document.querySelector('[data-plan-review]');
    expect(panel?.getAttribute('data-cinder-modal')).toBe('false');
    expect(
      panel
        ?.querySelector('.cinder-drawer__panel')
        ?.getAttribute('data-cinder-placement'),
    ).toBe('right');
    expect(panel?.closest('table')).toBeNull();
    await wide.unmount();
    await page.viewport(390, 844);
    const narrow = await render(PlanReviewHost, { transport });
    await applyReady(narrow);
    const sheet = document.querySelector('dialog[data-cinder-modal="true"]');
    expect(
      sheet
        ?.querySelector('.cinder-drawer__panel')
        ?.getAttribute('data-cinder-placement'),
    ).toBe('bottom');
  });

  test('the body is a plain-sentence title, one-line facts, a 32 plus 32 digest with a copy control, and the three lists', async () => {
    await page.viewport(1280, 800);
    const { transport } = inMemoryTransport();
    const screen = await render(PlanReviewHost, { transport });
    await applyReady(screen);
    const title = document.querySelector('#review-title');
    expect(title?.textContent?.trim()).toBe('Delete schedule nightly');
    expect(title?.querySelector('code')?.textContent).toBe('nightly');
    // No Acts on row for one exact target, and no row that repeats the title.
    const terms = [...document.querySelectorAll('[data-plan-review] dt')].map(
      (term) => term.textContent?.trim().replace(/\s+/g, ' '),
    );
    expect(terms).toEqual(['Prepared', 'Digest Copy the plan digest']);
    for (const pair of document.querySelectorAll('[data-plan-review] dt')) {
      if (pair.closest('.digest-row') !== null) continue;
      const value = pair.nextElementSibling as HTMLElement;
      expect(
        Math.abs(
          pair.getBoundingClientRect().top - value.getBoundingClientRect().top,
        ),
      ).toBeLessThan(4);
    }
    // The digest is 64 characters in a block 32 characters wide: two even lines of monospace.
    const digestBlock = document.querySelector('.digest') as HTMLElement;
    expect(digestBlock.textContent).toBe(digest);
    expect(getComputedStyle(digestBlock).fontFamily).toMatch(/mono/i);
    const lineHeight = Number.parseFloat(
      getComputedStyle(digestBlock).lineHeight,
    );
    expect(
      Math.round(digestBlock.getBoundingClientRect().height / lineHeight),
    ).toBe(2);
    expect(
      document.querySelector('[data-plan-review] dt .cinder-copy-button'),
    ).not.toBeNull();
    const headings = [
      ...document.querySelectorAll('[data-plan-review] h3'),
    ].map((heading) => heading.textContent);
    expect(headings).toEqual([
      'If you apply it',
      'What this plan does not cover',
    ]);
    // The state-can-change caveat is not repeated in every review.
    expect(bodyText()).not.toMatch(/state can still change/);
    for (const item of document.querySelectorAll('[data-plan-review] .list li'))
      expect(getComputedStyle(item).fontWeight).toBe('400');
  });

  test('the direct confirmation keeps its route and button width clear', async () => {
    const { transport } = inMemoryTransport();
    let directCalls = 0;
    const screen = await render(PlanReviewHost, {
      transport,
      direct: {
        dispatch: 'direct' as const,
        run: async () => {
          directCalls += 1;
          return {};
        },
      },
    });
    await applyReady(screen);
    const direct = screen.getByRole('button', {
      name: 'Delete schedule without plan',
    });
    const width = direct.element().getBoundingClientRect().width;
    await direct.click();
    const confirm = screen.getByRole('button', {
      name: 'Confirm without plan',
    });
    await expect.element(confirm).toBeVisible();
    expect(confirm.element().getBoundingClientRect().width).toBe(width);
    expect(directCalls).toBe(0);
    await screen
      .getByRole('button', { name: 'Apply plan: Delete schedule' })
      .click();
    await expect
      .element(screen.getByRole('button', { name: 'Press again to apply' }))
      .toBeVisible();
  });

  test('applying the plan is disabled while a direct command is in flight', async () => {
    const { calls, transport } = inMemoryTransport();
    let release: () => void = () => {};
    const screen = await render(PlanReviewHost, {
      transport,
      direct: {
        dispatch: 'direct' as const,
        run: () => new Promise((resolve) => (release = () => resolve({}))),
      },
    });
    await applyReady(screen);
    await screen
      .getByRole('button', { name: 'Delete schedule without plan' })
      .click();
    await screen.getByRole('button', { name: 'Confirm without plan' }).click();
    await expect
      .element(
        screen.getByRole('button', { name: 'Apply plan: Delete schedule' }),
      )
      .toBeDisabled();
    expect(calls.map((call) => call.id)).not.toContain('plan.apply');
    release();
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
      .element(
        screen.getByRole('button', { name: 'Delete schedule without plan' }),
      )
      .toBeVisible();
    await screen
      .getByRole('button', { name: 'Delete schedule without plan' })
      .click();
    await screen.getByRole('button', { name: 'Confirm without plan' }).click();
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
    // Only the drawer's own ways to close it remain: nothing sends the request again.
    expect(
      page
        .getByRole('button')
        .elements()
        .map(
          (button) =>
            button.getAttribute('aria-label') ?? button.textContent?.trim(),
        ),
    ).toEqual(['Close review', 'Copy the plan digest', 'Close']);
    expect(bodyText()).not.toMatch(/retry|try again/i);
    expect(calls.filter((call) => call.id === 'plan.apply')).toHaveLength(1);
  });

  test('an UNKNOWN_OUTCOME from the direct command offers neither the direct command nor the plan again', async () => {
    const { calls, transport } = inMemoryTransport();
    let directCalls = 0;
    const direct = {
      dispatch: 'direct' as const,
      run: async () => {
        directCalls += 1;
        throw failure('UNKNOWN_OUTCOME', 'The answer was lost.', 'unknown');
      },
    };
    const screen = await render(PlanReviewHost, { transport, direct });
    await applyReady(screen);
    await screen
      .getByRole('button', { name: 'Delete schedule without plan' })
      .click();
    await screen.getByRole('button', { name: 'Confirm without plan' }).click();
    await expect
      .poll(() => bodyText())
      .toContain('The outcome of this request is not known');
    const link = screen.getByRole('link', {
      name: 'See it in the command journal',
    });
    await expect.element(link).toBeVisible();
    expect(
      document.querySelector('[data-error-code="UNKNOWN_OUTCOME"]'),
    ).not.toBeNull();
    // Temporal may already have run it: nothing in the drawer can send it again.
    expect(
      page
        .getByRole('button')
        .elements()
        .map(
          (button) =>
            button.getAttribute('aria-label') ?? button.textContent?.trim(),
        ),
    ).toEqual(['Close review', 'Copy the plan digest', 'Close']);
    expect(directCalls).toBe(1);
    expect(calls.filter((call) => call.id === 'plan.apply')).toHaveLength(0);
  });

  test('a direct command that was sent leaves no plan to apply on top of it', async () => {
    const { calls, transport } = inMemoryTransport();
    const direct = { dispatch: 'direct' as const, run: async () => ({}) };
    const screen = await render(PlanReviewHost, { transport, direct });
    await applyReady(screen);
    await screen
      .getByRole('button', { name: 'Delete schedule without plan' })
      .click();
    await screen.getByRole('button', { name: 'Confirm without plan' }).click();
    await expect.poll(() => bodyText()).toContain('Sent without a review');
    expect(
      page.getByRole('button', { name: /Apply plan/ }).elements(),
    ).toHaveLength(0);
    expect(calls.filter((call) => call.id === 'plan.apply')).toHaveLength(0);
  });

  test('a direct command refused before dispatch says nothing was sent and can be run again', async () => {
    const { transport } = inMemoryTransport();
    const direct = {
      dispatch: 'direct' as const,
      run: async () => {
        throw failure('UNAVAILABLE', 'Temporal is not answering.');
      },
    };
    const screen = await render(PlanReviewHost, { transport, direct });
    await applyReady(screen);
    await screen
      .getByRole('button', { name: 'Delete schedule without plan' })
      .click();
    await screen.getByRole('button', { name: 'Confirm without plan' }).click();
    await expect
      .poll(() => bodyText())
      .toContain('Nothing was sent to Temporal (outcome: not-dispatched).');
    expect(
      document.querySelector('[data-error-code="UNAVAILABLE"]'),
    ).not.toBeNull();
    await expect
      .element(
        screen.getByRole('button', { name: 'Delete schedule without plan' }),
      )
      .toBeVisible();
  });

  test('the resource and the operation are set in monospace as whole words only, never inside another word', async () => {
    await page.viewport(1280, 800);
    const { transport } = inMemoryTransport({
      limitations: [
        'The nightly run is not stopped, and nightlyish is a different name.',
        'Calling schedule.delete twice is safe.',
      ],
    });
    const screen = await render(PlanReviewHost, { transport });
    await applyReady(screen);
    const items = [
      ...document.querySelectorAll('[data-plan-review] .list li'),
    ].map((item) => ({
      text: item.textContent?.replace(/\s+/g, ' ').trim(),
      code: [...item.querySelectorAll('code')].map((code) => code.textContent),
    }));
    const limited = items.filter((item) => item.text?.includes('nightly'));
    expect(limited[0]?.code).toEqual(['nightly']);
    expect(limited[0]?.text).toContain('nightlyish');
    expect(limited[0]?.code).not.toContain('nightlyish');
    const operation = items.find((item) => item.text?.includes('Calling'));
    expect(operation?.code).toEqual(['schedule.delete']);
  });
});
