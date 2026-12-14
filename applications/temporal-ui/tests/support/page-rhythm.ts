// The page-rhythm check every built route runs in light, so spacing feedback is a rule and not a
// one-page patch. It measures the page's main column (never the page rail, a drawer or a
// disclosure) and fails with the numbers, naming each element.
//
//   R1 rhythm:     a top-level section sits exactly one section step (Cinder's `--cinder-space-8`,
//                  within 2px) under what is above it in the column, the first section included,
//                  so a container gap stacked on Cinder's section margin (24 + 32 = 56) fails.
//                  Measured at 390 and 1280.
//   R1b block step: every direct child of a `page-layout` stack (the main column included) sits
//                  exactly one block step (24px) or, for a section, one section step (32px) under
//                  the box above it, within 2px, measured on rendered boxes so a `display: contents`
//                  wrapper is seen through. The header block and a first block that is not a
//                  section are covered. A rail that stacks below the content (an `aside` in a one
//                  column layout) is measured the same way; a rail beside it is not. Measured at
//                  390, 1024 and 1280.
//   R1c sub-blocks: inside a section, sub-blocks sit at most one block step apart, so always closer
//                  than the section step, and a section with no content ends where its text ends.
//                  Measured at 390 and 1280.
//   R2 left edge:  a surface's outer edge, and text that is not inside a surface (a heading, a
//                  paragraph, a caption, a label above a group), starts where the page heading's
//                  text starts, within 1px. A centred empty state has no edge and is not measured.
//                  Measured at 390 and 1280.
//   R3 proximity:  a control's description sits 0-8px under it and at least twice as close to it as
//                  to what follows; a pick group's helper sits 0-8px under its options and its
//                  options 0-8px under its legend; a control that acts on a list above it sits
//                  within 16px of the list. Measured at 390 and 1280.
//   R9 text edge:  a quiet (ghost) button or link that stands alone on its own row under a line of
//                  text starts its label where that line's text starts, within 1px, so a button
//                  with its own padding (Cinder's `flush` option removes it) fails. Measured at 390
//                  and 1280, in the rail and the Timeline as in the column.
//
// An exemption is named and dated in `exemptions` below, and carries its reason; none is recorded now,
// so every rule measures every part of every route. The overlap check is in `layout-assertions.ts`:
// every state is read at the top of the page in full and sets nothing aside; a page read at its end
// is also checked there for what a docked bar covers.
//
// Only rules that measure spacing and edges are here. The owner cut every rule whose verdict reads
// text (its content, its width, where it wraps, which font it is set in) on 2026-11-29: the
// action-row (R4), column-wrap (R5), composition (R6), kind (R7) and said-once (R8) rules. Their
// numbers moved with the font, and the design is read by eye as it is built.
//
// The check reads layout, so it runs in light only: colour does not move anything.

import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from './animation.ts';
import { visit } from './navigation.ts';

export type RhythmRule = 'R1' | 'R1b' | 'R1c' | 'R2' | 'R3' | 'R9';

/**
 * Parts of a route that a rule does not measure yet, each named, dated and explained, so nothing is
 * exempt silently. A selector is matched inside the page's main column.
 */
export type RhythmExemption = {
  routeId: string;
  rules: readonly RhythmRule[];
  selector: string;
  recorded: string;
  reason: string;
};
/** None is recorded: the Executions control area, the last part of any route, is measured by every rule. */
export const exemptions: readonly RhythmExemption[] = [];

