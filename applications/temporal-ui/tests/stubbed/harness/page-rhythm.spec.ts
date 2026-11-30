import { expect, test } from '@playwright/test';
import { assertPageRhythm, statusSynonyms } from '../../support/page-rhythm.ts';
import { statusTones } from '../../../../../packages/components/src/lib/status-tone.ts';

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

test('[harness] R4 fails on a button beside a badge and on end-aligned children of different heights', async ({
  page: browser,
}) => {
  const row = (alignment: string, badge: string) =>
    `<div style="display:flex;align-items:${alignment};margin-top:24px"><button class="cinder-button" style="height:40px">Go</button>${badge}</div>`;
  await browser.setContent(
    stack(row('center', '<button class="cinder-button">Stop</button>')),
  );
  await assertPageRhythm(browser, ['R4']);
  await browser.setContent(
    stack(row('end', '<button class="cinder-button">Stop</button>')),
  );
  await expect(assertPageRhythm(browser, ['R4'])).rejects.toThrow(
    /align-items/,
  );
  await browser.setContent(
    stack(row('center', '<span class="cinder-badge">Running</span>')),
  );
  await expect(assertPageRhythm(browser, ['R4'])).rejects.toThrow(
    /mixes an action with a badge/,
  );
});

test('[harness] R6 fails on two buttons for one action and on an empty group, with or without words', async ({
  page: browser,
}) => {
  await browser.setContent(
    stack(
      '<div style="margin-top:24px"><button>Take a new snapshot</button></div>',
    ),
  );
  await assertPageRhythm(browser, ['R6']);
  await browser.setContent(
    stack(
      '<div style="margin-top:24px"><button>Take a new snapshot</button></div><div style="margin-top:24px"><button>Take a new snapshot</button></div>',
    ),
  );
  await expect(assertPageRhythm(browser, ['R6'])).rejects.toThrow(
    /two buttons are named .*Take a new snapshot/,
  );
  await browser.setContent(
    stack(
      '<fieldset style="margin-top:24px"><legend>Task Queues</legend></fieldset>',
    ),
  );
  await expect(assertPageRhythm(browser, ['R6'])).rejects.toThrow(
    /has no options and says nothing/,
  );
  // Words inside the group do not excuse it: the section that offers the group says why, once.
  await browser.setContent(
    stack(
      '<fieldset style="margin-top:24px"><legend>Task Queues</legend><p>No worker is polling.</p></fieldset>',
    ),
  );
  await expect(assertPageRhythm(browser, ['R6'])).rejects.toThrow(
    /is drawn with no options/,
  );
  // Placeholder rows while the options load are not an empty group.
  await browser.setContent(
    stack(
      '<fieldset style="margin-top:24px"><legend>Task Queues</legend><span class="cinder-skeleton">x</span></fieldset>',
    ),
  );
  await assertPageRhythm(browser, ['R6']);
});

test('[harness] R7 fails on a monospace title with no kind beside it and passes once the kind is in words', async ({
  page: browser,
}) => {
  const titled = (heading: string) => `<!doctype html><main>${heading}</main>`;
  await browser.setContent(
    titled('<h1><code style="font-family:monospace">m3-slice-demo</code></h1>'),
  );
  await expect(assertPageRhythm(browser, ['R7'])).rejects.toThrow(
    /identifier with no kind/,
  );
  await browser.setContent(
    titled(
      '<h1><span style="display:block">Workflow</span><code style="font-family:monospace">m3-slice-demo</code></h1>',
    ),
  );
  await assertPageRhythm(browser, ['R7']);
  // A title in words needs no kind.
  await browser.setContent(titled('<h1>Namespaces</h1>'));
  await assertPageRhythm(browser, ['R7']);
});

