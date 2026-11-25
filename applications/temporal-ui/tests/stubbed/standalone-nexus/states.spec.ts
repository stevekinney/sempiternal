import { expect, test } from '@playwright/test';
import {
  accepted,
  backingOff,
  capabilitiesWith,
  operationHandlers,
  operationId,
  describeOperation,
  path,
  planHandlers,
  refusal,
  running,
} from '../../fixtures/standalone-nexus/operation.ts';
import {
  calloutWidths,
  edgesOf,
  geometry,
  held,
} from '../../fixtures/standalone-activity/state-checks.ts';
import { hold } from '../../support/hold.ts';
import {
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

// The page's loading, empty, refusal and review states, which every page of this app draws the
// same way: placeholders in the shape of what is coming, an empty list as Cinder's EmptyState, a
// callout on the heading's edges, a review whose title is a sentence with the identifier in
// monospace, and an error as a sentence with its code after it.
test.use({ timezoneId: 'UTC', locale: 'en-US' });

const shell = namespaceListHandler(['default', 'payments']);

test('[standalone-nexus] while the operation is read it shows placeholders in the page shape, never a line of text, and the content lands where they were', async ({
  page,
}) => {
  const gate = hold();
  await installGatewayStub(page, {
    ...shell,
    ...held(operationHandlers(), 'standalone-nexus.describe', gate.released),
  });
  await visit(page, path);
  const placeholders = page.locator('[data-state-gate="loading"]');
  await expect(placeholders).toHaveCount(2);
  await expect(placeholders.first()).toContainText('Loading the operation');
  await expect(page.getByText(/^Reading /)).toHaveCount(0);
  await expect(
    page.getByRole('heading', { level: 1, name: operationId }),
    'the page keeps its real heading while it loads',
  ).toBeVisible();
  // The actions are there and held, so the header does not grow when the operation arrives.
  for (const label of ['Review cancel', 'Review terminate', 'Review delete'])
    await expect(page.getByRole('button', { name: label })).toBeDisabled();
  const before = await geometry(page);
  gate.release();
  await expect(page.locator('.cinder-spotlight__value')).toBeVisible();
  await expect(page.locator('[data-state-gate="loading"]')).toHaveCount(0);
  const after = await geometry(page);
  expect(after.heading, 'the heading does not move').toBe(before.heading);
  expect(
    after.column,
    'the content column starts where its placeholder did',
  ).toBeCloseTo(before.column ?? -1, 0);
  expect(
    after.rail,
    'the details rail starts where its placeholder did',
  ).toBeCloseTo(before.rail ?? -1, 0);
  expect(
    Math.abs((after.page ?? 0) - (before.page ?? 0)),
    'the page is about as tall as its placeholder',
  ).toBeLessThanOrEqual(4);
});

test('[standalone-nexus] an operation with no history shows an empty list with its reason', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...shell,
    ...operationHandlers({
      describe: () => {
        const unscheduled = describeOperation({
          status: 'running',
          state: 'scheduled',
        });
        // Temporal reported no schedule time, so there is nothing to list.
        delete (unscheduled.info.observation as Record<string, unknown>)
          .scheduleTime;
        return unscheduled;
      },
    }),
  });
  await visit(page, path);
  const history = page.getByRole('region', { name: 'History' });
  const empty = history.locator('[data-state-gate="empty"]');
  await expect(empty).toContainText('No history yet');
  await expect(empty).toContainText(
    'Temporal has not reported when this operation was scheduled.',
  );
  await expect(
    history.getByRole('list', { name: 'Operation history' }),
  ).toHaveCount(0);
});

for (const width of calloutWidths) {
  test.describe(`[standalone-nexus] callouts at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(`a server that does not enable the feature draws its reason on the heading's edges at ${width}px`, async ({
      page,
    }) => {
      await installGatewayStub(page, {
        ...shell,
        ...operationHandlers(),
        'standalone-nexus.describe': () => refusal('DISABLED'),
      });
      await visit(page, path);
      const heading = await edgesOf(page, 'main h1');
      const callout = await edgesOf(
        page,
        '[data-capability-kind] .cinder-callout',
      );
      const column = await edgesOf(page, 'main');
      expect(callout.left, 'starts at the heading').toBeCloseTo(
        heading.left,
        0,
      );
      expect(callout.right, 'ends at the column').toBeCloseTo(column.right, 0);
    });

    test(`a held-back action draws its reason on the content column's edges at ${width}px`, async ({
      page,
    }) => {
      await installGatewayStub(page, {
        ...shell,
        ...operationHandlers({ describe: running }),
        'connection.capabilities': capabilitiesWith((operation) =>
          operation === 'standalone-nexus.terminate'
            ? {
                capability: {
                  state: 'disabled',
                  reason: 'Turned off for this namespace.',
                },
              }
            : {},
        ),
      });
      await visit(page, path);
      const heading = await edgesOf(page, 'main h1');
      const callout = await edgesOf(
        page,
        '[data-capability-kind] .cinder-callout',
      );
      const column = await edgesOf(page, 'main');
      expect(callout.left, 'starts at the heading').toBeCloseTo(
        heading.left,
        0,
      );
      expect(callout.right, 'ends at the column').toBeCloseTo(column.right, 0);
    });
  });
}

