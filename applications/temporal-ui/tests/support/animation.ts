import type { Locator } from '@playwright/test';

// A Collapsible opens with a slide, and a control inside it moves while it does. Playwright's
// stability check compares two animation frames, and on a loaded machine two frames can match
// while the slide is still pending, so a click lands where the control used to be. Waiting for the
// element's own animations to finish makes the click land on a control that has stopped moving.

/** Resolve once every time-based animation running inside the element, itself included, has finished. */
export async function animationsFinished(element: Locator): Promise<void> {
  await element.evaluate(async (node) => {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    // A scroll-driven animation reports its end time as a percentage and a busy indicator repeats
    // forever. Neither finishes by design, and neither moves a control, so only a finite,
    // time-based animation is awaited.
    const timed = node.getAnimations({ subtree: true }).filter((animation) => {
      const end = animation.effect?.getComputedTiming().endTime;
      return typeof end === 'number' && Number.isFinite(end);
    });
    await Promise.all(timed.map((animation) => animation.finished));
  });
}
