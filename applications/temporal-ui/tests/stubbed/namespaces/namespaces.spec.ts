import { expect, test, type Page } from '@playwright/test';
import {
  capabilityHandler as shellCapabilityHandler,
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { animationsFinished } from '../../support/animation.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import { freezeTimers, thawTimers } from '../../support/two-press.ts';
import {
  capabilityHandler,
  connectionNamespaces,
  description,
  listHandler,
  planHandlers,
} from '../../fixtures/namespaces/stub-data.ts';

const path = '/connections/local/namespaces';

async function open(page: Page, handlers: StubHandlers) {
  const stub = await installGatewayStub(page, {
    ...listHandler(),
    ...capabilityHandler(),
    ...handlers,
  });
  await visit(page, path);
  return stub;
}

async function reviewAndApply(page: Page, name: string) {
  await page.getByRole('button', { name: `Review delete of ${name}` }).click();
  await freezeTimers(page);
  await page
    .getByRole('button', { name: 'Apply plan: Delete namespace' })
    .click();
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
}

test('[namespaces] lists the namespaces of the connection with state, retention and archival', async ({
  page,
}) => {
  await open(page, {});
  const table = page.getByRole('table', { name: 'Namespaces on this server' });
  await expect(table.getByRole('link', { name: 'orders' })).toHaveAttribute(
    'href',
    '/connections/local/namespaces/orders',
  );
  await expect(table).toContainText('30 days');
  await expect(table).toContainText('file://archive/orders');
  await expect(table).toContainText('Order fulfillment');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Namespaces' }),
  ).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`[namespaces] enlarged text fits the title and default namespace in ${colorScheme}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 820 });
    await page.emulateMedia({ colorScheme });
    await open(page, {});
    const title = page.getByRole('heading', {
      level: 1,
      name: 'Namespaces',
      exact: true,
    });
    const table = page.getByRole('table', {
      name: 'Namespaces on this server',
    });
    const namespace = table.getByRole('link', { name: 'default', exact: true });
    await expect(title).toBeVisible();
    await expect(namespace).toBeVisible();
    const labelFloat = () =>
      namespace.evaluate((link) => {
        const cell = link.closest('th, td');
        if (!cell) throw new Error('Expected the namespace cell.');
        return getComputedStyle(cell, '::before').cssFloat;
      });
    expect(['inline-start', 'left']).toContain(await labelFloat());

    await page.setViewportSize({ width: 320, height: 820 });
    await page.addStyleTag({ content: 'html { font-size: 200%; }' });
    await expect(page.locator('html')).toHaveCSS('font-size', '32px');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const screenshot = testInfo.outputPath('namespaces-enlarged.png');
    await page.screenshot({ path: screenshot, fullPage: true });
    await testInfo.attach('Namespaces at 320 px and 200% text', {
      path: screenshot,
      contentType: 'image/png',
    });

    const lineCount = (element: typeof title) =>
      element.evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return new Set([...range.getClientRects()].map((line) => line.top))
          .size;
      });
    expect(await lineCount(title)).toBe(1);
    expect(await labelFloat()).toBe('none');
    const namespaceField = await namespace.evaluate((link) => {
      const cell = link.closest('th, td');
      const value = link.querySelector('code');
      if (!cell || !value)
        throw new Error('Expected the namespace cell and its identifier.');
      const labelStyle = getComputedStyle(cell, '::before');
      const valueStyle = getComputedStyle(value);
      const context = document.createElement('canvas').getContext('2d');
      if (!context) throw new Error('Expected canvas text metrics.');
      const textWidth = (style: CSSStyleDeclaration, text: string) => {
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        return context.measureText(text).width;
      };
      return {
        width: cell.getBoundingClientRect().width,
        label: labelStyle.content,
        labelWidth: labelStyle.width,
        labelTextWidth: textWidth(labelStyle, 'Namespace'),
        labelGap: labelStyle.marginInlineEnd,
        valueTextWidth: textWidth(valueStyle, 'default'),
      };
    });
    expect(namespaceField.label).toBe('"Namespace"');
    expect(Number.parseFloat(namespaceField.labelWidth)).toBeGreaterThanOrEqual(
      namespaceField.labelTextWidth,
    );
    expect(await lineCount(namespace), JSON.stringify(namespaceField)).toBe(1);

    const defaultRow = table.getByRole('row').filter({
      has: page.getByRole('link', { name: 'default', exact: true }),
    });
    const status = defaultRow.getByText('Registered', { exact: true });
    const action = defaultRow.getByRole('button', {
      name: 'Review delete of default',
    });
    for (const control of [status, action]) {
      await expect(control).toBeVisible();
      const position = await control.evaluate((element) => {
        const cell = element.closest('td');
        if (!cell) throw new Error('Expected a table field.');
        const field = cell.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        return {
          fits: box.left >= field.left - 1 && box.right <= field.right + 1,
          textFits: element.scrollWidth <= element.clientWidth + 1,
          fieldWidth: field.width,
          controlRight: box.right - field.left,
        };
      });
      expect(position, JSON.stringify(position)).toMatchObject({
        fits: true,
        textFits: true,
      });
    }
    const description = defaultRow.getByText('Created by the local server', {
      exact: true,
    });
    expect(await lineCount(description)).toBeLessThanOrEqual(3);
    expect(
      await table.evaluate((element) => {
        const scroller = element.closest('.cinder-table-scroll');
        if (!scroller) throw new Error('Expected the table scroll container.');
        return scroller.scrollWidth - scroller.clientWidth;
      }),
    ).toBeLessThanOrEqual(1);

    await expect(namespace).toHaveAttribute(
      'href',
      /\/namespaces\/default(?:\/|$)/,
    );
    const header = page.locator('header.top');
    const scopeLabels = await header
      .getByRole('navigation', { name: 'Scope' })
      .locator('button .kind, button .label')
      .evaluateAll((labels) =>
        labels.map((label) => {
          const button = label.closest('button');
          if (!button) throw new Error('Expected a scope button.');
          const box = button.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(label);
          const textFits =
            label.scrollWidth <= label.clientWidth + 1 &&
            [...range.getClientRects()].every(
              (rect) =>
                rect.left >= box.left - 1 && rect.right <= box.right + 1,
            );
          return { text: label.textContent?.trim(), textFits };
        }),
      );
    expect(scopeLabels).toEqual([
      { text: 'Connection', textFits: true },
      { text: 'local', textFits: true },
      { text: 'Namespace', textFits: true },
      { text: 'Choose one', textFits: true },
    ]);
    await assertNoOverlap(page, { within: 'header.top' });

    const namespacePicker = header.getByRole('button', {
      name: 'Namespace: none chosen',
    });
    await namespacePicker.press('Enter');
    await expect(
      page.getByRole('menuitemradio', { name: 'default', exact: true }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(namespacePicker).toBeFocused();
  });
}

/** Each text size from 100% to 200% in 12.5% steps, the sizes a reader's setting can reach. */
const textSizes = Array.from({ length: 9 }, (_, step) => 100 + step * 12.5);

/** The visible buttons and links that reach past the viewport, or past the field they sit in. */
const controlsOutside = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return [...document.querySelectorAll('button, a[href]')]
      .filter((control) =>
        control.checkVisibility({ visibilityProperty: true }),
      )
      .flatMap((control) => {
        const box = control.getBoundingClientRect();
        if (box.width === 0) return [];
        const field = control.closest('td, th')?.getBoundingClientRect();
        const outside =
          box.left < -0.5 ||
          box.right > width + 0.5 ||
          (field !== undefined &&
            (box.left < field.left - 1 || box.right > field.right + 1));
        if (!outside) return [];
        return [
          {
            control:
              control.getAttribute('aria-label') ?? control.textContent?.trim(),
            left: Math.round(box.left),
            right: Math.round(box.right),
            fieldRight: field && Math.round(field.right),
          },
        ];
      });
  });

// A row's Review delete button sits beside its Actions label only while the card has room for
// both, and under it once enlarged text takes that room, so it is never cut at the screen's edge.
test('[namespaces] at 320 px every control stays inside the screen from 100% to 200% text', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await installGatewayStub(page, {
    ...namespaceListHandler(['default', 'payments']),
    'connection.capabilities': shellCapabilityHandler('direct'),
  });
  await visit(page, path);
  await expect(
    page.getByRole('button', { name: 'Review delete of payments' }),
  ).toBeVisible();
  for (const size of textSizes) {
    await page.evaluate((percent) => {
      document.documentElement.style.fontSize = `${percent}%`;
    }, size);
    await expect
      .poll(() => controlsOutside(page), { message: `${size}% text` })
      .toEqual([]);
  }
});

test('[namespaces] listing needs a connection-level grant you do not have', async ({
  page,
}) => {
  await open(page, {
    'namespace.list': () => ({
      error: {
        code: 'FORBIDDEN',
        message: 'The host refused the call.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  await expect(
    page.getByText('Listing needs a connection-level grant you do not have'),
  ).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
});

test('[namespaces] a namespace being deleted shows Already deleting and no action', async ({
  page,
}) => {
  await open(page, {});
  const row = page.getByRole('row', { name: /legacy-billing/ });
  await expect(row).toContainText('Deleting');
  await expect(row).toContainText('Already deleting');
  await expect(row.getByRole('button')).toHaveCount(0);
  await expect(row.getByRole('link')).toHaveCount(0);
  await expect(
    page
      .getByRole('row', { name: /^(Namespace )?lab/ })
      .getByRole('link', { name: 'lab' }),
  ).toBeVisible();
});

for (const width of [375, 1280]) {
  test(`[namespaces] closing a review restores the keyboard opener at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(
      page,
      planHandlers(() => ({ data: { outcome: 'accepted', observation: {} } })),
    );
    const opener = page.getByRole('button', { name: 'Review delete of lab' });
    await opener.press('Enter');
    const close = page.getByRole('button', { name: 'Close review' });
    await expect(close).toBeVisible();
    await close.focus();
    await page.keyboard.press('Escape');
    await expect(close).toBeHidden();
    await expect(opener).toBeFocused();
    await expect
      .poll(() =>
        opener.evaluate((button) => {
          const { x, y, width, height, bottom } =
            button.getBoundingClientRect();
          const hit = document.elementFromPoint(x + width / 2, y + height / 2);
          return (
            button.contains(hit) && Math.round(bottom) <= window.innerHeight
          );
        }),
      )
      .toBe(true);
  });
}

