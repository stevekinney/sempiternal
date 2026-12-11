import assert from 'node:assert/strict';
import test from 'node:test';
import {
  workflowMetadataOperation,
  workflowStackTraceOperation,
  workflowTraceOperation,
} from '../src/workflow-observations.js';

const execution = {
  kind: 'workflow-execution' as const,
  connectionId: 'fixture',
  namespace: 'default',
  workflowId: 'parent',
  runId: '95e43c9c-04fa-450d-85dc-aa56c91243fd',
};

test('built-in Workflow observation contracts preserve encoded Query payloads', () => {
  const payload = {
    metadata: { encoding: 'anNvbi9wbGFpbg==' },
    data: 'eyJ2ZXJzaW9uIjoxfQ==',
  };
  assert.deepEqual(
    workflowMetadataOperation.output.parse({
      execution,
      queryName: '__temporal_workflow_metadata',
      state: 'observed',
      result: [payload],
      observation: {},
    }).result,
    [payload],
  );
  assert.equal(
    workflowStackTraceOperation.input.parse({ execution, mode: 'standard' })
      .mode,
    'standard',
  );
});

test('cross-run trace contracts cap traversal and retain partial evidence', () => {
  const trace = workflowTraceOperation.output.parse({
    root: execution,
    nodes: [],
    edges: [],
    partial: true,
    limits: { maxRuns: 2, maxEventsPerRun: 10 },
    observation: { reason: 'run-cap' },
  });
  assert.equal(trace.partial, true);
  assert.deepEqual(trace.limits, { maxRuns: 2, maxEventsPerRun: 10 });
  assert.deepEqual(workflowTraceOperation.input.parse({ execution }), {
    execution,
    maxRuns: 8,
    maxEventsPerRun: 500,
  });
});
