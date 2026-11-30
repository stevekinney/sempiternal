import { describe, expect, test } from 'vitest';
import {
  archivalAddress,
  archivalRequest,
  attributeRows,
  canSwitchArchival,
  hasUnknownType,
  ruleRow,
  unreadRule,
} from '../../../src/pages/namespace-settings/lib/settings-facts.js';
import {
  deleteRuleRequest,
  removeAttributeRequest,
} from '../../../src/pages/namespace-settings/lib/settings-requests.js';
import type {
  NamespaceDescription,
  WorkflowRule,
} from '../../../src/pages/namespace-settings/operations.js';

const described = (
  archival: { state: 'enabled' | 'disabled'; uri?: string },
  owner = 'platform@example.com',
): NamespaceDescription =>
  ({
    namespaceInfo: {
      id: 'ns',
      name: 'default',
      description: 'The default namespace.',
      ownerEmail: owner,
      state: 'registered',
      stateCode: 1,
    },
    isGlobal: false,
    historyArchival: { ...archival, stateCode: 1 },
    visibilityArchival: { state: 'disabled', stateCode: 1 },
    observation: {},
  }) as never;

describe('attribute rows', () => {
  test('are sorted by name and keep the type the server reported', () => {
    expect(attributeRows({ Zeta: 'keyword', Alpha: 'unknown' })).toEqual([
      { id: 'Alpha', name: 'Alpha', type: 'unknown' },
      { id: 'Zeta', name: 'Zeta', type: 'keyword' },
    ]);
  });
  test('an unknown type is found, and its absence too', () => {
    expect(hasUnknownType(attributeRows({ A: 'unknown' }))).toBe(true);
    expect(hasUnknownType(attributeRows({ A: 'keyword' }))).toBe(false);
  });
});

describe('the archival request', () => {
  test('turning archival on carries the reported address, the description and the owner', () => {
    expect(
      archivalRequest(
        'default',
        described({ state: 'disabled', uri: 'file:///archive' }),
        true,
      ),
    ).toEqual({
      namespace: 'default',
      description: 'The default namespace.',
      ownerEmail: 'platform@example.com',
      historyArchival: { state: 'enabled', uri: 'file:///archive' },
    });
  });
  test('turning archival off needs no address', () => {
    expect(
      archivalRequest(
        'default',
        described({ state: 'enabled', uri: 'file:///archive' }),
        false,
      ).historyArchival,
    ).toEqual({ state: 'disabled' });
  });
  test('an owner the contract refuses, and an empty one, are left out and never sent as they are', () => {
    for (const owner of ['', 'not an address'])
      expect(
        archivalRequest(
          'default',
          described({ state: 'disabled', uri: 'file:///archive' }, owner),
          true,
        ),
      ).not.toHaveProperty('ownerEmail');
  });
  test('no request ever carries a retention', () => {
    expect(
      archivalRequest(
        'default',
        described({ state: 'disabled', uri: 'file:///archive' }),
        true,
      ),
    ).not.toHaveProperty('retention');
  });
  test('archival can be switched on only with an address, and off whenever it is on', () => {
    expect(canSwitchArchival(described({ state: 'disabled' }))).toBe(false);
    expect(
      canSwitchArchival(described({ state: 'disabled', uri: 'file:///a' })),
    ).toBe(true);
    expect(canSwitchArchival(described({ state: 'enabled' }))).toBe(true);
    expect(archivalAddress(described({ state: 'disabled', uri: '' }))).toBe(
      undefined,
    );
  });
});

describe('rule rows', () => {
  const rule = (overrides: Partial<WorkflowRule> = {}): WorkflowRule =>
    ({
      id: 'pause-flaky',
      description: '',
      trigger: { type: 'activity-start', predicate: "ActivityType = 'a'" },
      actions: [{ type: 'pause-activity' }],
      observation: {},
      ...overrides,
    }) as never;
  test('read the trigger, the action and the expiry from the described rule', () => {
    expect(
      ruleRow(rule({ expiresAt: { seconds: '1798675200', nanos: 0 } })),
    ).toEqual({
      id: 'pause-flaky',
      when: { kind: 'activity-start', predicate: "ActivityType = 'a'" },
      effect: 'Pause the activity',
      expires: 'Dec 31, 2026, 00:00 UTC',
    });
  });
  test('a trigger and an action the toolkit does not name say so, and a rule with no expiry does not expire', () => {
    const row = ruleRow(
      rule({
        trigger: { type: 'unknown', observation: {} },
        actions: [{ type: 'unknown', observation: {} }],
      } as never),
    );
    expect(row.when).toEqual({ kind: 'unknown' });
    expect(row.effect).toBe('An action this toolkit does not name');
    expect(row.expires).toBe('Does not expire');
  });
  test('a rule that could not be described is listed with its code', () => {
    expect(unreadRule('r', 'FORBIDDEN')).toMatchObject({
      id: 'r',
      when: { kind: 'unread', code: 'FORBIDDEN' },
      effect: 'Not reported',
    });
  });
});

describe('the reviewed requests', () => {
  test('a removal names the namespace and exactly one attribute', () => {
    expect(removeAttributeRequest('default', 'CustomerId')).toEqual({
      operation: 'namespace.remove-search-attributes',
      input: { namespace: 'default', attributes: ['CustomerId'] },
    });
  });
  test('a rule delete names the namespace and the rule', () => {
    expect(deleteRuleRequest('default', 'pause-flaky')).toEqual({
      operation: 'workflow-rule.delete',
      input: { namespace: 'default', ruleId: 'pause-flaky' },
    });
  });
});
