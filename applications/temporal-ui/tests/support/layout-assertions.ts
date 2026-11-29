// Layout checks every visual spec shares, so layout feedback applies to every similar page. A check
// fails with a message that names the offending elements instead of a bare boolean.

import type { Page } from '@playwright/test';
import { scrollPage } from './scroll.ts';

type Finding = string;

export type OverlapOptions = {
  /**
   * Check only what a docked bar (pinned to the bottom edge) covers: every pair of one control in a
   * docked bar and one in-flow control. It is for the page read at its end, where the docked bar
   * sits after the last row. It is a narrower question, not a set-aside: no pair that the full
   * check at the top of the page asks is excused, and the full check is always made there.
   */
  dockedBarOnly?: boolean;
  /**
   * A selector for an open panel that floats over the page by design (a non-modal popover). Only
   * the controls the panel holds are asked about overlap: what sits under the panel is covered on
   * purpose, and the panel's own contents are still measured. The other checks (sideways scroll,
   * clipped text, charts) keep covering the whole page.
   */
  within?: string;
};

/** Runs in the page: returns a description of every layout problem it finds. */
function findProblems(options: OverlapOptions = {}): Finding[] {
  const problems: Finding[] = [];
  const describe = (element: Element) =>
    `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ''}${typeof element.className === 'string' && element.className ? `.${element.className.split(/\s+/).filter(Boolean).slice(0, 2).join('.')}` : ''} "${(element.textContent ?? '').trim().slice(0, 40)}"`;

  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth) {
    problems.push(
      `horizontal page scroll: scrollWidth ${root.scrollWidth} exceeds clientWidth ${root.clientWidth}`,
    );
  }

  // Behind an open modal dialog (a bottom sheet on a phone) the page is inert, so only what the
  // dialog holds can overlap.
  const modal = document.querySelector(
    'dialog[open][data-cinder-modal="true"]',
  );
  const scope =
    options.within === undefined
      ? null
      : document.querySelector(options.within);
  const interactive = [
    ...document.querySelectorAll(
      'a[href], button, input, select, textarea, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((element) => {
    if (modal !== null && !modal.contains(element)) return false;
    if (scope !== null && !scope.contains(element)) return false;
    const rectangle = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return (
      rectangle.width > 0 &&
      rectangle.height > 0 &&
      style.visibility !== 'hidden' &&
      style.display !== 'none'
    );
  });
  // What pins an element, if anything: a header holds to the top edge, a docked bar to the bottom.
  // Computed `top` and `bottom` are resolved to pixels for a pinned box, so the edge it holds to is
  // read from where it sits in the window.
  const pin = (element: Element): 'top' | 'bottom' | undefined => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const position = getComputedStyle(node).position;
      if (position !== 'sticky' && position !== 'fixed') continue;
      const box = node.getBoundingClientRect();
      if (box.top + box.height / 2 >= window.innerHeight / 2) return 'bottom';
      return 'top';
    }
    return undefined;
  };
  for (let first = 0; first < interactive.length; first += 1) {
    for (let second = first + 1; second < interactive.length; second += 1) {
      const one = interactive[first] as Element;
      const other = interactive[second] as Element;
      if (one.contains(other) || other.contains(one)) continue;
      if (options.dockedBarOnly) {
        const pins = [pin(one), pin(other)];
        if (!(pins.includes('bottom') && pins.includes(undefined))) continue;
      }
      const a = one.getBoundingClientRect();
      const b = other.getBoundingClientRect();
      const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (width > 1 && height > 1)
        problems.push(
          `overlapping controls: ${describe(one)} and ${describe(other)} intersect by ${Math.round(width)}x${Math.round(height)}`,
        );
    }
  }

  // Text hidden on purpose for assistive technology (the visually-hidden pattern, which Cinder uses
  // for a stacked table's header row) is clipped by design, not by a layout fault.
  const visuallyHidden = (element: Element, style: CSSStyleDeclaration) => {
    const rectangle = element.getBoundingClientRect();
    return (
      style.clip === 'rect(0px, 0px, 0px, 0px)' ||
      style.clipPath === 'inset(50%)' ||
      (rectangle.width <= 1 && rectangle.height <= 1)
    );
  };
  for (const element of document.querySelectorAll('body *')) {
    const style = getComputedStyle(element);
    if (style.overflow === 'visible' || !element.textContent?.trim()) continue;
    if (visuallyHidden(element, style)) continue;
    const clipped =
      element.scrollWidth > element.clientWidth + 1 &&
      ['hidden', 'clip'].includes(style.overflowX) &&
      style.textOverflow !== 'ellipsis';
    if (
      clipped &&
      !element.hasAttribute('title') &&
      !element.hasAttribute('aria-label')
    ) {
      problems.push(
        `clipped text without a title or accessible expansion: ${describe(element)}`,
      );
    }
  }

  for (const chart of document.querySelectorAll(
    'canvas, svg[data-chart], svg[role="img"]',
  )) {
    const rectangle = chart.getBoundingClientRect();
    if (rectangle.width === 0 || rectangle.height === 0)
      problems.push(`chart with zero size: ${describe(chart)}`);
    const alternative =
      chart.getAttribute('aria-label') ??
      chart.getAttribute('aria-labelledby') ??
      chart.querySelector('title')?.textContent ??
      chart.textContent?.trim();
    if (!alternative)
      problems.push(`chart without a text alternative: ${describe(chart)}`);
  }
  return problems;
}

/** Fails when the page scrolls sideways, controls overlap, text is clipped, or a chart is empty. */
export async function assertNoOverlap(
  page: Page,
  options?: OverlapOptions,
): Promise<void> {
  const problems = await page.evaluate(findProblems, options);
  if (problems.length > 0)
    throw new Error(
      `The layout has ${problems.length} problem(s):\n- ${problems.join('\n- ')}`,
    );
}

/**
 * The overlap check where a person reads the page. First at the top (scrollY 0), where the page
 * loads, in full: no pair is set aside. A page that is read at its end (`atEnd`) is then also asked
 * what its docked bar covers there. Nothing is excused: content that scrolls under a sticky header
 * is under it only while it scrolls, which the full check at the top does not meet. The page is
 * left at the end for the capture that follows.
 */
export async function assertNoOverlapWhereItIsRead(
  page: Page,
  { atEnd = false }: { atEnd?: boolean } = {},
): Promise<void> {
  await scrollPage(page, 'top');
  await assertNoOverlap(page);
  if (!atEnd) return;
  await scrollPage(page, 'end');
  await assertNoOverlap(page, { dockedBarOnly: true });
}

/** Only the horizontal-scroll rule, for pages where the rest does not apply. */
export async function assertNoHorizontalScroll(page: Page): Promise<void> {
  const problems = (await page.evaluate(findProblems, undefined)).filter(
    (problem) => problem.startsWith('horizontal page scroll'),
  );
  if (problems.length > 0) throw new Error(problems.join('\n'));
}

/** Only the chart rules: every canvas or chart svg has a size and a text alternative. */
export async function assertChartsAreDrawn(page: Page): Promise<void> {
  const problems = (await page.evaluate(findProblems, undefined)).filter(
    (problem) => problem.startsWith('chart'),
  );
  if (problems.length > 0) throw new Error(problems.join('\n'));
}
