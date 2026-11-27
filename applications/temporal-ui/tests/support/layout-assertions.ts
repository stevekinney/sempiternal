// Layout checks every visual spec shares, so layout feedback applies to every similar page. A check
// fails with a message that names the offending elements instead of a bare boolean.

import type { Page } from '@playwright/test';

type Finding = string;

/** Runs in the page: returns a description of every layout problem it finds. */
function findProblems(): Finding[] {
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
  const interactive = [
    ...document.querySelectorAll(
      'a[href], button, input, select, textarea, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])',
    ),
  ].filter((element) => {
    if (modal !== null && !modal.contains(element)) return false;
    const rectangle = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return (
      rectangle.width > 0 &&
      rectangle.height > 0 &&
      style.visibility !== 'hidden' &&
      style.display !== 'none'
    );
  });
  // A sticky header or a docked bar stays put while the page scrolls under it, so a control that has
  // scrolled partly beneath one is covered by design, and where a scrolled page stops against it
  // depends on the height of every row above, not on a fault in any of them. A page at its top has
  // nothing scrolled under anything, so there the pinned bar is checked like any other control.
  const pinned = (element: Element) => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const position = getComputedStyle(node).position;
      if (position === 'sticky' || position === 'fixed') return true;
    }
    return false;
  };
  const scrolled = window.scrollY > 0;
  for (let first = 0; first < interactive.length; first += 1) {
    for (let second = first + 1; second < interactive.length; second += 1) {
      const one = interactive[first] as Element;
      const other = interactive[second] as Element;
      if (one.contains(other) || other.contains(one)) continue;
      if (scrolled && pinned(one) !== pinned(other)) continue;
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
export async function assertNoOverlap(page: Page): Promise<void> {
  const problems = await page.evaluate(findProblems);
  if (problems.length > 0)
    throw new Error(
      `The layout has ${problems.length} problem(s):\n- ${problems.join('\n- ')}`,
    );
}

/** Only the horizontal-scroll rule, for pages where the rest does not apply. */
export async function assertNoHorizontalScroll(page: Page): Promise<void> {
  const problems = (await page.evaluate(findProblems)).filter((problem) =>
    problem.startsWith('horizontal page scroll'),
  );
  if (problems.length > 0) throw new Error(problems.join('\n'));
}

/** Only the chart rules: every canvas or chart svg has a size and a text alternative. */
export async function assertChartsAreDrawn(page: Page): Promise<void> {
  const problems = (await page.evaluate(findProblems)).filter((problem) =>
    problem.startsWith('chart'),
  );
  if (problems.length > 0) throw new Error(problems.join('\n'));
}
