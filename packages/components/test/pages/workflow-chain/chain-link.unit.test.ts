import { describe, expect, test } from 'vitest';
import { chainLinkTarget } from '../../../src/pages/workflow-chain/lib/chain-link.js';
import { execution } from './support.js';

const trace = (nodes: ReturnType<typeof execution>[]) => ({
  root: nodes[0] as ReturnType<typeof execution>,
  nodes: nodes.map((node) => ({
    execution: node,
    history: 'complete' as const,
    inspectedEvents: 5,
  })),
});

describe('where a workflow id links', () => {
  test('to the chain page when the trace returned more than one run of the id', () => {
    expect(chainLinkTarget(trace([execution(2), execution(1)]))).toBe(
      'workflow-chain',
    );
  });

  test('to Executions filtered by WorkflowId when the trace returned one run', () => {
    expect(chainLinkTarget(trace([execution(1)]))).toBe('executions');
  });

  test('to Executions when the other runs in the trace belong to child workflows', () => {
    expect(
      chainLinkTarget(
        trace([execution(1), execution(2, 'child-1'), execution(3, 'child-2')]),
      ),
    ).toBe('executions');
  });

  test('counts one run once however often the trace names it', () => {
    expect(chainLinkTarget(trace([execution(1), execution(1)]))).toBe(
      'executions',
    );
  });
});
