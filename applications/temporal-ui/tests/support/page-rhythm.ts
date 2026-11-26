// The page-rhythm check every built route runs in light, so spacing feedback is a rule and not a
// one-page patch. It measures the page's main column (never the page rail, a drawer or a
// disclosure) and fails with the numbers, naming each element.
//
//   R1 rhythm:     a top-level section sits exactly one section step (Cinder's `--cinder-space-8`,
//                  within 2px) under what is above it in the column, the first section included,
//                  so a container gap stacked on Cinder's section margin (24 + 32 = 56) fails.
//                  Measured at 390 and 1280.
//   R2 left edge:  a surface's outer edge, and text that is not inside a surface (a heading, a
//                  paragraph, a caption, a label above a group), starts where the page heading's
//                  text starts, within 1px. A centred empty state has no edge and is not measured.
//                  Measured at 390 and 1280.
//   R3 proximity:  a control's description sits 0-8px under it and at least twice as close to it as
//                  to what follows; a control that acts on a list above it sits within 16px of the
//                  list. Measured at 390 and 1280.
//   R5 columns:    in a table that is a table (not stacked), no cell's text wraps while another
//                  column of the table has 80px or more of unused width. Measured at 1280 and 1024.
//
// The check reads layout, so it runs in light only: colour does not move anything.

import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from './animation.ts';
import { visit } from './navigation.ts';

export type RhythmRule = 'R1' | 'R2' | 'R3' | 'R5';

