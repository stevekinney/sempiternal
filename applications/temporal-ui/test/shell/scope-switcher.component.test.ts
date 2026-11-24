import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { OperationTransport } from 'temporal-web';
import ScopeSwitcherHost from './fixtures/scope-switcher-host.svelte';

const profiles = [
  {
    id: 'local',
    address: '127.0.0.1:7233',
    namespace: 'default',
    tls: false,
    cluster: false,
  },
  {
    id: 'staging',
    address: 'temporal.staging:7233',
    namespace: 'orders',
    tls: true,
    cluster: false,
  },
  {
    id: 'broken',
    address: '',
    namespace: 'default',
    tls: false,
    cluster: false,
    error: 'Unknown connection',
  },
];

const entry = (name: string, index: number) => ({
  namespaceInfo: {
    id: `id-${index}`,
    name,
    description: '',
    ownerEmail: '',
    state: 'registered',
    stateCode: 1,
  },
  isGlobal: false,
  historyArchival: { state: 'disabled', stateCode: 1 },
  visibilityArchival: { state: 'disabled', stateCode: 1 },
  observation: {},
});

// A stubbed `namespace.list`: the transport answers that one read and fails on anything else.
function stubbedTransport(names: string[]) {
  const reads: string[] = [];
  const transport = {
    context: { connectionId: 'local', authorizationKey: 'k' },
    async execute(operation: { descriptor: { id: string } }) {
      reads.push(operation.descriptor.id);
      if (operation.descriptor.id !== 'namespace.list')
        throw new Error(`unexpected ${operation.descriptor.id}`);
      return { entries: names.map(entry), observation: {} };
    },
  } as unknown as OperationTransport;
  return { reads, transport };
}

const noop = () => {};

// Opens one segment of the scope control and reads its menu rows.
async function openMenu(segment: 'Connection' | 'Namespace') {
  await page.getByRole('button', { name: new RegExp(`^${segment}:`) }).click();
  return page.getByRole('menuitemradio');
}
const rows = (menu: ReturnType<typeof page.getByRole>) =>
  menu.elements().map((element) => element.textContent?.trim() ?? '');

function render_(props: Record<string, unknown>) {
  const local = stubbedTransport(['default', 'orders']);
  return {
    local,
    mounted: render(ScopeSwitcherHost, {
      transports: { local: local.transport },
      profiles,
      connectionId: 'local',
      namespace: 'default',
      onChooseConnection: noop,
      onChooseNamespace: noop,
      ...props,
    }),
  };
}

test('the scope control shows the connection and namespace as breadcrumb segments with accessible names', async () => {
  await render_({}).mounted;
  await expect
    .element(page.getByRole('button', { name: 'Connection: local' }))
    .toHaveTextContent('local');
  await expect
    .element(page.getByRole('button', { name: 'Namespace: default' }))
    .toHaveTextContent('default');
  // The closed menus show no visible Connection or Namespace label.
  await expect
    .element(page.getByText('Connection', { exact: true }))
    .not.toBeVisible();
});

test('the connection menu lists the profiles, disables an unavailable one with its reason, and reports a choice', async () => {
  const chosen: string[] = [];
  await render_({ onChooseConnection: (id: string) => chosen.push(id) })
    .mounted;
  const menu = await openMenu('Connection');
  await expect
    .poll(() => rows(menu))
    .toEqual(['local', 'staging', 'broken Unknown connection']);
  const broken = page.getByRole('menuitemradio', { name: 'broken' });
  await expect.element(broken).toHaveAttribute('aria-disabled', 'true');
  await expect
    .element(broken)
    .toHaveAccessibleDescription('Unknown connection');
  await page.getByRole('menuitemradio', { name: 'staging' }).click();
  expect(chosen).toEqual(['staging']);
});

test('choosing the current connection reports nothing', async () => {
  const chosen: string[] = [];
  await render_({ onChooseConnection: (id: string) => chosen.push(id) })
    .mounted;
  await openMenu('Connection');
  await page.getByRole('menuitemradio', { name: 'local' }).click();
  expect(chosen).toEqual([]);
});

test('the namespace menu lists a stubbed namespace.list and reports a choice', async () => {
  const chosen: string[] = [];
  const { local, mounted } = render_({
    onChooseNamespace: (name: string) => chosen.push(name),
  });
  await mounted;
  const menu = await openMenu('Namespace');
  await expect.poll(() => rows(menu)).toEqual(['default', 'orders']);
  expect(local.reads).toContain('namespace.list');
  await page.getByRole('menuitemradio', { name: 'orders' }).click();
  expect(chosen).toEqual(['orders']);
});

test('the namespace menu keeps the current namespace choosable while the list loads', async () => {
  await render_({ namespace: 'elsewhere' }).mounted;
  const menu = await openMenu('Namespace');
  expect(rows(menu)).toContain('elsewhere');
  await expect
    .poll(() => rows(menu))
    .toEqual(['elsewhere', 'default', 'orders']);
});

test('the namespace segment is disabled until a connection is chosen', async () => {
  await render_({ connectionId: undefined, namespace: undefined }).mounted;
  await expect
    .element(page.getByRole('button', { name: 'Namespace: none chosen' }))
    .toBeDisabled();
});

test('the namespace menu lists the new connection after the connection changes', async () => {
  const first = stubbedTransport(['default', 'orders']);
  const second = stubbedTransport(['default', 'billing']);
  (second.transport.context as { connectionId: string }).connectionId =
    'second';
  await render(ScopeSwitcherHost, {
    transports: { local: first.transport, second: second.transport },
    profiles,
    connectionId: 'local',
    namespace: 'default',
    onChooseConnection: noop,
    onChooseNamespace: noop,
  });
  await page.getByRole('button', { name: 'Switch connection' }).click();
  const menu = await openMenu('Namespace');
  await expect.poll(() => rows(menu)).toEqual(['billing', 'default']);
  expect(second.reads).toContain('namespace.list');
});
