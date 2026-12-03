import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  baseNamespace,
  legacyRule,
  capabilities,
  failure,
  planHandlers,
  accepted,
  settingsHandlers,
  type StubNamespace,
} from '../../fixtures/namespace-settings/namespace-settings.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type Envelope,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { animationsFinished } from '../../support/animation.ts';
import { assertNoOverlapWhereItIsRead } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import { freezeTimers, thawTimers } from '../../support/two-press.ts';

const base = '/connections/local/namespaces/default';
const settings = `${base}/settings`;
const shell = namespaceListHandler(['default', 'payments']);

/** The face of a button, named in Cinder's class: `button-variant-danger`, `button-variant-primary`. */
const faceOf = (button: Locator) =>
  button.evaluate(
    (element) => /button-variant-([a-z-]+)/.exec(element.className)?.[1],
  );

async function open(page: Page, handlers: StubHandlers, path = settings) {
  const stub = await installGatewayStub(page, { ...shell, ...handlers });
  await visit(page, path);
  return stub;
}
const operations = (requests: Envelope[], id: string) =>
  requests.filter((request) => request.operation === id);
const attributeTable = (page: Page) =>
  page.getByRole('table', { name: 'Custom search attributes', exact: true });
const systemTable = (page: Page) =>
  page.getByRole('table', { name: 'System search attributes', exact: true });
const rulesTable = (page: Page) =>
  page.getByRole('table', { name: 'Workflow rules', exact: true });
const archival = (page: Page) =>
  page.getByRole('switch', { name: 'History archival' });
const retention = (page: Page) =>
  page.getByRole('combobox', { name: 'Retention' });
const loaded = (page: Page) => page.locator('[data-namespace-settings]');
/** The two presses of a reviewed apply, with the page's timers held so the arm does not lapse. */
async function apply(page: Page, label: string) {
  await freezeTimers(page);
  await page.getByRole('button', { name: `Apply plan: ${label}` }).click();
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
}

// ---------------------------------------------------------------------------------------------
// Retention and archival

test('[namespace-settings] the retention Select shows what the server reports and sends nothing until it is changed', async ({
  page,
}) => {
  const { requests } = await open(page, settingsHandlers());
  await expect(
    page.getByRole('heading', { level: 1, name: 'Namespace settings' }),
  ).toBeVisible();
  await expect(retention(page)).toBeEnabled();
  await expect(retention(page).locator('option:checked')).toHaveText('3 days');
  await expect(retention(page).locator('option')).toHaveText([
    '1 day',
    '3 days',
    '30 days',
  ]);
  const [describe] = operations(requests, 'namespace.describe');
  expect(describe?.input).toEqual({ namespace: 'default' });
  expect(operations(requests, 'namespace.update')).toHaveLength(0);
  await expect(page.locator('main')).not.toContainText('Example');
});

test('[namespace-settings] a longer retention is sent at once as namespace.update with the retention in seconds, and says Saved', async ({
  page,
}) => {
  const { requests } = await open(page, settingsHandlers());
  await retention(page).selectOption({ label: '30 days' });
  await expect(page.locator('[data-status-badge]')).toHaveText('Saved');
  const [sent] = operations(requests, 'namespace.update');
  expect(sent?.input).toEqual({
    namespace: 'default',
    description: 'The default namespace.',
    ownerEmail: 'platform@example.com',
    retention: { seconds: '2592000', nanos: 0 },
  });
  await expect(retention(page).locator('option:checked')).toHaveText('30 days');
  await expect(page.locator('[data-retention-confirm]')).toHaveCount(0);
});

test('[namespace-settings] a shorter retention sends nothing until it is confirmed with a second press, and then sends it', async ({
  page,
}) => {
  const { requests } = await open(page, settingsHandlers());
  await retention(page).selectOption({ label: '1 day' });
  const confirm = page.locator('[data-retention-confirm]');
  await expect(confirm).toContainText(
    'Closed runs older than 1 day will be deleted.',
  );
  expect(operations(requests, 'namespace.update')).toHaveLength(0);
  await freezeTimers(page);
  await confirm.getByRole('button', { name: 'Apply 1 day' }).click();
  expect(operations(requests, 'namespace.update')).toHaveLength(0);
  await confirm.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
  await expect(page.locator('[data-status-badge]')).toHaveText('Saved');
  const [sent] = operations(requests, 'namespace.update');
  expect(sent?.input).toEqual({
    namespace: 'default',
    description: 'The default namespace.',
    ownerEmail: 'platform@example.com',
    retention: { seconds: '86400', nanos: 0 },
  });
  await expect(retention(page).locator('option:checked')).toHaveText('1 day');
  await expect(confirm).toHaveCount(0);
});

