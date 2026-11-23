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

test('workflow run entries appear only once a run is in scope', () => {
  const without = buildNavigation(
    scopeOf('/connections/local/namespaces/default'),
  );
  expect(without.find((group) => group.name === 'Workflow run')).toMatchObject({
    items: [],
    disabled: true,
  });
  const run =
    '/connections/local/namespaces/default/workflows/order-1/runs/run-1/history';
  const group = buildNavigation(scopeOf(run)).find(
    (candidate) => candidate.name === 'Workflow run',
  );
  expect(group?.disabled).toBe(false);
  expect(group?.items.map((item) => item.id)).toEqual([
    'run-now',
    'run-history',
    'run-failure',
    'run-messages',
    'run-payloads',
    'run-actions',
  ]);
  expect(group?.items.find((item) => item.active)?.id).toBe('run-history');
});

test('required-parameter pages link to their list route', () => {
  const platform = buildNavigation(
    scopeOf('/connections/local/namespaces/default'),
  ).find((group) => group.name === 'Platform');
  expect(platform?.items.map((item) => item.href)).toEqual([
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
