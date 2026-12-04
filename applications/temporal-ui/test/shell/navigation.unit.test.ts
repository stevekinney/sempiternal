import { expect, test } from 'vitest';
import { routeRegistry } from '../../src/lib/generated/routes.js';
import {
  buildNavigation,
  phoneNavigationLabel,
  type NavigationProfile,
} from '../../src/lib/shell/navigation-model.js';
import { scopeOf } from '../../src/lib/shell/scope.js';
import {
  connectionTarget,
  namespaceTarget,
} from '../../src/lib/shell/switching.js';

const local: NavigationProfile = { id: 'local' };
const labels = (path: string, profiles: NavigationProfile[] = [local]) =>
  buildNavigation(scopeOf(path), profiles).items.map((item) => item.label);

const connectionPages = [
  'Connections',
  'Namespaces',
  'Nexus endpoints',
  'Clusters',
  'Command journal',
];
const namespacePages = [
  'Attention',
  'Project status',
  'Executions',
  'Schedules',
  'Task queues',
  'Workers',
  'Deployments',
  'Batches',
  'Namespace settings',
];

test('the phone menu and drawer are named Pages', () => {
  expect(phoneNavigationLabel).toBe('Pages');
});

test('a connection page lists the connection pages and marks the current one', () => {
  const model = buildNavigation(scopeOf('/connections/local/clusters'), [
    local,
  ]);
  expect(model.heading).toBe('Connection');
  expect(model.up).toBeUndefined();
  expect(model.items.map((item) => item.label)).toEqual(connectionPages);
  expect(
    model.items.filter((item) => item.active).map((item) => item.id),
  ).toEqual(['clusters']);
  expect(model.items.find((item) => item.id === 'namespaces')?.href).toBe(
    '/connections/local/namespaces',
  );
  expect(model.items.find((item) => item.id === 'nexus-endpoints')?.href).toBe(
    '/connections/local/nexus-endpoints',
  );
});

test('a namespace lists its own pages with a way back up to its connection', () => {
  const model = buildNavigation(
    scopeOf('/connections/local/namespaces/default/executions'),
    [local],
  );
  expect(model.heading).toBe('Namespace');
  expect(model.up).toEqual({
    label: 'Namespaces in connection',
    identifier: 'local',
    href: '/connections/local/namespaces',
  });
  expect(model.items.map((item) => item.label)).toEqual(namespacePages);
  expect(
    model.items.filter((item) => item.active).map((item) => item.id),
  ).toEqual(['executions']);
  // The five required-parameter pages link to their list, and the attention page is the namespace.
  expect(model.items.map((item) => item.href)).toEqual([
    '/connections/local/namespaces/default',
    '/connections/local/namespaces/default/status',
    '/connections/local/namespaces/default/executions',
    '/connections/local/namespaces/default/schedules',
    '/connections/local/namespaces/default/task-queues',
    '/connections/local/namespaces/default/workers',
    '/connections/local/namespaces/default/deployments',
    '/connections/local/namespaces/default/batches',
    '/connections/local/namespaces/default/settings',
  ]);
});

test('no row is ever a disabled row: every item links', () => {
  for (const path of [
    '/connections',
    '/connections/local/namespaces',
    '/connections/local/namespaces/default',
    '/connections/local/namespaces/default/workflows/w/runs/r/history',
  ])
    for (const item of buildNavigation(scopeOf(path), [local]).items)
      expect(item.href.startsWith('/')).toBe(true);
});

