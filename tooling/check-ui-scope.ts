// The scope rule for commands: a command is built when a labelled control for it appears in the
// prototype page code and every input the operation needs is drawn or comes from the page's own
// context (an identity, never a typed value). Whether the prototype wired a handler to the button
// does not matter, because the kit supplies the operation and the shared outcome states.
//
// This fails when a `drawn` value disagrees with the rule, when a manifest command is unclassified,
// when the `drawn: false` set differs from `excluded-commands.json`, and when the built set differs
// from the "Commands built" column of the plan's data access table.
//
// Usage: node tooling/check-ui-scope.ts [--root <repository root>]

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type DrawnCommand = {
  id: string;
  routes: string[];
  control: string | null;
  inputs: 'none-required' | 'drawn' | 'missing';
  drawn: boolean;
};

/** The standalone rows of the plan's table name their commands in words, not identifiers. */
const tableExpansions: Record<string, string[]> = {
  'standalone-activity, standalone-nexus': [
    'standalone-activity.cancel',
    'standalone-activity.terminate',
    'standalone-activity.delete',
    'standalone-activity.reset',
    'standalone-nexus.cancel',
    'standalone-nexus.terminate',
    'standalone-nexus.delete',
  ],
};

/** Commands every plannable action shares; they are infrastructure, not a column entry of the table. */
const planInfrastructure = new Set(['plan.prepare', 'plan.show', 'plan.apply']);

export function ruleSays(
  command: Pick<DrawnCommand, 'control' | 'inputs'>,
): boolean {
  return command.control !== null && command.inputs !== 'missing';
}

/** The command identifiers in the "Commands built" column of the plan's data access table. */
export function builtCommandsInPlan(plan: string): Set<string> {
  const built = new Set<string>();
  let inTable = false;
  for (const line of plan.split('\n')) {
    if (line.startsWith('| Route id |')) {
      inTable = true;
      continue;
    }
    if (!inTable) continue;
    if (!line.startsWith('|')) break;
    const cells = line.split('|').map((cell) => cell.trim());
    const route = cells[1] ?? '';
    const commands = cells[4] ?? '';
    for (const match of commands.matchAll(/`([a-z][a-z-]*\.[a-z.-]+)`/g))
      built.add(match[1] ?? '');
    for (const id of tableExpansions[route] ?? []) built.add(id);
  }
  return built;
}

export function checkScope(repositoryRoot: string): string[] {
  const kit = join(repositoryRoot, 'packages/components');
  const read = <T>(path: string) =>
    JSON.parse(readFileSync(join(kit, path), 'utf8')) as T;
  const manifest = read<{
    routes: { id: string; notes: { commands: string[] } }[];
  }>('route-manifest.json');
  const drawn = read<{ commands: DrawnCommand[] }>(
    'drawn-commands.json',
  ).commands;
  const excluded = read<{ commands: { id: string }[] }>(
    'excluded-commands.json',
  ).commands;
  const departures = read<{ departures: { id: string }[] }>(
    'accepted-departures.json',
  ).departures;
  const plan = readFileSync(
    join(repositoryRoot, 'documentation/temporal-ui/plan.md'),
    'utf8',
  );
  const problems: string[] = [];

  for (const command of drawn) {
    if (command.drawn !== ruleSays(command)) {
      problems.push(
        `${command.id}: drawn is ${command.drawn} but the rule says ${ruleSays(command)} (control ${JSON.stringify(command.control)}, inputs ${command.inputs})`,
      );
    }
  }
  const classified = new Set(drawn.map((command) => command.id));
  const named = new Set(
    manifest.routes.flatMap((route) => route.notes.commands),
  );
  for (const id of named)
    if (!classified.has(id))
      problems.push(
        `${id} is named in the route notes but is not classified in drawn-commands.json`,
      );
  for (const id of classified)
    if (!named.has(id))
      problems.push(`${id} is classified but named by no route`);

  const notDrawn = drawn
    .filter((command) => !command.drawn)
    .map((command) => command.id)
    .sort();
  const listed = excluded.map((command) => command.id).sort();
  if (JSON.stringify(notDrawn) !== JSON.stringify(listed)) {
    problems.push(
      `the drawn:false set differs from excluded-commands.json: ${JSON.stringify({ notDrawn, listed })}`,
    );
  }

  // A departure that says a command is not built must name a command that is still excluded: a
  // command that moved into the build must not keep saying it is absent.
  const excludedIds = new Set(listed);
  for (const { id } of departures) {
    const command = id.startsWith('excluded-command:')
      ? id.slice('excluded-command:'.length)
      : undefined;
    if (command !== undefined && !excludedIds.has(command))
      problems.push(
        `accepted-departures.json has ${id}, but ${command} is not in excluded-commands.json`,
      );
  }

  const built = drawn
    .filter((command) => command.drawn && !planInfrastructure.has(command.id))
    .map((command) => command.id)
    .sort();
  const table = [...builtCommandsInPlan(plan)]
    .filter((id) => named.has(id) && !planInfrastructure.has(id))
    .sort();
  if (JSON.stringify(built) !== JSON.stringify(table)) {
    problems.push(
      `the built set differs from the plan table: only built ${JSON.stringify(built.filter((id) => !table.includes(id)))}, only in the table ${JSON.stringify(table.filter((id) => !built.includes(id)))}`,
    );
  }
  return problems;
}

if (import.meta.main) {
  const index = process.argv.indexOf('--root');
  const problems = checkScope(
    index === -1
      ? join(import.meta.dirname, '..')
      : (process.argv[index + 1] ?? ''),
  );
  for (const problem of problems) console.error(problem);
  if (problems.length === 0)
    console.log(
      'The command scope matches the rule, the exclusions and the plan table.',
    );
  process.exit(problems.length === 0 ? 0 : 1);
}