test('[namespace-settings] Keep it drops a shorter retention and puts the Select back, with nothing sent', async ({
  page,
}) => {
  const { requests } = await open(page, settingsHandlers());
  await retention(page).selectOption({ label: '1 day' });
  await page.getByRole('button', { name: 'Keep it' }).click();
  await expect(page.locator('[data-retention-confirm]')).toHaveCount(0);
  await expect(retention(page).locator('option:checked')).toHaveText('3 days');
  expect(operations(requests, 'namespace.update')).toHaveLength(0);
});

test('[namespace-settings] a refused retention change puts the Select back and says why with its code after', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...settingsHandlers(),
    'namespace.update': () =>
      failure('FORBIDDEN', 'You may not change this namespace.'),
  });
  await retention(page).selectOption({ label: '30 days' });
  const failed = page.locator('[data-retention-failure]');
  await expect(failed).toContainText('You may not change this namespace.');
  await expect(failed.locator('[data-error-code="FORBIDDEN"]')).toBeVisible();
  await expect(retention(page).locator('option:checked')).toHaveText('3 days');
  await expect(page.locator('[data-status-badge]')).toHaveCount(0);
  expect(operations(requests, 'namespace.update')).toHaveLength(1);
});

test('[namespace-settings] the archival Toggle sends namespace.update with the namespace description and the reported address, and says Saved', async ({
  page,
}) => {
  const state = baseNamespace();
  const { requests } = await open(page, settingsHandlers(state));
  await expect(archival(page)).not.toBeChecked();
  await archival(page).click();
  await expect(page.locator('[data-status-badge]')).toHaveText('Saved');
  const [enable] = operations(requests, 'namespace.update');
  expect(enable?.input).toEqual({
    namespace: 'default',
    description: 'The default namespace.',
    ownerEmail: 'platform@example.com',
    historyArchival: { state: 'enabled', uri: 'file:///var/temporal/archive' },
  });
  await expect(archival(page)).toBeChecked();
  await archival(page).click();
  await expect
    .poll(() => operations(requests, 'namespace.update').length)
    .toBe(2);
  expect(operations(requests, 'namespace.update')[1]?.input).toEqual({
    namespace: 'default',
    description: 'The default namespace.',
    ownerEmail: 'platform@example.com',
    historyArchival: { state: 'disabled' },
  });
  // The archival switch changes archival and nothing else, so no call of it carries a retention.
  for (const request of operations(requests, 'namespace.update'))
    expect(Object.keys(request.input as object)).not.toContain('retention');
});

test('[namespace-settings] an owner the contract would refuse is left out of the update, and an empty one too', async ({
  page,
}) => {
  const state: StubNamespace = {
    ...baseNamespace(),
    ownerEmail: 'not an address',
  };
  const { requests } = await open(page, settingsHandlers(state));
  await archival(page).click();
  await expect(page.locator('[data-status-badge]')).toHaveText('Saved');
  const [sent] = operations(requests, 'namespace.update');
  expect(sent?.input).toEqual({
    namespace: 'default',
    description: 'The default namespace.',
    historyArchival: { state: 'enabled', uri: 'file:///var/temporal/archive' },
  });
});

test('[namespace-settings] archival cannot be turned on without an address, and says so with nothing sent', async ({
  page,
}) => {
  const state: StubNamespace = { ...baseNamespace(), archivalUri: undefined };
  const { requests } = await open(page, settingsHandlers(state));
  await expect(archival(page)).toBeDisabled();
  await expect(page.locator('[data-archival-needs-address]')).toContainText(
    'needs an archive address',
  );
  expect(operations(requests, 'namespace.update')).toHaveLength(0);
});

