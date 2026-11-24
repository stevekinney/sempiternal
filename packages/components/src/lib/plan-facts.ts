import type { OperationPlan } from 'temporal-web';
import { localTime } from './time.js';

export type FactItem = {
  term: string;
  definition: string | { type: 'code'; value: string };
};

/** What a review shows about a plan, independent of which kind of plan it is. */
export type PlanFacts = {
  items: FactItem[];
  limitations?: string[];
  /** A live query names no runs, which the review says out loud. */
  liveQuery?: boolean;
  /** For resets: what the plan checked, and what it cannot know. */
  guaranteed?: string[];
  unknown?: string[];
};

/** The facts of a `plan.prepare` plan: its selection, its preconditions, its lifetime and digest. */
export function describeOperationPlan(plan: OperationPlan): PlanFacts {
  const { selection } = plan;
  const selectionItems: FactItem[] =
    selection.type === 'exact'
      ? [
          {
            term: 'Acts on',
            definition:
              selection.count === 1
                ? 'One exact target'
                : `${selection.count} exact targets`,
          },
        ]
      : selection.type === 'frozen-query'
        ? [
            {
              term: 'Acts on',
              definition: `${selection.count.toLocaleString('en-US')} runs, frozen when you prepared this plan`,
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
                'Whatever the query matches while Temporal processes the batch. No count is known now.',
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
        definition: `${localTime(plan.preparedAt)}, expires ${localTime(plan.expiresAt)}: plans last five minutes`,
      },
      { term: 'Digest', definition: { type: 'code', value: plan.digest } },
    ],
    limitations: plan.limitations,
    liveQuery: selection.type === 'live-query',
  };
}
