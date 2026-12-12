import { expect, test } from 'vitest';
import type { OperationTransport } from 'sempiternal-web';
import { createWorkflowRules } from '../../../src/pages/namespace-settings/resources/workflow-rules.svelte.js';

// A transport whose list answers for `a` at once and for `b` only when released.
function scripted() {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const transport = {
    context: { connectionId: 'local', authorizationKey: 'k' },
    async execute(
      operation: { descriptor: { id: string } },
      input: { namespace: string; ruleId?: string },
    ) {
      if (operation.descriptor.id === 'workflow-rule.list') {
        if (input.namespace === 'b') await gate;
        return { entries: [{ id: `${input.namespace}-rule` }] };
      }
      return {
        rule: {
          id: input.ruleId,
          spec: { id: input.ruleId, trigger: { type: 'activity-start' } },
        },
      };
    },
  };
  return { transport: transport as unknown as OperationTransport, release };
}

test('rules read for one namespace are not shown while another namespace is read', async () => {
  const { transport, release } = scripted();
  let namespace = 'a';
  const rules = createWorkflowRules({
    transport: () => transport,
    namespace: () => namespace,
  });
  await rules.load();
  expect(rules.state.state).toBe('ready');
  namespace = 'b';
  const reading = rules.load();
  expect(rules.state.state).toBe('loading');
  release();
  await reading;
  expect(rules.state.state).toBe('ready');
});

test('disposing forgets the rules read', async () => {
  const { transport } = scripted();
  const rules = createWorkflowRules({
    transport: () => transport,
    namespace: () => 'a',
  });
  await rules.load();
  expect(rules.state.state).toBe('ready');
  rules.dispose();
  expect(rules.state.state).toBe('loading');
});