test('a run page, a chain, and a detail page keep their list marked and are not rows', () => {
  const run =
    '/connections/local/namespaces/default/workflows/order-1/runs/run-1';
  const detailPages: [string, string][] = [
    [`${run}/history`, 'executions'],
    [`${run}/payloads`, 'executions'],
    ['/connections/local/namespaces/default/workflows/order-1', 'executions'],
    [
      '/connections/local/namespaces/default/activities/a-1/runs/r-1',
      'executions',
    ],
    [
      '/connections/local/namespaces/default/nexus-operations/o-1/runs/r-1',
      'executions',
    ],
    [
      '/connections/local/namespaces/default/task-queues/orders/workflow',
      'task-queues',
    ],
    [
      '/connections/local/namespaces/default/deployments/orders/versions/b1',
      'deployment-list',
    ],
    [
      '/connections/local/namespaces/default/workflow-types/Order',
      'executions',
    ],
  ];
  for (const [path, owner] of detailPages) {
    const model = buildNavigation(scopeOf(path), [local]);
    expect(model.items.map((item) => item.label)).toEqual(namespacePages);
    expect(
      model.items.filter((item) => item.active).map((item) => item.id),
      path,
    ).toEqual([owner]);
  }
  const menuIds = new Set(
    buildNavigation(scopeOf('/connections/local/namespaces/default'), [
      local,
    ]).items.map((item) => item.id),
  );
  for (const entry of routeRegistry.filter(
    (candidate) => candidate.parent !== undefined,
  ))
    expect(menuIds.has(entry.id), entry.id).toBe(false);
});

test('a list that holds required parameters is its own row, and its detail is not', () => {
  expect(
    routeRegistry.find((entry) => entry.id === 'deployment-list')?.menu,
  ).toBe(true);
  expect(routeRegistry.find((entry) => entry.id === 'deployments')?.menu).toBe(
    false,
  );
  expect(routeRegistry.find((entry) => entry.id === 'task-queues')?.menu).toBe(
    true,
  );
  expect(routeRegistry.find((entry) => entry.id === 'task-queue')?.menu).toBe(
    false,
  );
});

test('on the chooser the menu shows the first profile pages, the profile the page itself reads', () => {
  const model = buildNavigation(scopeOf('/connections'), [
    { id: 'staging' },
    local,
  ]);
  expect(model.heading).toBe('Pages for staging');
  expect(model.items.map((item) => item.label)).toEqual(connectionPages);
  expect(
    model.items.filter((item) => item.active).map((item) => item.id),
  ).toEqual(['connections']);
  expect(model.items.find((item) => item.id === 'namespaces')?.href).toBe(
    '/connections/staging/namespaces',
  );
});

test('with no profile, or a first profile that cannot be read, the only row is Connections', () => {
  expect(labels('/connections', [])).toEqual(['Connections']);
  expect(
    labels('/connections', [{ id: 'broken', error: 'Unreadable' }, local]),
  ).toEqual(['Connections']);
  expect(buildNavigation(scopeOf('/connections'), []).items[0]?.href).toBe(
    '/connections',
  );
  // A connection in the URL is chosen only when a profile names it.
  expect(labels('/connections/local/namespaces', [])).toEqual(['Connections']);
});

test('under a connection no profile names, the only row is Connections', () => {
  for (const path of [
    '/connections/nope/namespaces',
    '/connections/nope/namespaces/default/executions',
  ]) {
    const model = buildNavigation(scopeOf(path), [local]);
    expect(model.heading, path).toBe('Connections');
    expect(model.up, path).toBeUndefined();
    expect(
      model.items.map((item) => item.href),
      path,
    ).toEqual(['/connections']);
  }
});

test('a path the registry does not know falls back to the connection pages', () => {
  expect(labels('/nowhere')).toEqual(connectionPages);
});

test('the design page is not shipped and the registry holds 27 patterns', () => {
  expect(routeRegistry.some((entry) => entry.id === 'design')).toBe(false);
  expect(routeRegistry).toHaveLength(27);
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
  expect(
    namespaceTarget(
      '/connections/local/namespaces/default/task-queues',
      'local',
      'orders',
    ),
  ).toBe('/connections/local/namespaces/orders/task-queues');
  expect(
    namespaceTarget(
      '/connections/local/namespaces/default/deployments',
      'local',
      'orders',
    ),
  ).toBe('/connections/local/namespaces/orders/deployments');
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
  expect(
    namespaceTarget(
      '/connections/local/namespaces/default/deployments/orders/versions/b1',
      'local',
      'orders',
    ),
  ).toBe(attention);
});