/** Runs in the page: every violation of the rules asked for, each with its numbers. */
function findViolations(rules: RhythmRule[]): string[] {
  const problems: string[] = [];
  const main = document.querySelector('main');
  if (main === null) return ['the page has no main element'];
  const round = (value: number) => Math.round(value * 10) / 10;
  const describe = (element: Element) =>
    `${element.tagName.toLowerCase()}${typeof element.className === 'string' && element.className ? `.${element.className.split(/\s+/).filter(Boolean).slice(0, 2).join('.')}` : ''} "${(element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 36)}"`;
  const visible = (element: Element) => {
    const rectangle = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return (
      rectangle.width > 0 &&
      rectangle.height > 0 &&
      style.visibility !== 'hidden' &&
      style.display !== 'none'
    );
  };
  // The page rail, a drawer, a disclosure and a review are not the main column.
  const outsideColumn =
    'aside, dialog, [role="dialog"], .cinder-collapsible, details, [data-run-details], [inert], [hidden]';
  const inColumn = (element: Element) =>
    element.closest(outsideColumn) === null;
  const fail = (rule: string, text: string) =>
    problems.push(`${rule}: ${text}`);

  // R1: a top-level section is one section step under what is above it.
  if (rules.includes('R1')) {
    // Cinder's section step, read where it is used: a block as tall as the token.
    const ruler = document.createElement('div');
    ruler.style.cssText =
      'position:absolute;visibility:hidden;inline-size:1px;block-size:var(--cinder-space-8)';
    document.body.appendChild(ruler);
    const sectionStep = ruler.getBoundingClientRect().height;
    ruler.remove();
    const candidates = [...main.querySelectorAll('*')].filter((element) => {
      if (!visible(element) || !inColumn(element)) return false;
      const position = getComputedStyle(element).position;
      if (position === 'fixed' || position === 'sticky') return false;
      const box = element.getBoundingClientRect();
      return !(box.width <= 1 && box.height <= 1);
    });
    const sections = [...main.querySelectorAll('.cinder-section')].filter(
      (section) =>
        visible(section) &&
        inColumn(section) &&
        section.parentElement?.closest('.cinder-section') === null,
    );
    for (const section of sections) {
      const top = section.getBoundingClientRect().top;
      let bottom = -Infinity;
      for (const element of candidates) {
        if (element === section || section.contains(element)) continue;
        const box = element.getBoundingClientRect();
        if (box.bottom <= top + 0.5 && box.bottom > bottom) bottom = box.bottom;
      }
      if (bottom === -Infinity) continue;
      const gap = round(top - bottom);
      if (Math.abs(gap - sectionStep) > 2)
        fail(
          'R1',
          `${describe(section)} is ${gap}px under the content above it, not the section step of ${sectionStep}px`,
        );
    }
  }

  // R2: leading edges share the page heading's text edge.
  if (rules.includes('R2')) {
    const heading = main.querySelector('h1');
    const textLeft = (element: Element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return [...range.getClientRects()].find((box) => box.width > 0)?.left;
    };
    const edge = heading === null ? undefined : textLeft(heading);
    if (edge !== undefined) {
      const surfaces =
        '.cinder-callout, .cinder-table-scroll, .cinder-grouped-list__group, .cinder-card, .cinder-spotlight';
      for (const element of main.querySelectorAll(surfaces)) {
        if (!visible(element) || !inColumn(element)) continue;
        if (element.parentElement?.closest(surfaces) != null) continue;
        const left = element.getBoundingClientRect().left;
        if (Math.abs(left - edge) > 1)
          fail(
            'R2',
            `the surface ${describe(element)} starts at ${round(left)}px, the heading's text at ${round(edge)}px`,
          );
      }
      // Text outside a surface. The label above a group counts as text outside a surface even
      // though Cinder renders it beside the group's surface. A centred empty state has no edge, and
      // a timeline, a description list, a field group and a segmented control inset their own
      // parts.
      const groupLabel =
        '.cinder-grouped-list__header, .cinder-grouped-list__footer';
      const exempt =
        '.cinder-empty-state, .cinder-page-header, .cinder-timeline, .cinder-description-list, .cinder-table, fieldset, [role="tablist"], [role="radiogroup"]';
      const kinds = `h2, h3, h4, p, .cinder-section__title, .cinder-section__description, [data-footnote], ${groupLabel}`;
      for (const element of main.querySelectorAll(kinds)) {
        if (!visible(element) || !inColumn(element)) continue;
        if (element.closest(exempt) !== null) continue;
        if (!element.matches(groupLabel) && element.closest(surfaces) !== null)
          continue;
        const left = textLeft(element);
        if (left === undefined) continue;
        if (Math.abs(left - edge) > 1)
          fail(
            'R2',
            `the text ${describe(element)} starts at ${round(left)}px, the heading's text at ${round(edge)}px`,
          );
      }
    }
  }

  // R3: a control's description sits tight under it; a control on a list sits near the list.
  if (rules.includes('R3')) {
    const controlKinds =
      '.cinder-toggle-field, .cinder-form-field, .cinder-checkbox-group, .cinder-segmented-control, button.cinder-button';
    for (const description of main.querySelectorAll(
      '[data-footnote], .cinder-toggle-field__description, .cinder-form-field__description',
    )) {
      if (!visible(description) || !inColumn(description)) continue;
      // A description belongs to a control when the control holds it (a toggle's own description)
      // or is the element right above it.
      const own = description.closest(
        '.cinder-toggle-field, .cinder-form-field',
      );
      let control: Element;
      let gap: number;
      if (own !== null) {
        const label = own.querySelector(
          '.cinder-toggle-field__label, .cinder-form-field__label',
        );
        if (label === null || !visible(label)) continue;
        control = own;
        gap =
          description.getBoundingClientRect().top -
          label.getBoundingClientRect().bottom;
      } else {
        const previous = description.previousElementSibling;
        if (previous === null || !previous.matches(controlKinds)) continue;
        control = previous;
        gap =
          description.getBoundingClientRect().top -
          previous.getBoundingClientRect().bottom;
      }
      if (gap < 0 || gap > 8)
        fail(
          'R3',
          `the description ${describe(description)} is ${round(gap)}px under its control ${describe(control)}, not 0-8px`,
        );
      const next = description.nextElementSibling;
      if (next !== null && visible(next)) {
        const after =
          next.getBoundingClientRect().top -
          description.getBoundingClientRect().bottom;
        if (after < gap * 2)
          fail(
            'R3',
            `the description ${describe(description)} is ${round(gap)}px from its control but ${round(after)}px from ${describe(next)}, which is not twice as far`,
          );
      }
    }
    // A control that acts on a list sits within a sub-block step of the list above it.
    for (const toggle of main.querySelectorAll('.cinder-toggle-field')) {
      if (!visible(toggle) || !inColumn(toggle)) continue;
      const list =
        toggle.parentElement?.previousElementSibling ??
        toggle.previousElementSibling;
      if (
        list === null ||
        list === undefined ||
        !list.matches('.cinder-grouped-list, .cinder-table-scroll')
      )
        continue;
      const gap =
        toggle.getBoundingClientRect().top -
        list.getBoundingClientRect().bottom;
      if (gap > 16)
        fail(
          'R3',
          `the toggle ${describe(toggle)} acts on the list above it but is ${round(gap)}px under it, over 16px`,
        );
    }
  }

  // R5: no cell wraps while another column of its table has 80px or more to spare.
  if (rules.includes('R5')) {
    const wrapped = (cell: Element) => {
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        if (!(walker.currentNode.textContent ?? '').trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        const tops = new Set(
          [...range.getClientRects()]
            .filter((box) => box.width > 0)
            .map((box) => Math.round(box.top / 5)),
        );
        if (tops.size > 1) return true;
      }
      return false;
    };
    const extent = (cell: Element) => {
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      let low = Infinity;
      let high = -Infinity;
      while (walker.nextNode()) {
        if (!(walker.currentNode.textContent ?? '').trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        for (const box of range.getClientRects())
          if (box.width > 0) {
            low = Math.min(low, box.left);
            high = Math.max(high, box.right);
          }
      }
      return high > low ? high - low : 0;
    };
    for (const table of main.querySelectorAll('table')) {
      if (!visible(table) || !inColumn(table)) continue;
      const head = table.querySelector('thead');
      if (
        head === null ||
        getComputedStyle(head).display === 'none' ||
        head.getBoundingClientRect().height === 0 ||
        table.hasAttribute('data-cinder-stack-card')
      )
        continue;
      const headers = [...table.querySelectorAll('thead th')].filter(visible);
      const rows = [...table.querySelectorAll('tbody tr')].filter(visible);
      const columns = headers.map((header) => {
        const index = [...(header.parentElement?.children ?? [])].indexOf(
          header,
        );
        return [
          header,
          ...rows
            .map((row) => row.children[index])
            .filter(
              (cell): cell is Element => cell !== undefined && visible(cell),
            ),
        ];
      });
      const inner = (cell: Element) => {
        const style = getComputedStyle(cell);
        return (
          cell.getBoundingClientRect().width -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight)
        );
      };
      const live = columns.map((cells) => ({
        width: inner(cells[0]!),
        wrapped: cells
          .filter(wrapped)
          .map((cell) => (cell.textContent ?? '').trim().slice(0, 32)),
      }));
      const style = document.createElement('style');
      style.textContent =
        'table.__rhythm * { white-space: nowrap !important; }';
      document.head.appendChild(style);
      table.classList.add('__rhythm');
      const natural = columns.map((cells) => Math.max(...cells.map(extent)));
      table.classList.remove('__rhythm');
      style.remove();
      const caption = (table.querySelector('caption')?.textContent ?? '')
        .trim()
        .slice(0, 40);
      headers.forEach((header, column) => {
        for (const text of live[column]!.wrapped)
          columns.forEach((_, other) => {
            if (other === column) return;
            const spare = round(
              Math.max(0, live[other]!.width - natural[other]!),
            );
            if (spare >= 80)
              fail(
                'R5',
                `in the table "${caption}", "${text}" wraps in the "${(header.textContent ?? '').trim()}" column while the "${(headers[other]!.textContent ?? '').trim()}" column has ${spare}px unused`,
              );
          });
      });
    }
  }
  return problems;
}

