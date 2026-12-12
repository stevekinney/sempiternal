import { expect, test, type Page } from '@playwright/test';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  capabilityHandler,
  connectionNamespaces,
  description,
  listHandler,
} from '../../fixtures/namespaces/stub-data.ts';

// FitTable stacks by the width of its container measured in rem (40rem, 640px at a 16px root), so
// enlarged text stacks a table whose columns no longer fit instead of letting it run past the
// screen. At 768px the container is a table at 100% text and a list of cards from 150%.

const path = '/connections/local/namespaces';
const textSizes = [150, 162.5, 175, 187.5, 200];

/** Sets the root text size before the page's first paint, as a reader's own text size does. */
async function setTextSize(page: Page, percent: number) {
  await page.addInitScript((size) => {
    const apply = () => {
      if (!document.documentElement) return false;
      document.documentElement.style.fontSize = size;
      return true;
    };
    if (!apply())
      new MutationObserver((_, observer) => {
        if (apply()) observer.disconnect();
      }).observe(document, { childList: true });
  }, `${percent}%`);
}

async function open(page: Page) {
  await installGatewayStub(page, {
    // A namespace with no description, so the table draws "No description".
    ...listHandler([...connectionNamespaces, description('scratch')]),
    ...capabilityHandler(),
  });
  await visit(page, path);
  const table = page.getByRole('table', { name: 'Namespaces on this server' });
  await expect(
    table.getByText('No description', { exact: true }),
  ).toBeVisible();
  return table;
}

test('[namespaces] at 100% text the table at 768 px keeps its columns', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 900 });
  const table = await open(page);
  await expect(table).toHaveCSS('display', 'table');
  await expect(table).not.toHaveAttribute('data-cinder-stack-card');
});

for (const percent of textSizes) {
  test(`[namespaces] at ${percent}% text the table at 768 px stacks and fits the screen`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await setTextSize(page, percent);
    const table = await open(page);
    await expect(page.locator('html')).toHaveCSS(
      'font-size',
      `${(16 * percent) / 100}px`,
    );

    // Stacked in CSS (the first paint) and in Cinder's script, which keeps the card's fields.
    await expect(table).toHaveCSS('display', 'block');
    await expect(table).toHaveAttribute('data-cinder-stack-card');

    const fit = await table.evaluate((element) => {
      const viewport = document.documentElement.clientWidth;
      const scroller = element.closest('.cinder-table-scroll');
      if (!scroller) throw new Error('Expected the table scroll container.');
      const pastEdge = [...element.querySelectorAll<HTMLElement>('a, button')]
        .filter((control) => control.getClientRects().length > 0)
        .map((control) => {
          const box = control.getBoundingClientRect();
          return {
            name: control.getAttribute('aria-label') ?? control.textContent,
            left: Math.round(box.left),
            right: Math.round(box.right),
          };
        })
        .filter(({ left, right }) => left < -1 || right > viewport + 1);
      const hiddenFields = [
        ...element.querySelectorAll<HTMLElement>('tbody td'),
      ]
        .filter((cell) => getComputedStyle(cell).display === 'none')
        .map((cell) => cell.getAttribute('data-cinder-stack-label'));
      return {
        viewport,
        sideways: scroller.scrollWidth - scroller.clientWidth,
        pastEdge,
        hiddenFields,
      };
    });
    expect(fit.pastEdge, JSON.stringify(fit)).toEqual([]);
    expect(fit.sideways, JSON.stringify(fit)).toBeLessThanOrEqual(1);
    expect(fit.hiddenFields, JSON.stringify(fit)).toEqual([]);

    // Each word of "No description" stays whole on its line.
    const words = await table
      .getByText('No description', { exact: true })
      .evaluate((element) => {
        const text = element.firstChild;
        if (!text || text.nodeType !== Node.TEXT_NODE)
          throw new Error('Expected the text of "No description".');
        const content = text.textContent ?? '';
        return [...content.matchAll(/\S+/g)].map((match) => {
          const range = document.createRange();
          range.setStart(text, match.index);
          range.setEnd(text, match.index + match[0].length);
          const lines = new Set(
            [...range.getClientRects()].map((rect) => Math.round(rect.top)),
          );
          return { word: match[0], lines: lines.size };
        });
      });
    expect(words).toEqual([
      { word: 'No', lines: 1 },
      { word: 'description', lines: 1 },
    ]);
  });
}
