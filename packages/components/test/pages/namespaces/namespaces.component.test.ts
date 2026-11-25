import { describe, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import {
  TemporalOperationError,
  type OperationError,
  type OperationTransport,
} from 'temporal-web';
import NamespacesHost from './fixtures/namespaces-host.svelte';

const bodyText = () => (document.body.textContent ?? '').replace(/\s+/g, ' ');
const digest = 'c'.repeat(64);

const description = (name: string, state: string, stateCode: number) => ({
  namespaceInfo: {
    id: `id-${name}`,
    name,
    description: `The ${name} namespace`,
    ownerEmail: '',
    state,
    stateCode,
  },
  isGlobal: false,
  historyArchival:
    name === 'orders'
      ? { state: 'enabled', stateCode: 1, uri: 'file://archive/orders' }
      : { state: 'disabled', stateCode: 2 },
  visibilityArchival: { state: 'disabled', stateCode: 2 },
  retention: {
    seconds: String(86_400 * (name === 'orders' ? 30 : 3)),
    nanos: 0,
  },
  observation: {},
});

const error = (
  code: OperationError['code'],
  operationId: string,
  message: string,
  outcome: OperationError['outcome'] = 'not-dispatched',
) =>
  new TemporalOperationError({
    code,
    operationId,
    message,
    retry: 'do-not-retry',
    outcome,
  });

type Script = {
  list?: () => unknown;
  capability?: (namespace: string) => Record<string, unknown>;
  apply?: () => unknown;
};
function scriptedTransport(script: Script = {}) {
  const calls: { id: string; input: any }[] = [];
  let deleted = false;
  const transport = {
    context: { connectionId: 'local', authorizationKey: 'k' },
    async execute(operation: { descriptor: { id: string } }, input: any) {
      const id = operation.descriptor.id;
      calls.push({ id, input });
      if (id === 'namespace.list') {
        const outcome = script.list?.();
        if (outcome instanceof Error) throw outcome;
        return (
          outcome ?? {
            entries: [
              description('orders', 'registered', 1),
              description('default', 'registered', 1),
              description('legacy-billing', 'deleted', 3),
              ...(deleted ? [] : [description('lab', 'registered', 1)]),
            ],
            observation: {},
          }
        );
      }
      if (id === 'connection.capabilities') {
        return {
          observedAt: Date.now(),
          checks: [
            {
              operation: 'namespace.delete',
              installation: 'installed',
              authorization: 'allowed',
              capability: { state: 'supported', maturity: 'stable' },
              dispatch: 'direct',
              ...script.capability?.(input.namespace),
            },
          ],
        };
      }
      const plan = {
        version: 1,
        connectionId: 'local',
        request: {
          operation: 'namespace.delete',
          input: { namespace: 'lab' },
        },
        selection: { type: 'exact', count: 1 },
        preconditions: [],
        preparedAt: Date.now(),
        expiresAt: Date.now() + 5 * 60_000,
        limitations: [],
        digest,
      };
      if (id === 'plan.prepare') return plan;
      if (id === 'plan.show') return input.plan;
      if (id === 'plan.apply') {
        const outcome = script.apply?.();
        if (outcome instanceof Error) throw outcome;
        deleted = true;
        return { outcome: 'accepted', observation: {} };
      }
      throw new Error(`unexpected ${id}`);
    },
  };
  return { calls, transport: transport as unknown as OperationTransport };
}

describe('namespaces page', () => {
  test('lists namespaces with state, retention and archival, and links only Registered rows', async () => {
    const { transport } = scriptedTransport();
    const screen = await render(NamespacesHost, { transport });
    await expect
      .element(screen.getByRole('link', { name: 'orders' }))
      .toHaveAttribute('href', '/connections/local/namespaces/orders');
    expect(bodyText()).toContain('30 days');
    expect(bodyText()).toContain('file://archive/orders');
    expect(
      screen.getByRole('link', { name: 'legacy-billing' }).elements(),
    ).toHaveLength(0);
    expect(bodyText()).toContain('Already deleting');
    expect(
      screen
        .getByRole('button', { name: /Review delete of legacy-billing/ })
        .elements(),
    ).toHaveLength(0);
  });

  test('a host with no link builder renders the name as text', async () => {
    const { transport } = scriptedTransport();
    const screen = await render(NamespacesHost, {
      transport,
      withLinks: false,
    });
    await expect.poll(() => bodyText()).toContain('orders');
    expect(
      screen.getByRole('link', { name: 'orders' }).elements(),
    ).toHaveLength(0);
  });

  test('a listing refused as FORBIDDEN names the connection-level grant', async () => {
    const { transport } = scriptedTransport({
      list: () => error('FORBIDDEN', 'namespace.list', 'Not allowed.'),
    });
    await render(NamespacesHost, { transport });
    await expect
      .poll(() => bodyText())
      .toContain('Listing needs a connection-level grant you do not have');
  });

  test('a failed listing says what could not be done and keeps the server message in the body', async () => {
    const { transport } = scriptedTransport({
      list: () => error('UNAVAILABLE', 'namespace.list', 'Temporal is down.'),
    });
    const screen = await render(NamespacesHost, { transport });
    await expect
      .poll(() => bodyText())
      .toContain('Namespaces could not be read');
    expect(bodyText()).toContain('Temporal is down.');
    expect(bodyText()).not.toContain('UNAVAILABLE. ');
    expect(
      document.querySelector('[data-error-code="UNAVAILABLE"]')?.textContent,
    ).toBe('UNAVAILABLE');
    await expect
      .element(screen.getByRole('button', { name: 'Read again' }))
      .toBeVisible();
  });

  test('a refused listing does not print the raw error code in its sentence', async () => {
    const { transport } = scriptedTransport({
      list: () => error('FORBIDDEN', 'namespace.list', 'Not allowed.'),
    });
    await render(NamespacesHost, { transport });
    await expect
      .poll(() => bodyText())
      .toContain('The host refused to list them.');
    expect(bodyText()).not.toContain('(FORBIDDEN)');
  });

  test('a delete is reviewed, applied with the digest, and the list is read again', async () => {
    const { calls, transport } = scriptedTransport();
    const screen = await render(NamespacesHost, { transport });
    await screen.getByRole('button', { name: 'Review delete of lab' }).click();
    await screen
      .getByRole('button', { name: 'Apply plan: Delete namespace' })
      .click();
    await screen.getByRole('button', { name: /press again/i }).click();
    await expect
      .poll(() => calls.map((call) => call.id))
      .toContain('plan.apply');
    expect(calls.find((call) => call.id === 'plan.apply')?.input).toMatchObject(
      {
        confirm: digest,
      },
    );
    await expect
      .poll(() => calls.filter((call) => call.id === 'namespace.list').length)
      .toBeGreaterThan(1);
  });

  test('an action held back by a capability result is disabled with its reason', async () => {
    const { transport } = scriptedTransport({
      capability: (namespace) =>
        namespace === 'orders'
          ? {
              authorization: 'forbidden',
              capability: undefined,
              dispatch: undefined,
            }
          : {},
    });
    const screen = await render(NamespacesHost, { transport });
    await expect
      .poll(() => bodyText())
      .toContain('You are not allowed to do this here');
    const held = screen
      .getByRole('button', { name: 'Review delete of orders' })
      .element() as HTMLButtonElement;
    expect(held.disabled).toBe(true);
    const open = screen
      .getByRole('button', { name: 'Review delete of default' })
      .element() as HTMLButtonElement;
    expect(open.disabled).toBe(false);
  });

  test('a plan-only host leaves the review open and says so', async () => {
    const { transport } = scriptedTransport({
      capability: () => ({ dispatch: 'review-plan-required' }),
    });
    const screen = await render(NamespacesHost, { transport });
    await expect
      .poll(() => bodyText())
      .toContain('This host sends it only from a reviewed plan');
    expect(bodyText()).not.toContain('Nothing here is held back');
    const button = screen
      .getByRole('button', { name: 'Review delete of default' })
      .element() as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });

  test('no control for registering a namespace exists and namespace.register is never sent', async () => {
    const { calls, transport } = scriptedTransport();
    const screen = await render(NamespacesHost, { transport });
    await expect.poll(() => bodyText()).toContain('orders');
    expect(
      screen.getByRole('button', { name: /Register namespace/i }).elements(),
    ).toHaveLength(0);
    expect(calls.map((call) => call.id)).not.toContain('namespace.register');
  });
});