test('[harness] R7 reads a table cell as a title only where its table is stacked: a bare identifier fails at 390 and a wide table named by its column header passes at 1280', async ({
  page: browser,
}) => {
  // Cinder writes the title mark into every fit table, wide or not. In the stacked form the header
  // is out of the layout (clipped to 1px) and the cell is the row's title; wide, the column header
  // names the kind of the row header.
  const hidden =
    'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)';
  const wide =
    '<!doctype html><main><h1>Workflows</h1><table><thead><tr><th>Workflow</th></tr></thead><tbody><tr><th scope="row" data-cinder-stack-title><code style="font-family:monospace">m3-slice-demo</code></th></tr></tbody></table></main>';
  const stacked = (cell: string) =>
    `<!doctype html><main><h1>Workflows</h1><table><thead style="${hidden}"><tr><th>Workflow</th></tr></thead><tbody><tr><th scope="row" data-cinder-stack-title>${cell}</th></tr></tbody></table></main>`;
  await browser.setViewportSize({ width: 390, height: 844 });
  await browser.setContent(
    stacked('<code style="font-family:monospace">m3-slice-demo</code>'),
  );
  await expect(assertPageRhythm(browser, ['R7'])).rejects.toThrow(
    /identifier with no kind/,
  );
  // The same stacked cell passes once the kind is in words beside the identifier.
  await browser.setContent(
    stacked(
      '<span style="display:block">Workflow</span><code style="font-family:monospace">m3-slice-demo</code>',
    ),
  );
  await assertPageRhythm(browser, ['R7']);
  await browser.setViewportSize({ width: 1280, height: 800 });
  await browser.setContent(wide);
  await assertPageRhythm(browser, ['R7']);
  // Negative control: the table's form is what lets the wide table pass, not the screen's width. A
  // table whose header is clipped (stacked) inside this 1280px screen, as a table in a narrow column
  // is, fails with the same cell, so the narrowing cannot hide a stacked bare id on a wide screen.
  await browser.setContent(
    stacked('<code style="font-family:monospace">m3-wide-demo</code>'),
  );
  await expect(assertPageRhythm(browser, ['R7'])).rejects.toThrow(
    /"m3-wide-demo" is an identifier with no kind/,
  );
});

test('[harness] R7 fails on a status badge level with the kind line and passes once it is level with the identifier', async ({
  page: browser,
}) => {
  const header = (align: string) =>
    `<!doctype html><main><div class="cinder-page-header__title-line" style="display:flex;align-items:flex-start;gap:12px"><h1 style="margin:0;font-size:32px;line-height:1.2"><span style="display:block;font-size:14px;line-height:1.3">Workflow type</span><code style="font-family:monospace">uiScratchWorkflow</code></h1><div data-cinder-placement="inline" style="align-self:${align};min-height:38px;display:flex;align-items:center"><span style="font-size:12px">Running</span></div></div></main>`;
  await browser.setContent(header('flex-start'));
  await expect(assertPageRhythm(browser, ['R7'])).rejects.toThrow(
    /beside the kind line and not level with the identifier/,
  );
  await browser.setContent(header('flex-end'));
  await assertPageRhythm(browser, ['R7']);
  // A badge on a line of its own under the title, as on a phone, is not beside it.
  await browser.setContent(
    `<!doctype html><main><div class="cinder-page-header__title-line"><h1 style="margin:0"><span style="display:block">Workflow type</span><code style="font-family:monospace">uiScratchWorkflow</code></h1><div data-cinder-placement="inline"><span>Running</span></div></div></main>`,
  );
  await assertPageRhythm(browser, ['R7']);
});

test('[harness] R7 fails on an Event number with no kind and passes with the word Event beside it', async ({
  page: browser,
}) => {
  await browser.setContent(
    '<!doctype html><main><h1>Run</h1><p>scheduled <code>#2</code></p></main>',
  );
  await expect(assertPageRhythm(browser, ['R7'])).rejects.toThrow(
    /Event number with no kind/,
  );
  await browser.setContent(
    '<!doctype html><main><h1>Run</h1><p>scheduled <span>Event <code>#2</code></span></p><span><span>Event</span><code>#1</code></span></main>',
  );
  await assertPageRhythm(browser, ['R7']);
});

