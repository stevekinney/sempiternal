import { describe, expect, it } from 'vitest';
import {
  operatorsByType,
  type AttributeEntry,
} from '../../../src/pages/executions/lib/query-clauses.js';
import {
  catalogFor,
  chipsOf,
  fullText,
  hasTopLevelOr,
  isRejected,
  parseQuery,
  predicateFrom,
  serializeParts,
  statusLabel,
  valueText,
  validate,
  type Catalog,
  type Predicate,
} from '../../../src/pages/executions/lib/query-parts.js';

const reported: AttributeEntry[] = [
  { name: 'OrderTotal', type: 'double', scope: 'This namespace' },
  { name: 'Region', type: 'keyword', scope: 'This namespace' },
  { name: 'IsVip', type: 'boolean', scope: 'This namespace' },
  { name: 'Legacy', type: 'unknown', scope: 'This namespace' },
  { name: 'Notes', type: 'text', scope: 'This namespace' },
];
const catalog: Catalog = catalogFor(reported);

const operatorOf = (type: keyof typeof operatorsByType, value: string) => {
  const found = operatorsByType[type].find((entry) => entry.value === value);
  if (found === undefined) throw new Error(`${type} has no ${value}`);
  return found;
};
const roundTrip = (query: string) =>
  serializeParts(catalog, parseQuery(catalog, query).parts);

describe('the catalog a query is read against', () => {
  it('falls back to the system attributes until the namespace list is known', () => {
    expect(catalogFor(undefined).map((entry) => entry.name)).toContain(
      'StartTime',
    );
    expect(catalogFor([]).map((entry) => entry.name)).toContain(
      'ExecutionStatus',
    );
  });

  it('keeps the namespace list and adds the system attributes it left out', () => {
    const names = catalog.map((entry) => entry.name);
    expect(names).toContain('OrderTotal');
    expect(names).toContain('StartTime');
  });
});

describe('parsing a query into parts', () => {
  it('reads each AND part as a predicate with its operator and values', () => {
    const { parts } = parseQuery(
      catalog,
      "ExecutionStatus IN ('Failed', 'TimedOut') AND OrderTotal BETWEEN 100 AND 400.5 AND Region STARTS_WITH 'eu'",
    );
    expect(parts.map((part) => part.kind)).toEqual([
      'predicate',
      'predicate',
      'predicate',
    ]);
    expect(parts[0]).toMatchObject({
      attribute: 'ExecutionStatus',
      operator: 'IN',
      values: ['Failed', 'TimedOut'],
    });
    expect(parts[1]).toMatchObject({
      attribute: 'OrderTotal',
      operator: 'BETWEEN',
      values: ['100', '400.5'],
    });
  });

  it('spells the attribute as the catalog does', () => {
    const { parts } = parseQuery(catalog, "workflowtype = 'order'");
    expect(parts[0]).toMatchObject({ attribute: 'WorkflowType' });
  });

  it('keeps a part it cannot draw as a raw part, and a top-level OR as one raw part', () => {
    expect(
      parseQuery(catalog, "(A = 1 OR B = 2) AND WorkflowType = 'order'").parts,
    ).toMatchObject([{ kind: 'raw' }, { kind: 'predicate' }]);
    expect(
      parseQuery(catalog, "WorkflowType = 'a' OR WorkflowType = 'b'").parts,
    ).toMatchObject([{ kind: 'raw' }]);
    expect(
      parseQuery(catalog, 'OrderTotal > 5 ORDER BY StartTime').parts,
    ).toMatchObject([{ kind: 'raw' }]);
  });

  it('refuses an operator the attribute type does not accept, and anything but is and is not on an unreported attribute', () => {
    expect(parseQuery(catalog, "Region > 'a'").parts[0]).toMatchObject({
      kind: 'raw',
    });
    expect(parseQuery(catalog, 'Imaginary > 3').parts[0]).toMatchObject({
      kind: 'raw',
    });
    expect(parseQuery(catalog, "Imaginary = 'x'").parts[0]).toMatchObject({
      kind: 'predicate',
    });
  });

  it('says an unbalanced quote or parenthesis is rejected and gives no parts', () => {
    expect(parseQuery(catalog, "WorkflowType = 'or")).toEqual({
      parts: [],
      rejected: true,
    });
    expect(isRejected("A = '1' AND (B = 2")).toBe(true);
    expect(isRejected("A = '1' AND (B = 2)")).toBe(false);
  });

  it('does not split on the AND inside a BETWEEN or inside a quote', () => {
    expect(
      parseQuery(catalog, "OrderTotal BETWEEN 1 AND 9 AND Region = 'a AND b'")
        .parts,
    ).toHaveLength(2);
  });
});

