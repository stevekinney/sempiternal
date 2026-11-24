import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { OperationTransport } from 'temporal-web';
import ConnectionSwitcher from '../../src/lib/shell/connection-switcher.svelte';
import NamespaceSwitcherHost from './fixtures/namespace-switcher-host.svelte';
import SwitchingConnectionHost from './fixtures/switching-connection-host.svelte';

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

const optionsOf = (id: string) =>
  [
    ...(page.getByRole('combobox', { name: id }).element() as HTMLSelectElement)
      .options,
  ].map((option) => option.value);

test('the connection switcher lists the profiles it was given and reports a choice', async () => {
  const chosen: string[] = [];
  await render(ConnectionSwitcher, {
    profiles,
    connectionId: 'local',
    onChoose: (id: string) => chosen.push(id),
  });
  expect(optionsOf('Connection')).toEqual(
    expect.arrayContaining(['local', 'staging', 'broken']),
  );
  const select = page.getByRole('combobox', { name: 'Connection' });
  await select.selectOptions('staging');
  expect(chosen).toEqual(['staging']);
  // A profile that cannot be resolved is listed but cannot be chosen.
  expect(
    (select.element() as HTMLSelectElement)
      .querySelector('option[value="broken"]')
      ?.hasAttribute('disabled'),
  ).toBe(true);
});

test('the namespace switcher lists a stubbed namespace.list and reports a choice', async () => {
  const chosen: string[] = [];
  const { reads, transport } = stubbedTransport(['default', 'orders']);
  await render(NamespaceSwitcherHost, {
    transport,
    namespace: 'default',
    onChoose: (name: string) => chosen.push(name),
  });
  await expect
    .poll(() => optionsOf('Namespace'))
    .toEqual(['default', 'orders']);
  expect(reads).toContain('namespace.list');
  await page
    .getByRole('combobox', { name: 'Namespace' })
    .selectOptions('orders');
  expect(chosen).toEqual(['orders']);
});

test('the namespace switcher keeps the current namespace selectable while the list loads', async () => {
  const { transport } = stubbedTransport(['default']);
  await render(NamespaceSwitcherHost, {
    transport,
    namespace: 'elsewhere',
    onChoose: () => {},
  });
  expect(optionsOf('Namespace')).toContain('elsewhere');
  await expect
    .poll(() => optionsOf('Namespace'))
    .toEqual(['elsewhere', 'default']);
});

test('the namespace switcher lists the new connection after the connection changes', async () => {
  const first = stubbedTransport(['default', 'orders']);
  const second = stubbedTransport(['default', 'billing']);
  (first.transport.context as { connectionId: string }).connectionId = 'local';
  (second.transport.context as { connectionId: string }).connectionId =
    'second';
  await render(SwitchingConnectionHost, {
    transports: { local: first.transport, second: second.transport },
  });
  await expect
    .poll(() => optionsOf('Namespace'))
    .toEqual(['default', 'orders']);
  await page.getByRole('button', { name: 'Switch connection' }).click();
  await expect
    .poll(() => optionsOf('Namespace'))
    .toEqual(['billing', 'default']);
  expect(second.reads).toContain('namespace.list');
});

const shownText = (id: string) => {
  const select = page
    .getByRole('combobox', { name: id })
    .element() as HTMLSelectElement;
  return select.selectedOptions[0]?.textContent?.trim();
};

test('with no connection in scope the connection switcher says to choose one instead of reading blank', async () => {
  await render(ConnectionSwitcher, {
    profiles,
    connectionId: undefined,
    onChoose: () => {},
  });
  expect(shownText('Connection')).toBe('Choose a connection');
  expect(
    (
      page
        .getByRole('combobox', { name: 'Connection' })
        .element() as HTMLSelectElement
    )
      .querySelector('option[value=""]')
      ?.hasAttribute('disabled'),
  ).toBe(true);
});

test('with a connection but no namespace in scope the namespace switcher says to choose one', async () => {
  const { transport } = stubbedTransport(['default']);
  await render(NamespaceSwitcherHost, { transport, onChoose: () => {} });
  await expect.poll(() => shownText('Namespace')).toBe('Choose a namespace');
});
