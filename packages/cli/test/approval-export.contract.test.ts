import assert from 'node:assert/strict';
import { test } from 'node:test';

test('sempiternal/approval re-exports the Workflow approval helper by package name', async () => {
  const approval = await import('sempiternal/approval');
  const workflow = await import('sempiternal-web/approval/workflow');
  assert.equal(typeof approval.openApproval, 'function');
  assert.equal(approval.openApproval, workflow.openApproval);
  assert.equal(
    approval.approvalMessageNames.decide,
    'sempiternal.approval.decide',
  );
  assert.equal(approval.approvalProtocolVersion, '1');
});
