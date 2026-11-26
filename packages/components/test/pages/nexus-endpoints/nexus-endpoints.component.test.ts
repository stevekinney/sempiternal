import { describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { PageLinks } from '../../../src/generated/links.js';
import PageHost from './fixtures/page-host.svelte';
import {
  bodyText,
  failure,
  ofOperation,
  planFor,
  scriptedTransport,
  type Handlers,
} from './support.js';

const base64 = (text: string) => btoa(text);
const worker = {
  id: 'ep-payments',
  version: '4',
  name: 'payments',
  description: {
    metadata: { encoding: base64('json/plain') },
    data: base64('"Charges and refunds"'),
  },
  target: {
    type: 'worker',
    namespace: 'payments',
    taskQueue: 'payments-nexus',
  },
};
const external = {
  id: 'ep-notifications',
  version: '1',
  name: 'notifications',
  target: { type: 'external', url: 'https://notify.internal/nexus' },
};
const unknown = {
  id: 'ep-mystery',
  version: '2',
  name: 'mystery',
  target: { type: 'unknown', observation: {} },
};
const listing = (entries: object[], cursor?: string) => ({
  entries,
  ...(cursor === undefined ? {} : { cursor }),
  observation: {},
});

const links: PageLinks = {
  attention: ({ connectionId, namespace }) =>
    `/connections/${connectionId}/namespaces/${namespace}`,
  'task-queue': ({ connectionId, namespace, taskQueue, taskType }) =>
    `/connections/${connectionId}/namespaces/${namespace}/task-queues/${taskQueue}/${taskType}`,
  'nexus-endpoints': ({ connectionId, endpointId }) =>
    `/connections/${connectionId}/nexus-endpoints/${endpointId ?? ''}`,
};

function mount(
  handlers: Handlers,
  props: { endpointId?: string; links?: PageLinks } = {},
) {
  const scripted = scriptedTransport(handlers);
  return {
    ...scripted,
    screen: render(PageHost, { transport: scripted.transport, ...props }),
  };
}

describe('[nexus-endpoints] list', () => {
  test('lists worker, external and unclassified targets, each with its own words', async () => {
    const { screen, calls } = mount(
      { 'nexus-endpoint.list': () => listing([worker, external, unknown]) },
      { links },
    );
    const view = await screen;
    await expect.element(view.getByText('Charges and refunds')).toBeVisible();
    await expect.element(view.getByText('A worker')).toBeVisible();
    await expect.element(view.getByText('An external service')).toBeVisible();
    await expect
      .element(view.getByText('Not known', { exact: true }).first())
      .toBeVisible();
    const namespace = view.getByRole('link', { name: 'payments' }).first();
    await expect.element(namespace).toBeVisible();
    expect(bodyText()).toContain('payments-nexus');
    expect(bodyText()).toContain('https://notify.internal/nexus');
    expect(bodyText()).toContain('v4');
    expect(ofOperation(calls, 'nexus-endpoint.list')).toHaveLength(1);
    expect(
      page
        .getByRole('link', { name: 'payments-nexus' })
        .element()
        .getAttribute('href'),
    ).toBe(
      '/connections/local/namespaces/payments/task-queues/payments-nexus/nexus',
    );
  });

  test('a host with no link builders shows the namespace and task queue as text', async () => {
    const { screen } = mount({
      'nexus-endpoint.list': () => listing([worker]),
    });
    const view = await screen;
    await expect.element(view.getByText('payments-nexus')).toBeVisible();
    expect(view.getByRole('link').elements()).toHaveLength(0);
  });

  test('an empty list renders the empty state', async () => {
    const { screen } = mount({ 'nexus-endpoint.list': () => listing([]) });
    const view = await screen;
    await expect
      .element(view.getByText('This server has no Nexus endpoints'))
      .toBeVisible();
  });

  test('every page is read and appended', async () => {
    const { screen, calls } = mount({
      'nexus-endpoint.list': (input: { cursor?: string }) =>
        input.cursor === undefined
          ? listing([worker], 'next')
          : listing([external]),
    });
    const view = await screen;
    await expect.element(view.getByText('notifications').first()).toBeVisible();
    expect(
      ofOperation(calls, 'nexus-endpoint.list').map((call) => call.input),
    ).toEqual([{}, { cursor: 'next' }]);
    expect(bodyText()).toContain('payments');
  });

  test('a follow-up page that fails keeps the rows already read and says the list may be incomplete', async () => {
    const { screen } = mount({
      'nexus-endpoint.list': (input: { cursor?: string }) =>
        input.cursor === undefined
          ? listing([worker], 'next')
          : failure(
              'INVALID_RESPONSE',
              'nexus-endpoint.list',
              'The cursor did not advance.',
            ),
    });
    const view = await screen;
    await expect
      .element(view.getByText('The endpoint list stopped partway'))
      .toBeVisible();
    expect(bodyText()).toContain('INVALID_RESPONSE');
    expect(bodyText()).toContain('The endpoint below is the only one read');
    expect(bodyText()).toContain('payments-nexus');
    // The gateway marks this failure do-not-retry, so the band offers no second read.
    expect(
      view.getByRole('button', { name: 'Read again' }).elements(),
    ).toHaveLength(0);
  });

  test('a refusal of access renders the not-authorized reason and no table', async () => {
    const { screen } = mount({
      'nexus-endpoint.list': () =>
        failure('FORBIDDEN', 'nexus-endpoint.list', 'no'),
    });
    const view = await screen;
    await expect
      .element(view.getByText('You are not allowed to do this here'))
      .toBeVisible();
    expect(document.querySelector('table')).toBeNull();
  });

  test('another failure renders an error with a way to read again', async () => {
    let attempts = 0;
    const { screen } = mount({
      'nexus-endpoint.list': () =>
        (attempts += 1) === 1
          ? failure('UNAVAILABLE', 'nexus-endpoint.list', 'Temporal is down.')
          : listing([worker]),
    });
    const view = await screen;
    await expect
      .element(view.getByText('Nexus endpoints could not be read'))
      .toBeVisible();
    await view.getByRole('button', { name: 'Read again' }).click();
    await expect.element(view.getByText('Charges and refunds')).toBeVisible();
  });

  test('no control creates or updates an endpoint, and neither operation is requested', async () => {
    const { screen, calls } = mount({
      'nexus-endpoint.list': () => listing([worker, external]),
    });
    const view = await screen;
    await expect.element(view.getByText('notifications').first()).toBeVisible();
    expect(
      view.getByRole('button', { name: /new endpoint/i }).elements(),
    ).toHaveLength(0);
    expect(
      calls.filter((call) => /^nexus-endpoint\.(create|update)$/.test(call.id)),
    ).toHaveLength(0);
  });
});

describe('[nexus-endpoints] detail', () => {
  test('reads nexus-endpoint.describe with the identifier the route names and marks that row', async () => {
    const { screen, calls } = mount(
      {
        'nexus-endpoint.list': () => listing([worker, external]),
        'nexus-endpoint.describe': () => ({
          endpoint: worker,
          observation: {},
        }),
      },
      { endpointId: 'ep-payments', links },
    );
    const view = await screen;
    await expect
      .element(view.getByRole('heading', { name: 'Endpoint payments' }))
      .toBeVisible();
    expect(ofOperation(calls, 'nexus-endpoint.describe')[0]?.input).toEqual({
      endpointId: 'ep-payments',
    });
    expect(document.querySelector('tr[data-linked]')?.textContent).toContain(
      'payments',
    );
  });

  test('the detail states every fact as one row of one list, a worker target as Namespace and Task queue rows', async () => {
    const { screen } = mount(
      {
        'nexus-endpoint.list': () => listing([worker, external]),
        'nexus-endpoint.describe': () => ({
          endpoint: worker,
          observation: {},
        }),
      },
      { endpointId: 'ep-payments', links },
    );
    const view = await screen;
    await expect
      .element(view.getByRole('heading', { name: 'Endpoint payments' }))
      .toBeVisible();
    const detail = document.querySelector('[data-endpoint-detail]');
    const terms = [...(detail?.querySelectorAll('dt') ?? [])].map((term) =>
      (term.textContent ?? '').trim(),
    );
    expect(terms).toEqual(
      expect.arrayContaining(['Handled by', 'Namespace', 'Task queue']),
    );
    expect(terms).not.toContain('Routes to');
    // No second key-value style: the target is not drawn as its own small inline label pairs.
    expect(detail?.querySelector('[data-target]')).toBeNull();
    const queue = [...(detail?.querySelectorAll('dt') ?? [])].find(
      (term) => (term.textContent ?? '').trim() === 'Task queue',
    );
    expect(queue?.nextElementSibling?.textContent).toContain('payments-nexus');
  });

  test('an empty identifier is the list and reads no endpoint', async () => {
    const { screen, calls } = mount(
      { 'nexus-endpoint.list': () => listing([worker]) },
      { endpointId: '' },
    );
    const view = await screen;
    await expect.element(view.getByText('Charges and refunds')).toBeVisible();
    expect(ofOperation(calls, 'nexus-endpoint.describe')).toHaveLength(0);
  });

  test('an endpoint that is not found says so and still lists the others', async () => {
    const { screen } = mount(
      {
        'nexus-endpoint.list': () => listing([worker]),
        'nexus-endpoint.describe': () =>
          failure('NOT_FOUND', 'nexus-endpoint.describe', 'No such endpoint.'),
      },
      { endpointId: 'missing' },
    );
    const view = await screen;
    await expect
      .element(view.getByText('This endpoint could not be read'))
      .toBeVisible();
    // A second read cannot find what is not there, so only the list offers one.
    expect(
      view.getByRole('button', { name: 'Read again' }).elements(),
    ).toHaveLength(0);
    await expect.element(view.getByText('Charges and refunds')).toBeVisible();
  });

  test('a description that is not plain text stays encoded and is named', async () => {
    const encoded = {
      ...worker,
      description: {
        metadata: { encoding: base64('binary/protobuf') },
        data: base64('x'),
      },
    };
    const { screen } = mount(
      {
        'nexus-endpoint.list': () => listing([encoded]),
        'nexus-endpoint.describe': () => ({
          endpoint: encoded,
          observation: {},
        }),
      },
      { endpointId: 'ep-payments' },
    );
    const view = await screen;
    await expect.element(view.getByText(/binary\/protobuf/)).toBeVisible();
    expect(bodyText()).not.toContain('Charges and refunds');
  });
});

describe('[nexus-endpoints] delete', () => {
  function deleting(applyAnswer: () => unknown) {
    return mount({
      'nexus-endpoint.list': () => listing([worker, external]),
      'plan.prepare': (input: { request: object }) =>
        planFor(
          'nexus-endpoint.delete',
          (input.request as { input: object }).input,
        ),
      'plan.show': (input: { plan: unknown }) => input.plan,
      'plan.apply': applyAnswer,
    });
  }

  test('prepares a plan for the reviewed id and version, then applies with the digest', async () => {
    let applied = false;
    const { screen, calls } = mount({
      'nexus-endpoint.list': () =>
        listing(applied ? [external] : [worker, external]),
      'plan.prepare': (input: { request: object }) =>
        planFor(
          'nexus-endpoint.delete',
          (input.request as { input: object }).input,
        ),
      'plan.show': (input: { plan: unknown }) => input.plan,
      'plan.apply': () => {
        applied = true;
        return { outcome: 'accepted', observation: {} };
      },
    });
    const view = await screen;
    await view
      .getByRole('button', { name: 'Review delete of payments' })
      .click();
    await expect
      .element(
        view.getByRole('button', { name: 'Apply plan: Delete endpoint' }),
      )
      .toBeVisible();
    expect(ofOperation(calls, 'plan.prepare')[0]?.input).toEqual({
      request: {
        operation: 'nexus-endpoint.delete',
        input: { endpointId: 'ep-payments', version: '4' },
      },
    });
    expect(bodyText()).toContain('Temporal checks the version');
    expect(ofOperation(calls, 'plan.apply')).toHaveLength(0);
    await view
      .getByRole('button', { name: 'Apply plan: Delete endpoint' })
      .click();
    await view.getByRole('button', { name: /press again/i }).click();
    await expect
      .poll(() => bodyText())
      .toContain('payments is no longer listed');
    expect(ofOperation(calls, 'plan.apply')[0]?.input).toMatchObject({
      confirm: 'c'.repeat(64),
    });
    expect(bodyText()).toContain('does not prove that this request caused it');
  });

  test('an endpoint that changed after review renders the changed copy and offers a new plan', async () => {
    const { screen } = deleting(() =>
      failure(
        'CONFLICT',
        'plan.apply',
        'The reviewed state changed before apply.',
      ),
    );
    const view = await screen;
    await view
      .getByRole('button', { name: 'Review delete of payments' })
      .click();
    await view
      .getByRole('button', { name: 'Apply plan: Delete endpoint' })
      .click();
    await view.getByRole('button', { name: /press again/i }).click();
    await expect
      .element(view.getByText('The reviewed state changed before apply.'))
      .toBeVisible();
    await expect
      .element(view.getByRole('button', { name: 'Prepare a new plan' }))
      .toBeVisible();
  });

  test('an unknown outcome offers no retry', async () => {
    const { screen } = deleting(() =>
      failure(
        'UNKNOWN_OUTCOME',
        'plan.apply',
        'The answer was lost.',
        'unknown',
      ),
    );
    const view = await screen;
    await view
      .getByRole('button', { name: 'Review delete of payments' })
      .click();
    await view
      .getByRole('button', { name: 'Apply plan: Delete endpoint' })
      .click();
    await view.getByRole('button', { name: /press again/i }).click();
    await expect
      .element(view.getByText('The outcome of this request is not known'))
      .toBeVisible();
    expect(bodyText()).not.toMatch(/try again|retry/i);
  });
});
