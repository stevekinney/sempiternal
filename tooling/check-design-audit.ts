// Every designed state of a route is a test. `applications/temporal-ui/tests/design-audit/<id>.json`
// maps each design row to a test title (which must appear verbatim in a spec file) or to an accepted
// departure. A milestone runs this for its own routes.
//
// Usage: node tooling/check-design-audit.ts --routes <ids|none> [--root <repository root>]

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  loadDepartureIds,
  loadManifest,
  rowIdsFor,
  selectedRoutes,
} from './ui-design-rows.ts';

export type AuditRow = { test: string } | { departure: string };

function specText(repositoryRoot: string): string {
  const base = join(repositoryRoot, 'applications/temporal-ui/tests');
  const parts: string[] = [];
  const visit = (directory: string) => {
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (
        /\.(spec|test)\.ts$/.test(entry.name) ||
        entry.name === 'define-visual-checks.ts'
      )
        parts.push(readFileSync(path, 'utf8'));
    }
  };
  visit(base);
  return parts.join('\n');
}

export function checkDesignAudit(
  repositoryRoot: string,
  routesArgument: string | undefined,
): string[] {
  const routes = loadManifest(repositoryRoot);
  const selected = selectedRoutes(routesArgument, routes);
  const departures = loadDepartureIds(repositoryRoot);
  const specs = specText(repositoryRoot);
  const problems: string[] = [];
  for (const route of selected) {
    const path = join(
      repositoryRoot,
      'applications/temporal-ui/tests/design-audit',
      `${route.id}.json`,
    );
    const mapped = existsSync(path)
      ? (
          JSON.parse(readFileSync(path, 'utf8')) as {
            rows: Record<string, AuditRow>;
          }
        ).rows
      : {};
    for (const row of rowIdsFor(route)) {
      const entry = mapped[row];
      if (entry === undefined) {
        problems.push(`${row} is not mapped to a test or a departure`);
      } else if ('test' in entry) {
        if (!specs.includes(entry.test))
          problems.push(
            `${row} maps to "${entry.test}", which appears in no spec file`,
          );
      } else if (!departures.has(entry.departure)) {
        problems.push(
          `${row} maps to departure ${entry.departure}, which is not in accepted-departures.json`,
        );
      }
    }
    for (const row of Object.keys(mapped)) {
      if (!rowIdsFor(route).includes(row))
        problems.push(
          `${row} is mapped but is not a design row of ${route.id}`,
        );
    }
  }
  return problems;
}

if (import.meta.main) {
  const flag = (name: string) => {
    const index = process.argv.indexOf(name);
    return index === -1 ? undefined : process.argv[index + 1];
  };
  const problems = checkDesignAudit(
    flag('--root') ?? join(import.meta.dirname, '..'),
    flag('--routes'),
  );
  for (const problem of problems) console.error(problem);
  if (problems.length === 0)
    console.log(
      'Every design row of the selected routes maps to an existing test or an accepted departure.',
    );
  process.exit(problems.length === 0 ? 0 : 1);
}