test('[namespace-settings] a refused archival change puts the switch back and says why with its code after', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...settingsHandlers(),
    'namespace.update': () =>
      failure('FORBIDDEN', 'You may not change this namespace.'),
  });
  await archival(page).click();
  const failed = page.locator('[data-archival-failure]');
  await expect(failed).toContainText('You may not change this namespace.');
  await expect(failed.locator('[data-error-code="FORBIDDEN"]')).toBeVisible();
  await expect(archival(page)).not.toBeChecked();
  await expect(page.locator('[data-status-badge]')).toHaveCount(0);
  expect(operations(requests, 'namespace.update')).toHaveLength(1);
});

// ---------------------------------------------------------------------------------------------
// Search attributes

test('[namespace-settings] custom search attributes are listed by name with their type, and the unknown type is named by a warning', async ({
  page,
}) => {
  await open(page, settingsHandlers());
  const table = attributeTable(page);
  await expect(table.getByRole('row')).toHaveCount(9);
  await expect(table.getByRole('row', { name: /CustomerId/ })).toContainText(
    'keyword',
  );
  await expect(table.getByRole('row', { name: /OrderTotal/ })).toContainText(
    'double',
  );
  // A type the server reports and the toolkit does not name stays `unknown`, and warns.
  await expect(
    table
      .getByRole('row', { name: /LegacyScore/ })
      .locator('.cinder-badge[data-cinder-variant="warning"]'),
  ).toHaveText('unknown');
  await expect(
    table
      .getByRole('row', { name: /CustomerId/ })
      .locator('.cinder-badge[data-cinder-variant="neutral"]'),
  ).toHaveText('keyword');
  await expect(page.locator('[data-unknown-type-note]')).toContainText(
    'a type this toolkit does not name',
  );
});

