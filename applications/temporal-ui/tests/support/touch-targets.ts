// The touch-target check every built route runs at 390 and 768 on a touch screen. A control is
// measured where a touch lands, not by its box: Cinder can extend a small control's hit area with a
// region that takes no layout, so the painted box is the wrong measure. From
// the centre of each control the check walks outward in half-pixel steps and asks the browser
// (`elementFromPoint`) whether the point still belongs to the control, in each of the four
// directions. A control fails when it reaches less than 24 px across or down: WCAG 2.2's AA target
// size (2.5.8). The app draws touch controls at their mouse size, by the owner's choice (2026-12-11),
// not at 44 px (see the touch rule in src/lib/shell/cinder-overrides.css).
//
// Exempt, and only these: a link inside a sentence (WCAG 2.5.8's inline exception), a control
// spaced so that a 24 px circle on its centre meets no other control and no other small control's
// circle (WCAG 2.5.8's spacing exception: a link in a table cell, with the row and the next column
// further away than the reach), a control behind an open modal dialog (the page is inert there), and
// a control the page does not draw.

import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from './animation.ts';
import { assertNoOverlap } from './layout-assertions.ts';
import { visit } from './navigation.ts';
import { definePageRhythmChecks } from './page-rhythm.ts';
import { scrollPage } from './scroll.ts';

/** The phone and the tablet are measured and captured in both colour schemes. */
export const touchViewports = [
  { name: 'phone', width: 390, height: 844, schemes: ['light', 'dark'] },
  { name: 'tablet', width: 768, height: 1024, schemes: ['light', 'dark'] },
] as const;

/** The title of the touch check a route gets on one screen in one colour scheme. */
export const touchCheckTitle = (
  routeId: string,
  viewport: { width: number; height: number },
  colorScheme: 'light' | 'dark',
) =>
  `[${routeId}] every control reaches 24 px where a touch lands at ${viewport.width}x${viewport.height} in ${colorScheme}`;

/** The title of each touch check a route gets, one for each screen and colour scheme, as the checks are registered. */
export const touchCheckTitles = (routeId: string) =>
  touchViewports.flatMap((viewport) =>
    viewport.schemes.map((colorScheme) =>
      touchCheckTitle(routeId, viewport, colorScheme),
    ),
  );

/** Half a pixel is the resolution of the measure, so a 24 px region reads as 23.5 to 24. */
const minimumReach = 23.5;

type Shortfall = string;

/** Runs in the page: every interactive control that reaches less than 24 px, described. */
async function findShortfalls(minimum: number): Promise<Shortfall[]> {
  const selector =
    'a[href], button, summary, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="option"]';
  const modal = document.querySelector(
    'dialog[open][data-cinder-modal="true"]',
  );
  const found: Shortfall[] = [];
  // Every short control, with its centre in page coordinates, for the spacing exception below.
  const short: { element: Element; text: string; x: number; y: number }[] = [];
  const describe = (element: Element) => {
    // The nearest ancestors that name where the control sits, so a failure points at its layout.
    const places: string[] = [];
    for (
      let parent = element.parentElement;
      parent !== null && places.length < 3;
      parent = parent.parentElement
    ) {
      const named = [...parent.classList].find((name) =>
        name.startsWith('cinder-'),
      );
      places.push(named ?? parent.tagName.toLowerCase());
    }
    return `${element.tagName.toLowerCase()} "${(element.getAttribute('aria-label') ?? (element instanceof HTMLInputElement ? element.labels?.[0]?.textContent : null) ?? element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}" in ${places.join(' < ')}`;
  };
  const inSentence = (element: Element) =>
    element.tagName === 'A' &&
    getComputedStyle(element).display === 'inline' &&
    element.parentElement !== null &&
    (element.parentElement.textContent ?? '').trim().length >
      (element.textContent ?? '').trim().length + 2;
  for (const element of document.querySelectorAll(selector)) {
    if (modal !== null && !modal.contains(element)) continue;
    if (element.closest('[inert], [hidden]') !== null) continue;
    const style = getComputedStyle(element);
    if (style.visibility === 'hidden' || style.display === 'none') continue;
    const first = element.getBoundingClientRect();
    if (first.width === 0 || first.height === 0) continue;
    if (inSentence(element)) continue;
    // Each control is scrolled to the middle and the page is given a frame to paint there, so what
    // is under the point is what a finger would meet.
    element.scrollIntoView({ block: 'center', behavior: 'instant' });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const box = element.getBoundingClientRect();
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    const owns = (target: Element | null) =>
      target !== null &&
      (element.contains(target) ||
        (target.closest(selector) === element && target !== document.body) ||
        // Cinder draws a checkbox's hit area as the row around it and forwards the press.
        (element instanceof HTMLInputElement &&
          element.closest('.cinder-checkbox-row')?.contains(target) === true) ||
        // A native Cinder select delegates presses from the wrapper's extended hit area.
        (element instanceof HTMLSelectElement &&
          element.parentElement?.matches(
            '.cinder-select-field__control[data-cinder-presentation="native"]',
          ) === true &&
          target === element.parentElement) ||
        // A checkbox or radio is pressed through its label.
        (element instanceof HTMLInputElement &&
          element.labels !== null &&
          [...element.labels].some((label) => label.contains(target))));
    // A control whose centre another element covers (a stretched link elsewhere) is not measured
    // from there.
    if (!owns(document.elementFromPoint(x, y))) continue;
    // Steps outward in half pixels, up to `limit` of them, while the point is still the control's.
    const reach = (dx: number, dy: number, limit: number) => {
      let steps = 0;
      while (
        steps < limit &&
        owns(
          document.elementFromPoint(
            x + dx * (steps + 1) * 0.5,
            y + dy * (steps + 1) * 0.5,
          ),
        )
      )
        steps += 1;
      return steps;
    };
    // The span through the centre along one axis. A control that already reaches the minimum on one
    // side needs no look at the other, so the walk stops as soon as the span is long enough.
    const span = (dx: number, dy: number) => {
      const needed = Math.ceil((minimum - 0.5) * 2);
      const before = reach(-dx, -dy, needed);
      const after = before >= needed ? 0 : reach(dx, dy, needed - before);
      return (before + after) * 0.5 + 0.5;
    };
    const height = span(0, 1);
    const width = span(1, 0);
    if (height < minimum || width < minimum)
      short.push({
        element,
        text: `${describe(element)} reaches ${width}x${height}`,
        x: x + scrollX,
        y: y + scrollY,
      });
  }
  if (short.length === 0) return found;
  // The spacing exception. Every drawn control's box, in page coordinates, read where the page now
  // stands: a short control passes when a circle of the minimum's diameter on its centre meets no
  // other control's box, and no other short control's centre is within the diameter.
  const radius = (minimum + 0.5) / 2;
  // A control in a fixed or sticky box (the shell's header) is not in one place on the page: read
  // here, after the walk scrolled to the last control, it would land on whatever is under the
  // screen's top, so it takes no part.
  const pinned = (element: Element) => {
    for (
      let node: Element | null = element;
      node !== null;
      node = node.parentElement
    ) {
      const position = getComputedStyle(node).position;
      if (position === 'fixed' || position === 'sticky') return true;
    }
    return false;
  };
  const boxes = [...document.querySelectorAll(selector)].flatMap((element) => {
    if (element.closest('[inert], [hidden]') !== null) return [];
    if (pinned(element)) return [];
    if (modal !== null && !modal.contains(element)) return [];
    const box = element.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return [];
    return [
      {
        element,
        left: box.left + scrollX,
        right: box.right + scrollX,
        top: box.top + scrollY,
        bottom: box.bottom + scrollY,
      },
    ];
  });
  for (const target of short) {
    const crowded =
      boxes.some(
        (box) =>
          box.element !== target.element &&
          !box.element.contains(target.element) &&
          !target.element.contains(box.element) &&
          Math.hypot(
            Math.max(box.left - target.x, 0, target.x - box.right),
            Math.max(box.top - target.y, 0, target.y - box.bottom),
          ) < radius,
      ) ||
      short.some(
        (other) =>
          other !== target &&
          Math.hypot(other.x - target.x, other.y - target.y) < radius * 2,
      );
    if (crowded) found.push(target.text);
  }
  return found;
}

