import { describe, expect, it } from 'vitest';
import {
  attributeEntries,
  attributeTypeOf,
  operatorsByType,
  referencedAttributes,
  unreportedAttributes,
} from '../../../src/pages/executions/lib/query-clauses.js';

describe('operators by attribute type', () => {
  it('gives every type the operators that suit it', () => {
    expect(operatorsByType.keyword.map((entry) => entry.value)).toEqual([
      '=',
      '!=',
      'IN',
      'NOT IN',
      'STARTS_WITH',
      'IS NULL',
      'IS NOT NULL',
    ]);
    expect(operatorsByType.boolean.map((entry) => entry.value)).toEqual([
      '=',
      '!=',
      'IS NULL',
      'IS NOT NULL',
    ]);
    expect(
      operatorsByType.double.some((entry) => entry.value === 'BETWEEN'),
    ).toBe(true);
    expect(
      operatorsByType.text.some((entry) => entry.value === 'STARTS_WITH'),
    ).toBe(false);
  });

  it('treats a type it does not know conservatively: is and is not only', () => {
    expect(operatorsByType.unknown.map((entry) => entry.value)).toEqual([
      '=',
      '!=',
    ]);
    expect(attributeTypeOf('something-new')).toBe('unknown');
    expect(attributeTypeOf('keyword')).toBe('keyword');
  });
});

describe('attributeEntries', () => {
  it('lists system attributes first and each group by name', () => {
    const entries = attributeEntries({
      systemAttributes: { WorkflowType: 'keyword', ExecutionStatus: 'keyword' },
      customAttributes: { Region: 'keyword', Legacy: 'unknown', Odd: 'weird' },
    });
    expect(
      entries.map((entry) => `${entry.scope}:${entry.name}:${entry.type}`),
    ).toEqual([
      'System:ExecutionStatus:keyword',
      'System:WorkflowType:keyword',
      'This namespace:Legacy:unknown',
      'This namespace:Odd:unknown',
      'This namespace:Region:keyword',
    ]);
  });
});

describe('referenced attributes', () => {
  it('reads names outside quoted strings', () => {
    expect(
      referencedAttributes(
        "WorkflowType = 'order' AND Region IN ('a = b') AND OrderTotal BETWEEN 1 AND 2 AND IsVip IS NULL",
      ).sort(),
    ).toEqual(['IsVip', 'OrderTotal', 'Region', 'WorkflowType']);
  });

  it('names the attributes the namespace does not report, ignoring case', () => {
    expect(
      unreportedAttributes("Imaginary = 'x' AND workflowtype = 'order'", [
        'WorkflowType',
      ]),
    ).toEqual(['Imaginary']);
    expect(unreportedAttributes('', ['WorkflowType'])).toEqual([]);
  });
});
