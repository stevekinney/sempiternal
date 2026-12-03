import { expect, type Page } from '@playwright/test';
import {
  defineRunCaptures,
  type RunCapture,
} from '../../fixtures/run-now/captures.ts';
import {
  actionRun,
  actionsPath,
  type ActionStubOptions,
} from '../../fixtures/run-actions/action-stubs.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { scrollPage } from '../../support/scroll.ts';
import { freezeTimers, thawTimers } from '../../support/two-press.ts';

// The states of Actions the design review reads: Reset with its points and consequences and its
// review, the version change with its preview, its steps and its waiting state, cancel, terminate
// and delete with their reviews, Pause and Resume with their steps, an unknown outcome, a call the
// host holds back, a plan that expired, a closed run, Export, and the placeholder. Each is measured
// at 390 and 768 on a touch screen and at 1280, in light and dark.

// A press that sends scrolls the page to its control, and a sticky header over scrolled content is
// not a layout problem, so each state is measured from the top, as a person first sees it.
const capture = (spec: RunCapture) =>
  defineRunCaptures({
    ...spec,
    ready: async (page) => {
      await spec.ready(page);
      await scrollPage(page, 'top');
    },
  });

const versioned = {
  deployment: 'orders',
  buildId: '2026.11.2',
  behavior: 'auto-upgrade',
} as const;
const open = { status: 'running', versioning: versioned } as const;
const closed = { status: 'completed' } as const;
const paused = { status: 'paused', blocker: 'paused' } as const;

const answered = (options: ActionStubOptions) => async (page: Page) => {
  await installGatewayStub(page, actionRun({ run: open, ...options }).handlers);
};
const press = (page: Page, label: string) =>
  page.getByRole('button', { name: label, exact: true });
const reviewing = (page: Page) =>
  page.locator('[data-plan-review] [data-plan-stage="review"]');

/** The review's two presses, with the page's timers held so neither press is late. */
async function apply(page: Page, label: string) {
  await freezeTimers(page);
  await page.getByRole('button', { name: label }).click();
  await page.getByRole('button', { name: /press again to apply/i }).click();
  await thawTimers(page);
}

/** A phone's review is a sheet whose body scrolls: a person who has pressed apply reads its end. */
const readEnd = (page: Page) =>
  page
    .locator('.cinder-drawer__body')
    .evaluate((body) =>
      body.scrollTo({ top: body.scrollHeight, behavior: 'instant' }),
    );