/** Fails, with every violation of the given rules and its numbers, when the page breaks one. */
export async function assertPageRhythm(
  page: Page,
  rules: RhythmRule[],
): Promise<void> {
  const problems = await page.evaluate(findViolations, rules);
  expect(
    problems,
    `the page keeps the rhythm rules ${rules.join(', ')} (${problems.length} violation${problems.length === 1 ? '' : 's'})`,
  ).toEqual([]);
}

/** The widths measured and the rules measured at each. */
export const rhythmViewports: readonly {
  width: number;
  height: number;
  touch: boolean;
  rules: readonly RhythmRule[];
}[] = [
  { width: 390, height: 844, touch: true, rules: ['R1', 'R2', 'R3'] },
  { width: 1280, height: 800, touch: false, rules: ['R1', 'R2', 'R3', 'R5'] },
  { width: 1024, height: 800, touch: false, rules: ['R5'] },
];

export type PageRhythmOptions = {
  routeId: string;
  path: string;
  /** Installs the stubs the page reads, and may wait for the page to settle. */
  fixture?: (page: Page) => Promise<void>;
  /** A locator the page must show before it is measured. */
  ready?: (page: Page) => Promise<void>;
};

/** The rhythm checks for a route: R1, R2 and R3 at 390 and 1280, and R5 at 1280 and 1024. */
export function definePageRhythmChecks({
  routeId,
  path,
  fixture,
  ready,
}: PageRhythmOptions): void {
  for (const viewport of rhythmViewports) {
    const title = `[${routeId}] keeps the page rhythm (${viewport.rules.join(', ')}) at ${viewport.width}px`;
    test.describe(title, () => {
      test.use({
        viewport: { width: viewport.width, height: viewport.height },
        hasTouch: viewport.touch,
        isMobile: viewport.touch,
        colorScheme: 'light',
        timezoneId: 'UTC',
        locale: 'en-US',
      });
      test(title, async ({ page }) => {
        await fixture?.(page);
        await visit(page, path);
        await ready?.(page);
        await animationsFinished(page.locator('body'));
        await expect(page.locator('main')).toBeVisible();
        // A section that opens by itself animates its height, so the page is measured once its
        // height has held still for ten frames.
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              let height = -1;
              let still = 0;
              const frame = () => {
                const next = document.documentElement.scrollHeight;
                still = next === height ? still + 1 : 0;
                height = next;
                if (still >= 10) resolve();
                else requestAnimationFrame(frame);
              };
              frame();
            }),
        );
        await assertPageRhythm(page, [...viewport.rules]);
      });
    });
  }
}
