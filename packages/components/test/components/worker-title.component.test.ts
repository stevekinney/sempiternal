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