capture({
  id: 'run-actions',
  path: actionsPath(),
  fixture: answered({}),
  ready: async (page) => {
    await expect(page.getByRole('radio', { name: /^Event #3 / })).toBeVisible();
    await expect(press(page, 'Prepare a reset plan')).toBeVisible();
  },
});

capture({
  id: 'run-actions-reset-closed',
  path: actionsPath(),
  fixture: answered({ run: closed }),
  ready: async (page) => {
    await expect(page.getByText('Left as it is')).toBeVisible();
  },
});

capture({
  id: 'run-actions-reset-review',
  path: actionsPath(),
  fixture: answered({}),
  ready: async (page) => {
    await press(page, 'Prepare a reset plan').click();
    await expect(reviewing(page)).toBeVisible();
  },
});

capture({
  id: 'run-actions-reset-applied',
  path: actionsPath(),
  fixture: answered({}),
  ready: async (page) => {
    await press(page, 'Prepare a reset plan').click();
    await expect(reviewing(page)).toBeVisible();
    await apply(page, 'Apply plan: Reset');
    await expect(
      page.locator('.cinder-callout__title', {
        hasText: 'Temporal names the new run this reset started',
      }),
    ).toBeVisible();
    await readEnd(page);
  },
});

capture({
  id: 'run-actions-reset-lookup',
  path: actionsPath(),
  fixture: answered({}),
  ready: async (page) => {
    await page.getByLabel('Or check an Event ID').fill('5');
    await press(page, 'Check event').click();
    await expect(
      page.getByText('is not a workflow task event', { exact: false }),
    ).toBeVisible();
  },
});

capture({
  id: 'run-actions-reset-expired',
  path: actionsPath(),
  fixture: answered({ plan: 'expired' }),
  ready: async (page) => {
    await press(page, 'Prepare a reset plan').click();
    await expect(reviewing(page)).toBeVisible();
    await apply(page, 'Apply plan: Reset');
    await expect(
      page.getByRole('button', { name: 'Prepare a new plan' }),
    ).toBeVisible();
    await readEnd(page);
  },
});

capture({
  id: 'run-actions-reset-changed',
  path: actionsPath(),
  fixture: answered({ plan: 'changed' }),
  ready: async (page) => {
    await press(page, 'Prepare a reset plan').click();
    await expect(reviewing(page)).toBeVisible();
    await apply(page, 'Apply plan: Reset');
    await expect(
      page.getByRole('button', { name: 'Prepare a new plan' }),
    ).toBeVisible();
    await readEnd(page);
  },
});

capture({
  id: 'run-actions-reset-plan-only',
  path: actionsPath(),
  fixture: answered({ dispatch: 'review-plan-required' }),
  ready: async (page) => {
    await press(page, 'Prepare a reset plan').click();
    await expect(page.getByText('Plan-only on this host')).toBeVisible();
  },
});

capture({
  id: 'run-actions-version',
  path: actionsPath('?action=version'),
  fixture: answered({}),
  ready: async (page) => {
    await expect(page.locator('[data-version-preview]')).toBeVisible();
  },
});

capture({
  id: 'run-actions-version-sent',
  path: actionsPath('?action=version'),
  fixture: answered({}),
  ready: async (page) => {
    await press(page, 'Apply override').click();
    await expect(page.locator('[data-pipeline-phase="seen"]')).toBeVisible();
  },
});

capture({
  id: 'run-actions-version-no-worker',
  path: actionsPath('?action=version'),
  fixture: answered({ pollerBuilds: ['2026.11.2'] }),
  ready: async (page) => {
    await expect(
      page.getByText('No worker on that build is polling'),
    ).toBeVisible();
    await press(page, 'Apply override').click();
    await expect(page.locator('[data-pipeline-phase="waiting"]')).toBeVisible();
  },
});

capture({
  id: 'run-actions-version-unknown',
  path: actionsPath('?action=version'),
  fixture: answered({ commands: { 'workflow.change-version': 'unknown' } }),
  ready: async (page) => {
    await press(page, 'Apply override').click();
    await expect(page.locator('[data-unknown-outcome]')).toBeVisible();
  },
});

capture({
  id: 'run-actions-version-pollers-unknown',
  path: actionsPath('?action=version'),
  fixture: answered({ pollers: 'fails' }),
  ready: async (page) => {
    await expect(page.getByText('workers not known').first()).toBeVisible();
  },
});

capture({
  id: 'run-actions-resume-unknown',
  path: actionsPath('?action=pause'),
  fixture: answered({
    run: paused,
    commands: { 'workflow.resume': 'unknown' },
  }),
  ready: async (page) => {
    await press(page, 'Resume this run').click();
    await expect(page.locator('[data-unknown-outcome]')).toBeVisible();
  },
});

capture({
  id: 'run-actions-cancel',
  path: actionsPath('?action=cancel'),
  fixture: answered({
    run: { status: 'running', workers: 'none', versioning: versioned },
  }),
  ready: async (page) => {
    await press(page, 'Review cancellation').click();
    await expect(reviewing(page)).toBeVisible();
  },
});

capture({
  id: 'run-actions-terminate-applied',
  path: actionsPath('?action=terminate'),
  fixture: answered({}),
  ready: async (page) => {
    await press(page, 'Review termination').click();
    await expect(reviewing(page)).toBeVisible();
    await apply(page, 'Apply plan: Terminate');
    await expect(
      page.locator('.cinder-callout__title', {
        hasText: 'Temporal shows Terminated',
      }),
    ).toBeVisible();
    await readEnd(page);
  },
});

capture({
  id: 'run-actions-delete',
  path: actionsPath('?action=delete'),
  fixture: answered({ run: closed }),
  ready: async (page) => {
    await press(page, 'Review deletion').click();
    await expect(reviewing(page)).toBeVisible();
  },
});

capture({
  id: 'run-actions-delete-open',
  path: actionsPath('?action=delete'),
  fixture: answered({}),
  ready: async (page) => {
    await expect(
      page.getByText('Temporal deletes only a closed run', { exact: false }),
    ).toBeVisible();
  },
});

capture({
  id: 'run-actions-closed-version',
  path: actionsPath('?action=version'),
  fixture: answered({ run: closed }),
  ready: async (page) => {
    await expect(
      page.getByText("A closed run's version cannot change."),
    ).toBeVisible();
  },
});

capture({
  id: 'run-actions-pause',
  path: actionsPath('?action=pause'),
  fixture: answered({}),
  ready: async (page) => {
    await expect(press(page, 'Pause this run')).toBeVisible();
  },
});

capture({
  id: 'run-actions-pause-sent',
  path: actionsPath('?action=pause'),
  fixture: answered({}),
  ready: async (page) => {
    await press(page, 'Pause this run').click();
    await expect(page.locator('[data-command-kept="pause"]')).toBeVisible();
  },
});

capture({
  id: 'run-actions-resume',
  path: actionsPath('?action=pause'),
  fixture: answered({ run: paused }),
  ready: async (page) => {
    await expect(press(page, 'Resume this run')).toBeVisible();
  },
});

capture({
  id: 'run-actions-pause-unknown',
  path: actionsPath('?action=pause'),
  fixture: answered({ commands: { 'workflow.pause': 'unknown' } }),
  ready: async (page) => {
    await press(page, 'Pause this run').click();
    await expect(page.locator('[data-unknown-outcome]')).toBeVisible();
  },
});

capture({
  id: 'run-actions-pause-held',
  path: actionsPath('?action=pause'),
  fixture: answered({ held: { 'workflow.pause': 'disabled' } }),
  ready: async (page) => {
    await expect(
      page.locator('[data-capability-kind="disabled"]'),
    ).toBeVisible();
  },
});

capture({
  id: 'run-actions-resume-held',
  path: actionsPath('?action=pause'),
  fixture: answered({
    run: paused,
    held: { 'workflow.resume': 'disabled' },
  }),
  ready: async (page) => {
    await expect(page.getByText('The run stays paused.')).toBeVisible();
  },
});

capture({
  id: 'run-actions-closed-pause',
  path: actionsPath('?action=pause'),
  fixture: answered({ run: closed }),
  ready: async (page) => {
    await expect(
      page.getByText('A closed run has no workflow tasks left to hold.'),
    ).toBeVisible();
  },
});

capture({
  id: 'run-actions-unsupported',
  path: actionsPath('?action=terminate'),
  fixture: answered({ held: { 'workflow.terminate': 'unsupported' } }),
  ready: async (page) => {
    await expect(
      page.locator('[data-capability-kind="unsupported"]'),
    ).toBeVisible();
  },
});

capture({
  id: 'run-actions-forbidden',
  path: actionsPath('?action=cancel'),
  fixture: answered({ held: { 'workflow.request-cancellation': 'forbidden' } }),
  ready: async (page) => {
    await expect(
      page.locator('[data-capability-kind="forbidden"]'),
    ).toBeVisible();
  },
});

capture({
  id: 'run-actions-export',
  path: actionsPath('?action=export'),
  fixture: answered({}),
  ready: async (page) => {
    await press(page, 'Export for replay').click();
    await expect(page.getByText('Saved', { exact: false })).toBeVisible();
  },
});

capture({
  id: 'run-actions-loading',
  path: actionsPath(),
  fixture: async (page) => {
    const stub = actionRun({ run: open });
    const pending = hold().released;
    const answer = stub.handlers['connection.capabilities'];
    if (answer === undefined) throw new Error('no capabilities handler');
    await installGatewayStub(page, {
      ...stub.handlers,
      'connection.capabilities': async (input) => {
        await pending;
        return answer(input);
      },
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-actions-loading]')).toBeVisible();
  },
});
