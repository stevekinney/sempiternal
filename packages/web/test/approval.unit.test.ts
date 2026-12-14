import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  approvalActionDigest,
  approvalCommandDigest,
  approvalCommandId,
  approvalMessageNames,
  approvalUpdateId,
  approvalWorkflowMessages,
  canonicalJson,
} from '../src/approval.js';
import { approvalAuditFromHistory } from '../src/server/approval.js';
import { historyEventSchema } from '../src/workflow.js';

const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString('base64');
const payload = (value: unknown) => ({
  metadata: { encoding: Buffer.from('json/plain').toString('base64') },
  data: encode(value),
});

test('canonical JSON orders keys, drops undefined members and rejects inexact values', () => {
  assert.equal(
    canonicalJson({ b: [1, { d: 2, c: undefined, a: 'x' }], a: null }),
    '{"a":null,"b":[1,{"a":"x","d":2}]}',
  );
  assert.throws(() => canonicalJson(Number.NaN), TypeError);
  assert.throws(() => canonicalJson(new Date(0)), TypeError);
  assert.throws(() => canonicalJson(1n), TypeError);
  assert.throws(() => canonicalJson(Array(1)), TypeError);
  const holed = [1, 2, 3];
  delete holed[1];
  assert.throws(() => canonicalJson(holed), TypeError);
  assert.throws(() => canonicalJson([undefined]), TypeError);
  assert.equal(canonicalJson([]), '[]');
});

test('action and command digests are stable and bind every field', async () => {
  const binding = {
    operation: 'deployment.apply',
    target: 'service/api',
    version: '1',
    parameters: { replicas: 3, image: 'api:42' },
  };
  const reordered = {
    parameters: { image: 'api:42', replicas: 3 },
    version: '1',
    target: 'service/api',
    operation: 'deployment.apply',
  };
  const actionDigest = await approvalActionDigest(binding);
  assert.match(actionDigest, /^[0-9a-f]{64}$/);
  assert.equal(await approvalActionDigest(reordered), actionDigest);
  assert.notEqual(
    await approvalActionDigest({
      ...binding,
      parameters: { ...binding.parameters, replicas: 4 },
    }),
    actionDigest,
  );

  const content = {
    approvalId: 'approval-1',
    revision: 1,
    actionDigest,
    outcome: 'approved' as const,
    reviewer: 'alice',
  };
  const commandDigest = await approvalCommandDigest(content);
  for (const changed of [
    { ...content, reviewer: 'bob' },
    { ...content, outcome: 'rejected' as const },
    { ...content, revision: 2 },
    { ...content, reason: 'Looks right' },
  ])
    assert.notEqual(await approvalCommandDigest(changed), commandDigest);
});

test('approval Update IDs round-trip the command ID and digest', () => {
  const digest = 'a'.repeat(64);
  const updateId = approvalUpdateId('command-1', digest);
  assert.equal(updateId, `command-1.${digest}`);
  assert.deepEqual(approvalCommandId(updateId), {
    commandId: 'command-1',
    commandDigest: digest,
  });
  assert.equal(approvalCommandId('command-1'), undefined);
  assert.equal(approvalCommandId(`command-1.${'z'.repeat(64)}`), undefined);
});

test('the approval protocol declares reserved message names for any Workflow type', () => {
  const protocol = approvalWorkflowMessages('deploymentApproval');
  assert.equal(protocol.workflowType, 'deploymentApproval');
  assert.equal(protocol.messages.state.name, approvalMessageNames.state);
  assert.equal(protocol.messages.decide.name, approvalMessageNames.decide);
  assert.equal(protocol.messages.decide.kind, 'update');
});

test('the audit projection reads decisions, receipts, cancellation and close from History', async () => {
  const updateId = approvalUpdateId('command-1', 'b'.repeat(64));
  const decision = {
    approvalId: 'approval-1',
    revision: 1,
    actionDigest: 'c'.repeat(64),
    outcome: 'approved',
    commandId: 'command-1',
    commandDigest: 'b'.repeat(64),
    reviewer: 'alice',
  };
  const time = { seconds: '1797031941', nanos: 403743000 };
  const events = [
    {
      eventId: '1',
      eventType: 1,
      eventTime: time,
      metadata: { principal: { type: 'jwt', name: 'requester' } },
      type: 'workflow-execution-started',
      attributes: {},
    },
    {
      eventId: '9',
      eventType: 41,
      eventTime: time,
      metadata: {},
      type: 'workflow-execution-update-accepted',
      attributes: {
        protocolInstanceId: updateId,
        acceptedRequest: {
          meta: { updateId, identity: 'host' },
          input: {
            name: approvalMessageNames.decide,
            args: { payloads: [payload(decision)] },
          },
        },
      },
    },
    {
      eventId: '10',
      eventType: 43,
      eventTime: time,
      metadata: {},
      type: 'workflow-execution-update-completed',
      attributes: {
        meta: { updateId },
        acceptedEventId: '9',
        outcome: {
          success: {
            payloads: [payload({ ...decision, decidedAt: 1797031941398 })],
          },
        },
      },
    },
    {
      eventId: '11',
      eventType: 41,
      eventTime: time,
      metadata: {},
      type: 'workflow-execution-update-accepted',
      attributes: {
        acceptedRequest: {
          meta: { updateId: 'unrelated' },
          input: { name: 'somethingElse', args: { payloads: [] } },
        },
      },
    },
    {
      eventId: '12',
      eventType: 20,
      eventTime: time,
      metadata: { principal: { type: 'jwt', name: 'operator' } },
      type: 'workflow-execution-cancel-requested',
      attributes: {},
    },
    {
      eventId: '13',
      eventType: 21,
      eventTime: time,
      metadata: {},
      type: 'workflow-execution-canceled',
      attributes: {},
    },
  ].map((event) => historyEventSchema.parse(event));

  const audit = await approvalAuditFromHistory(events, {
    namespace: 'default',
    workflowId: 'approval',
  });
  assert.deepEqual(
    audit.map((entry) => entry.kind),
    [
      'requested',
      'decision-accepted',
      'decision-completed',
      'cancellation-requested',
      'closed',
    ],
  );
  const [requested, accepted, completed, cancellation] = audit;
  assert.ok(requested?.kind === 'requested');
  assert.deepEqual(requested.principal, { type: 'jwt', name: 'requester' });
  assert.equal(requested.at, 1797031941403);
  assert.ok(accepted?.kind === 'decision-accepted');
  assert.equal(accepted.decision?.reviewer, 'alice');
  assert.ok(completed?.kind === 'decision-completed');
  assert.equal(completed.receipt?.decidedAt, 1797031941398);
  assert.ok(cancellation?.kind === 'cancellation-requested');
  assert.equal(cancellation.principal?.name, 'operator');
});
