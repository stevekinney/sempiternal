import type { Page } from '@playwright/test';

// Cinder sets `scroll-behavior: smooth` on the document, so `window.scrollTo(0, 0)` glides to the
// top over several hundred milliseconds and, on a loaded machine, still has not arrived when the
// layout is measured. The sticky shell header then sits over content that is mid-scroll and the
// overlap check reports the header's controls against the page's. That is what made
// "executions typed-filter-open 390 light" fail once in thirteen runs: nothing was wrong with the
// layout, the measurement ran while the page was still moving.
//
// A spec scrolls through this helper, which jumps with `behavior: 'instant'` and then waits until
// the scroll position has held still for ten frames, so a glide a click started earlier (a control
// scrolled into view by the page) has also finished before anything is measured.

/** Scrolls the document to its top, its end or a number of pixels without gliding, and waits for it to stop moving. */
export async function scrollPage(
  page: Page,
  position: 'top' | 'end' | number,
): Promise<void> {
  await page.evaluate(
    (where) =>
      new Promise<void>((resolve) => {
        const target = () =>
          typeof where === 'number'
            ? where
            : where === 'top'
              ? 0
              : document.documentElement.scrollHeight - window.innerHeight;
        window.scrollTo({ top: target(), behavior: 'instant' });
        let last = -1;
        let still = 0;
        const frame = () => {
          const now = window.scrollY;
          still = now === last ? still + 1 : 0;
          last = now;
          if (still >= 10) resolve();
          else requestAnimationFrame(frame);
        };
        frame();
      }),
    position,
  );
}
