import { expect, test } from '@playwright/test';
import { assertPageRhythm } from '../../support/page-rhythm.ts';

// The page-rhythm check reads layout, so it is itself held to account on small pages whose spacing
// is known: a check that cannot fail would let every route pass for the wrong reason.
const page = (body: string) =>
  `<!doctype html><style>:root{--cinder-space-8:32px}body{margin:0 16px}h1,p,section{margin:0}</style><main><h1>Title</h1>${body}</main>`;

test('[harness] R1 passes at the section step and names a doubled step with its numbers', async ({
  page: browser,
}) => {
  await browser.setContent(
    page(
      '<section class="cinder-section" style="margin-top:32px"><h2>One</h2></section>',
    ),
  );
  await assertPageRhythm(browser, ['R1']);
  await browser.setContent(
    page(
      '<section class="cinder-section" style="margin-top:56px"><h2>One</h2></section>',
    ),
  );
  await expect(assertPageRhythm(browser, ['R1'])).rejects.toThrow(/56px/);
});

test('[harness] R2 fails on a label above a group that is inset from the heading', async ({
  page: browser,
}) => {
  await browser.setContent(
    page('<p class="cinder-grouped-list__header">Needs you</p>'),
  );
  await assertPageRhythm(browser, ['R2']);
  await browser.setContent(
    page(
      '<p class="cinder-grouped-list__header" style="padding-inline:16px">Needs you</p>',
    ),
  );
  await expect(assertPageRhythm(browser, ['R2'])).rejects.toThrow(
    /starts at 32px/,
  );
});

test('[harness] R3 fails on a description 12px under its control', async ({
  page: browser,
}) => {
  const control = '<button class="cinder-button">Go</button>';
  await browser.setContent(
    page(
      `${control}<div data-footnote style="margin-top:4px">About it</div><p style="margin-top:24px">Next</p>`,
    ),
  );
  await assertPageRhythm(browser, ['R3']);
  await browser.setContent(
    page(
      `${control}<div data-footnote style="margin-top:12px">About it</div><p style="margin-top:24px">Next</p>`,
    ),
  );
  await expect(assertPageRhythm(browser, ['R3'])).rejects.toThrow(/not 0-8px/);
});
