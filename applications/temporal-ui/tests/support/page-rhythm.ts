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
//   R4 action rows: an action row holds only actions (a button beside a badge is metadata in an
//                  action row), and a row of mixed-height children aligns on baseline or centre,
//                  never `align-items: end`. Measured at 390 and 1280.
//   R5 columns:    in a table that is a table (not stacked), no cell's text wraps while another
//                  column of the table has 80px or more of unused width. Measured at 1280 and 1024.
//
//   R6 composition: one control per action (no two buttons with the same name in one block of the
//                  page), no empty group of options (the section that offers it says why, once), and
//                  a status badge is never followed by its own paraphrase (Running, then "still
//                  open"): each fact is said once. Measured at 390 and 1280.
//   R7 kinds:      an identifier that titles the page or a stacked card carries its kind, as words in
//                  the same heading or cell (Workflow, Namespace, Workflow ID), so a bare monospace
//                  title fails. A status badge drawn beside a title sits level with the identifier,
//                  never with the kind line above it, and an Event number (#2) has the word Event
//                  beside it. A table cell counts as a title only where its table is stacked (its
//                  header clipped to 1px), because Cinder writes the title mark into every `fit`
//                  table and a wide table's header already names the kind; that a table that must
//                  stack does stack at 390 is held by `first-paint.spec.ts` (`table.stacked`).
//                  Measured at 390 and 1280.
//
//   R8 once:       a count or an identifier shown in the rail is not shown again in the trail above
//                  the page or in its prose, and a bare count in the rail is not the number of
//                  items the page lists beside it ("Runs 1" beside one run). Measured at 390 and
//                  1280.
//
//   R8 also holds an Event number to one place in the view: "Event #2" in a pending row and again
//                  in a list of cited events is the same fact twice, and a citation is not an
//                  exemption (the row that points at an event is the link, the list says its number).
//
//   R9 text edge:  a quiet (ghost) button or link that stands alone on its own row under a line of
//                  text starts its label where that line's text starts, within 1px, so a button
//                  with its own padding (Cinder's `flush` option removes it) fails. Measured at 390
//                  and 1280, in the rail and the Timeline as in the column.
//
// An exemption is named and dated in `exemptions` below, and carries its reason; one is recorded now (the row of
// Cinder's DateRangeField in the schedule backfill form, for R4), so every other rule measures every
// part of every route. R8 also reads
// as one fact a list's one item (the item of a list of one is the rail's value said twice, one of
// several is a pointer), leaves out a review drawer, and leaves out the server's own words (quoted
// or after an "error:" or "failed:" label). Those are its only exemptions, and the rail-pointer one
// applies to the rail's counts and identifiers only: an Event number has none. The overlap check is
// in `layout-assertions.ts`: every state is read at the top of the page in full and sets nothing
// aside; a page read at its end is also checked there for what a docked bar covers.
//
// The check reads layout, so it runs in light only: colour does not move anything.

import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from './animation.ts';
import { visit } from './navigation.ts';
import { statusTones } from '../../../../packages/components/src/lib/status-tone.ts';

export type RhythmRule =
  'R1' | 'R1b' | 'R1c' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6' | 'R7' | 'R8' | 'R9';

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
const dateRangeRowReason =
  "Cinder's DateRangeField lays its start field, its separator, its end field and its calendar button in one row it aligns on the bottom edge (`date-range-field.css`, `.cinder-date-range-field__inputs`), which keeps the inputs level when one carries an error line. The row is Cinder's own markup, the page cannot give it another alignment without a restyle that the override ceiling does not allow, and nothing else in the backfill form is exempt. Cinder gap: gap-date-range-row-alignment.";

/**
 * One is recorded: the row of Cinder's own DateRangeField in the schedule backfill form, for the one
 * rule (R4) its alignment breaks. Every other part of every route is measured by every rule.
 */
export const exemptions: readonly RhythmExemption[] = [
  {
    routeId: 'schedules backfill form',
    rules: ['R4'],
    selector: '.cinder-date-range-field__inputs',
    recorded: '2026-11-29',
    reason: dateRangeRowReason,
  },
  {
    routeId: 'schedules backfill review',
    rules: ['R4'],
    selector: '.cinder-date-range-field__inputs',
    recorded: '2026-11-29',
    reason: dateRangeRowReason,
  },
];

