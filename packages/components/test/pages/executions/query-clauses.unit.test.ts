import { describe, expect, it } from 'vitest';
import {
  attributeEntries,
  attributeTypeOf,
  clause,
  clauseProblem,
  operatorsByType,
  referencedAttributes,
  unreportedAttributes,
} from '../../../src/pages/executions/lib/query-clauses.js';

const operatorOf = (type: keyof typeof operatorsByType, value: string) => {
  const found = operatorsByType[type].find((entry) => entry.value === value);
  if (found === undefined) throw new Error(`${type} has no ${value}`);
  return found;
};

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

describe('clause', () => {
  it('quotes text and keywords, escaping the quote and the backslash', () => {
    expect(
      clause('Region', 'keyword', operatorOf('keyword', '='), "eu-w'est", ''),
    ).toBe("Region = 'eu-w\\'est'");
    expect(
      clause('Path', 'keyword', operatorOf('keyword', '='), 'a\\b', ''),
    ).toBe("Path = 'a\\\\b'");
  });

  it('leaves numbers and booleans bare', () => {
    expect(
      clause('OrderTotal', 'double', operatorOf('double', '>='), ' 12.5 ', ''),
    ).toBe('OrderTotal >= 12.5');
    expect(
      clause('IsVip', 'boolean', operatorOf('boolean', '='), 'true', ''),
    ).toBe('IsVip = true');
  });

  it('builds a range and a list', () => {
    expect(
      clause('OrderTotal', 'double', operatorOf('double', 'BETWEEN'), '1', '9'),
    ).toBe('OrderTotal BETWEEN 1 AND 9');
    expect(
      clause('Region', 'keyword', operatorOf('keyword', 'IN'), 'a, b ,c', ''),
    ).toBe("Region IN ('a', 'b', 'c')");
  });

  it('builds a null test without a value and refuses a clause with a missing value', () => {
    expect(
      clause('Region', 'keyword', operatorOf('keyword', 'IS NULL'), '', ''),
    ).toBe('Region IS NULL');
    expect(
      clause('Region', 'keyword', operatorOf('keyword', '='), '  ', ''),
    ).toBeUndefined();
    expect(
      clause('OrderTotal', 'double', operatorOf('double', 'BETWEEN'), '1', ''),
    ).toBeUndefined();
  });
});

describe('clauseProblem', () => {
  it('names the first problem in a value', () => {
    const between = operatorOf('double', 'BETWEEN');
    expect(clauseProblem('double', between, '1', '')).toBe(
      'Enter both ends of the range',
    );
    expect(
      clauseProblem('keyword', operatorOf('keyword', 'IN'), ' , ', ''),
    ).toBe('Enter at least one value, separated by commas');
    expect(clauseProblem('keyword', operatorOf('keyword', '='), '', '')).toBe(
      'Enter a value',
    );
    expect(
      clauseProblem('integer', operatorOf('integer', '='), '1.5', ''),
    ).toBe('An integer is a whole number');
    expect(clauseProblem('double', operatorOf('double', '='), 'lots', '')).toBe(
      'Enter a number',
    );
    expect(
      clauseProblem('double', operatorOf('double', '='), '4.5', ''),
    ).toBeUndefined();
    expect(
      clauseProblem('keyword', operatorOf('keyword', 'IS NULL'), '', ''),
    ).toBeUndefined();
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