test('[standalone-nexus] the operation id, the endpoint in the description and the values in the details rail are monospace', async ({
  page,
}) => {
  await installGatewayStub(page, { ...shell, ...operationHandlers() });
  await visit(page, path);
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading.locator('code')).toHaveText(operationId);
  const family = await page
    .locator('main h1 code')
    .evaluate((element) => getComputedStyle(element).fontFamily);
  expect(family).toMatch(/mono|Menlo|Consolas|monospace/i);
  await expect(
    page.locator('main .cinder-page-header__description code, main p code', {
      hasText: 'payments',
    }),
  ).not.toHaveCount(0);
  const rail = page.getByRole('complementary', { name: 'Operation details' });
  await expect(
    rail.locator('code', { hasText: 'payments.charge' }),
  ).toBeVisible();
});

test('[standalone-nexus] a review is titled as a sentence with the operation in monospace, closes with an X, and sits under the header', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...shell,
    ...operationHandlers(),
    ...planHandlers(accepted),
  });
  await visit(page, path);
  await page.getByRole('button', { name: 'Review delete' }).click();
  const title = page.getByRole('heading', { level: 3 });
  await expect(title).toHaveText(
    `Delete standalone Nexus operation ${operationId}`,
  );
  await expect(title.locator('code')).toHaveText(operationId);
  const close = page.getByRole('button', { name: 'Close review' });
  // An icon-only button: a square face holding a glyph and no visible words.
  await expect(close).toBeVisible();
  await expect(close.locator('svg')).toBeVisible();
  const face = await close.boundingBox();
  expect(face?.width).toBeCloseTo(face?.height ?? -1, 0);
  const header = await page.locator('main h1').boundingBox();
  const review = await page.locator('[data-plan-stage]').boundingBox();
  const spotlight = await page.locator('.cinder-spotlight').boundingBox();
  expect(review?.y ?? 0).toBeGreaterThan(
    (header?.y ?? 0) + (header?.height ?? 0),
  );
  expect((review?.y ?? 0) + (review?.height ?? 0)).toBeLessThanOrEqual(
    spotlight?.y ?? 0,
  );
  await close.click();
  await expect(page.locator('[data-plan-stage]')).toHaveCount(0);
});

test('[standalone-nexus] an error is a sentence with its code after it in monospace', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...shell,
    ...operationHandlers({
      result: () => ({
        error: {
          code: 'UNAVAILABLE',
          message: 'Temporal is down.',
          retry: 'safe-to-retry',
          outcome: 'not-dispatched',
        },
      }),
    }),
  });
  await visit(page, path);
  const result = page.getByRole('region', { name: 'Result', exact: true });
  await expect(result).toContainText('Temporal is down. UNAVAILABLE');
  await expect(
    result.locator('code[data-error-code="UNAVAILABLE"]'),
  ).toBeVisible();
});

test('[standalone-nexus] a read that failed is a sentence with its code after it, and a missing operation is not read again', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...shell,
    ...operationHandlers(),
    'standalone-nexus.describe': () => refusal('NOT_FOUND'),
  });
  await visit(page, path);
  const callout = page.locator('[data-read-failure="NOT_FOUND"]');
  await expect(callout).toContainText(
    'The server answered NOT_FOUND. NOT_FOUND',
  );
  await expect(
    callout.locator('code[data-error-code="NOT_FOUND"]'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Read again' })).toHaveCount(0);
});

test('[standalone-nexus] the caveat under the history is said once, one step under the list', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...shell,
    ...operationHandlers({ describe: backingOff }),
  });
  await visit(page, path);
  const note = page.locator('[data-footnote]');
  await expect(note).toHaveCount(1);
  const list = await page
    .getByRole('list', { name: 'Operation history' })
    .boundingBox();
  const caption = await note.boundingBox();
  const gap = (caption?.y ?? 0) - ((list?.y ?? 0) + (list?.height ?? 0));
  expect(gap).toBeGreaterThanOrEqual(11);
  expect(gap).toBeLessThanOrEqual(14);
});
