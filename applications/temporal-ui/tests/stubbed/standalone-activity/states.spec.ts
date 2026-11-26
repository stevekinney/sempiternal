import { expect, test } from '@playwright/test';
import {
  accepted,
  activityHandlers,
  activityId,
  capabilitiesWith,
  done,
  firstTry,
  path,
  planHandlers,
  refusal,
} from '../../fixtures/standalone-activity/activity.ts';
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

test('[standalone-activity] while the activity is read it shows placeholders in the page shape, never a line of text, and the content lands where they were', async ({
  page,
}) => {
  const gate = hold();
  await installGatewayStub(page, {
    ...shell,
    ...held(activityHandlers(), 'standalone-activity.describe', gate.released),
  });
  await visit(page, path);
  const placeholders = page.locator('[data-state-gate="loading"]');
  await expect(placeholders).toHaveCount(2);
  await expect(placeholders.first()).toContainText('Loading the activity');
  await expect(page.getByText(/^Reading /)).toHaveCount(0);
  await expect(
    page.getByRole('heading', { level: 1, name: activityId }),
    'the page keeps its real heading while it loads',
  ).toBeVisible();
  // The actions are there and held, so the header does not grow when the activity arrives.
  for (const label of [
    'Review cancel',
    'Review terminate',
    'Review reset',
    'Review delete',
  ])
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

test('[standalone-activity] an activity with no failed attempt shows an empty list with its reason', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...shell,
    ...activityHandlers({
      describe: firstTry,
      result: () => ({
        data: done({ url: 's3://media-uploads/resized/42.webp' }),
      }),
    }),
  });
  await visit(page, path);
  const attempts = page.getByRole('region', { name: 'Attempts' });
  const empty = attempts.locator('[data-state-gate="empty"]');
  await expect(empty).toContainText('No failed attempt yet');
  await expect(empty).toContainText(
    'Temporal has not recorded a failed attempt for this activity.',
  );
  await expect(attempts.getByRole('list', { name: 'Attempts' })).toHaveCount(0);
});

for (const width of calloutWidths) {
  test.describe(`[standalone-activity] callouts at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(`a server that does not enable the feature draws its reason on the heading's edges at ${width}px`, async ({
      page,
    }) => {
      await installGatewayStub(page, {
        ...shell,
        ...activityHandlers(),
        'standalone-activity.describe': () => refusal('UNSUPPORTED'),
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
        ...activityHandlers(),
        'connection.capabilities': capabilitiesWith((operation) =>
          operation === 'standalone-activity.reset'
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

test('[standalone-activity] the activity id and the values in the details rail are monospace', async ({
  page,
}) => {
  await installGatewayStub(page, { ...shell, ...activityHandlers() });
  await visit(page, path);
  const family = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((element) => getComputedStyle(element).fontFamily);
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading.locator('code')).toHaveText(activityId);
  expect(await family('main h1 code')).toMatch(
    /mono|Menlo|Consolas|monospace/i,
  );
  const rail = page.getByRole('complementary', { name: 'Activity details' });
  for (const value of ['resizeImage', 'media'])
    await expect(rail.locator('code', { hasText: value })).toBeVisible();
});

test('[standalone-activity] a review is titled as a sentence with the activity in monospace, closes with an X, and sits under the header', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...shell,
    ...activityHandlers(),
    ...planHandlers(accepted),
  });
  await visit(page, path);
  await page.getByRole('button', { name: 'Review cancel' }).click();
  const title = page.getByRole('heading', { level: 3 });
  await expect(title).toHaveText(`Request cancellation of ${activityId}`);
  await expect(title.locator('code')).toHaveText(activityId);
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

test('[standalone-activity] an error is a sentence with its code after it in monospace', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...shell,
    ...activityHandlers({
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

test('[standalone-activity] a read that failed is a sentence with its code after it, and a missing activity is not read again', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...shell,
    ...activityHandlers(),
    'standalone-activity.describe': () => refusal('NOT_FOUND'),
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

test('[standalone-activity] the caveat under the attempts is said once, one step under the list', async ({
  page,
}) => {
  await installGatewayStub(page, { ...shell, ...activityHandlers() });
  await visit(page, path);
  const note = page.locator('[data-footnote]');
  await expect(note).toHaveCount(1);
  const list = await page.getByRole('list', { name: 'Attempts' }).boundingBox();
  const caption = await note.boundingBox();
  const gap = (caption?.y ?? 0) - ((list?.y ?? 0) + (list?.height ?? 0));
  expect(gap).toBeGreaterThanOrEqual(11);
  expect(gap).toBeLessThanOrEqual(14);
});
