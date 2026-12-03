import type { Page } from '@playwright/test';

// A two-press control arms on the first press and disarms three seconds later. Playwright's own
// click waits for the target to be stable and hit-testable, and on a loaded machine that wait alone
// can outlast the window, so the second press would land on a control that had already disarmed.
// Freezing the page's timers from before the first press to after the second makes the window
// exactly as long as the test needs without changing what the control does.

/** Freeze the page's timers. Call it before the first press of a two-press control. */
export async function freezeTimers(page: Page): Promise<void> {
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1_000));
}

/** Let the page's timers run again. Call it after the second press. */
export async function thawTimers(page: Page): Promise<void> {
  await page.clock.resume();
}
