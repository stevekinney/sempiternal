import { describe, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { PageLinks } from '../../../src/generated/links.js';
import PageHost from './fixtures/page-host.svelte';
import {
  bodyText,
  failure,
  ofOperation,
  scriptedTransport,
  type Handlers,
} from './support.js';

const runId = '7d2f1a90-3c54-4b8e-a1f6-92e0c5d4b318';
const json = (value: unknown) => ({
  metadata: { encoding: btoa('json/plain') },
  data: btoa(JSON.stringify(value)),
});

const described = (
  status: 'running' | 'completed',
  callbacks: Record<string, unknown>[] = [],
) => ({
  runId,
  info: {
    status,
    statusCode: status === 'running' ? 1 : 2,
    state: 'started',
    stateCode: 3,
    links: [],
    observation: {
      endpoint: 'payments',
      service: 'payments',
      operation: 'charge',
    },
  },
  input: json({ orderId: 'ord-7781' }),
  completionCallbacks: callbacks,
});

const capabilities = ((input: { checks: { operation: string }[] }) => ({
  observedAt: Date.now(),
  checks: input.checks.map(({ operation }) => ({
    operation,
    installation: 'installed',
    authorization: 'allowed',
    capability: { state: 'supported', maturity: 'stable' },
    dispatch: 'direct',
  })),
})) as Handlers[string];

const links: PageLinks = {
  attention: ({ connectionId, namespace }) =>
    `/connections/${connectionId}/namespaces/${namespace}`,
  'nexus-endpoints': ({ connectionId }) =>
    `/connections/${connectionId}/nexus-endpoints`,
};

function mount(
  handlers: Handlers,
  props: { operationId?: string; links?: PageLinks } = {},
) {
  const scripted = scriptedTransport({
    'connection.capabilities': capabilities,
    'standalone-nexus.describe': () => described('completed'),
    'standalone-nexus.result': () => ({
      state: 'completed',
      runId,
      waitStage: 2,
      outcome: { type: 'success', payloads: [json({ chargeId: 'ch_7781' })] },
    }),
    ...handlers,
  });
  return {
    ...scripted,
    screen: render(PageHost, {
      transport: scripted.transport,
      operationId: props.operationId ?? 'charge-7781',
      runId,
      ...(props.links === undefined ? {} : { links: props.links }),
    }),
  };
}

describe('[standalone-nexus] props', () => {
  test('reads the operation of the operationId and runId it was given, so two ids are two titles', async () => {
    const first = mount({}, { operationId: 'first-operation' });
    const view = await first.screen;
    await expect
      .element(
        view.getByRole('heading', {
          level: 1,
          name: 'Nexus operation first-operation',
        }),
      )
      .toBeVisible();
    expect(
      ofOperation(first.calls, 'standalone-nexus.describe')[0]?.input,
    ).toMatchObject({
      namespace: 'payments',
      operationId: 'first-operation',
      runId,
    });
    view.unmount();
    const second = mount({}, { operationId: 'second-operation' });
    const other = await second.screen;
    await expect
      .element(
        other.getByRole('heading', {
          level: 1,
          name: 'Nexus operation second-operation',
        }),
      )
      .toBeVisible();
    expect(bodyText()).not.toContain('first-operation');
  });
});

describe('[standalone-nexus] scope', () => {
  test('a page with no namespace from the host reads nothing and says so', async () => {
    const scripted = scriptedTransport({});
    const view = await render(PageHost, {
      transport: scripted.transport,
      operationId: 'charge-7781',
      runId,
      namespace: null,
    });
    await expect
      .element(view.getByRole('status'))
      .toHaveTextContent(
        'This page needs a namespace, and the host gave it none.',
      );
    expect(
      ofOperation(scripted.calls, 'standalone-nexus.describe'),
    ).toHaveLength(0);
  });
});

describe('[standalone-nexus] states', () => {
  test('a completed operation started directly says it has no callback', async () => {
    const { screen } = mount({});
    const view = await screen;
    await expect
      .element(view.getByText('None, started directly'))
      .toBeVisible();
    expect(bodyText()).toContain('payments.charge');
  });

  test('a completion callback is listed instead of the empty state', async () => {
    const { screen } = mount({
      'standalone-nexus.describe': () =>
        described('completed', [
          {
            callback: { nexus: { url: 'https://callbacks.internal/complete' } },
          },
        ]),
    });
    const view = await screen;
    await expect
      .element(view.getByText('https://callbacks.internal/complete'))
      .toBeVisible();
    expect(bodyText()).not.toContain('None, started directly');
  });

  test('cancel and terminate are disabled once it has completed and delete is the one action', async () => {
    const { screen } = mount({});
    const view = await screen;
    await expect
      .element(view.getByRole('button', { name: 'Review cancel' }))
      .toBeDisabled();
    await expect
      .element(view.getByRole('button', { name: 'Review terminate' }))
      .toBeDisabled();
    await expect
      .element(view.getByRole('button', { name: 'Review delete' }))
      .toBeEnabled();
  });

  test('the result placeholder holds until the result read resolves', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { screen } = mount({
      'standalone-nexus.describe': () => described('running'),
      'standalone-nexus.result': async () => {
        await gate;
        return {
          state: 'completed',
          runId,
          waitStage: 2,
          outcome: {
            type: 'success',
            payloads: [json({ chargeId: 'ch_7781' })],
          },
        };
      },
    });
    const view = await screen;
    await expect.element(view.getByText('Not yet')).toBeVisible();
    expect(bodyText()).not.toContain('ch_7781');
    release();
    await expect.element(view.getByText('ch_7781')).toBeVisible();
  });

  test('the endpoint and the namespace link where the host builds a link', async () => {
    const { screen } = mount({}, { links });
    const view = await screen;
    await expect
      .element(view.getByRole('link', { name: 'Endpoint' }))
      .toHaveAttribute('href', '/connections/local/nexus-endpoints');
    await expect
      .element(view.getByRole('link', { name: 'Namespace' }))
      .toHaveAttribute('href', '/connections/local/namespaces/payments');
  });
});

describe('[standalone-nexus] refusals', () => {
  test('its own gate shows its own words, apart from standalone activities', async () => {
    const { screen } = mount({
      'standalone-nexus.describe': () =>
        failure(
          'DISABLED',
          'standalone-nexus.describe',
          'Standalone Nexus is disabled.',
          'rejected',
        ),
    });
    const view = await screen;
    await expect
      .element(
        view.getByText(
          'A standalone Nexus operation, started without a workflow.',
        ),
      )
      .toBeVisible();
    expect(bodyText()).not.toContain('separately enabled server feature');
    expect(
      document.querySelector('[data-capability-kind="disabled"]'),
    ).not.toBeNull();
    expect(bodyText()).not.toContain('Standalone activities');
  });
});