test('[harness] R6 fails on a status badge followed by its own paraphrase and passes when it is not', async ({
  page: browser,
}) => {
  const row = (after: string) =>
    `<!doctype html><main><div><span data-status-badge>Running</span>${after}</div></main>`;
  await browser.setContent(row('<span>still open</span>'));
  await expect(assertPageRhythm(browser, ['R6'])).rejects.toThrow(
    /status badge .{0,4}Running.{0,4} is followed by .{0,6}still open/,
  );
  await browser.setContent(row('<span>Still open</span>'));
  await expect(assertPageRhythm(browser, ['R6'])).rejects.toThrow(
    /says it again/,
  );
  await browser.setContent(
    '<!doctype html><main><div><span data-status-badge>Completed</span><span>closed 1:14:46 AM</span></div></main>',
  );
  await assertPageRhythm(browser, ['R6']);
  await browser.setContent(row('<span>2 events</span>'));
  await assertPageRhythm(browser, ['R6']);
});

// The sentence that restates a status, built from the word itself in the forms people write it.
const restatements = (word: string) => {
  const lower = word.toLowerCase();
  return [lower, `is ${lower}`, `It is still ${lower}`];
};

test('[harness] R6 fails on a paraphrase of every status the badge renders, derived from the status model', async ({
  page: browser,
}) => {
  for (const status of Object.keys(statusTones)) {
    for (const sentence of [
      ...restatements(status),
      ...(statusSynonyms[status] ?? []).map((phrase) => `Still ${phrase}`),
    ]) {
      await browser.setContent(
        `<!doctype html><main><div><span data-status-badge>${status}</span><span>${sentence}</span></div></main>`,
      );
      await expect(
        assertPageRhythm(browser, ['R6']),
        `${status} then "${sentence}"`,
      ).rejects.toThrow(/says it again/);
    }
    // A sentence that is about something else passes.
    await browser.setContent(
      `<!doctype html><main><div><span data-status-badge>${status}</span><span>2 events at 6:52 AM</span></div></main>`,
    );
    await assertPageRhythm(browser, ['R6']);
  }
  // The stem is not a prefix match: a sentence that opens with "Run details" is not Running again.
  await browser.setContent(
    '<!doctype html><main><div><span data-status-badge>Running</span><span>Run details</span></div></main>',
  );
  await assertPageRhythm(browser, ['R6']);
  // A button that opens with a synonym's word is not the status again.
  await browser.setContent(
    '<!doctype html><main><div><span data-status-badge>Running</span><a class="cinder-button">Open the run</a></div></main>',
  );
  await assertPageRhythm(browser, ['R6']);
});

test('[harness] every synonym is for a status the model has', () => {
  for (const status of Object.keys(statusSynonyms))
    expect(Object.keys(statusTones), status).toContain(status);
});

