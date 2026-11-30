// Measurements the two standalone pages' state specs share: a read held in flight and a box's start and end edges.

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
