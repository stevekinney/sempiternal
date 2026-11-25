// Builds one Visibility predicate from a Search Attribute, an operator that suits its type, and a
// value. A type decides which operators exist: a keyword can start with a prefix, a number can sit
// between two, a boolean can only be true or false, and an attribute of a type this page does not
// know gets the least, with its value sent as written.

export type AttributeType =
  | 'text'
  | 'keyword'
  | 'integer'
  | 'double'
  | 'boolean'
  | 'datetime'
  | 'keyword-list'
  | 'unknown';

export type AttributeEntry = {
  name: string;
  type: AttributeType;
  scope: 'System' | 'This namespace';
};

export const typeLabel: Record<AttributeType, string> = {
  text: 'Text',
  keyword: 'Keyword',
  integer: 'Integer',
  double: 'Double',
  boolean: 'Boolean',
  datetime: 'Datetime',
  'keyword-list': 'Keyword list',
  unknown: 'Unknown type',
};

export type Operator = {
  value: string;
  label: string;
  needs: 'one' | 'two' | 'list' | 'none';
};
const operator = (
  value: string,
  label: string,
  needs: Operator['needs'] = 'one',
): Operator => ({ value, label, needs });
const nulls = [
  operator('IS NULL', 'is not set', 'none'),
  operator('IS NOT NULL', 'is set', 'none'),
];
const comparisons = [
  operator('=', 'equals'),
  operator('!=', 'does not equal'),
  operator('>', 'is above'),
  operator('>=', 'is at least'),
  operator('<', 'is below'),
  operator('<=', 'is at most'),
  operator('BETWEEN', 'is between', 'two'),
];

export const operatorsByType: Record<AttributeType, Operator[]> = {
  keyword: [
    operator('=', 'is'),
    operator('!=', 'is not'),
    operator('IN', 'is one of', 'list'),
    operator('NOT IN', 'is none of', 'list'),
    operator('STARTS_WITH', 'starts with'),
    ...nulls,
  ],
  text: [
    operator('=', 'has the words'),
    operator('!=', 'does not have the words'),
    ...nulls,
  ],
  integer: [...comparisons, operator('IN', 'is one of', 'list'), ...nulls],
  double: [...comparisons, ...nulls],
  boolean: [operator('=', 'is'), operator('!=', 'is not'), ...nulls],
  datetime: [
    operator('>', 'is after'),
    operator('>=', 'is at or after'),
    operator('<', 'is before'),
    operator('<=', 'is at or before'),
    operator('BETWEEN', 'is between', 'two'),
    operator('=', 'is exactly'),
    ...nulls,
  ],
  'keyword-list': [
    operator('IN', 'includes one of', 'list'),
    operator('NOT IN', 'includes none of', 'list'),
    ...nulls,
  ],
  unknown: [operator('=', 'is'), operator('!=', 'is not')],
};

export const valueHint: Record<AttributeType, string> = {
  text: 'Words to find, such as late delivery',
  keyword: 'An exact value, such as eu-west',
  integer: 'A whole number, such as 100',
  double: 'A number, such as 400.50',
  boolean: 'true or false',
  datetime: 'A time, such as 2026-11-19T00:00:00Z',
  'keyword-list': 'A value in the list, such as 2026.11.13',
  unknown: 'Sent exactly as written',
};

const known = new Set<string>(Object.keys(typeLabel));

/** A type this page does not know is `unknown`, so its operators stay conservative. */
export function attributeTypeOf(reported: string): AttributeType {
  return known.has(reported) ? (reported as AttributeType) : 'unknown';
}

/** The attributes `namespace.search-attributes` reports: system ones first, each group by name. */
export function attributeEntries(reported: {
  systemAttributes: Record<string, string>;
  customAttributes: Record<string, string>;
}): AttributeEntry[] {
  const group = (
    attributes: Record<string, string>,
    scope: AttributeEntry['scope'],
  ) =>
    Object.entries(attributes)
      .sort(([left], [right]) => left.localeCompare(right, 'en'))
      .map(([name, type]) => ({ name, type: attributeTypeOf(type), scope }));
  return [
    ...group(reported.systemAttributes, 'System'),
    ...group(reported.customAttributes, 'This namespace'),
  ];
}

const quote = (type: AttributeType, value: string) =>
  type === 'integer' || type === 'double' || type === 'boolean'
    ? value.trim()
    : `'${value.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** The Visibility predicate for one attribute, operator and value; undefined while a value is missing. */
export function clause(
  name: string,
  type: AttributeType,
  chosen: Operator,
  first: string,
  second: string,
): string | undefined {
  if (chosen.needs === 'none') return `${name} ${chosen.value}`;
  if (!first.trim()) return undefined;
  if (chosen.needs === 'two')
    return second.trim()
      ? `${name} BETWEEN ${quote(type, first)} AND ${quote(type, second)}`
      : undefined;
  if (chosen.needs === 'list') {
    const parts = first
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    return parts.length
      ? `${name} ${chosen.value} (${parts.map((part) => quote(type, part)).join(', ')})`
      : undefined;
  }
  return `${name} ${chosen.value} ${quote(type, first)}`;
}

/** A sentence for the first problem in the value a clause would carry, or undefined when it can be built. */
export function clauseProblem(
  type: AttributeType,
  chosen: Operator,
  first: string,
  second: string,
): string | undefined {
  if (chosen.needs === 'none') return undefined;
  if (chosen.needs === 'two' && (!first.trim() || !second.trim()))
    return 'Enter both ends of the range';
  if (chosen.needs === 'list' && !first.split(',').some((part) => part.trim()))
    return 'Enter at least one value, separated by commas';
  if (!first.trim()) return 'Enter a value';
  const numbers = chosen.needs === 'list' ? first.split(',') : [first, second];
  const checked = chosen.needs === 'two' ? numbers : numbers.slice(0, 1);
  const values = (chosen.needs === 'list' ? numbers : checked)
    .map((part) => part.trim())
    .filter(Boolean);
  if (type === 'integer' && values.some((value) => !/^-?\d+$/.test(value)))
    return 'An integer is a whole number';
  if (
    (type === 'double' || type === 'integer') &&
    values.some((value) => !Number.isFinite(Number(value)))
  )
    return 'Enter a number';
  return undefined;
}

/**
 * The attribute names a query compares, read from outside its quoted strings: a name followed by
 * an operator. Names are matched exactly as written, so a query on an attribute the namespace does
 * not report can be named before the server answers.
 */
export function referencedAttributes(query: string): string[] {
  const stripped = query.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, "''");
  const names = new Set<string>();
  const pattern =
    /(?<![\w.])([A-Za-z_][A-Za-z0-9_]*)\s*(?:!=|>=|<=|=|>|<|\bNOT\s+IN\b|\bIN\b|\bBETWEEN\b|\bSTARTS_WITH\b|\bNOT\s+STARTS_WITH\b|\bIS\b)/gi;
  for (const match of stripped.matchAll(pattern)) {
    const name = match[1];
    if (name === undefined) continue;
    if (/^(?:and|or|not|in|is|between|null|starts_with)$/i.test(name)) continue;
    names.add(name);
  }
  return [...names];
}

/** The names a query uses that the namespace does not report, compared without regard to case. */
export function unreportedAttributes(
  query: string,
  reported: readonly string[],
): string[] {
  const reportedLower = new Set(reported.map((name) => name.toLowerCase()));
  return referencedAttributes(query).filter(
    (name) => !reportedLower.has(name.toLowerCase()),
  );
}
