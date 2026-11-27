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

const runId = '0b1c5f3e-8a52-4c1e-9d7a-5f4a1b7c2e90';
const text = (value: string) => btoa(value);
const json = (value: unknown) => ({
  metadata: { encoding: text('json/plain') },
  data: text(JSON.stringify(value)),
});
const stamp = (milliseconds: number) => ({
  seconds: String(Math.floor(milliseconds / 1000)),
  nanos: 0,
});

const described = (
  status: 'running' | 'completed',
  extra: Record<string, unknown> = {},
  attempt = 3,
) => ({
  runId,
  info: {
    status,
    statusCode: status === 'running' ? 1 : 2,
    runState: 'scheduled',
    runStateCode: 1,
    attempt,
    observation: {
      activityType: { name: 'resizeImage' },
      taskQueue: 'media',
      retryPolicy: { maximumAttempts: 5 },
      nextAttemptScheduleTime: stamp(Date.UTC(2099, 0, 5, 21, 34, 10)),
      ...extra,
    },
  },
  input: [json({ source: 's3://media-uploads/originals/42.png' })],
  lastFailure: {
    message: 'image service returned 503',
    info: { type: 'unspecified' },
  },
  callbacks: [],
});

const capabilities = (
  dispatch: 'direct' | 'review-plan-required' = 'direct',
): Handlers[string] =>
  ((input: { checks: { operation: string }[] }) => ({
    observedAt: Date.now(),
    checks: input.checks.map(({ operation }) => ({
      operation,
      installation: 'installed',
      authorization: 'allowed',
      capability: { state: 'supported', maturity: 'stable' },
      dispatch,
    })),
  })) as Handlers[string];

const links: PageLinks = {
  'task-queue': ({ connectionId, namespace, taskQueue, taskType }) =>
    `/connections/${connectionId}/namespaces/${namespace}/task-queues/${taskQueue}/${taskType}`,
};

function mount(
  handlers: Handlers,
  props: {
    activityId?: string;
    namespace?: string | null;
    links?: PageLinks;
  } = {},
) {
  const scripted = scriptedTransport({
    'connection.capabilities': capabilities(),
    'standalone-activity.describe': () => described('running'),
    'standalone-activity.result': () => ({ state: 'pending', runId }),
    ...handlers,
  });
  return {
    ...scripted,
    screen: render(PageHost, {
      transport: scripted.transport,
      activityId: props.activityId ?? 'resize-image-42',
      runId,
      ...(props.namespace === undefined ? {} : { namespace: props.namespace }),
      ...(props.links === undefined ? {} : { links: props.links }),
    }),
  };
}

describe('[standalone-activity] props', () => {
  test('reads the activity of the activityId and runId it was given, so two ids are two titles', async () => {
    const first = mount({}, { activityId: 'first-activity' });
    const view = await first.screen;
    await expect
      .element(
        view.getByRole('heading', {
          level: 1,
          name: 'Activity first-activity',
        }),
      )
      .toBeVisible();
    expect(
      ofOperation(first.calls, 'standalone-activity.describe')[0]?.input,
    ).toMatchObject({
      namespace: 'payments',
      activityId: 'first-activity',
      runId,
    });
    view.unmount();
    const second = mount({}, { activityId: 'second-activity' });
    const other = await second.screen;
    await expect
      .element(
        other.getByRole('heading', {
          level: 1,
          name: 'Activity second-activity',
        }),
      )
      .toBeVisible();
    expect(
      ofOperation(second.calls, 'standalone-activity.describe')[0]?.input,
    ).toMatchObject({
      activityId: 'second-activity',
    });
    expect(bodyText()).not.toContain('first-activity');
  });

  test('a page with no namespace from the host reads nothing and says so', async () => {
    const { screen, calls } = mount({}, { namespace: null });
    const view = await screen;
    await expect
      .element(view.getByRole('status'))
      .toHaveTextContent(
        'This page needs a namespace, and the host gave it none.',
      );
    expect(ofOperation(calls, 'standalone-activity.describe')).toHaveLength(0);
  });
});

