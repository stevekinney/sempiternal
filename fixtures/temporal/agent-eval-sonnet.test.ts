import assert from 'node:assert/strict';
import test from 'node:test';
import { protocolVersion } from 'temporal-web';
import driver from './agent-eval-sonnet.ts';

test('the Sonnet driver requests structured output during and after tool use', async (context) => {
  const previous = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'test';
  context.after(() => {
    if (previous === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = previous;
  });
  const requests: unknown[] = [];
  const finished = { eventId: '2' };
  context.mock.method(
    globalThis,
    'fetch',
    async (_: unknown, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      requests.push(request);
      assert.deepEqual(request.output_config, {
        format: {
          type: 'json_schema',
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['eventId'],
            properties: {
              eventId: { type: 'string' },
              runId: { type: 'string', format: 'uuid' },
            },
          },
        },
      });
      if (requests.length === 1)
        return Response.json({
          model: driver.model,
          stop_reason: 'tool_use',
          content: [
            {
              type: 'tool_use',
              id: 'id',
              name: 'temporal_workflow_explain',
              input: {},
            },
          ],
        });
      assert.equal(request.messages[2].content[0].tool_use_id, 'id');
      return Response.json({
        model: driver.model,
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: JSON.stringify(finished) }],
      });
    },
  );

  const result = await driver.run({
    task: {
      id: 'diagnoseStuckRun',
      goal: 'Diagnose',
      execution: {
        kind: 'workflow-execution',
        connectionId: 'local',
        namespace: 'default',
        workflowId: 'workflow',
        runId: 'run',
      },
      resultSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['eventId'],
        properties: {
          eventId: { type: 'string', pattern: '^[1-9][0-9]*$' },
          runId: { type: 'string', format: 'uuid' },
        },
      },
    },
    tools: [
      { name: 'temporal_workflow_explain', inputSchema: { type: 'object' } },
    ],
    async call(name, input) {
      assert.equal(name, 'temporal_workflow_explain');
      assert.deepEqual(input, {});
      return { version: protocolVersion, ok: true, data: finished };
    },
    signal: new AbortController().signal,
  });
  assert.deepEqual(result, finished);
  assert.equal(requests.length, 2);
});