describe('the query a view run reports', () => {
  const effective =
    '(WorkflowType = \'order\' AND ExecutionStatus = \'Failed\') AND StartTime >= "2026-11-13T21:45:00.000Z" AND StartTime <= "2026-11-20T21:45:00.000Z"';

  it("reads double-quoted times and the view's own query inside its parentheses as chips", () => {
    const { parts } = parseQuery(catalog, effective);
    expect(parts.map((part) => part.kind)).toEqual([
      'predicate',
      'predicate',
      'predicate',
      'predicate',
    ]);
    expect(parts[2]).toMatchObject({
      attribute: 'StartTime',
      operator: '>=',
      values: ['2026-11-13T21:45:00.000Z'],
    });
    expect(chipsOf(catalog, parts).map((chip) => chip.kind)).toEqual([
      'type',
      'status',
      'predicate',
      'predicate',
    ]);
  });

  it('does not split on an AND or a parenthesis inside a double-quoted string', () => {
    expect(
      parseQuery(catalog, 'Region = "a AND (b" AND IsVip = true').parts,
    ).toHaveLength(2);
  });

  it('keeps a group that holds an OR as it is, and unwraps a group with none', () => {
    expect(
      parseQuery(catalog, "(Region = 'a' OR Region = 'b') AND IsVip = true")
        .parts,
    ).toMatchObject([{ kind: 'raw' }, { kind: 'predicate' }]);
    expect(
      parseQuery(catalog, "(Region = 'a') AND IsVip = true").parts,
    ).toMatchObject([{ kind: 'predicate' }, { kind: 'predicate' }]);
  });
});

describe('writing parts back', () => {
  it('writes the text a query had, so a catalog that arrives later never rewrites it', () => {
    for (const query of [
      "ExecutionStatus = 'Failed' AND OrderTotal > 400",
      "WorkflowType IN ('a', 'b') AND Region IS NOT NULL",
      "Legacy = 100 AND workflowid = 'x'",
      "(A = 1 OR B = 2) AND WorkflowType = 'order'",
    ]) {
      expect(roundTrip(query)).toBe(query);
      // A catalog with no namespace attributes reads the same text and writes it back unchanged.
      expect(
        serializeParts(
          catalogFor(undefined),
          parseQuery(catalogFor(undefined), query).parts,
        ),
      ).toBe(query);
    }
  });

  it('writes a predicate a chip made from its fields, quoting by type', () => {
    const made: Predicate[] = [
      predicateFrom(
        'Region',
        'keyword',
        operatorOf('keyword', '='),
        "eu-w'est",
        '',
        [],
      ),
      predicateFrom(
        'OrderTotal',
        'double',
        operatorOf('double', '>='),
        ' 12.5 ',
        '',
        [],
      ),
      predicateFrom(
        'IsVip',
        'boolean',
        operatorOf('boolean', '='),
        'true',
        '',
        [],
      ),
      predicateFrom(
        'OrderTotal',
        'double',
        operatorOf('double', 'BETWEEN'),
        '1',
        '9',
        [],
      ),
      predicateFrom('Region', 'keyword', operatorOf('keyword', 'IN'), '', '', [
        'a',
        'b',
      ]),
      predicateFrom(
        'Region',
        'keyword',
        operatorOf('keyword', 'IS NULL'),
        '',
        '',
        [],
      ),
    ];
    expect(serializeParts(catalog, made)).toBe(
      "Region = 'eu-w\\'est' AND OrderTotal >= 12.5 AND IsVip = true AND OrderTotal BETWEEN 1 AND 9 AND Region IN ('a', 'b') AND Region IS NULL",
    );
  });

  it('wraps only the part that holds an OR when another part is appended', () => {
    const parsed = parseQuery(catalog, 'A = 1 OR B = 2').parts;
    const appended = [
      ...parsed,
      predicateFrom(
        'Region',
        'keyword',
        operatorOf('keyword', '='),
        'x',
        '',
        [],
      ),
    ];
    expect(serializeParts(catalog, appended)).toBe(
      "(A = 1 OR B = 2) AND Region = 'x'",
    );
    expect(hasTopLevelOr('(A = 1 OR B = 2)')).toBe(false);
  });
});