describe('[standalone-activity] states', () => {
  test('a retrying activity shows the attempt, when the next one starts and the last error', async () => {
    const { screen } = mount({});
    const view = await screen;
    await expect
      .element(
        view.getByText('Attempt 3 of 5 starts at', { exact: false }).first(),
      )
      .toBeVisible();
    expect(bodyText()).toContain('Last error: "image service returned 503"');
    expect(bodyText()).toContain('2 of 5 attempts used');
  });

  test('the result placeholder holds until the result read resolves', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { screen } = mount({
      'standalone-activity.result': async () => {
        await gate;
        return {
          state: 'completed',
          runId,
          outcome: {
            type: 'success',
            payloads: [json({ url: 's3://media-uploads/resized/42.webp' })],
          },
        };
      },
    });
    const view = await screen;
    await expect.element(view.getByText('Not yet')).toBeVisible();
    expect(bodyText()).not.toContain('resized/42.webp');
    release();
    await expect
      .element(view.getByText('s3://media-uploads/resized/42.webp'))
      .toBeVisible();
    expect(bodyText()).not.toContain('Not yet');
  });

  test('a closed activity can only be deleted and an open one can only be cancelled, terminated or reset', async () => {
    const closed = mount({
      'standalone-activity.describe': () => described('completed'),
    });
    const view = await closed.screen;
    await expect
      .element(view.getByRole('button', { name: 'Review delete' }))
      .toBeEnabled();
    await expect
      .element(view.getByRole('button', { name: 'Review cancel' }))
      .toBeDisabled();
    view.unmount();
    const open = mount({});
    const opened = await open.screen;
    await expect
      .element(opened.getByRole('button', { name: 'Review cancel' }))
      .toBeEnabled();
    await expect
      .element(opened.getByRole('button', { name: 'Review delete' }))
      .toBeDisabled();
  });

  test('the task queue links where the host builds a link and is plain text where it does not', async () => {
    const linked = mount({}, { links });
    const view = await linked.screen;
    await expect
      .element(view.getByRole('link', { name: 'Task queue' }))
      .toHaveAttribute(
        'href',
        '/connections/local/namespaces/payments/task-queues/media/activity',
      );
    view.unmount();
    const plain = mount({});
    const bare = await plain.screen;
    await expect
      .element(bare.getByText('media', { exact: true }))
      .toBeVisible();
    expect(
      bare.getByRole('link', { name: 'Task queue' }).elements(),
    ).toHaveLength(0);
  });
});

describe('[standalone-activity] what is not built', () => {
  test('pause, resume and update options have no control and send nothing', async () => {
    const { screen, calls } = mount({});
    const view = await screen;
    await expect
      .element(view.getByText('Attempt 3 of 5', { exact: false }).first())
      .toBeVisible();
    for (const name of [/pause/i, /resume/i, /options/i])
      expect(view.getByRole('button', { name }).elements()).toHaveLength(0);
    expect(
      calls.filter(({ id }) =>
        /^standalone-activity\.(pause|resume|update-options)$/.test(id),
      ),
    ).toHaveLength(0);
  });
});

describe('[standalone-activity] refusals', () => {
  test('a server that does not enable standalone activities shows the capability reason', async () => {
    const { screen } = mount({
      'standalone-activity.describe': () =>
        failure(
          'UNSUPPORTED',
          'standalone-activity.describe',
          'No standalone activities.',
        ),
    });
    const view = await screen;
    await expect
      .element(
        view.getByText('A standalone activity, started without a workflow.'),
      )
      .toBeVisible();
    expect(bodyText()).not.toContain('separately enabled server feature');
    expect(
      document.querySelector('[data-capability-kind="unsupported"]'),
    ).not.toBeNull();
  });

  test('a read that fails for another reason says what failed and offers to read it again', async () => {
    const { screen } = mount({
      'standalone-activity.describe': () =>
        failure(
          'UNAVAILABLE',
          'standalone-activity.describe',
          'Temporal is down.',
        ),
    });
    const view = await screen;
    await expect
      .element(view.getByText('This activity could not be read'))
      .toBeVisible();
    await expect
      .element(view.getByRole('button', { name: 'Read again' }))
      .toBeVisible();
  });
});