/** Runs in the page: every violation of the rules asked for, each with its numbers. */
function findViolations(input: {
  rules: RhythmRule[];
  exempt: Record<string, string[]>;
}): string[] {
  const { rules, exempt } = input;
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
    'aside:not(.cinder-callout), dialog, [role="dialog"], .cinder-collapsible, details, [data-run-details], [inert], [hidden]';
  // A named, dated exemption of a rule for part of the route (see `exemptions`).
  const exemptFrom = (rule: string, element: Element) =>
    (exempt[rule] ?? []).some((selector) => element.closest(selector) !== null);
  const touchesExempt = (rule: string, element: Element) =>
    exemptFrom(rule, element) ||
    (exempt[rule] ?? []).some(
      (selector) => element.querySelector(selector) !== null,
    );
  const inColumn = (element: Element, rule?: string) =>
    element.closest(outsideColumn) === null &&
    (rule === undefined || !exemptFrom(rule, element));
  // A disclosure that sits in the column as one of its blocks (the run's closed "Run details")
  // takes a place between the blocks around it, so its own box is measured as a block; what is
  // inside it is not the column. Without this the blocks either side of it read as one gap that
  // holds the disclosure's height.
  const isDisclosureBlock = (element: Element) =>
    element.matches('.cinder-collapsible, details, [data-run-details]') &&
    !element.matches('[inert], [hidden], aside') &&
    element.parentElement?.closest(outsideColumn) === null;
  const inColumnOrDisclosure = (element: Element, rule?: string) =>
    inColumn(element, rule) ||
    (isDisclosureBlock(element) &&
      (rule === undefined || !exemptFrom(rule, element)));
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
      if (!visible(element) || !inColumnOrDisclosure(element, 'R1'))
        return false;
      const position = getComputedStyle(element).position;
      if (position === 'fixed' || position === 'sticky') return false;
      const box = element.getBoundingClientRect();
      return !(box.width <= 1 && box.height <= 1);
    });
    const sections = [...main.querySelectorAll('.cinder-section')].filter(
      (section) =>
        visible(section) &&
        inColumn(section, 'R1') &&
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

  // The rendered boxes of an element's children, looking through `display: contents` wrappers and
  // leaving out whatever takes no place in the column.
  const stackedChildren = (parent: Element): Element[] => {
    const boxes: Element[] = [];
    for (const child of parent.children) {
      if (getComputedStyle(child).display === 'contents') {
        boxes.push(...stackedChildren(child));
        continue;
      }
      if (
        child.matches(
          'script, style, template, dialog, [popover], [role="dialog"], .cinder-drawer',
        )
      )
        continue;
      if (!visible(child) || !inColumnOrDisclosure(child)) continue;
      const style = getComputedStyle(child);
      if (['fixed', 'sticky', 'absolute'].includes(style.position)) continue;
      const box = child.getBoundingClientRect();
      if (box.width <= 1 && box.height <= 1) continue;
      boxes.push(child);
    }
    return boxes;
  };
  const stepOf = (token: string) => {
    const ruler = document.createElement('div');
    ruler.style.cssText = `position:absolute;visibility:hidden;inline-size:1px;block-size:var(${token})`;
    document.body.appendChild(ruler);
    const height = ruler.getBoundingClientRect().height;
    ruler.remove();
    return height;
  };

  // R1b: each child of a page-layout stack is one block step, or one section step, under the last.
  if (rules.includes('R1b')) {
    const blockStep = stepOf('--cinder-space-6');
    const sectionStep = stepOf('--cinder-space-8');
    const stacks = [main, ...main.querySelectorAll('.page-layout')].filter(
      (stack) => visible(stack) && inColumn(stack),
    );
    for (const stack of stacks) {
      const children = stackedChildren(stack);
      for (let index = 1; index < children.length; index++) {
        const above = children[index - 1]!;
        const below = children[index]!;
        if (touchesExempt('R1b', above) || touchesExempt('R1b', below))
          continue;
        const gap = round(
          below.getBoundingClientRect().top -
            above.getBoundingClientRect().bottom,
        );
        const isSection =
          below.matches('.cinder-section, .page-layout-sections') ||
          below.querySelector(':scope > .cinder-section:first-child') !== null;
        const expected = isSection ? sectionStep : blockStep;
        if (Math.abs(gap - expected) > 2)
          fail(
            'R1b',
            `${describe(below)} is ${gap}px under ${describe(above)}, not the ${isSection ? 'section' : 'block'} step of ${expected}px (children: ${children.map((child) => child.tagName.toLowerCase() + '.' + String(child.className).split(' ')[0]).join(' ')})`,
          );
      }
    }
  }

  // R1b, rails: a rail that stacks below the content (an `aside` in a one-column layout, such as
  // the Chain details under the runs, or the run's rail under its page) is not a child of a
  // `page-layout` stack and is left out of the main column's own list above, so it is measured
  // here. It sits one section step under the box above it when it opens with a section, and one
  // block step when it does not. A rail beside the content has nothing above it and is not measured.
  if (rules.includes('R1b')) {
    const blockStep = stepOf('--cinder-space-6');
    const sectionStep = stepOf('--cinder-space-8');
    for (const rail of main.querySelectorAll('aside:not(.cinder-callout)')) {
      if (!visible(rail) || exemptFrom('R1b', rail)) continue;
      if (
        rail.closest(
          'dialog, [role="dialog"], [inert], [hidden], .cinder-drawer, .cinder-collapsible, details, [data-run-details]',
        ) !== null
      )
        continue;
      const parent = rail.parentElement;
      if (parent === null) continue;
      const top = rail.getBoundingClientRect().top;
      let above: Element | undefined;
      let aboveBottom = -Infinity;
      for (const sibling of parent.children) {
        if (sibling === rail || !visible(sibling)) continue;
        if (
          ['fixed', 'sticky', 'absolute'].includes(
            getComputedStyle(sibling).position,
          )
        )
          continue;
        const bottom = sibling.getBoundingClientRect().bottom;
        if (bottom <= top + 0.5 && bottom > aboveBottom) {
          above = sibling;
          aboveBottom = bottom;
        }
      }
      if (above === undefined) continue;
      const gap = round(top - aboveBottom);
      const isSection =
        rail.matches('.cinder-section') ||
        rail.querySelector(':scope > .cinder-section:first-child') !== null;
      const expected = isSection ? sectionStep : blockStep;
      if (Math.abs(gap - expected) > 2)
        fail(
          'R1b',
          `the rail ${describe(rail)} stacks ${gap}px under ${describe(above)}, not the ${isSection ? 'section' : 'block'} step of ${expected}px`,
        );
    }
  }

  // R1c: inside a section, sub-blocks are no further apart than one block step.
  if (rules.includes('R1c')) {
    const blockStep = stepOf('--cinder-space-6');
    for (const content of main.querySelectorAll('.cinder-section__content')) {
      if (!visible(content) || !inColumn(content)) continue;
      const children = stackedChildren(content);
      for (let index = 1; index < children.length; index++) {
        const above = children[index - 1]!;
        const below = children[index]!;
        if (
          above.matches('.cinder-section') ||
          below.matches('.cinder-section')
        )
          continue;
        const gap = round(
          below.getBoundingClientRect().top -
            above.getBoundingClientRect().bottom,
        );
        if (gap > blockStep + 2)
          fail(
            'R1c',
            `${describe(below)} is ${gap}px under ${describe(above)} inside a section, over the block step of ${blockStep}px and nearer the section step`,
          );
      }
    }
  }

  // R1c, description-only sections: a section with no content ends where its text ends. Cinder
  // leaves a step under a section's header for the content that follows, and with none the step
  // would stack on the next section's, so the text would sit further from the next heading than
  // the section step.
  if (rules.includes('R1c')) {
    for (const section of main.querySelectorAll('.cinder-section')) {
      if (!visible(section) || !inColumn(section, 'R1c')) continue;
      const content = section.querySelector(
        ':scope > .cinder-section__content',
      );
      const hasContent =
        content !== null &&
        [...content.children].some((child) => visible(child));
      if (hasContent) continue;
      const header = section.querySelector(':scope > .cinder-section__header');
      if (header === null) continue;
      const slack = round(
        section.getBoundingClientRect().bottom -
          header.getBoundingClientRect().bottom,
      );
      if (Math.abs(slack) > 1)
        fail(
          'R1c',
          `the section ${describe(section)} has no content but ends ${slack}px under its own text; a section with only a description ends where the text ends`,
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
      // A surface is anything drawn as a box with its own edge: Cinder's, and the kit's own
      // bordered `section.card` (the input and result cards of a standalone page).
      const surfaces =
        '.cinder-callout, .cinder-table-scroll, .cinder-grouped-list__group, .cinder-card, .cinder-spotlight, .cinder-payload-inspector, section.card';
      // A block beside another (a second column) does not lead the column, so it has no edge to
      // share with the heading; only what starts a row is measured.
      const besideAnother = (element: Element) => {
        for (
          let node: Element | null = element;
          node !== null && node !== main;
          node = node.parentElement
        ) {
          const box = node.getBoundingClientRect();
          for (const sibling of node.parentElement?.children ?? []) {
            if (sibling === node || !visible(sibling)) continue;
            const other = sibling.getBoundingClientRect();
            if (
              other.right <= box.left + 1 &&
              Math.min(other.bottom, box.bottom) -
                Math.max(other.top, box.top) >
                1
            )
              return true;
          }
        }
        return false;
      };
      for (const element of main.querySelectorAll(surfaces)) {
        if (!visible(element) || !inColumn(element, 'R2')) continue;
        if (element.parentElement?.closest(surfaces) != null) continue;
        if (besideAnother(element)) continue;
        // A stacked table draws no surface: its scroll box has no frame or fill and reaches one
        // gutter past the content's start so a current row's tint can (Cinder, COR-2760). What
        // starts a row is the title's text, so that is what shares the heading's edge.
        if (
          element.matches('.cinder-table-scroll') &&
          element.querySelector(':scope > table[data-cinder-stack-card]') !==
            null
        ) {
          const title =
            element.querySelector(
              '.cinder-table__body .cinder-table__cell[data-cinder-stack-title]',
            ) ??
            element.querySelector('.cinder-table__body .cinder-table__cell');
          // A title whose label is generated content (an identifier's kind, set beside it in the
          // card's label column) starts its text with the label, at the cell's content edge; a
          // range over the cell's nodes cannot see generated content, so it is read from the box.
          const label =
            title === null ? undefined : getComputedStyle(title, '::before');
          const labelled =
            label !== undefined &&
            label.display !== 'none' &&
            label.content !== 'none' &&
            label.content !== 'normal';
          const titleLeft =
            title === null
              ? undefined
              : labelled
                ? title.getBoundingClientRect().left +
                  parseFloat(getComputedStyle(title).paddingInlineStart)
                : textLeft(title);
          if (titleLeft !== undefined && Math.abs(titleLeft - edge) > 1)
            fail(
              'R2',
              `the stacked rows of ${describe(element)} start their text at ${round(titleLeft)}px, the heading's text at ${round(edge)}px`,
            );
          continue;
        }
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
      const exemptKinds =
        '.cinder-empty-state, .cinder-page-header, .cinder-timeline, .cinder-description-list, .cinder-table, fieldset, [role="tablist"], [role="radiogroup"]';
      const kinds = `h2, h3, h4, p, .cinder-section__title, .cinder-section__description, [data-footnote], ${groupLabel}`;
      for (const element of main.querySelectorAll(kinds)) {
        if (!visible(element) || !inColumn(element, 'R2')) continue;
        if (element.closest(exemptKinds) !== null) continue;
        if (!element.matches(groupLabel) && element.closest(surfaces) !== null)
          continue;
        if (besideAnother(element)) continue;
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

  // R9: a quiet button or link that stands alone on its row starts on the text edge of the line it
  // follows, so its words line up with that text and not with its own padding.
  if (rules.includes('R9')) {
    const textLeft = (element: Element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return [...range.getClientRects()].find((box) => box.width > 0)?.left;
    };
    const quiet =
      'button.cinder-button.button-variant-ghost:not([data-cinder-icon-only]), a.cinder-button.button-variant-ghost:not([data-cinder-icon-only])';
    for (const control of document.querySelectorAll(quiet)) {
      if (
        !visible(control) ||
        control.closest('dialog, [role="dialog"], [inert], [hidden]') !== null
      )
        continue;
      // The block the control stands in: climb while the control is its parent's only visible child.
      let block: Element = control;
      while (
        block.parentElement !== null &&
        block.parentElement !== main &&
        [...block.parentElement.children].filter(visible).length === 1
      )
        block = block.parentElement;
      const holder = block.parentElement;
      if (holder === null) continue;
      const row = block.getBoundingClientRect();
      const items = [...holder.children].filter(visible);
      const beside = items.some((other) => {
        if (other === block) return false;
        const box = other.getBoundingClientRect();
        return (
          Math.min(box.bottom, row.bottom) - Math.max(box.top, row.top) > 1
        );
      });
      if (beside) continue;
      const above = items
        .slice(0, items.indexOf(block))
        .reverse()
        .find((other) => (other.textContent ?? '').trim() !== '');
      if (above === undefined) continue;
      const label = control.querySelector('.cinder-button__label') ?? control;
      const left = textLeft(label);
      const edge = textLeft(above);
      if (left === undefined || edge === undefined) continue;
      if (Math.abs(left - edge) > 1)
        fail(
          'R9',
          `${describe(control)} starts at ${round(left)}px, the text above it (${describe(above)}) at ${round(edge)}px; draw it flush`,
        );
    }
  }

  // R3: a control's description sits tight under it; a control on a list sits near the list.
  if (rules.includes('R3')) {
    const controlKinds =
      '.cinder-toggle-field, .cinder-form-field, .cinder-checkbox-group, .cinder-segmented-control, button.cinder-button';
    for (const description of main.querySelectorAll(
      '[data-footnote], .cinder-toggle-field__description, .cinder-form-field__description',
    )) {
      if (!visible(description) || !inColumn(description, 'R3')) continue;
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
        // The description sits under what is right above it in its field: the label for a switch,
        // and the control (a select's box) for a field that draws its control before its helper.
        // A wrapper drawn with `display: contents` (Cinder's input host) has no box of its own, so
        // it stands for the boxes of what it holds; measured by its own empty box it was skipped,
        // and the description was measured from the label above the input instead.
        const boxOf = (element: Element): DOMRect => {
          if (getComputedStyle(element).display !== 'contents')
            return element.getBoundingClientRect();
          const boxes = [...element.children]
            .map(boxOf)
            .filter((box) => box.width > 0 && box.height > 0);
          if (boxes.length === 0) return element.getBoundingClientRect();
          const top = Math.min(...boxes.map((box) => box.top));
          const bottom = Math.max(...boxes.map((box) => box.bottom));
          const left = Math.min(...boxes.map((box) => box.left));
          const right = Math.max(...boxes.map((box) => box.right));
          return new DOMRect(left, top, right - left, bottom - top);
        };
        let above = description.previousElementSibling;
        // A live region drawn as a 1px box for assistive technology (a field's empty error, which a
        // number field draws between its control and its description) is not what is above it.
        while (
          above !== null &&
          above !== label &&
          (getComputedStyle(above).clip === 'rect(0px, 0px, 0px, 0px)' ||
            boxOf(above).height <= 1)
        )
          above = above.previousElementSibling;
        // A setting row (Cinder's SettingRow) draws its control in a column of its own beside the
        // label and the description, so what is above the description in the text column is the
        // label, whatever the control's box does beside it.
        const inTextColumn = own.matches('.cinder-setting-row__field');
        const under = inTextColumn
          ? (label.closest('.cinder-form-field__label-row') ?? label)
          : above !== null && above !== label && boxOf(above).height > 1
            ? above
            : label;
        control = own;
        gap = description.getBoundingClientRect().top - boxOf(under).bottom;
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
      // A live region that is drawn as a 1px box for assistive technology (a field's empty error)
      // is not what follows the description.
      const hiddenForSight =
        next !== null &&
        (getComputedStyle(next).clip === 'rect(0px, 0px, 0px, 0px)' ||
          next.getBoundingClientRect().height <= 1);
      if (next !== null && visible(next) && !hiddenForSight) {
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
    // A pick group's helper sits under its options, within one small step, and its options sit
    // under its legend the same way, so the legend, the options and the helper read as one group.
    for (const group of main.querySelectorAll('.cinder-checkbox-group')) {
      if (!visible(group) || !inColumn(group, 'R3')) continue;
      const items = group.querySelector('.cinder-checkbox-group__items');
      const helper = group.querySelector('.cinder-checkbox-group__description');
      const legend = group.querySelector('legend');
      if (items === null || !visible(items)) continue;
      if (helper !== null && visible(helper)) {
        const gap =
          helper.getBoundingClientRect().top -
          items.getBoundingClientRect().bottom;
        if (gap < 0 || gap > 8)
          fail(
            'R3',
            `the helper ${describe(helper)} of the pick group ${describe(group)} is ${round(gap)}px under its options, not 0-8px`,
          );
      }
      if (legend !== null && visible(legend)) {
        const gap =
          items.getBoundingClientRect().top -
          legend.getBoundingClientRect().bottom;
        if (gap < 0 || gap > 8)
          fail(
            'R3',
            `the options of the pick group ${describe(group)} are ${round(gap)}px under its legend, not 0-8px`,
          );
      }
    }
    // A control that acts on a list sits within a sub-block step of the list above it.
    for (const toggle of main.querySelectorAll('.cinder-toggle-field')) {
      if (!visible(toggle) || !inColumn(toggle, 'R3')) continue;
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
  return problems;
}

/** Fails, with every violation of the given rules and its numbers, when the page breaks one. */
export async function assertPageRhythm(
  page: Page,
  rules: RhythmRule[],
  routeId?: string,
  recorded: readonly RhythmExemption[] = exemptions,
): Promise<void> {
  const exempt: Record<string, string[]> = {};
  for (const entry of recorded)
    if (entry.routeId === routeId)
      for (const rule of entry.rules)
        (exempt[rule] ??= []).push(entry.selector);
  const problems = await page.evaluate(findViolations, {
    rules,
    exempt,
  });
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
  {
    width: 390,
    height: 844,
    touch: true,
    rules: ['R1', 'R1b', 'R1c', 'R2', 'R3', 'R9'],
  },
  {
    width: 1280,
    height: 800,
    touch: false,
    rules: ['R1', 'R1b', 'R1c', 'R2', 'R3', 'R9'],
  },
  // At 1024 the layouts that stack a rail under the content (the workflow chain's) do so, so the
  // rail's step is measured here as well as at 390.
  { width: 1024, height: 800, touch: false, rules: ['R1b'] },
];

export type PageRhythmOptions = {
  routeId: string;
  path: string;
  /** Installs the stubs the page reads, and may wait for the page to settle. */
  fixture?: (page: Page) => Promise<void>;
  /** A locator the page must show before it is measured. */
  ready?: (page: Page) => Promise<void>;
};

/** The rhythm checks for a route: R1, R1c, R2, R3 and R9 at 390 and 1280, and R1b at 390, 1024 and 1280. */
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
        await assertPageRhythm(page, [...viewport.rules], routeId);
      });
    });
  }
}
