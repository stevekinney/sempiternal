// The recorded design review. At the end of each milestone the coordinator compares the visual
// screenshots with the published design and writes
// `documentation/temporal-ui/evidence/m<n>/design-review.md` with one line per design row:
//
//   <row id> | match | departure | not-applicable | <note>
//
// A `departure` verdict names its accepted departures in its note, comma-separated. The review itself is a judgment;
// this proves it was completed and recorded: no row is missing a verdict, no row id is unknown, and
// no departure is outside `packages/components/accepted-departures.json`.
//
// Usage: node tooling/check-design-review.ts --routes <ids|none> [--root <repository root>]

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  loadDepartureIds,
  loadManifest,
  rowIdsFor,
  selectedRoutes,
} from './ui-design-rows.ts';

const verdicts = new Set(['match', 'departure', 'not-applicable']);

export function readReviewLines(
  repositoryRoot: string,
): { row: string; verdict: string; note: string }[] {
  const evidence = join(repositoryRoot, 'documentation/temporal-ui/evidence');
  if (!existsSync(evidence)) return [];
  const lines: { row: string; verdict: string; note: string }[] = [];
  for (const entry of readdirSync(evidence, { withFileTypes: true })) {
    const path = join(evidence, entry.name, 'design-review.md');
    if (!entry.isDirectory() || !existsSync(path)) continue;
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const [row, verdict, ...note] = line
        .split('|')
        .map((part) => part.trim());
      if (row !== undefined && row.includes('#') && verdict !== undefined)
        lines.push({ row, verdict, note: note.join(' | ') });
    }
  }
  return lines;
}

export function checkDesignReview(
  repositoryRoot: string,
  routesArgument: string | undefined,
): string[] {
  const routes = loadManifest(repositoryRoot);
  const selected = selectedRoutes(routesArgument, routes);
  const departures = loadDepartureIds(repositoryRoot);
  const known = new Set(routes.flatMap((route) => rowIdsFor(route)));
  const lines = readReviewLines(repositoryRoot);
  const problems: string[] = [];
  for (const { row, verdict, note } of lines) {
    if (!known.has(row)) problems.push(`${row} is not a design row`);
    if (!verdicts.has(verdict))
      problems.push(`${row} has the unknown verdict "${verdict}"`);
    if (verdict === 'departure') {
      for (const id of note.split(',').map((part) => part.trim())) {
        if (!departures.has(id))
          problems.push(
            `${row} is a departure ("${id}") that is not in accepted-departures.json`,
          );
      }
    }
  }
  const recorded = new Set(lines.map((line) => line.row));
  for (const route of selected) {
    for (const row of rowIdsFor(route))
      if (!recorded.has(row))
        problems.push(`${row} has no verdict in the design review`);
  }
  return problems;
}

if (import.meta.main) {
  const flag = (name: string) => {
    const index = process.argv.indexOf(name);
    return index === -1 ? undefined : process.argv[index + 1];
  };
  const problems = checkDesignReview(
    flag('--root') ?? join(import.meta.dirname, '..'),
    flag('--routes'),
  );
  for (const problem of problems) console.error(problem);
  if (problems.length === 0)
    console.log(
      'The design review records a verdict for every row of the selected routes.',
    );
  process.exit(problems.length === 0 ? 0 : 1);
}