/**
 * What each status word of the status model (`statusTones`, the one map of every word a badge
 * renders) is paraphrased as. The stem of every word in the model is derived, so a status added to
 * the model is covered without a line here; the synonyms below add the other ways to say it.
 */
export const statusSynonyms: Readonly<Record<string, readonly string[]>> = {
  Running: ['open', 'in progress', 'active', 'ongoing', 'executing', 'live'],
  Started: ['begun', 'underway', 'under way'],
  Completed: ['finished', 'done', 'succeeded', 'closed successfully'],
  Failed: ['errored', 'did not succeed', 'unsuccessful'],
  'Failed twice': ['errored twice', 'two failures'],
  Terminated: ['stopped', 'ended', 'killed'],
  Canceled: ['cancelled', 'withdrawn'],
  'Timed out': ['expired', 'ran out of time'],
  Paused: ['on hold', 'suspended'],
  Healthy: ['ok', 'fine', 'working'],
  Approved: ['accepted', 'signed off'],
  Rejected: ['declined', 'refused'],
  Connected: ['online', 'reachable'],
  Disconnected: ['offline', 'cut off'],
  Unreachable: ['cannot be reached', "can't be reached"],
  Active: ['enabled', 'live'],
  Draining: ['winding down'],
  Deleting: ['being removed', 'being deleted'],
  'Continued as new': ['restarted as a new run', 'handed on'],
  'Heartbeat stopped': ['no heartbeat', 'stopped heartbeating'],
  Stuck: ['not progressing', 'making no progress'],
};

const escapeForPattern = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The pattern for a word and its other forms: a word that ends in an inflection (failed, running,
 * completed) is matched as its stem plus any inflection (fail, failed, fails, failing), so a
 * sentence that opens with "Run details" is not read as a paraphrase of Running, and a word with
 * none (healthy, unknown) is matched as written.
 */
const formsOf = (word: string) => {
  const lower = word.toLowerCase();
  const trimmed = lower.replace(/(ing|ed|es|s|d|e)$/, '');
  if (trimmed === lower || trimmed.length < 3) return escapeForPattern(lower);
  const doubled = /(.)\1$/.test(trimmed);
  const stem = doubled ? trimmed.slice(0, -1) : trimmed;
  const last = stem.slice(-1);
  return `${escapeForPattern(stem)}${doubled ? `${last}?` : ''}(?:e|es|ed|d|s|ing)`;
};

/**
 * One pattern source per status word, keyed by the lower-case word: a sentence that starts with
 * the word's own stem (the first word inflected, the rest as written) or any of its synonyms, with
 * the small words people put before it ("It is still ...").
 */
export function statusParagraphPatterns(): Record<string, string> {
  const lead =
    '^(?:(?:it|this|the run|the workflow|this run|this workflow)\\s+)?(?:(?:is|was|has|have|has been|are|now|still|currently|just)\\s+)*';
  const patterns: Record<string, string> = {};
  for (const status of Object.keys(statusTones)) {
    const [first = '', ...rest] = status.split(' ');
    const own = [
      formsOf(first),
      ...rest.map((word) => escapeForPattern(word.toLowerCase())),
    ].join('\\s+');
    // A synonym restates the status only when it ends the thought ("Still open", "open since
    // 6:52"), so a button's label that opens with the same word ("Open the run") is not one.
    const ends =
      '(?=\\s*(?:$|[.,;:]|since\\b|for\\b|now\\b|right\\b|at\\b|until\\b|and\\b))';
    const alternatives = [
      `(?:${own})`,
      ...(statusSynonyms[status] ?? []).map(
        (phrase) =>
          `(?:${escapeForPattern(phrase).replace(/\s+/g, '\\s+')})${ends}`,
      ),
    ];
    patterns[status.toLowerCase()] =
      `${lead}(?:${alternatives.join('|')})(?![\\w])`;
  }
  return patterns;
}

