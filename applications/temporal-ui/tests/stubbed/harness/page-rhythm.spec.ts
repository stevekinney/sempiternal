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

test('[harness] R2 reads a stacked title that starts with a generated label from the label', async ({
  page: browser,
}) => {
  // The label is generated content, which a range over the title's nodes cannot see: the title's
  // own text starts past the label column, and the row starts where the label does.
  const card = (inset: string) =>
    page(
      `<style>th[data-cinder-stack-title]::before{content:'Worker';float:left;inline-size:104px;margin-inline-end:12px}</style>` +
        `<div class="cinder-table-scroll"><table data-cinder-stack-card style="border-spacing:0"><tbody class="cinder-table__body"><tr>` +
        `<th class="cinder-table__cell" data-cinder-stack-title style="padding:0;padding-inline-start:${inset};text-align:start;font-weight:normal"><code>billing-7</code></th>` +
        `</tr></tbody></table></div>`,
    );
  await browser.setContent(card('0px'));
  await assertPageRhythm(browser, ['R2']);
  await browser.setContent(card('16px'));
  await expect(assertPageRhythm(browser, ['R2'])).rejects.toThrow(
    /start their text at 32px/,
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

test('[harness] R3 measures a field description from the control inside a display-contents wrapper', async ({
  page: browser,
}) => {
  // Cinder's input field holds its input in a host drawn with `display: contents`, which has no
  // box of its own. The description sits under the input inside it, not under the label above.
  const field = (margin: number) =>
    page(
      `<div class="cinder-form-field"><label class="cinder-form-field__label" style="display:block;height:20px">Name</label><div style="display:contents"><input style="display:block;height:30px;margin:0;box-sizing:border-box"></div><div class="cinder-form-field__description" style="margin-top:${margin}px">About it</div></div><p style="margin-top:40px">Next</p>`,
    );
  await browser.setContent(field(6));
  await assertPageRhythm(browser, ['R3']);
  await browser.setContent(field(12));
  await expect(assertPageRhythm(browser, ['R3'])).rejects.toThrow(/not 0-8px/);
});

test('[harness] R3 measures a field description from its control, past a 1px empty live region', async ({
  page: browser,
}) => {
  // A number field draws an empty error as a clipped 1px box between its control and its
  // description. The box is not what the description sits under: the gap is read from the control.
  const field = (margin: number) =>
    page(
      `<div class="cinder-form-field" style="position:relative"><label class="cinder-form-field__label" style="display:block;height:20px">Name</label><div style="height:30px">Box</div><div role="alert" style="position:absolute;top:0;left:0;width:1px;height:1px;overflow:hidden;clip:rect(0px, 0px, 0px, 0px)"></div><div class="cinder-form-field__description" style="margin-top:${margin}px">About it</div></div><p style="margin-top:40px">Next</p>`,
    );
  await browser.setContent(field(6));
  await assertPageRhythm(browser, ['R3']);
  await browser.setContent(field(12));
  await expect(assertPageRhythm(browser, ['R3'])).rejects.toThrow(/not 0-8px/);
});

const stack = (body: string) =>
  `<!doctype html><style>:root{--cinder-space-6:24px;--cinder-space-8:32px}body{margin:0 16px}h1,p,section,div{margin:0}.page-layout{display:grid}</style><main class="page-layout"><div class="cinder-page-header"><h1>Title</h1><p>Subtitle</p></div>${body}</main>`;

test('[harness] R1b fails on a first block that touches the header, on a wrapper that hides its children with display: contents, and passes on the block step', async ({
  page: browser,
}) => {
  const filter =
    '<div style="margin-top:24px"><button class="cinder-button">Show</button></div>';
  await browser.setContent(stack(filter));
  await assertPageRhythm(browser, ['R1b']);
  // The journal's regression: the wrapper's children become boxes of the stack, and no margin
  // reaches them.
  await browser.setContent(
    stack(
      '<div style="display:contents"><button class="cinder-button">Show</button></div>',
    ),
  );
  await expect(assertPageRhythm(browser, ['R1b'])).rejects.toThrow(
    /not the block step of 24px/,
  );
  await browser.setContent(
    stack(
      '<section class="cinder-section" style="margin-top:24px"><h2>One</h2></section>',
    ),
  );
  await expect(assertPageRhythm(browser, ['R1b'])).rejects.toThrow(
    /not the section step of 32px/,
  );
});

test('[harness] R1c fails on a sub-block nearly a section step away inside a section', async ({
  page: browser,
}) => {
  const section = (gap: number) =>
    `<section class="cinder-section" style="margin-top:32px"><div class="cinder-section__content"><div>One</div><p style="margin-top:${gap}px">Two</p></div></section>`;
  await browser.setContent(stack(section(12)));
  await assertPageRhythm(browser, ['R1c']);
  await browser.setContent(stack(section(28)));
  await expect(assertPageRhythm(browser, ['R1c'])).rejects.toThrow(
    /28px under/,
  );
});

test('[harness] R1b measures a disclosure in the column as a block, so the blocks either side of it are not read as one gap that holds its height', async ({
  page: browser,
}) => {
  const block = (margin: number) =>
    `<div style="margin-top:${margin}px;height:40px">Block</div>`;
  const disclosure = (margin: number) =>
    `<div class="cinder-collapsible" data-run-details="disclosure" style="margin-top:${margin}px;height:54px"><button class="cinder-button">Run details</button></div>`;
  // 24px between each block and the disclosure: the disclosure's own height is not a gap.
  await browser.setContent(stack(block(24) + disclosure(24) + block(24)));
  await assertPageRhythm(browser, ['R1b']);
  // 40px under it is a gap that is wrong, and is named.
  await browser.setContent(stack(block(24) + disclosure(24) + block(40)));
  await expect(assertPageRhythm(browser, ['R1b'])).rejects.toThrow(/40px/);
});

test('[harness] R1b fails on a rail that stacks 28px under the content and passes at the section step, and leaves a rail beside the content alone', async ({
  page: browser,
}) => {
  const detail = (gap: number, columns: string) =>
    `<div class="detail" style="display:grid;grid-template-columns:${columns};column-gap:28px;row-gap:${gap}px;margin-top:24px"><div class="content"><p>Runs</p></div><aside class="rail"><section class="cinder-section"><h3>Chain</h3></section></aside></div>`;
  await browser.setContent(stack(detail(32, '1fr')));
  await assertPageRhythm(browser, ['R1b']);
  await browser.setContent(stack(detail(28, '1fr')));
  await expect(assertPageRhythm(browser, ['R1b'])).rejects.toThrow(
    /the rail aside\.rail .* stacks 28px under .*not the section step of 32px/,
  );
  // Beside the content, the horizontal gap is not a step and nothing is stacked.
  await browser.setContent(stack(detail(28, '1fr 15rem')));
  await assertPageRhythm(browser, ['R1b']);
});

test('[harness] R1c fails on a section with no content that ends under its own text', async ({
  page: browser,
}) => {
  const section = (headerMargin: number) =>
    `<section class="cinder-section" style="margin-top:32px"><div class="cinder-section__header" style="margin-bottom:${headerMargin}px"><h2>Task Queues</h2><p>None to read.</p></div><div class="cinder-section__content"></div></section>`;
  await browser.setContent(stack(section(0)));
  await assertPageRhythm(browser, ['R1c']);
  await browser.setContent(stack(section(12)));
  await expect(assertPageRhythm(browser, ['R1c'])).rejects.toThrow(
    /has no content but ends 12px under its own text/,
  );
});

test('[harness] R3 fails on a pick group whose helper is 20px under its options', async ({
  page: browser,
}) => {
  const group = (gap: number) =>
    `<fieldset class="cinder-checkbox-group" style="margin-top:24px;border:0;padding:0;display:block"><legend class="cinder-checkbox-group__legend" style="padding:0">Exact Runs</legend><div class="cinder-checkbox-group__items" style="margin-top:4px"><label><input type="checkbox">run-1</label></div><p class="cinder-checkbox-group__description" style="margin-top:${gap}px">Pick up to 8.</p></fieldset>`;
  await browser.setContent(stack(group(8)));
  await assertPageRhythm(browser, ['R3']);
  await browser.setContent(stack(group(20)));
  await expect(assertPageRhythm(browser, ['R3'])).rejects.toThrow(
    /under its options, not 0-8px/,
  );
});

test('[harness] a named, dated exemption skips only the part of the route it names', async ({
  page: browser,
}) => {
  const body =
    '<div class="cinder-filter-bar" style="margin-top:24px"><button class="cinder-button">Go</button><div data-footnote style="margin-top:12px">About it</div><p style="margin-top:24px">Next</p></div>';
  await browser.setContent(stack(body));
  const recorded = [
    {
      routeId: 'example',
      rules: ['R3'],
      selector: '.cinder-filter-bar',
      recorded: '2026-11-26',
      reason:
        'A part of a route that is not measured yet, for this check only.',
    },
  ] as const;
  await expect(
    assertPageRhythm(browser, ['R3'], 'example', []),
  ).rejects.toThrow(/not 0-8px/);
  await assertPageRhythm(browser, ['R3'], 'example', recorded);
});

test('[harness] R9 fails on a ghost button inset from the line above it and passes when it is flush', async ({
  page: browser,
}) => {
  const view = (margin: string) =>
    `<!doctype html><style>body{margin:0 16px}div{display:grid;gap:8px}.open{justify-self:start}button{padding:0 12px;border:1px solid transparent;margin-inline-start:${margin}}</style><main><h1>Title</h1><aside><div><span>Completed, 4 events</span><div class="open"><button class="cinder-button button-variant-ghost"><span class="cinder-button__label">Open run</span></button></div></div></aside></main>`;
  await browser.setContent(view('0'));
  await expect(assertPageRhythm(browser, ['R9'])).rejects.toThrow(
    /starts at 29px, the text above it .{0,60} at 16px/,
  );
  await browser.setContent(view('-13px'));
  await assertPageRhythm(browser, ['R9']);
});
