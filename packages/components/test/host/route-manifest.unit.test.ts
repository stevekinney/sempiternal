import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

type Route = {
  id: string;
  level: 'design' | 'connection' | 'namespace';
  menu?: boolean;
  parent?: string;
  reachedFrom?: string;
  pattern: string;
  listPattern?: string;
  shipped: boolean;
  kitPage: boolean;
  notes: { commands: string[] };
  states: string[];
  codedStates: unknown[];
};
type DrawnCommand = {
  id: string;
  control: string | null;
  inputs: string;
  drawn: boolean;
};

const read = <T>(path: string): T =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as T;
const routes = read<{ routes: Route[] }>('../../route-manifest.json').routes;
const drawn = read<{ commands: DrawnCommand[] }>(
  '../../drawn-commands.json',
).commands;
const excluded = read<{ commands: { id: string }[] }>(
  '../../excluded-commands.json',
).commands;

test('holds the 28 prototype routes with the documented flags', () => {
  expect(routes).toHaveLength(28);
  expect(
    routes.filter((route) => !route.shipped).map((route) => route.id),
  ).toEqual(['design']);
  expect(
    routes
      .filter((route) => route.shipped && !route.kitPage)
      .map((route) => route.id),
  ).toEqual(['root']);
  expect(routes.some((route) => route.id === 'root-scenario')).toBe(false);
  expect(
    routes
      .filter((route) => route.listPattern !== undefined)
      .map((route) => route.id)
      .sort(),
  ).toEqual(['batches', 'nexus-endpoints', 'schedules', 'workers']);
  for (const route of routes) {
    expect(route.states).toBeDefined();
    expect(route.codedStates).toBeDefined();
  }
});

test('every page has the level its navigation shows, and a page outside the menu names its list', () => {
  const byId = new Map(routes.map((route) => [route.id, route]));
  for (const route of routes.filter((candidate) => candidate.kitPage)) {
    expect(['connection', 'namespace'], route.id).toContain(route.level);
    if (route.menu === true) {
      expect(route.parent, route.id).toBeUndefined();
    } else {
      // A detail is reached from its list, which is a row of the same level.
      const parent = byId.get(route.parent ?? '');
      expect(parent?.menu, route.id).toBe(true);
      expect(parent?.level, route.id).toBe(route.level);
      expect(route.reachedFrom, route.id).toBeTruthy();
    }
  }
  expect(
    routes
      .filter((route) => route.menu === true && route.level === 'connection')
      .map((route) => route.id),
  ).toEqual([
    'connections',
    'namespaces',
    'nexus-endpoints',
    'clusters',
    'command-journal',
  ]);
  expect(
    routes
      .filter((route) => route.menu === true && route.level === 'namespace')
      .map((route) => route.id),
  ).toEqual([
    'attention',
    'project-status',
    'executions',
    'schedules',
    'task-queues',
    'workers',
    'deployment-list',
    'batches',
    'namespace-settings',
  ]);
});

test('classifies every command in the route notes under the scope rule', () => {
  const named = new Set(routes.flatMap((route) => route.notes.commands));
  expect(new Set(drawn.map((command) => command.id))).toEqual(named);
  for (const command of drawn) {
    expect(command.drawn).toBe(
      command.control !== null && command.inputs !== 'missing',
    );
  }
  expect(
    drawn
      .filter((command) => !command.drawn)
      .map((command) => command.id)
      .sort(),
  ).toEqual(excluded.map((command) => command.id).sort());
});
