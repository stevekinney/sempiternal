import assert from 'node:assert/strict';
import { namespaceOperations, operationPlanOperations } from 'sempiternal-web';
import type { OperationTransport, WorkflowExecution } from 'sempiternal-web';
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
  assert.deepEqual((await list()).entries, []);
  const created = await create();
  assert.equal(created.outcome, 'accepted');
  const persisted = (await describe()).rule;
  assert.deepEqual(created.observation.rule, persisted.observation);
  assert.equal(persisted.id, target.ruleId);
  assert.deepEqual(persisted.trigger, {
    type: 'activity-start',
    predicate: 'ActivityType = "deferredActivity"',
  });
  assert.deepEqual(persisted.actions, [{ type: 'pause-activity' }]);
  assert.deepEqual((await list()).entries, [persisted]);
  await assert.rejects(create(), operationErrorMatches('CONFLICT', 'rejected'));
  await assert.rejects(
    transport.execute(rules.triggerRule, { execution, ruleId: target.ruleId }),
    operationErrorMatches('UNSUPPORTED', 'rejected'),
  );
  const deletion = await transport.execute(operationPlanOperations.prepare, {
    request: { operation: 'workflow-rule.delete', input: target },
  });
  assert.equal(
    (
      await transport.execute(operationPlanOperations.apply, {
        plan: deletion,
        confirm: deletion.digest,
      })
    ).outcome,
    'accepted',
  );
  await assert.rejects(
    describe(),
    operationErrorMatches('NOT_FOUND', 'rejected'),
  );
  assert.deepEqual((await list()).entries, []);
  return { enabled: true, ruleId: target.ruleId, manualTrigger: 'unsupported' };
}