/** Runs in the page: every violation of the rules asked for, each with its numbers. */
function findViolations(input: {
  rules: RhythmRule[];
  exempt: Record<string, string[]>;
  paragraphPatterns: Record<string, string>;
}): string[] {
  const { rules, exempt, paragraphPatterns } = input;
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

  // R4: an action row holds only actions, and a row of mixed heights is never end-aligned.
  if (rules.includes('R4')) {
    const isAction = (element: Element) =>
      element.matches(
        'button, [role="button"], a.cinder-button, .cinder-button',
      ) ||
      element.querySelector(':scope > button, :scope > .cinder-button') !==
        null;
    const isBadge = (element: Element): boolean =>
      element.matches(
        '.cinder-badge, .cinder-status-badge, [data-status-badge]',
      ) ||
      (element.firstElementChild !== null &&
        element.children.length === 1 &&
        isBadge(element.firstElementChild));
    for (const row of main.querySelectorAll('*')) {
      const style = getComputedStyle(row);
      if (
        style.display !== 'flex' &&
        style.display !== 'inline-flex' &&
        style.display !== 'grid'
      )
        continue;
      if (!visible(row) || !inColumn(row, 'R4')) continue;
      if (row.closest('table, .cinder-table, .cinder-timeline') !== null)
        continue;
      const kids = stackedChildren(row);
      if (kids.length < 2) continue;
      const heights = new Set(
        kids.map((kid) => Math.round(kid.getBoundingClientRect().height)),
      );
      if (/\bend\b|flex-end/.test(style.alignItems) && heights.size > 1)
        fail(
          'R4',
          `${describe(row)} aligns children of different heights (${[...heights].join(', ')}px) with align-items: ${style.alignItems}; use baseline or centre`,
        );
      if (kids.some(isAction) && kids.some(isBadge))
        fail(
          'R4',
          `${describe(row)} mixes an action with a badge in one row; an action row holds only actions and the badge sits with the field it describes`,
        );
    }
  }

  // R6: one control per action, and an empty group of options says why in words.
  if (rules.includes('R6')) {
    const seen = new Map<string, Element>();
    for (const button of main.querySelectorAll('button, a.cinder-button')) {
      if (!visible(button) || !inColumn(button, 'R6')) continue;
      // A switch between two views of one thing (Fields and JSON on each payload) is not an action.
      if (
        button.closest(
          '.cinder-segmented-control-container, [role="tablist"], [role="radiogroup"]',
        ) !== null
      )
        continue;
      // A button repeated down a table, list or card carries its row's name; the same label
      // twice at the page's own level is two controls for one action.
      if (
        button.closest(
          'tr, li, [role="row"], .cinder-grouped-list-item, .cinder-card, .cinder-callout, [role="listitem"]',
        ) !== null
      )
        continue;
      const name = (
        button.getAttribute('aria-label') ??
        button.textContent ??
        ''
      )
        .trim()
        .replace(/\s+/g, ' ');
      if (name === '') continue;
      const first = seen.get(name);
      if (first !== undefined)
        fail(
          'R6',
          `two buttons are named "${name}" (${describe(first)} and ${describe(button)}); one control per action`,
        );
      else seen.set(name, button);
    }
    for (const group of main.querySelectorAll('fieldset')) {
      if (!visible(group) || !inColumn(group, 'R6')) continue;
      if (group.querySelector('input, select, textarea') !== null) continue;
      // The placeholder rows drawn while the options load are not an empty group.
      if (group.querySelector('.cinder-skeleton, [data-skeleton]') !== null)
        continue;
      const legend = (group.querySelector('legend')?.textContent ?? '').trim();
      const words = (group.textContent ?? '').trim().replace(/\s+/g, ' ');
      fail(
        'R6',
        words === legend || words === ''
          ? `the empty group ${describe(group)} has no options and says nothing about why`
          : `the empty group ${describe(group)} is drawn with no options; a group with nothing to pick is left out, and the section that offers it says why, once`,
      );
    }
  }

  // R6, one fact once: a status badge is not followed by a sentence that says the same thing.
  if (rules.includes('R6')) {
    const paraphrases: Record<string, RegExp> = Object.fromEntries(
      Object.entries(paragraphPatterns).map(([word, source]) => [
        word,
        new RegExp(source, 'i'),
      ]),
    );
    const normalize = (text: string | null) =>
      (text ?? '').trim().replace(/\s+/g, ' ');
    for (const badge of main.querySelectorAll('[data-status-badge]')) {
      if (!visible(badge) || !inColumn(badge, 'R6')) continue;
      const word = normalize(badge.textContent).toLowerCase();
      const following: string[] = [];
      for (const start of [badge, badge.parentElement]) {
        let next = start?.nextElementSibling ?? null;
        for (let count = 0; next !== null && count < 2; count += 1) {
          if (visible(next)) following.push(normalize(next.textContent));
          next = next.nextElementSibling;
        }
      }
      const paraphrase = paraphrases[word];
      const repeated = following.find(
        (text) =>
          text.toLowerCase() === word ||
          (paraphrase !== undefined && paraphrase.test(text)),
      );
      if (repeated !== undefined)
        fail(
          'R6',
          `the status badge "${normalize(badge.textContent)}" is followed by "${repeated.slice(0, 40)}", which says it again; a fact is said once`,
        );
    }
  }

  // R8, one fact once across the page's regions: what the rail says is not said again in the trail
  // above the page or in its prose, and a bare count in the rail is not the size of a list beside it.
  if (rules.includes('R8')) {
    const normalize = (text: string | null) =>
      (text ?? '').trim().replace(/\s+/g, ' ');
    const railSelector =
      'aside:not(.cinder-callout):not(.cinder-drawer), [data-run-details]';
    // The visible rails, and a closed "Run details" disclosure, whose rows are on the page once opened.
    const rails = [...main.querySelectorAll(railSelector)].filter(
      (rail) =>
        visible(rail) &&
        rail.parentElement?.closest(railSelector) === null &&
        rail.closest('dialog, [role="dialog"], [inert], [hidden]') === null,
    );
    if (rails.length > 0) {
      const body = main.cloneNode(true) as HTMLElement;
      for (const rail of body.querySelectorAll(railSelector)) rail.remove();
      for (const element of body.querySelectorAll(
        'dialog, [role="dialog"], aside.cinder-drawer, [inert], [hidden], script, style',
      ))
        element.remove();
      const elsewhere = normalize(body.textContent);
      const singular = (word: string) =>
        word.toLowerCase().replace(/ies$/, 'y').replace(/s$/, '');
      const reported = new Set<string>();
      const pattern = (token: string) =>
        new RegExp(
          `(?<![\\w-])${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`,
        );
      // Where the page says a token again, as a whole word ("orders" is not found inside
      // "reorders" or "orders-queue"). One of several listed items that the rail points at (the
      // rail's Current run among the runs of a chain) selects an item and does not restate it; the
      // one item of a list of one is the same fact said twice.
      const itemSelector =
        'li, [role="listitem"], [role="row"], tr, .cinder-timeline-item';
      const saidAgain = (token: string): string | undefined => {
        const wanted = pattern(token);
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = normalize(node.textContent);
          const at = wanted.exec(text)?.index;
          if (at === undefined) continue;
          // The server's own words, which a page marks (`data-server-text`), quotes or follows with
          // a label ("Last error:", "Attempt 2 failed:"), are not the page's prose: an endpoint named in a handler's
          // message is not the endpoint said again.
          const before = text.slice(0, at);
          const quoted = (before.match(/["“]/g)?.length ?? 0) % 2 === 1;
          const afterLabel =
            /\b(?:errors?|failed|failure|refused)\b[^.]*:\s/i.test(before);
          const verbatim =
            node.parentElement?.closest('[data-server-text]') != null;
          if (quoted || afterLabel || verbatim) continue;
          const item = node.parentElement?.closest(itemSelector) ?? null;
          const siblings = item?.parentElement?.children.length ?? 0;
          if (item !== null && siblings > 1) continue;
          return `${node.parentElement ? describe(node.parentElement) : ''}: …${text.slice(Math.max(0, at - 24), at + token.length + 24)}…`;
        }
        return undefined;
      };
      const say = (
        kind: string,
        rail: Element,
        token: string,
        context = '',
      ) => {
        const key = `${kind}|${token}`;
        if (reported.has(key)) return;
        reported.add(key);
        fail(
          'R8',
          `${kind} "${token}" is in the rail (${describe(rail)}) and again in the page's trail or prose${context === '' ? '' : ` (${context})`}; a fact is said once`,
        );
      };
      for (const rail of rails) {
        // Identifiers: a short id (…df64e9), an Event number (#2) and anything set in code.
        const identifiers = new Set<string>();
        for (const match of normalize(rail.textContent).matchAll(
          /…[0-9A-Za-z]{4,}|#\d+/g,
        ))
          identifiers.add(match[0]);
        for (const code of rail.querySelectorAll('code'))
          if (normalize(code.textContent).length >= 4)
            identifiers.add(normalize(code.textContent));
        for (const token of identifiers) {
          const context = saidAgain(token);
          if (context !== undefined)
            say('the identifier', rail, token, context);
        }
        // Counts: a row whose value is a bare number, against the same count said in words, and
        // against the number of items of that name listed beside the rail.
        for (const term of rail.querySelectorAll('dt')) {
          const value = normalize(term.nextElementSibling?.textContent ?? '');
          if (!/^\d+$/.test(value)) continue;
          const label = normalize(term.textContent);
          const noun = singular(label.split(' ').pop() ?? label);
          const said = new RegExp(`\\b${value}\\s+${noun}(?:s|es)?\\b`, 'i');
          if (said.test(elsewhere)) say('the count', rail, `${value} ${noun}`);
          const listed = body.querySelectorAll(`[data-${noun}-id]`).length;
          if (listed === Number(value))
            say(
              'the count',
              rail,
              `${label} ${value} (the page lists ${listed} ${noun}${listed === 1 ? '' : 's'})`,
            );
        }
      }
    }
  }

  // R8 (Event numbers): one Event number appears in one place in the view. A citation is not an
  // exemption: a pending row that names its start event and a list of cited events that holds the
  // same event say it twice.
  if (rules.includes('R8')) {
    const seen = new Map<string, Element>();
    for (const number of main.querySelectorAll('code, span, a')) {
      const text = (number.textContent ?? '').trim();
      if (
        number.children.length > 0 ||
        !/^#\d+$/.test(text) ||
        !visible(number) ||
        number.closest('dialog, [role="dialog"], [inert], [hidden]') !== null
      )
        continue;
      const first = seen.get(text);
      if (first === undefined) seen.set(text, number);
      else
        fail(
          'R8',
          `Event ${text} is said twice in the view (${describe(first.parentElement ?? first)} and ${describe(number.parentElement ?? number)}); a fact is said once, and a citation is not an exemption`,
        );
    }
  }

  // R7: a title that is an identifier says what kind of thing it names.
  if (rules.includes('R7')) {
    // A table cell is a title only where its table is stacked (its header is out of the layout,
    // clipped to 1px). Cinder writes `data-cinder-stack-title` into the server's HTML of every
    // `fit` table, wide or not, and a wide table's header names the kind of its row headers. A table
    // that wrongly fails to stack at 390 is caught by `table.stacked` in `first-paint.spec.ts`.
    const stackedTitle = (element: Element) => {
      const header = element.closest('table')?.querySelector(':scope > thead');
      return header !== null && header !== undefined
        ? header.getBoundingClientRect().width <= 1
        : false;
    };
    const titles = [
      ...main.querySelectorAll('h1, [data-cinder-stack-title]'),
    ].filter(
      (element) =>
        visible(element) &&
        inColumn(element, 'R7') &&
        (element.tagName === 'H1' || stackedTitle(element)),
    );
    for (const title of titles) {
      const words: { text: string; mono: boolean }[] = [];
      const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = (node.textContent ?? '').trim();
        const parent = node.parentElement;
        if (text === '' || parent === null) continue;
        // Text that is not drawn (a screen-reader label) is not a kind.
        if (!visible(parent)) continue;
        words.push({
          text,
          mono: /mono/i.test(getComputedStyle(parent).fontFamily),
        });
      }
      // A kind drawn as generated content above the title (a stacked card's column label) is words
      // too: it is in the accessibility tree and on the screen, though not in the text nodes.
      const generated = getComputedStyle(title, '::before');
      const generatedText = generated.content
        .replace(/^["']|["']$/g, '')
        .trim();
      if (
        generated.display !== 'none' &&
        generatedText !== '' &&
        !['none', 'normal'].includes(generated.content)
      )
        words.push({
          text: generatedText,
          mono: /mono/i.test(generated.fontFamily),
        });
      if (words.length > 0 && words.every((word) => word.mono))
        fail(
          'R7',
          `${describe(title)} is an identifier with no kind beside it; say what it names (Workflow, Namespace, Activity) in words outside the monospace`,
        );
    }
  }

  // R7, a status badge beside a title is level with the identifier, not the kind line above it.
  if (rules.includes('R7')) {
    for (const status of main.querySelectorAll(
      '[data-cinder-placement="inline"]',
    )) {
      const title = status
        .closest('.cinder-page-header__title-line')
        ?.querySelector('h1');
      if (!title || !visible(status) || !visible(title)) continue;
      const badge = status.getBoundingClientRect();
      const box = title.getBoundingClientRect();
      // On a phone the badge is drawn under the title, not beside it, and the title's own line is
      // above it, so only a badge that shares the title's rows is measured.
      if (badge.top >= box.bottom - 1) continue;
      const lines: DOMRect[] = [];
      const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement;
        if (
          parent === null ||
          !visible(parent) ||
          (node.textContent ?? '').trim() === '' ||
          !/mono/i.test(getComputedStyle(parent).fontFamily)
        )
          continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        lines.push(...range.getClientRects());
      }
      if (lines.length === 0) continue;
      // Level means the badge's centre is within a quarter of a line of the identifier's centre: the
      // edge of the line box is not enough, since the kind line above it ends there.
      const middle = badge.top + badge.height / 2;
      if (
        !lines.some(
          (line) =>
            Math.abs(middle - (line.top + line.height / 2)) <= line.height / 4,
        )
      )
        fail(
          'R7',
          `${describe(status)} sits at y=${round(middle)}, beside the kind line and not level with the identifier (${lines.map((line) => `${round(line.top)}-${round(line.bottom)}`).join(', ')}) it describes`,
        );
    }
    // An Event number is a bare identifier too: the word Event is beside it, in the same line or
    // stacked over it.
    for (const number of main.querySelectorAll('code, span, a')) {
      if (
        number.children.length > 0 ||
        !/^#\d+$/.test((number.textContent ?? '').trim()) ||
        !visible(number) ||
        !inColumn(number, 'R7')
      )
        continue;
      const holder = number.parentElement;
      const words = (holder?.textContent ?? '').replace(
        (number.textContent ?? '').trim(),
        '',
      );
      if (holder === null || !/\bevent\b/i.test(words))
        fail(
          'R7',
          `${describe(number)} is an Event number with no kind beside it; write Event #n`,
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
          const titleLeft = title === null ? undefined : textLeft(title);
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
        let above = description.previousElementSibling;
        // A live region drawn as a 1px box for assistive technology (a field's empty error, which a
        // number field draws between its control and its description) is not what is above it.
        while (
          above !== null &&
          above !== label &&
          (getComputedStyle(above).clip === 'rect(0px, 0px, 0px, 0px)' ||
            above.getBoundingClientRect().height <= 1)
        )
          above = above.previousElementSibling;
        const under =
          above !== null && above !== label && visible(above) ? above : label;
        control = own;
        gap =
          description.getBoundingClientRect().top -
          under.getBoundingClientRect().bottom;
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
      if (!visible(table) || !inColumn(table, 'R5')) continue;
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
    paragraphPatterns: statusParagraphPatterns(),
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
    rules: ['R1', 'R1b', 'R1c', 'R2', 'R3', 'R4', 'R6', 'R7', 'R8', 'R9'],
  },
  {
    width: 1280,
    height: 800,
    touch: false,
    rules: ['R1', 'R1b', 'R1c', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9'],
  },
  // At 1024 the layouts that stack a rail under the content (the workflow chain's) do so, so the
  // rail's step is measured here as well as at 390.
  { width: 1024, height: 800, touch: false, rules: ['R1b', 'R5'] },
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
        await assertPageRhythm(page, [...viewport.rules], routeId);
      });
    });
  }
}
