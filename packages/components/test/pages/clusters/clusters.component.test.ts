import { describe, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import PageHost from './fixtures/page-host.svelte';
import {
  bodyText,
  failure,
  ofOperation,
  planFor,
  scriptedTransport,
  type Handlers,
} from './support.js';

const cluster = (
  name: string,
  id: string,
  connection: boolean,
  replication: boolean,
) => ({
  name,
  id,
  address: `${name}.internal:7233`,
  initialFailoverVersion: '1',
  historyShardCount: 4,
  connectionEnabled: connection,
  replicationEnabled: replication,
});
const home = cluster('active', 'id-active', true, true);
const west = cluster('standby-west', 'id-west', true, false);
const east = cluster('standby-east', 'id-east', true, true);
const listing = (entries: object[], cursor?: string) => ({
  entries,
  ...(cursor === undefined ? {} : { cursor }),
  observation: {},
});
const thisServer = (clusterId = 'id-active') => ({
  serverVersion: '1.30.0',
  clusterId,
  clusterName: 'active',
  historyShardCount: 4,
  persistenceStore: 'sqlite',
  visibilityStore: 'sqlite',
  initialFailoverVersion: '1',
  failoverVersionIncrement: '10',
  supportedClients: {},
  observation: {},
});

function mount(handlers: Handlers) {
  const scripted = scriptedTransport(handlers);
  return {
    ...scripted,
    screen: render(PageHost, { transport: scripted.transport }),
  };
}

describe('[clusters] list', () => {
  test('the row for this server has no actions and every peer has a removal review', async () => {
    const { screen } = mount({
      'cluster.list': () => listing([home, west, east]),
      'server.cluster-info': () => thisServer(),
    });
    const view = await screen;
    await expect
      .element(view.getByText('This server', { exact: true }))
      .toBeVisible();
    await expect
      .element(
        view.getByRole('button', { name: 'Review removal of standby-west' }),
      )
      .toBeVisible();
    await expect
      .element(
        view.getByRole('button', { name: 'Review removal of standby-east' }),
      )
      .toBeVisible();
    expect(
      view.getByRole('button', { name: /removing active/ }).elements(),
    ).toHaveLength(0);
    expect(bodyText()).toContain('This cluster');
  });

  test('a peer that is connected but not replicating shows the Not replicating warning', async () => {
    const { screen } = mount({
      'cluster.list': () => listing([home, west, east]),
      'server.cluster-info': () => thisServer(),
    });
    const view = await screen;
    const row = (name: string) =>
      view.getByRole('row').filter({ hasText: name });
    await expect
      .element(row('standby-west').getByText('Not replicating'))
      .toBeVisible();
    await expect
      .element(row('standby-west').getByText('Connected'))
      .toBeVisible();
    await expect
      .element(row('standby-east').getByText('Replicating', { exact: true }))
      .toBeVisible();
    await expect
      .element(row('active').getByText('Replicating', { exact: true }))
      .toBeVisible();
  });

  test('a repeating cursor keeps the first page, reports INVALID_RESPONSE and reads that cursor once', async () => {
    const { screen, calls } = mount({
      'cluster.list': (input: { cursor?: string }) =>
        input.cursor === undefined
          ? listing([home, west], 'same')
          : failure(
              'INVALID_RESPONSE',
              'cluster.list',
              'Temporal returned a cluster cursor that did not advance.',
            ),
      'server.cluster-info': () => thisServer(),
    });
    const view = await screen;
    await expect
      .element(view.getByText('The cluster list stopped partway'))
      .toBeVisible();
    expect(bodyText()).toContain('INVALID_RESPONSE');
    expect(bodyText()).toContain('The 2 clusters below are the ones read');
    expect(bodyText()).toContain('standby-west');
    // The gateway marks this failure do-not-retry, so the band offers no second read.
    expect(
      view.getByRole('button', { name: 'Read again' }).elements(),
    ).toHaveLength(0);
    expect(
      ofOperation(calls, 'cluster.list').map((call) => call.input),
    ).toEqual([{}, { cursor: 'same' }]);
  });

  test('until this server answers, no peer offers an action', async () => {
    const { screen } = mount({
      'cluster.list': () => listing([home, west]),
      'server.cluster-info': () =>
        failure('UNAVAILABLE', 'server.cluster-info', 'Temporal is down.'),
    });
    const view = await screen;
    await expect
      .element(view.getByText('This server has not said which cluster it is'))
      .toBeVisible();
    expect(
      view.getByRole('button', { name: /removing/ }).elements(),
    ).toHaveLength(0);
    // The banner says it once; no row repeats it in its Actions cell.
    expect(bodyText()).not.toContain('Not known until this server answers');
  });

  test('a refusal of access renders the not-authorized reason', async () => {
    const { screen } = mount({
      'cluster.list': () => failure('FORBIDDEN', 'cluster.list', 'no'),
      'server.cluster-info': () => thisServer(),
    });
    const view = await screen;
    await expect
      .element(view.getByText('Your account cannot run this action'))
      .toBeVisible();
  });

  test('no control connects a cluster and the operation is never requested', async () => {
    const { screen, calls } = mount({
      'cluster.list': () => listing([home, west]),
      'server.cluster-info': () => thisServer(),
    });
    const view = await screen;
    await expect.element(view.getByText('standby-west').first()).toBeVisible();
    expect(
      view.getByRole('button', { name: /connect cluster/i }).elements(),
    ).toHaveLength(0);
    expect(calls.filter((call) => call.id === 'cluster.connect')).toHaveLength(
      0,
    );
  });

  test('an empty list renders the empty state', async () => {
    const { screen } = mount({
      'cluster.list': () => listing([]),
      'server.cluster-info': () => thisServer(),
    });
    const view = await screen;
    await expect
      .element(view.getByText('No clusters are listed'))
      .toBeVisible();
  });
});

describe('[clusters] remove', () => {
  test('prepares a plan for the named peer and applies it with the digest', async () => {
    let removed = false;
    const { screen, calls } = mount({
      'cluster.list': () =>
        listing(removed ? [home, east] : [home, west, east]),
      'server.cluster-info': () => thisServer(),
      'plan.prepare': (input: { request: { input: object } }) =>
        planFor('cluster.remove', input.request.input),
      'plan.show': (input: { plan: unknown }) => input.plan,
      'plan.apply': () => {
        removed = true;
        return { outcome: 'accepted', observation: {} };
      },
    });
    const view = await screen;
    await view
      .getByRole('button', { name: 'Review removal of standby-west' })
      .click();
    await expect
      .element(view.getByRole('button', { name: 'Apply plan: Remove cluster' }))
      .toBeVisible();
    expect(ofOperation(calls, 'plan.prepare')[0]?.input).toEqual({
      request: {
        operation: 'cluster.remove',
        input: { clusterName: 'standby-west' },
      },
    });
    await view
      .getByRole('button', { name: 'Apply plan: Remove cluster' })
      .click();
    await view.getByRole('button', { name: /press again/i }).click();
    await expect
      .poll(() => bodyText())
      .toContain('standby-west is no longer listed');
    expect(ofOperation(calls, 'plan.apply')[0]?.input).toMatchObject({
      confirm: 'c'.repeat(64),
    });
  });

  test('a refused plan for the connected cluster says nothing was changed', async () => {
    const { screen } = mount({
      'cluster.list': () => listing([home, west]),
      'server.cluster-info': () => thisServer(),
      'plan.prepare': () =>
        failure(
          'CONFLICT',
          'plan.prepare',
          'The connected cluster cannot be removed by this plan.',
        ),
    });
    const view = await screen;
    await view
      .getByRole('button', { name: 'Review removal of standby-west' })
      .click();
    await expect
      .element(
        view.getByText('The connected cluster cannot be removed by this plan.'),
      )
      .toBeVisible();
    expect(bodyText()).toContain('nothing was changed');
  });
});
