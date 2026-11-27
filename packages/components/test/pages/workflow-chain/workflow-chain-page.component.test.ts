import { describe as suite, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ChainHost from './fixtures/chain-host.svelte';
import { describe, execution, runId, scriptedTransport } from './support.js';

function chainOf(workflowId: string) {
  return scriptedTransport((id, input) => {
    if (id === 'workflow.describe')
      return describe(
        input.selector.kind === 'workflow-chain'
          ? 2
          : Number(input.selector.runId.slice(-6)),
        { workflowId, status: 'completed', build: 'one', events: 5 },
      );
    if (id === 'workflow.search')
      return {
        entries: [
          { ...describe(2, { workflowId }), observation: {} },
          { ...describe(1, { workflowId }), observation: {} },
        ],
      };
    if (id === 'workflow.trace')
      return {
        root: execution(2, workflowId),
        nodes: [1, 2].map((number) => ({
          execution: execution(number, workflowId),
          history: 'complete',
          inspectedEvents: 5,
        })),
        edges: [
          {
            relation: 'successor',
            from: execution(1, workflowId),
            to: execution(2, workflowId),
            observedIn: execution(1, workflowId),
            eventId: '5',
          },
        ],
        partial: false,
        limits: { maxRuns: 8, maxEventsPerRun: 500 },
        observation: {},
      };
    throw new Error(`unexpected ${id}`);
  });
}

suite('workflow chain page', () => {
  test('reads the workflow id from its prop, so two ids are two titles and two reads', async () => {
    for (const workflowId of ['account-one', 'account-two']) {
      const { transport, calls } = chainOf(workflowId);
      const screen = await render(ChainHost, { transport, workflowId });
      await expect
        .element(
          screen.getByRole('heading', {
            level: 1,
            name: `Workflow ${workflowId}`,
          }),
        )
        .toBeVisible();
      await expect
        .element(screen.getByText(`Run …000002`).first())
        .toBeVisible();
      const chainRead = calls.find(
        (call) =>
          call.id === 'workflow.describe' &&
          call.input.selector.kind === 'workflow-chain',
      );
      expect(chainRead?.input.selector.workflowId).toBe(workflowId);
      expect(
        calls.find((call) => call.id === 'workflow.search')?.input.criteria
          .query,
      ).toBe(`WorkflowId = '${workflowId}'`);
      screen.unmount();
    }
  });

  test('a host with no run link builder renders the runs as text', async () => {
    const { transport } = chainOf('account-one');
    const screen = await render(ChainHost, {
      transport,
      workflowId: 'account-one',
      withLinks: false,
    });
    await expect
      .element(screen.getByRole('table', { name: 'Relations between runs' }))
      .toBeVisible();
    expect(
      screen.getByRole('link', { name: '…000001', exact: true }).elements(),
    ).toHaveLength(0);
    expect(runId(1)).toContain('000001');
  });

  test('links the runs in the relations to their run pages when the host builds them', async () => {
    const { transport } = chainOf('account-one');
    const screen = await render(ChainHost, {
      transport,
      workflowId: 'account-one',
    });
    await expect
      .element(screen.getByRole('link', { name: '…000001', exact: true }))
      .toHaveAttribute('href', `/runs/account-one/${runId(1)}`);
  });
});
