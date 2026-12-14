import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import WorkerTitleHost from './fixtures/worker-title-host.svelte';

const workerKey = '1fd27889-7918-483d-9cd6-fd71a89be9f5';

/** The line boxes of an element's first run of text. */
function lines(element: Element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.textContent?.trim()
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT,
  });
  const range = document.createRange();
  range.selectNodeContents(walker.nextNode() as Node);
  return [...range.getClientRects()];
}

async function card(
  properties: { workerKey: string; href?: string },
  inlineSize: string,
) {
  const screen = await render(WorkerTitleHost, properties);
  const wrapper = screen.container.querySelector('.fit') as HTMLElement;
  wrapper.style.inlineSize = inlineSize;
  await expect
    .poll(() => screen.container.querySelector('table[data-cinder-stacked]'))
    .not.toBeNull();
  return screen.container.querySelector('.title') as HTMLElement;
}

const middle = (box: DOMRect | undefined) =>
  box === undefined ? NaN : box.top + box.height / 2;

for (const [kind, href] of [
  ['a linked', '/workers/one'],
  ['an unlinked', undefined],
] as const)
  test(`in a card, ${kind} key that wraps keeps its label beside its first line`, async () => {
    const title = await card(
      { workerKey, ...(href === undefined ? {} : { href }) },
      '300px',
    );
    const key = lines(title.querySelector('.key code') as Element);
    expect(key.length).toBeGreaterThan(1);
    const label = lines(title.querySelector('.kind') as Element);
    // The two faces differ in size, so their line boxes meet within a few pixels; a label centred
    // between two lines of the key is half a line out.
    expect(Math.abs(middle(label[0]) - middle(key[0]))).toBeLessThan(4);
  });

test('in a card, the title takes no band room beyond the lines it bands itself', async () => {
  const title = await card({ workerKey: 'host-7' }, '358px');
  const band = title.closest('.title-band') as HTMLElement;
  expect(band.getBoundingClientRect().height).toBeCloseTo(
    title.getBoundingClientRect().height,
    0,
  );
});

const identity =
  'orders-versioned-b@audit-host-with-a-long-name-0123456789.example.internal:4242';

// A card has no table to hold wider, so an identity longer than its line breaks where the line ends
// whether or not the title is breakable (a clipped identity cannot be read at a phone's width).
for (const breakable of [true, false] as const)
  test(`in a card, an identity too long for its line breaks where the line ends when breakable is ${breakable}`, async () => {
    const screen = await render(WorkerTitleHost, {
      workerKey: 'host-7',
      identity,
      breakable,
    });
    const wrapper = screen.container.querySelector('.fit') as HTMLElement;
    wrapper.style.inlineSize = '300px';
    await expect
      .poll(() => screen.container.querySelector('table[data-cinder-stacked]'))
      .not.toBeNull();
    const code = screen.container.querySelector(
      '[data-worker-identity] code',
    ) as HTMLElement;
    expect(lines(code).length).toBeGreaterThan(1);
  });

test('in a card, an identity that fits stays on one line even when breakable', async () => {
  const screen = await render(WorkerTitleHost, {
    workerKey: 'host-7',
    identity: 'payments@host-7',
    breakable: true,
  });
  const wrapper = screen.container.querySelector('.fit') as HTMLElement;
  wrapper.style.inlineSize = '358px';
  await expect
    .poll(() => screen.container.querySelector('table[data-cinder-stacked]'))
    .not.toBeNull();
  const code = screen.container.querySelector(
    '[data-worker-identity] code',
  ) as HTMLElement;
  expect(lines(code)).toHaveLength(1);
});
