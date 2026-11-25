import { describe, expect, test } from 'vitest';
import type { OperationPlan } from 'temporal-web';
import {
  deletePlanCopy,
  describeDeletePlan,
} from '../../../src/pages/namespaces/operations.js';

function plan(stateCode: number | undefined): OperationPlan {
  return {
    version: 1,
    connectionId: 'local',
    request: { operation: 'namespace.delete', input: { namespace: 'lab' } },
    selection: { type: 'exact', count: 1 },
    preconditions: [
      {
        resource: {
          kind: 'namespace',
          connectionId: 'local',
          namespace: 'lab',
        },
        namespaceId: 'id-lab',
        ...(stateCode === undefined ? {} : { stateCode }),
      },
    ],
    preparedAt: 1,
    expiresAt: 2,
    limitations: ['Apply is not atomic.'],
    digest: 'd'.repeat(64),
  } as OperationPlan;
}

describe('describeDeletePlan', () => {
  test('shows the state and the lifetime, and no row that repeats the title or pads a single target', () => {
    const facts = describeDeletePlan(plan(1));
    expect(facts.items.map((item) => item.term)).toEqual(['State', 'Prepared']);
    expect(facts.items[0]).toEqual({ term: 'State', definition: 'Registered' });
    expect(facts.digest).toBe('d'.repeat(64));
  });

  test('omits the state when the plan recorded none or an unknown one', () => {
    for (const code of [undefined, 99]) {
      expect(
        describeDeletePlan(plan(code)).items.map((item) => item.term),
      ).not.toContain('State');
    }
  });

  test('keeps only the limits the plan carries, because the irreversibility is one of the effects', () => {
    expect(describeDeletePlan(plan(2)).limitations).toEqual([
      'Apply is not atomic.',
    ]);
    expect(deletePlanCopy('lab').effects).toContain('This cannot be undone.');
  });
});