test('[harness] R8 fails on an identifier or a count in the rail that the trail or prose says again, and passes when each is said once', async ({
  page: browser,
}) => {
  const view = (trail: string, prose: string, rail: string, list = '') =>
    `<!doctype html><main><nav class="cinder-breadcrumbs">${trail}</nav><h1>Title</h1><p>${prose}</p>${list}<aside aria-label="Details"><dl><div><dt>Run</dt><dd><span>${rail}</span></dd></div></dl></aside></main>`;
  // An identifier in the trail and again in the rail.
  await browser.setContent(view('Run …df64e9', 'Nothing yet', '…df64e9'));
  await expect(assertPageRhythm(browser, ['R8'])).rejects.toThrow(
    /identifier .{1,4}…df64e9.{1,4} is in the rail/,
  );
  // An identifier in prose and again in the rail.
  await browser.setContent(view('Home', 'The run …df64e9 is open', '…df64e9'));
  await expect(assertPageRhythm(browser, ['R8'])).rejects.toThrow(
    /identifier .{1,4}…df64e9/,
  );
  // An identifier set in code, an Event number.
  await browser.setContent(
    view('Workflow m3-slice-demo', 'Nothing yet', '<code>m3-slice-demo</code>'),
  );
  await expect(assertPageRhythm(browser, ['R8'])).rejects.toThrow(
    /identifier .{1,4}m3-slice-demo/,
  );
  await browser.setContent(view('Home', 'Event #2 is pending', '#2'));
  await expect(assertPageRhythm(browser, ['R8'])).rejects.toThrow(
    /identifier .{1,4}#2/,
  );
  // A count in the rail and the same count in words in prose.
  await browser.setContent(
    `<!doctype html><main><p>History read in full (2 events)</p><aside><dl><div><dt>Events</dt><dd>2</dd></div></dl></aside></main>`,
  );
  await expect(assertPageRhythm(browser, ['R8'])).rejects.toThrow(
    /count .{1,4}2 event/,
  );
  // A bare count that is the size of the list beside it.
  await browser.setContent(
    `<!doctype html><main><ul><li data-run-id="a">Run …aaaaaa</li></ul><aside><dl><div><dt>Runs</dt><dd>1</dd></div></dl></aside></main>`,
  );
  await expect(assertPageRhythm(browser, ['R8'])).rejects.toThrow(
    /Runs 1 \(the page lists 1 run\)/,
  );
  // The one run of a list of one is the rail's Current run said twice; one of several is a pointer.
  const runs = (items: number) =>
    `<!doctype html><main><ul>${Array.from({ length: items }, (_, index) => `<li>Run …00000${index}</li>`).join('')}</ul><aside><dl><div><dt>Current run</dt><dd>…000000</dd></div></dl></aside></main>`;
  await browser.setContent(runs(1));
  await expect(assertPageRhythm(browser, ['R8'])).rejects.toThrow(
    /identifier .{1,4}…000000/,
  );
  await browser.setContent(runs(3));
  await assertPageRhythm(browser, ['R8']);
  // A drawer is not the rail, and a word inside a longer name is not the identifier again.
  await browser.setContent(
    '<!doctype html><main><p>Cancel resize-image-42 now</p><aside class="cinder-drawer"><code>resize-image-42</code></aside><aside><code>resize</code></aside></main>',
  );
  await assertPageRhythm(browser, ['R8']);
  // The server's own words are not the page's prose: quoted, or after an error label.
  await browser.setContent(
    '<!doctype html><main><p>Last error: "payments handler returned 503"</p><p>Attempt 2 failed: payments handler returned 503</p><p data-server-text>payments handler returned 503</p><aside><code>payments</code></aside></main>',
  );
  await assertPageRhythm(browser, ['R8']);
  await browser.setContent(
    '<!doctype html><main><p>No worker polls payments, so nothing will progress.</p><aside><code>payments</code></aside></main>',
  );
  await expect(assertPageRhythm(browser, ['R8'])).rejects.toThrow(
    /identifier .{1,4}payments/,
  );
  // Said once each: the rail's facts are not in the trail or the prose.
  await browser.setContent(view('Home', 'Nothing yet', '…df64e9'));
  await assertPageRhythm(browser, ['R8']);
  await browser.setContent(
    `<!doctype html><main><p>History read in full</p><aside><dl><div><dt>Events</dt><dd>2</dd></div></dl></aside></main>`,
  );
  await assertPageRhythm(browser, ['R8']);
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
    '<div class="cinder-filter-bar" style="margin-top:24px"><div style="display:flex;align-items:end"><button class="cinder-button" style="height:40px">Go</button><span style="height:10px">x</span></div></div>';
  await browser.setContent(stack(body));
  const recorded = [
    {
      routeId: 'example',
      rules: ['R4'],
      selector: '.cinder-filter-bar',
      recorded: '2026-11-26',
      reason:
        'A part of a route that is not measured yet, for this check only.',
    },
  ] as const;
  await expect(
    assertPageRhythm(browser, ['R4'], 'example', []),
  ).rejects.toThrow(/align-items/);
  await assertPageRhythm(browser, ['R4'], 'example', recorded);
});

test('[harness] R8 fails on an Event number said twice in the view, a citation included, and passes when it is said once', async ({
  page: browser,
}) => {
  const event = (number: number) =>
    `<span class="event-number">Event <code>#${number}</code></span>`;
  await browser.setContent(
    `<!doctype html><main><h1>Run</h1><ul><li>Activity ${event(2)}</li></ul><section><h2>Recent events it cites</h2><ul><li>${event(2)}</li><li>${event(3)}</li></ul></section></main>`,
  );
  await expect(assertPageRhythm(browser, ['R8'])).rejects.toThrow(
    /Event #2 is said twice/,
  );
  await browser.setContent(
    `<!doctype html><main><h1>Run</h1><ul><li>Activity</li></ul><section><h2>Recent events it cites</h2><ul><li>${event(2)}</li><li>${event(3)}</li></ul></section></main>`,
  );
  await assertPageRhythm(browser, ['R8']);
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
