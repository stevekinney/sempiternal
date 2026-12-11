import type { OperationPlan } from 'sempiternal-web';
import { localTime } from './time.js';

export type FactItem = {
  term: string;
  /** A plain value, or a value set in monospace because it is an identifier. */
  definition: string | { type: 'code'; value: string };
};

/** What a review shows about a plan, independent of which kind of plan it is. */
export type PlanFacts = {
  /** One line each: a term and its value. A fact the title already says is not repeated here. */
  items: FactItem[];
  /** The plan's digest, shown as its own block with a copy control. */
  digest?: string;
  limitations?: string[];
  /** A live query names no runs, which the review says out loud. */
  liveQuery?: boolean;
  /** For resets: what the plan checked, and what it cannot know. */
  guaranteed?: string[];
  unknown?: string[];
};

/**
 * Adds facts a page knows about its target, such as its state, ahead of the plan's lifetime so the
 * lines read target first and times last.
 */
export function withTargetFacts(
  facts: PlanFacts,
  extra: FactItem[],
): PlanFacts {
  const prepared = facts.items.findIndex((item) => item.term === 'Prepared');
  const at = prepared < 0 ? facts.items.length : prepared;
  return {
    ...facts,
    items: [...facts.items.slice(0, at), ...extra, ...facts.items.slice(at)],
  };
}

/**
 * The facts of a `plan.prepare` plan: what it acts on when that is not one exact target (the title
 * already names a single target), the query, and the plan's lifetime. The digest is returned apart
 * from the lines so the review can set it in its own block.
 */
export function describeOperationPlan(plan: OperationPlan): PlanFacts {
  const { selection } = plan;
  const selectionItems: FactItem[] =
    selection.type === 'exact'
      ? selection.count === 1
        ? []
        : [{ term: 'Acts on', definition: `${selection.count} exact targets` }]
      : selection.type === 'frozen-query'
        ? [
            {
              term: 'Acts on',
              definition: `${selection.count.toLocaleString('en-US')} runs, frozen at prepare`,
            },
            {
              term: 'Query',
              definition: { type: 'code', value: selection.query },
            },
          ]
        : [
            {
              term: 'Acts on',
              definition:
                'Whatever the query matches while the batch runs. No count is known now.',
            },
            {
              term: 'Query',
              definition: { type: 'code', value: selection.query },
            },
          ];
  return {
    items: [
      ...selectionItems,
      {
        term: 'Prepared',
        definition: `${localTime(plan.preparedAt)}, expires ${localTime(plan.expiresAt)}`,
      },
    ],
    digest: plan.digest,
    limitations: plan.limitations,
    liveQuery: selection.type === 'live-query',
  };
}
