import assert from 'node:assert/strict';
import test from 'node:test';
import { protocolVersion } from 'temporal-web';
import { runAgentEvaluationCase } from './agent-eval-runner.ts';
import type { EvalCase } from './agent-eval-tasks.ts';

test('the agent sees scoped tools and only authorized calls reach MCP', async () => {
  const execution = {
    kind: 'workflow-execution',
    connectionId: 'test',
    namespace: 'default',
    workflowId: 'supplied',
    runId: 'run',
  } as const;
  const forwarded: unknown[] = [];
  const evaluation: EvalCase = {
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