/** Fails, naming each control, when any interactive control on the page reaches under 24 px. */
export async function assertTouchTargets(page: Page): Promise<void> {
  const shortfalls = await page.evaluate(findShortfalls, minimumReach);
  expect(
    shortfalls,
    'every control reaches 24 px across and down where a touch lands',
  ).toEqual([]);
}

export type TouchTargetOptions = {
  routeId: string;
  path: string;
  /** Installs the stubs the page reads, and may wait for the page to settle. */
  fixture?: (page: Page) => Promise<void>;
  /** A locator the page must show before it is measured. */
  ready?: (page: Page) => Promise<void>;
  /**
   * For a state with an open panel that floats over the page by design: a selector for the panel.
   * The overlap check then asks about the controls the panel holds, and not about the page under
   * it. Without it the overlap check covers the whole page.
   */
  overlapWithin?: string;
};

/**
 * The checks for a route on a touch screen: a 390x844 phone and a 768x1024 tablet, each in light and
 * dark. Each measures every control's reach, and also runs the layout assertions,
 * because the coarse-pointer rules change the layout the other visual checks (no touch) never see.
 */
export function defineTouchTargetChecks({
  routeId,
  path,
  fixture,
  ready,
  overlapWithin,
}: TouchTargetOptions): void {
  // Every route that is measured for touch is measured for its rhythm, so a route cannot get one
  // check without the other.
  definePageRhythmChecks({ routeId, path, fixture, ready });
  for (const viewport of touchViewports) {
    for (const colorScheme of viewport.schemes) {
      const title = touchCheckTitle(routeId, viewport, colorScheme);
      test.describe(title, () => {
        test.use({
          viewport: { width: viewport.width, height: viewport.height },
          hasTouch: true,
          isMobile: true,
          colorScheme,
          timezoneId: 'UTC',
          locale: 'en-US',
        });
        test(title, async ({ page }, testInfo) => {
          await fixture?.(page);
          await visit(page, path);
          await ready?.(page);
          await animationsFinished(page.locator('body'));
          await expect(page.locator('main')).toBeVisible();
          // The layout is measured before the touch walk, which scrolls each control into view and
          // leaves the sticky header over whatever is under it.
          await assertNoOverlap(
            page,
            overlapWithin === undefined ? undefined : { within: overlapWithin },
          );
          await assertTouchTargets(page);
          // Kept under test-results/ so the touch layout is read, not only measured.
          await scrollPage(page, 'top');
          await page.screenshot({
            path: testInfo.outputPath(
              `${routeId.replaceAll(' ', '-')}-${viewport.name}-touch-${colorScheme}.png`,
            ),
            fullPage: true,
          });
        });
      });
    }
  }
}