test('[namespace-settings] a search attribute whose type the server reports as unknown shows the warning badge and the note, and a namespace with none shows neither', async ({
  page,
}) => {
  await open(page, settingsHandlers());
  await expect(
    attributeTable(page).getByText('unknown', { exact: true }),
  ).toHaveCount(1);
  await expect(page.locator('[data-unknown-type-note]')).toBeVisible();
  const clean = baseNamespace();
  delete clean.customAttributes.LegacyScore;
  await open(page, settingsHandlers(clean));
  await expect(
    attributeTable(page).getByText('unknown', { exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('[data-unknown-type-note]')).toHaveCount(0);
});

test('[namespace-settings] removing a search attribute goes through a reviewed plan, and no direct call is sent', async ({
  page,
}) => {
  const state = baseNamespace();
  const { requests } = await open(page, settingsHandlers(state));
  await page.getByRole('button', { name: 'Remove CustomerId' }).click();
  const review = page.locator('[data-plan-review]');
  await expect(review).toContainText('Remove search attribute');
  await expect(review.getByText('Type', { exact: true })).toBeVisible();
  expect(operations(requests, 'plan.prepare')[0]?.input).toEqual({
    request: {
      operation: 'namespace.remove-search-attributes',
      input: { namespace: 'default', attributes: ['CustomerId'] },
    },
  });
  // A removal cannot be undone, so Apply takes the danger face.
  expect(
    await faceOf(
      review.getByRole('button', {
        name: 'Apply plan: Remove search attribute',
      }),
    ),
  ).toBe('danger');
  await apply(page, 'Remove search attribute');
  const applied = operations(requests, 'plan.apply');
  expect(applied).toHaveLength(1);
  const sent = applied[0]?.input as {
    confirm: string;
    plan: { digest: string };
  };
  expect(sent.confirm).toBe(sent.plan.digest);
  await expect(page.locator('[data-after-apply="gone"]')).toContainText(
    'CustomerId',
  );
  // The row under review stays where it was until the review closes, and says it is gone.
  await expect(
    attributeTable(page).getByRole('row', { name: /CustomerId/ }),
  ).toContainText('No longer listed');
  expect(
    operations(requests, 'namespace.remove-search-attributes'),
  ).toHaveLength(0);
});

test('[namespace-settings] the system attributes are built in and have no remove', async ({
  page,
}) => {
  const { requests } = await open(page, settingsHandlers());
  const trigger = page.getByRole('button', { name: /System attributes \(9\)/ });
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('[data-built-in]')).toContainText('Built in');
  await expect(systemTable(page).getByRole('row')).toHaveCount(10);
  await expect(
    systemTable(page).getByRole('row', { name: /ExecutionStatus/ }),
  ).toContainText('keyword');
  await expect(systemTable(page).getByRole('button')).toHaveCount(0);
  await expect(
    systemTable(page).getByRole('columnheader', { name: 'Actions' }),
  ).toHaveCount(0);
  expect(operations(requests, 'plan.prepare')).toHaveLength(0);
});

test('[namespace-settings] the custom attributes and the rules name their Actions column for assistive technology only, as the design draws them', async ({
  page,
}) => {
  await open(page, settingsHandlers());
  for (const table of [attributeTable(page), rulesTable(page)]) {
    const header = table.getByRole('columnheader', { name: 'Actions' });
    await expect(header).toHaveCount(1);
    // The header cell keeps its place; the word in it takes no space on screen.
    const word = header.getByText('Actions', { exact: true });
    const box = await word.boundingBox();
    expect(box?.width ?? 0).toBeLessThanOrEqual(1);
  }
});

test('[namespace-settings] namespace.add-search-attributes, workflow-rule.create and workflow-rule.trigger are not built: no control for them and zero requests', async ({
  page,
}) => {
  const { requests } = await open(page, settingsHandlers());
  await expect(loaded(page)).toBeVisible();
  const main = page.getByRole('main');
  for (const name of [/add/i, /new/i, /create/i, /trigger/i, /run now/i])
    await expect(main.getByRole('button', { name })).toHaveCount(0);
  await expect(main.getByRole('textbox')).toHaveCount(0);
  for (const id of [
    'namespace.add-search-attributes',
    'workflow-rule.create',
    'workflow-rule.trigger',
    'namespace.update',
    'plan.prepare',
  ])
    expect(operations(requests, id)).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------
// Workflow rules

test('[namespace-settings] workflow rules are listed from workflow-rule.list and described one by one, and the When cell comes from the describe', async ({
  page,
}) => {
  const state = baseNamespace();
  state.rules.push(legacyRule);
  const { requests } = await open(page, settingsHandlers(state));
  const table = rulesTable(page);
  await expect(table.getByRole('row')).toHaveCount(3);
  expect(operations(requests, 'workflow-rule.list')[0]?.input).toEqual({
    namespace: 'default',
  });
  const described = operations(requests, 'workflow-rule.describe')
    .map((request) => request.input)
    .sort((left, right) =>
      (left as { ruleId: string }).ruleId.localeCompare(
        (right as { ruleId: string }).ruleId,
      ),
    );
  expect(described).toEqual([
    { namespace: 'default', ruleId: 'legacy-trigger' },
    { namespace: 'default', ruleId: 'pause-flaky-charge' },
  ]);
  const first = table.getByRole('row', { name: /pause-flaky-charge/ });
  await expect(first.locator('[data-rule-when] code')).toHaveText(
    "ActivityType = 'chargeCard' AND Attempt > 3",
  );
  await expect(first).toContainText('Pause the activity');
  await expect(first).toContainText('Dec 31, 2026');
  await expect(
    table.getByRole('row', { name: /legacy-trigger/ }),
  ).toContainText('A trigger this toolkit does not name');
  await expect(
    table.getByRole('row', { name: /legacy-trigger/ }),
  ).toContainText('Does not expire');
});

test('[namespace-settings] the When cell follows the describe: a changed predicate changes the cell', async ({
  page,
}) => {
  const state = baseNamespace();
  state.rules[0]!.predicate = "ActivityType = 'sendEmail'";
  await open(page, settingsHandlers(state));
  await expect(
    rulesTable(page).locator('[data-rule-when] code').first(),
  ).toHaveText("ActivityType = 'sendEmail'");
  await expect(page.locator('main')).not.toContainText('chargeCard');
});

test('[namespace-settings] a rule whose description is refused is still listed, and says it is not reported with its code', async ({
  page,
}) => {
  const state = baseNamespace();
  state.rules.push(legacyRule);
  state.rules[0]!.describeFails = 'FORBIDDEN';
  await open(page, settingsHandlers(state));
  const row = rulesTable(page).getByRole('row', { name: /pause-flaky-charge/ });
  await expect(row).toContainText('Not reported');
  await expect(row.locator('[data-error-code], .error-code')).toContainText(
    'FORBIDDEN',
  );
  await expect(
    rulesTable(page).getByRole('row', { name: /legacy-trigger/ }),
  ).toContainText('A trigger this toolkit does not name');
});

test('[namespace-settings] deleting a workflow rule goes through a reviewed plan, and no direct call is sent', async ({
  page,
}) => {
  const state = baseNamespace();
  const { requests } = await open(page, settingsHandlers(state));
  await page.getByRole('button', { name: 'Remove pause-flaky-charge' }).click();
  const review = page.locator('[data-plan-review]');
  await expect(review).toContainText('Delete workflow rule');
  expect(operations(requests, 'plan.prepare')[0]?.input).toEqual({
    request: {
      operation: 'workflow-rule.delete',
      input: { namespace: 'default', ruleId: 'pause-flaky-charge' },
    },
  });
  await apply(page, 'Delete workflow rule');
  expect(operations(requests, 'plan.apply')).toHaveLength(1);
  await expect(page.locator('[data-after-apply="gone"]')).toContainText(
    'pause-flaky-charge',
  );
  expect(operations(requests, 'workflow-rule.delete')).toHaveLength(0);
});

test('[namespace-settings] manually triggering a rule is not offered, and workflow-rule.trigger is never sent', async ({
  page,
}) => {
  const { requests } = await open(page, settingsHandlers());
  await expect(rulesTable(page)).toBeVisible();
  // The only control on a rule's row is its removal.
  await expect(
    rulesTable(page)
      .getByRole('row', { name: /pause-flaky-charge/ })
      .getByRole('button'),
  ).toHaveCount(1);
  await expect(page.getByRole('button', { name: /trigger/i })).toHaveCount(0);
  await expect(page.getByText(/not supported|rejects/i)).toHaveCount(0);
  expect(operations(requests, 'workflow-rule.trigger')).toHaveLength(0);
});

test('[namespace-settings] a namespace that serves no workflow rules says so with its code, and one with none says there are none', async ({
  page,
}) => {
  await open(page, settingsHandlers({ ...baseNamespace(), rulesOff: true }));
  await expect(page.locator('[data-rules-off]')).toContainText(
    'Turned off for this connection',
  );
  await expect(page.locator('[data-rules-off] .error-code')).toHaveText(
    'workflow-rule.list',
  );
  await expect(rulesTable(page)).toHaveCount(0);
  await open(page, settingsHandlers({ ...baseNamespace(), rules: [] }));
  await expect(
    page.getByText('No workflow rules in this namespace.'),
  ).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// Held back, refused, absent

test('[namespace-settings] a change that needs an operator grant renders that state and holds every change', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...settingsHandlers(),
    'connection.capabilities': capabilities({
      'namespace.update': 'forbidden',
      'namespace.remove-search-attributes': 'forbidden',
      'workflow-rule.delete': 'forbidden',
    }),
  });
  await expect(page.locator('[data-capability-kind="forbidden"]')).toHaveCount(
    3,
  );
  await expect(archival(page)).toBeDisabled();
  await expect(retention(page)).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Remove CustomerId' }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Remove pause-flaky-charge' }),
  ).toBeDisabled();
  expect(operations(requests, 'namespace.update')).toHaveLength(0);
  expect(operations(requests, 'plan.prepare')).toHaveLength(0);
});