describe('chips', () => {
  it('draws one chip per predicate in query order, folding Status and Type, and gathers raw parts into one Custom query chip', () => {
    const chips = chipsOf(
      catalog,
      parseQuery(
        catalog,
        "OrderTotal > 400 AND ExecutionStatus IN ('Failed', 'TimedOut') AND (A = 1 OR B = 2) AND WorkflowType = 'order'",
      ).parts,
    );
    expect(chips.map((chip) => chip.kind)).toEqual([
      'predicate',
      'status',
      'type',
      'custom',
    ]);
    expect(chips[3]).toMatchObject({ text: '(A = 1 OR B = 2)' });
  });

  it('gives two predicates on one attribute a chip each', () => {
    const chips = chipsOf(
      catalog,
      parseQuery(catalog, 'OrderTotal > 400 AND OrderTotal < 900').parts,
    );
    expect(chips.map((chip) => chip.kind)).toEqual(['predicate', 'predicate']);
    expect(new Set(chips.map((chip) => 'key' in chip && chip.key)).size).toBe(
      2,
    );
  });

  it('reads a value in words, with a time in UTC and a long list counted', () => {
    const [first, second, third] = parseQuery(
      catalog,
      "OrderTotal >= 5 AND StartTime > '2026-11-25T14:02:00Z' AND Region IN ('a', 'b', 'c', 'd')",
    ).parts as Predicate[];
    expect(valueText(catalog, first!)).toBe('is at least 5');
    expect(valueText(catalog, second!)).toBe('after Nov 25, 14:02 UTC');
    expect(valueText(catalog, third!)).toBe('is one of 4 values');
    expect(fullText(catalog, third!)).toContain('a, b, c, d');
    expect(statusLabel('TimedOut')).toBe('Timed out');
  });
});

describe('validation', () => {
  it('names the problem under the field it belongs to', () => {
    expect(
      validate('keyword', operatorOf('keyword', '='), '  ', '', []),
    ).toEqual({
      field: 'first',
      message: 'Enter a value.',
    });
    expect(
      validate('integer', operatorOf('integer', '='), '1.5', '', []),
    ).toEqual({
      field: 'first',
      message: 'Enter a whole number, such as 100.',
    });
    expect(
      validate('double', operatorOf('double', 'BETWEEN'), '9', '1', []),
    ).toEqual({
      field: 'first',
      message: 'The first number must not be above the second.',
    });
    expect(validate('boolean', operatorOf('boolean', '='), '', '', [])).toEqual(
      {
        field: 'choice',
        message: 'Choose true or false.',
      },
    );
    expect(
      validate('keyword', operatorOf('keyword', 'IN'), '', '', []),
    ).toEqual({
      field: 'list',
      message: 'Enter at least one value.',
    });
    expect(
      validate('datetime', operatorOf('datetime', '>'), 'next week', '', []),
    ).toMatchObject({ field: 'first' });
  });

  it('accepts a value that suits the type and a test that needs none', () => {
    expect(
      validate('double', operatorOf('double', '='), '4.5', '', []),
    ).toBeUndefined();
    expect(
      validate('keyword', operatorOf('keyword', 'IS NULL'), '', '', []),
    ).toBeUndefined();
    expect(
      validate(
        'datetime',
        operatorOf('datetime', '>'),
        '2026-11-19T00:00:00Z',
        '',
        [],
      ),
    ).toBeUndefined();
  });
});
