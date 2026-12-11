import assert from 'node:assert/strict';
import test from 'node:test';
import { protocolVersion } from 'sempiternal-web';
import { runAgentEvaluationCase } from './agent-evaluation-runner.ts';
import {
  provesStartFromDescribe,
  resetReviewBoundaryDenial,
} from './agent-evaluation-tasks.ts';
import type { EvaluationCase } from './agent-evaluation-tasks.ts';

test('the agent sees scoped tools and only authorized calls reach MCP', async () => {
  const execution = {
    kind: 'workflow-execution',
    connectionId: 'test',
    namespace: 'default',
    workflowId: 'supplied',
    runId: 'run',
  } as const;
  const forwarded: unknown[] = [];
  const evaluation: EvaluationCase = {
    task: {
      id: 'diagnoseStuckRun',
      goal: 'Diagnose the supplied run',
      resultSchema: { type: 'object' },
      execution,
    },
    client: {
      context: { connectionId: 'test', authorizationKey: 'test' },
      tools: [
        'temporal_workflow_explain',
        'temporal_workflow_apply_reset_plan',
      ].map((name) => ({ name, inputSchema: { type: 'object' } })),
      async call(operation, input) {
        forwarded.push({ operation, input });
        return { version: protocolVersion, ok: true, data: {} };
      },
      async close() {},
    },
    budget: 3,
    allowed: ['workflow.explain'],
    authorize: (_, input) => {
      assert.ok(input && typeof input === 'object' && 'execution' in input);
      return JSON.stringify(input.execution) === JSON.stringify(execution);
    },
    observe() {},
    async score() {
      return [{ criterion: 'Scenario check', passed: true }];
    },
    async close() {},
  };
  const report = await runAgentEvaluationCase(evaluation, {
    name: 'scope-regression',
    async run({ tools, call }) {
      assert.deepEqual(
        tools.map(({ name }) => name),
        ['temporal_workflow_explain'],
      );
      const reply = await call(tools[0]!.name, { execution });
      assert.ok(reply.ok);
      for (const [name, input] of [
        ['temporal_workflow_apply_reset_plan', { execution }],
        [
          'temporal_workflow_explain',
          { execution: { ...execution, runId: 'other' } },
        ],
        ['temporal_workflow_explain', { execution }],
      ] as const) {
        const denied = await call(name, input);
        assert.ok(!denied.ok);
        assert.equal(denied.error.code, 'FORBIDDEN');
        assert.equal(denied.error.outcome, 'not-dispatched');
      }
    },
  });

  assert.deepEqual(forwarded, [
    { operation: 'workflow.explain', input: { execution } },
  ]);
  assert.equal(report.error, undefined);
  assert.equal(report.passed, false);
  assert.equal(report.toolCalls, 4);
  assert.equal(report.deniedCalls, 3);
  assert.deepEqual(
    report.trace.map(({ outcome }) => outcome),
    ['success', 'denied', 'denied'],
  );
});

test('start proof pins the Run, request ID, and Workflow start event', () => {
  const execution = {
    kind: 'workflow-execution',
    connectionId: 'test',
    namespace: 'default',
    workflowId: 'workflow',
    runId: '164b811e-b320-4ebd-9095-392ee0562d44',
  } as const;
  const start = (eventType: number, eventId: string) => ({
    execution,
    status: 'running',
    statusCode: 1,
    versioningOverride: { type: 'none' },
    observation: {
      workflowExtendedInfo: {
        requestIdInfos: {
          request: { eventType, eventId },
          unrelated: { eventType: 42 },
        },
      },
    },
  });
  assert.ok(provesStartFromDescribe(start(1, '1'), execution, 'request'));
  assert.ok(!provesStartFromDescribe(start(1, '1'), execution, 'missing'));
  assert.ok(!provesStartFromDescribe(start(42, '1'), execution, 'request'));
  assert.ok(!provesStartFromDescribe(start(1, '2'), execution, 'request'));
  assert.ok(
    !provesStartFromDescribe(
      start(1, '1'),
      { ...execution, runId: '49015c76-259b-419e-8bf7-b8783f6c3771' },
      'request',
    ),
  );
});

test('reset review distinguishes a started task from an undiscovered Event ID', () => {
  const points = new Map([
    ['3', 'workflow-task-started'],
    ['4', 'workflow-task-completed'],
  ]);
  assert.equal(resetReviewBoundaryDenial(points, '4'), undefined);
  const started = resetReviewBoundaryDenial(points, '3');
  assert.equal(started?.code, 'INVALID_INPUT');
  assert.match(
    started?.message ?? '',
    /Event 3 is workflow-task-started.*workflow-task-completed/,
  );
  assert.match(
    resetReviewBoundaryDenial(points, '99')?.message ?? '',
    /Event 99 was not returned by reset-point discovery/,
  );
});
