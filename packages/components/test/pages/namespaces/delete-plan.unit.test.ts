import { describe, expect, test } from 'vitest';
import type { OperationPlan } from 'temporal-web';
import { describeDeletePlan } from '../../../src/pages/namespaces/operations.js';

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
  test('leads with the resource and the state the plan recorded', () => {
    const { items } = describeDeletePlan(plan(1));
    expect(items.slice(0, 2)).toEqual([
      { term: 'Resource', definition: 'namespace lab' },
      { term: 'State', definition: 'Registered' },
    ]);
  });

  test('omits the state when the plan recorded none or an unknown one', () => {
    for (const code of [undefined, 99]) {
      expect(
        describeDeletePlan(plan(code)).items.map((item) => item.term),
      ).not.toContain('State');
    }
  });

  test('adds the irreversibility after the limits the plan carries', () => {
    expect(describeDeletePlan(plan(2)).limitations).toEqual([
      'Apply is not atomic.',
      'Deleting a namespace cannot be undone.',
    ]);
  });
});
