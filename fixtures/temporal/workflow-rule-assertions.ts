import assert from 'node:assert/strict';
import { namespaceOperations, wireRecordSchema } from 'temporal-integration';
import type {
  OperationTransport,
  WorkflowExecution,
} from 'temporal-integration';
import { operationErrorMatches } from './environment.ts';

export async function verifyWorkflowRules(options: {
  transport: OperationTransport;
  execution: WorkflowExecution;
  prefix: string;
  enabled: boolean;
}) {
  const { transport, execution, prefix, enabled } = options;
  const target = { namespace: execution.namespace, ruleId: `${prefix}-rule` };
  const rules = namespaceOperations;
  const create = () =>
    transport.execute(rules.createRule, {
      ...target,
      description: 'Pause a matching fixture Activity',
      action: 'pause-activity',
      activityPredicate: 'ActivityType = "deferredActivity"',
      visibilityQuery: `WorkflowId = "${execution.workflowId}"`,
    });
  const list = () =>
    transport.execute(rules.listRules, { namespace: execution.namespace });
  const describe = () => transport.execute(rules.rule, target);
  const remove = () => transport.execute(rules.deleteRule, target);
  if (!enabled) {
    for (const call of [create, list, describe, remove])
      await assert.rejects(
        call(),
        operationErrorMatches('DISABLED', 'rejected'),
      );
    return { enabled: false };
  }
  assert.deepEqual((await list()).rules ?? [], []);
  const created = await create();
  assert.equal(created.outcome, 'accepted');
  const persisted = wireRecordSchema.parse((await describe()).rule);
  assert.deepEqual(created.observation.rule, persisted);
  const spec = wireRecordSchema.parse(persisted.spec);
  assert.equal(spec.id, target.ruleId);
  assert.deepEqual(spec.activityStart, {
    predicate: 'ActivityType = "deferredActivity"',
  });
  assert.deepEqual(spec.actions, [{ activityPause: {} }]);
  assert.deepEqual((await list()).rules, [persisted]);
  await assert.rejects(create(), operationErrorMatches('CONFLICT', 'rejected'));
  await assert.rejects(
    transport.execute(rules.triggerRule, { execution, ruleId: target.ruleId }),
    operationErrorMatches('UNSUPPORTED', 'rejected'),
  );
  assert.equal((await remove()).outcome, 'accepted');
  await assert.rejects(
    describe(),
    operationErrorMatches('NOT_FOUND', 'rejected'),
  );
  assert.deepEqual((await list()).rules ?? [], []);
  return { enabled: true, ruleId: target.ruleId, manualTrigger: 'unsupported' };
}
