// Measurements the two standalone pages' state specs share: a read held in flight, the geometry a
// loading page and its loaded page are compared by, and a box's start and end edges.

import type { Page } from '@playwright/test';
import type { StubHandlers } from '../../support/gateway-stub.ts';

/** Wraps a handler so it waits for the release before it answers. */
export function held(
  handlers: StubHandlers,
  operation: string,
  released: Promise<void>,
): StubHandlers {
  const answer = handlers[operation];
  if (answer === undefined) throw new Error(`No handler for ${operation}`);
  return {
    ...handlers,
    [operation]: async (input) => {
      await released;
      return answer(input);
    },
  };
}

/** Where the parts of a page sit, so a loading page and the loaded page can be compared. */
export async function geometry(page: Page) {
  return page.evaluate(() => {
    const top = (selector: string) => {
      const element = document.querySelector(selector);
      return element === null ? null : element.getBoundingClientRect().top;
    };
    const bottom = (selector: string) => {
      const element = document.querySelector(selector);
      return element === null ? null : element.getBoundingClientRect().bottom;
    };
    return {
      heading: top('main h1'),
      column: top('main .detail > :first-child'),
      rail: top('main .detail .rail'),
      columnBottom: bottom('main .detail > :first-child'),
      page: document.documentElement.scrollHeight,
    };
  });
}

/** The start and end edges of the first element a selector finds. */
export async function edgesOf(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  if (box === null) throw new Error(`${selector} is not rendered`);
  return { left: box.x, right: box.x + box.width };
}

/**
 * The widths a callout is measured at: the two named viewports and the mid widths where an inset
 * was once seen in a browser pane.
 */
export const calloutWidths = [390, 900, 1000, 1100, 1200, 1280];