test('[namespace-settings] an action held back by a capability result renders its reason instead of the control working', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...settingsHandlers(),
    'connection.capabilities': capabilities({
      'namespace.update': 'host-configuration',
      'workflow-rule.delete': 'unsupported',
    }),
  });
  await expect(
    page.locator('[data-capability-kind="host-configuration"]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-capability-kind="unsupported"]'),
  ).toBeVisible();
  await expect(archival(page)).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Remove pause-flaky-charge' }),
  ).toBeDisabled();
  // The attribute removal was not held, so it still opens its review.
  await expect(
    page.getByRole('button', { name: 'Remove CustomerId' }),
  ).toBeEnabled();
  expect(operations(requests, 'namespace.update')).toHaveLength(0);
});

test('[namespace-settings] on a plan-required host the archival switch is held and a removal review offers no direct path', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...settingsHandlers(),
    'connection.capabilities': capabilities({}, 'plan-required'),
    ...planHandlers(() => accepted()),
  });
  // `namespace.update` has no plan, so a host that sends only reviewed plans holds it back.
  await expect(archival(page)).toBeDisabled();
  await expect(
    page.locator('[data-capability-kind="plan-required"]'),
  ).toHaveCount(1);
  // A removal is reviewed anyway, and the review never offers to run it directly.
  await page.getByRole('button', { name: 'Remove CustomerId' }).click();
  await expect(
    page.getByRole('button', { name: 'Apply plan: Remove search attribute' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Run it directly' }),
  ).toHaveCount(0);
  await expect(page.getByText('Plan-only on this host')).toHaveCount(0);
  expect(operations(requests, 'namespace.update')).toHaveLength(0);
  expect(
    operations(requests, 'namespace.remove-search-attributes'),
  ).toHaveLength(0);
});

