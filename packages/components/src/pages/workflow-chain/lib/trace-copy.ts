// The words the trace callout uses, computed from what `workflow.trace` returned.
import type { TraceFacts } from './chain-model.js';

const plural = (count: number, one: string, many: string) =>
  count === 1 ? one : many;

/** The sentence that says how far the trace read and why it stopped. */
export function traceStoppedCopy(
  facts: TraceFacts,
  /** Runs with no History that the page already names in its own callout, so this one does not. */
  namedElsewhere = 0,
): string {
  const parts: string[] = [
    `It inspected ${facts.inspected} of ${facts.total} runs${
      facts.notReached > 0 ? `, because maxRuns is ${facts.limits.maxRuns}` : ''
    }.`,
  ];
  if (facts.notReached > 0)
    parts.push(
      `${
        facts.notReached === 1
          ? 'The oldest run is'
          : `${facts.notReached} older runs are`
      } not inspected.`,
    );
  if (facts.cutOff > 0)
    parts.push(
      `${facts.cutOff} ${plural(facts.cutOff, 'run was', 'runs were')} cut off at ${facts.limits.maxEventsPerRun} events.`,
    );
  const unreadable = Math.max(0, facts.unreadable - namedElsewhere);
  if (unreadable > 0)
    parts.push(
      `${unreadable} ${plural(unreadable, 'run has', 'runs have')} no readable History.`,
    );
  return parts.join(' ');
}

export const traceStoppedAdvice =
  'A partial trace shows the relations it found; it does not say there are no others.';

/** Raising a limit reads further only when the trace stopped at one; a run with no History stays unread. */
export const limitsCanReadFurther = (facts: TraceFacts) =>
  facts.notReached > 0 || facts.cutOff > 0;