test('[namespaces] the phone review actions follow their visual order when tabbing', async ({
  browserName,
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await open(
    page,
    planHandlers(() => ({ data: { outcome: 'accepted', observation: {} } })),
  );
  await page
    .getByRole('button', { name: 'Review delete of lab' })
    .press('Enter');
  const direct = page.getByRole('button', {
    name: 'Delete namespace without plan',
  });
  const apply = page.getByRole('button', {
    name: 'Apply plan: Delete namespace',
  });
  // WebKit's default keyboard settings use Option-Tab to include buttons.
  await direct.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(apply).toBeFocused();
  const directBox = await direct.boundingBox();
  const applyBox = await apply.boundingBox();
  expect(directBox?.y ?? Infinity).toBeLessThan(applyBox?.y ?? -Infinity);
});

test('[namespaces] a deletion plan that expired before apply says so and is never sent', async ({
  page,
}) => {
  const stub = await open(
    page,
    planHandlers(() => ({ data: { outcome: 'accepted', observation: {} } }), {
      expiresInMs: 1_500,
    }),
  );
  await page.getByRole('button', { name: 'Review delete of lab' }).click();
  await expect(
    page.getByRole('button', { name: 'Apply plan: Delete namespace' }),
  ).toBeVisible();
  await page.waitForTimeout(1_700);
  await freezeTimers(page);
  await page
    .getByRole('button', { name: 'Apply plan: Delete namespace' })
    .click();
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
  await expect(
    page.getByText('The plan expired during validation.'),
  ).toBeVisible();
  await expect(
    page.getByText('Prepare a new plan and review it again.'),
  ).toBeVisible();
  await expect(
    page.getByRole('complementary', {
      name: 'The plan expired during validation.',
    }),
  ).toContainText('Nothing was sent to Temporal (outcome: not-dispatched).');
  // The code is a small suffix after the sentence, never the sentence's first word.
  await expect(
    page
      .getByRole('complementary', {
        name: 'The plan expired during validation.',
      })
      .locator('[data-error-code="CONFLICT"]'),
  ).toHaveText('CONFLICT');
  await expect(
    page.getByRole('status', { name: 'Apply progress' }),
  ).toHaveCount(0);
  expect(stub.requests.map((request) => request.operation)).not.toContain(
    'plan.apply',
  );
});

test('[namespaces] a deletion plan whose namespace changed before apply asks for a new plan', async ({
  page,
}) => {
  await open(
    page,
    planHandlers(() => ({
      error: {
        code: 'CONFLICT',
        message: 'The reviewed state changed before apply.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    })),
  );
  await reviewAndApply(page, 'lab');
  await expect(
    page.getByText('The reviewed state changed before apply.'),
  ).toBeVisible();
  await expect(
    page.getByText('Prepare a new plan to review the state as it is now.'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Prepare a new plan' }),
  ).toBeVisible();
  const progress = page.getByRole('status', { name: 'Apply progress' });
  await expect(progress).toContainText('Digest matches the reviewed plan');
  await expect(progress).toContainText('Authorization checked again');
  await expect(progress).not.toContainText('Sent to Temporal');
});

test('[namespaces] applying a reviewed delete sends the digest as the confirmation and reads the list again', async ({
  page,
}) => {
  let applied = false;
  const stub = await installGatewayStub(page, {
    ...listHandler(),
    'namespace.list': () => ({
      data: {
        entries: applied
          ? [
              ...connectionNamespaces.filter(
                (entry) => entry.namespaceInfo.name !== 'lab',
              ),
              description('lab', { state: 'deleted' }),
            ]
          : connectionNamespaces,
        observation: {},
      },
    }),
    ...capabilityHandler(),
    ...planHandlers(() => {
      applied = true;
      return { data: { outcome: 'accepted', observation: {} } };
    }),
  });
  await visit(page, path);
  await reviewAndApply(page, 'lab');
  await expect(
    page.getByText('does not prove that this request caused it'),
  ).toBeVisible();
  const progress = page.getByRole('status', { name: 'Apply progress' });
  await expect(progress).toContainText('Digest matches the reviewed plan');
  await expect(progress).toContainText('Authorization checked again');
  await expect(progress).toContainText('Current state compared with the plan');
  await expect(progress).toContainText('Sent to Temporal');
  await expect(
    progress.locator('li[data-cinder-state="complete"]'),
  ).toHaveCount(5);
  const body = stub.requests.find(
    (request) => request.operation === 'plan.apply',
  )?.input as { confirm: string; plan: { digest: string } };
  expect(body.confirm).toBe(body.plan.digest);
  await expect(
    page.getByRole('row', { name: /^(Namespace )?lab/ }),
  ).toContainText('Already deleting');
});

test('[namespaces] an action held back by a capability result is disabled and gives the reason', async ({
  page,
}) => {
  await open(
    page,
    capabilityHandler((namespace) =>
      namespace === 'orders'
        ? {
            authorization: 'forbidden',
            capability: undefined,
            dispatch: undefined,
          }
        : {},
    ),
  );
  await expect(
    page.getByText('Your account cannot run this action'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Review delete of orders' }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Review delete of default' }),
  ).toBeEnabled();
  // The reason names the proposed call and no time it was checked, as the design draws it. Only
  // orders is held, so the page says which namespace the reason is about.
  const reason = page.locator('[data-capability-kind]').first();
  await expect(
    reason.locator('[data-capability-call="namespace.delete"]'),
  ).toHaveText('namespace.delete');
  await expect(reason).toContainText(
    'Ask the connection administrator for access to this action.',
  );
  await expect(reason).not.toContainText(/checked \d/);
  await expect(page.getByText('Applies to: orders.')).toBeVisible();
});

test('[namespaces] a plan-only host keeps the review open and says every apply starts from a plan', async ({
  page,
}) => {
  await open(
    page,
    capabilityHandler(() => ({ dispatch: 'review-plan-required' })),
  );
  await expect(
    page.getByText('Run this action from a reviewed plan'),
  ).toBeVisible();
  await expect(page.getByText('Nothing here is held back')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Review delete of default' }),
  ).toBeEnabled();
});

test('[namespaces] a namespace.delete the host has not installed is held back with its reason', async ({
  page,
}) => {
  await open(
    page,
    capabilityHandler(() => ({ installation: 'unknown-operation' })),
  );
  await expect(
    page.locator('[data-capability-kind="not-installed"]'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Review delete of orders' }),
  ).toBeDisabled();
});

test('[namespaces] a failed listing says what could not be read and keeps the server message in the body', async ({
  page,
}) => {
  await open(page, {
    'namespace.list': () => ({
      error: {
        code: 'UNAVAILABLE',
        message: 'Temporal is down.',
        retry: 'safe-to-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  await expect(page.getByText('Namespaces could not be read')).toBeVisible();
  // A plain sentence first, with the raw code after it as a small monospace suffix.
  await expect(page.getByText('Temporal is down.')).toBeVisible();
  await expect(page.locator('[data-error-code="UNAVAILABLE"]')).toHaveText(
    'UNAVAILABLE',
  );
  await expect(page.getByText('UNAVAILABLE. ')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Read again' })).toBeVisible();
});

test('[namespaces] each row offers a short Review delete label that names its namespace', async ({
  page,
}) => {
  await open(page, {});
  const button = page.getByRole('button', { name: 'Review delete of orders' });
  await expect(button).toHaveText('Review delete');
});

test('[namespaces] there is no Register namespace control and namespace.register is never requested', async ({
  page,
}) => {
  const stub = await open(page, {});
  await expect(page.getByRole('table')).toBeVisible();
  await expect(
    page.getByRole('button', { name: /register namespace/i }),
  ).toHaveCount(0);
  await expect(page.getByText(/register namespace/i)).toHaveCount(0);
  expect(
    stub.requests.filter(
      (request) => request.operation === 'namespace.register',
    ),
  ).toHaveLength(0);
});

test('[namespaces] the page reads only namespace.list and connection.capabilities until a review is opened', async ({
  page,
}) => {
  const stub = await open(page, {});
  await expect(page.getByRole('table')).toBeVisible();
  // The capability read starts once the list has rendered, so the set is read after it arrives.
  await expect
    .poll(() =>
      stub.requests.some(
        (request) => request.operation === 'connection.capabilities',
      ),
    )
    .toBe(true);
  const operations = new Set(stub.requests.map((request) => request.operation));
  expect([...operations].sort()).toEqual([
    'connection.capabilities',
    'namespace.list',
  ]);
});

test('[namespaces] has no layout problems on the connection namespaces route', async ({
  page,
}) => {
  await open(page, {});
  await expect(page.getByRole('table')).toBeVisible();
  await assertNoOverlap(page);
});

test('[namespaces] the delete review names the namespace in its title, lists its state, and says it cannot be undone as an effect', async ({
  page,
}) => {
  await open(
    page,
    planHandlers(() => ({ data: { outcome: 'accepted' } })),
  );
  await page.getByRole('button', { name: 'Review delete of lab' }).click();
  const review = page.locator('[data-plan-review]');
  const title = review.getByRole('heading', { level: 2 });
  await expect(title).toHaveText('Delete namespace lab');
  await expect(title.locator('code')).toHaveText('lab');
  await expect(review.getByText('Registered', { exact: true })).toBeVisible();
  // One exact target is the title: no Acts on row, and no Resource row repeating it.
  const terms = await review.locator('dt').allTextContents();
  expect(terms.map((term) => term.trim().replace(/\s+/g, ' '))).toEqual([
    'State',
    'Prepared',
    'Digest Copy the plan digest',
  ]);
  // "This cannot be undone" is an effect, and what the plan does not cover is the plan's own list.
  await expect(
    review.locator('.list', { hasText: 'If you apply it' }),
  ).toContainText('This cannot be undone.');
  // A delete plan carries only the host's generic state-can-change line, which the review leaves out
  // like the Clusters and Nexus reviews do, so there is no empty section.
  await expect(review).not.toContainText('What this plan does not cover');
  await expect(review).not.toContainText('Apply is not atomic');
  await expect(review).not.toContainText('the state can still change');
});

test('[namespaces] on a phone each namespace is a labelled stacked row and a reachable action', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(
    page,
    planHandlers(() => ({ data: { outcome: 'accepted' } })),
  );
  const table = page.getByRole('table', { name: 'Namespaces on this server' });
  await expect(table.getByRole('link', { name: 'orders' })).toBeVisible();
  // The table stacks with a label beside each value, the way the prototype draws it.
  const stacked = await table.evaluate((element) =>
    element.hasAttribute('data-cinder-stacked'),
  );
  expect(stacked).toBe(true);
  const labelled = await table
    .locator('td[data-cinder-stack-label]')
    .evaluateAll((cells) =>
      cells.map((cell) => cell.getAttribute('data-cinder-stack-label')),
    );
  expect(labelled).toEqual(
    expect.arrayContaining([
      'State',
      'Keeps runs',
      'Archives to',
      'Description',
    ]),
  );
  // The row's link does not cover the action: it opens the review.
  await page.getByRole('button', { name: 'Review delete of lab' }).click();
  await expect(page.locator('[data-plan-review]')).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 2, name: 'Delete namespace lab' }),
  ).toBeVisible();
  // The review slides in, so it is measured once it has stopped moving.
  await animationsFinished(page.locator('[data-plan-review]'));
  await assertNoOverlap(page);
});

// The row buttons take the same shape on Namespaces, Nexus endpoints and Clusters: a labelled
// Actions row below the other values on a phone, and a short label the Actions column never cuts.
test('[namespaces] on a phone each row button sits in a labelled Actions row that nothing covers', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(
    page,
    planHandlers(() => ({ data: { outcome: 'accepted' } })),
  );
  const table = page.getByRole('table', { name: 'Namespaces on this server' });
  const buttons = table.getByRole('button', { name: /^Review delete of/ });
  await expect(buttons.first()).toBeVisible();
  for (const button of await buttons.all()) {
    const cell = button.locator('xpath=ancestor::td[1]');
    await expect(cell).toHaveAttribute('data-cinder-stack-label', 'Actions');
    await expect(cell).not.toHaveAttribute('data-cinder-controls', /.*/);
    await button.scrollIntoViewIfNeeded();
    const uncovered = await button.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.x + box.width / 2,
        box.y + box.height / 2,
      );
      return hit !== null && element.contains(hit);
    });
    expect(uncovered).toBe(true);
  }
});

test('[namespaces] no row button label is cut at 1280 px', async ({ page }) => {
  // A name as long as a sentence wraps beside Description instead of pushing the button out.
  await open(page, {
    ...listHandler([
      ...connectionNamespaces,
      description(
        'billing-reconciliation-emea-production-long-namespace-name-0001',
        {
          description:
            'Billing reconciliation for the EMEA region. Owned by the finance platform team.',
        },
      ),
    ]),
    ...planHandlers(() => ({ data: { outcome: 'accepted' } })),
  });
  const table = page.getByRole('table', { name: 'Namespaces on this server' });
  const buttons = table.getByRole('button', { name: /^Review delete of/ });
  await expect(buttons.first()).toBeVisible();
  for (const button of await buttons.all()) {
    await expect(button).toHaveText('Review delete');
    const cut = await button.evaluate((element) => {
      const room = element.closest('td')?.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      return (
        [element, ...element.querySelectorAll('*')].some(
          (node) => node.scrollWidth > node.clientWidth + 1,
        ) ||
        (room !== undefined && box.right > room.right + 1)
      );
    });
    expect(cut).toBe(false);
  }
});

test('[namespaces] under review a long name wraps, so the table keeps its columns beside the drawer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, {
    ...listHandler([
      ...connectionNamespaces,
      description(
        'billing-reconciliation-emea-production-long-namespace-name-0001',
      ),
    ]),
    ...planHandlers(() => ({ data: { outcome: 'accepted' } })),
  });
  await page.getByRole('button', { name: 'Review delete of lab' }).click();
  await expect(page.locator('[data-plan-review]')).toBeVisible();
  await animationsFinished(page.locator('[data-plan-review]'));
  const table = page.locator('table[data-reviewing-table]');
  for (const width of [1280, 1000]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(table).not.toHaveAttribute('data-cinder-stacked', /.*/);
    await expect
      .poll(() =>
        table.evaluate(
          (element) =>
            element.scrollWidth -
            (element.closest('.cinder-table-scroll')?.clientWidth ?? 0),
        ),
      )
      .toBeLessThanOrEqual(0);
  }
});