test('[namespace-settings] a namespace the server does not know says there are no settings, and a refused read renders the reason', async ({
  page,
}) => {
  await open(page, {
    ...settingsHandlers(),
    'namespace.describe': () => ({
      error: {
        code: 'NOT_FOUND',
        message: 'No such namespace.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  await expect(page.getByText('No settings to show')).toBeVisible();
  await open(page, {
    ...settingsHandlers(),
    'namespace.describe': () =>
      failure('FORBIDDEN', 'You may not describe this namespace.'),
  });
  await expect(
    page.locator('[data-capability-kind="forbidden"]'),
  ).toBeVisible();
});

test('[namespace-settings] has no layout problems', async ({ page }) => {
  await open(page, settingsHandlers());
  await expect(loaded(page)).toBeVisible();
  await assertNoOverlapWhereItIsRead(page);
  await page.getByRole('button', { name: /System attributes/ }).click();
  await expect(systemTable(page)).toBeVisible();
  // The disclosure slides open, and its table is laid out at full height while the panel is still
  // growing, so the table is read once the slide has finished, at the top where a person reads it.
  await animationsFinished(page.locator('body'));
  await assertNoOverlapWhereItIsRead(page);
});

// ---------------------------------------------------------------------------------------------
// Edges

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`[namespace-settings] the stacked rows of the attributes and of the rules start on the heading's edge at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await open(page, settingsHandlers());
    await expect(loaded(page)).toBeVisible();
    const edges = await page.evaluate(() => {
      const textEdge = (element: Element) => {
        // A cell whose label is generated content (Cinder's stacked label, or an identifier title's kind
        // set beside it in the card's label column) starts with the label, at the cell's content edge;
        // a range over the cell's nodes cannot see generated content.
        const label = getComputedStyle(element, '::before');
        if (
          label.display !== 'none' &&
          label.content !== 'none' &&
          label.content !== 'normal'
        )
          return (
            element.getBoundingClientRect().left +
            parseFloat(getComputedStyle(element).paddingInlineStart)
          );
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect().left;
      };
      return {
        column:
          document.querySelector('h1')?.getBoundingClientRect().left ?? NaN,
        rows: [
          ...document.querySelectorAll(
            '.cinder-table[data-cinder-stack-card] .cinder-table__body .cinder-table__row',
          ),
        ]
          .filter((row) => row.getClientRects().length > 0)
          .map((row) => row.querySelector('th, td'))
          .filter((cell): cell is Element => cell !== null)
          .map(textEdge),
      };
    });
    if (viewport.width < 700) {
      // Eight custom attributes and one rule.
      expect(edges.rows.length).toBe(9);
      for (const left of edges.rows)
        expect(Math.abs(left - edges.column)).toBeLessThanOrEqual(1);
    } else {
      // At 1280 both tables are tables: no row is stacked, so there is no stacked edge to hold.
      expect(edges.rows).toHaveLength(0);
    }
  });
}
