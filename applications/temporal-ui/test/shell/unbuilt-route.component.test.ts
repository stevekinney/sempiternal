import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Page from '../../src/routes/[...unbuilt]/+page.svelte';

const data = {
  status: 'unbuilt',
  routeId: 'run-now',
  label: 'Run: now',
  pattern:
    '/connections/:connectionId/namespaces/:namespace/workflows/:workflowId/runs/:runId',
  parameters: {},
};

test('the route path keeps its text and offers a break opportunity only after each slash', async () => {
  const screen = await render(Page, { data } as never);
  const code = screen.container.querySelector('code') as HTMLElement;
  expect(code.textContent).toBe(data.pattern);
  const breaks = [...code.querySelectorAll('wbr')];
  expect(breaks).toHaveLength(data.pattern.split('/').length - 1);
  for (const point of breaks)
    expect(point.previousSibling?.textContent?.endsWith('/')).toBe(true);
  const style = getComputedStyle(code);
  expect(style.overflowWrap).toBe('normal');
  expect(style.wordBreak).toBe('normal');
});

test('a narrow path wraps between segments and never inside one', async () => {
  const screen = await render(Page, { data } as never);
  const code = screen.container.querySelector('code') as HTMLElement;
  code.style.display = 'block';
  code.style.inlineSize = '18rem';
  const range = document.createRange();
  const lines = new Map<number, string>();
  const text = code.firstChild?.parentNode as HTMLElement;
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (let index = 0; index < (node.textContent ?? '').length; index += 1) {
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      const top = Math.round(range.getBoundingClientRect().top);
      lines.set(top, (lines.get(top) ?? '') + (node.textContent ?? '')[index]);
    }
  }
  expect(lines.size).toBeGreaterThan(1);
  const rows = [...lines.values()];
  // Every line but the last ends with a slash: a line only ever breaks after one.
  for (const row of rows.slice(0, -1)) expect(row.endsWith('/')).toBe(true);
});
