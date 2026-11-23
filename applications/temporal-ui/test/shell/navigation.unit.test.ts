import { expect, test } from 'vitest';
import { routeRegistry } from '../../src/lib/generated/routes.js';
import {
  buildNavigation,
  collapsedNavigationLabel,
  navigationGroupNames,
} from '../../src/lib/shell/navigation-model.js';
import { scopeOf } from '../../src/lib/shell/scope.js';
import {
  connectionTarget,
  namespaceTarget,
} from '../../src/lib/shell/switching.js';

test('the navigation model has the six groups and the collapsed label', () => {
  expect(navigationGroupNames).toEqual([
    'Connection',
    'Namespace',
    'Executions',
    'Workflow run',
    'Platform',
    'Namespace administration',
  ]);
  expect(collapsedNavigationLabel).toBe('All pages');
  const groups = buildNavigation(
    scopeOf('/connections/local/namespaces/default'),
  );
  expect(groups.map((group) => group.name)).toEqual([...navigationGroupNames]);
});

test('every page is listed, and a page that cannot open yet says why', () => {
  const without = buildNavigation(
    scopeOf('/connections/local/namespaces/default'),
  );
  const runGroup = without.find((group) => group.name === 'Workflow run');
  expect(runGroup?.disabled).toBe(true);
  expect(runGroup?.items.map((item) => item.id)).toEqual([
    'run-now',
    'run-history',
    'run-failure',
    'run-messages',
    'run-payloads',
    'run-actions',
  ]);
  for (const item of runGroup?.items ?? []) {
    expect(item.href).toBeUndefined();
    expect(item.unavailableReason).toBe('Open a workflow first');
  }
  const unscoped = buildNavigation(scopeOf('/connections'));
  const listed = unscoped.flatMap((group) =>
    group.items.map((item) => item.id),
  );
  expect(listed).toHaveLength(
    routeRegistry.filter((entry) => entry.kitPage).length,
  );
  expect(
    unscoped
      .flatMap((group) => group.items)
      .find((item) => item.id === 'namespaces')?.unavailableReason,
  ).toBe('Choose a connection first');
  expect(
    without
      .flatMap((group) => group.items)
      .find((item) => item.id === 'task-queue')?.unavailableReason,
  ).toBe('Open a task queue first');
  for (const item of unscoped.flatMap((group) => group.items))
    expect(
      (item.href === undefined) === (item.unavailableReason !== undefined),
    ).toBe(true);
});

test('workflow run entries link once a run is in scope', () => {
  const run =
    '/connections/local/namespaces/default/workflows/order-1/runs/run-1/history';
  const group = buildNavigation(scopeOf(run)).find(
    (candidate) => candidate.name === 'Workflow run',
  );
  expect(group?.disabled).toBe(false);
  expect(group?.items.every((item) => item.href !== undefined)).toBe(true);
  expect(group?.items.find((item) => item.active)?.id).toBe('run-history');
});

test('required-parameter pages link to their list route', () => {
  const platform = buildNavigation(
    scopeOf('/connections/local/namespaces/default'),
  ).find((group) => group.name === 'Platform');
  expect(
    platform?.items
      .filter((item) => item.href !== undefined)
      .map((item) => item.href),
  ).toEqual([
    '/connections/local/namespaces/default/schedules',
    '/connections/local/namespaces/default/workers',
    '/connections/local/namespaces/default/deployments',
    '/connections/local/namespaces/default/batches',
  ]);
});

test('the design page is not shipped and the registry holds 25 patterns', () => {
  expect(routeRegistry.some((entry) => entry.id === 'design')).toBe(false);
  expect(routeRegistry).toHaveLength(25);
});

test('choosing a connection lands on its namespaces, encoding the identifier', () => {
  expect(connectionTarget('local')).toBe('/connections/local/namespaces');
  expect(connectionTarget('a/b c')).toBe('/connections/a%2Fb%20c/namespaces');
});

test('choosing a namespace keeps a route without namespace-specific parameters', () => {
  expect(
    namespaceTarget(
      '/connections/local/namespaces/default/executions',
      'local',
      'orders',
    ),
  ).toBe('/connections/local/namespaces/orders/executions');
  expect(
    namespaceTarget(
      '/connections/local/namespaces/default/schedules',
      'local',
      'orders',
    ),
  ).toBe('/connections/local/namespaces/orders/schedules');
  expect(
    namespaceTarget(
      '/connections/local/namespaces/default/settings',
      'local',
      'orders',
    ),
  ).toBe('/connections/local/namespaces/orders/settings');
});

test('choosing a namespace on a route with namespace-specific parameters lands on attention', () => {
  const attention = '/connections/local/namespaces/orders';
  expect(
    namespaceTarget(
      '/connections/local/namespaces/default/schedules/nightly',
      'local',
      'orders',
    ),
  ).toBe(attention);
  expect(
    namespaceTarget(
      '/connections/local/namespaces/default/workflows/w/runs/r/history',
      'local',
      'orders',
    ),
  ).toBe(attention);
  expect(
    namespaceTarget('/connections/local/namespaces', 'local', 'orders'),
  ).toBe(attention);
  expect(namespaceTarget('/nowhere', 'local', 'orders')).toBe(attention);
});
