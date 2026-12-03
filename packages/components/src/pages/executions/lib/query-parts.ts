// The Visibility query is the only filter state on the Executions page. The kinds, the chips, the
// add-filter flow and saved views all read it through `parseQuery` and write it back through
// `serializeParts`, so a chip is always a projection of the text in the query box.
//
// A query is split on its top-level AND (outside quotes and parentheses; the AND of a BETWEEN
// belongs to the BETWEEN). A part shaped `Name OPERATOR value`, with an operator its attribute's
// type accepts, is a predicate. Anything else is a raw part: a parenthesised group, an ORDER BY, an
// unknown operator. A query with an OR outside parentheses is one raw part, because AND binds
// tighter than OR and chips cannot be pulled out of it without changing what it means.
//
// The attribute list comes from the server, so every function that needs a type takes it as the
// `catalog`. A part keeps the text it was read from until a chip rewrites it, so a catalog that
// arrives later (or never) can change what a chip is called but never what the query says.
import {
  operatorsByType,
  type AttributeEntry,
  type AttributeType,
  type Operator,
} from './query-clauses.js';

export type Catalog = readonly AttributeEntry[];

export type Predicate = {
  kind: 'predicate';
  attribute: string;
  operator: string;
  values: string[];
  /** The text this was read from. A predicate a chip makes has none, and is written from its fields. */
  source?: string;
};
export type RawPart = { kind: 'raw'; text: string };
export type Part = Predicate | RawPart;

/**
 * The system attributes every Temporal server has. They type a query before the namespace's own
 * list has arrived (or when it cannot be read), so a chip does not change when the list lands.
 */
export const systemCatalog: Catalog = [
  { name: 'ExecutionStatus', type: 'keyword', scope: 'System' },
  { name: 'WorkflowType', type: 'keyword', scope: 'System' },
  { name: 'WorkflowId', type: 'keyword', scope: 'System' },
  { name: 'RunId', type: 'keyword', scope: 'System' },
  { name: 'TaskQueue', type: 'keyword', scope: 'System' },
  { name: 'ParentWorkflowId', type: 'keyword', scope: 'System' },
  { name: 'StartTime', type: 'datetime', scope: 'System' },
  { name: 'CloseTime', type: 'datetime', scope: 'System' },
  { name: 'ExecutionTime', type: 'datetime', scope: 'System' },
  { name: 'ExecutionDuration', type: 'integer', scope: 'System' },
  { name: 'HistoryLength', type: 'integer', scope: 'System' },
  { name: 'StateTransitionCount', type: 'integer', scope: 'System' },
];

/** The attributes a query is read against: the server's list, or the system ones until it is known. */
export function catalogFor(reported: Catalog | undefined): Catalog {
  if (reported === undefined || reported.length === 0) return systemCatalog;
  const named = new Set(reported.map((entry) => entry.name.toLowerCase()));
  return [
    ...reported,
    ...systemCatalog.filter((entry) => !named.has(entry.name.toLowerCase())),
  ];
}

/** The friendly name a chip uses where the attribute has one; every other attribute is shown as written. */
export const friendlyName: Readonly<Record<string, string>> = {
  ExecutionStatus: 'Status',
  WorkflowType: 'Type',
  StartTime: 'Started',
  WorkflowId: 'Workflow ID',
  TaskQueue: 'Task queue',
};
export const statusOptions = [
  { value: 'Running', label: 'Running' },
  { value: 'Completed', label: 'Completed' },
  { value: 'Failed', label: 'Failed' },
  { value: 'Canceled', label: 'Canceled' },
  { value: 'Terminated', label: 'Terminated' },
  { value: 'ContinuedAsNew', label: 'Continued as new' },
  { value: 'TimedOut', label: 'Timed out' },
] as const;
export const statusLabel = (value: string) =>
  statusOptions.find((item) => item.value.toLowerCase() === value.toLowerCase())
    ?.label ?? value;

export const attributeNamed = (catalog: Catalog, name: string) =>
  catalog.find((item) => item.name.toLowerCase() === name.toLowerCase());
const operatorFor = (
  type: AttributeType,
  value: string,
): Operator | undefined =>
  operatorsByType[type].find((item) => item.value === value);

// ---------------------------------------------------------------------------------------------
// Scanning

type Cut = { keyword: 'AND' | 'OR' | 'BETWEEN'; start: number; end: number };

/** Walks the text once, tracking quotes and parentheses, and says where the top-level keywords are. */
function scan(text: string): { balanced: boolean; cuts: Cut[] } {
  const cuts: Cut[] = [];
  let depth = 0;
  let quoted: string | undefined;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] ?? '';
    if (quoted !== undefined) {
      if (character === '\\') index += 1;
      else if (character === quoted) quoted = undefined;
      continue;
    }
    if (character === "'" || character === '"') quoted = character;
    else if (character === '(') depth += 1;
    else if (character === ')') {
      depth -= 1;
      if (depth < 0) return { balanced: false, cuts };
    } else if (
      depth === 0 &&
      /[A-Za-z]/.test(character) &&
      (index === 0 || /\W/.test(text[index - 1] ?? ''))
    ) {
      const word = /^(AND|OR|BETWEEN)(?![A-Za-z0-9_])/i.exec(text.slice(index));
      if (word?.[1] !== undefined)
        cuts.push({
          keyword: word[1].toUpperCase() as Cut['keyword'],
          start: index,
          end: index + word[1].length,
        });
    }
  }
  return { balanced: quoted === undefined && depth === 0, cuts };
}

/** Whether the text has an unclosed quote or parenthesis, which no server accepts. */
export const isRejected = (text: string) => !scan(text).balanced;
/** Whether the text has an OR outside any parentheses. */
export const hasTopLevelOr = (text: string) =>
  scan(text).cuts.some((cut) => cut.keyword === 'OR');

function splitTop(text: string): string[] {
  const { cuts } = scan(text);
  const parts: string[] = [];
  let from = 0;
  let betweenOpen = false;
  for (const cut of cuts) {
    if (cut.keyword === 'BETWEEN') betweenOpen = true;
    else if (cut.keyword === 'AND') {
      if (betweenOpen) {
        betweenOpen = false;
        continue;
      }
      parts.push(text.slice(from, cut.start));
      from = cut.end;
    }
  }
  parts.push(text.slice(from));
  return parts.map((part) => part.trim()).filter(Boolean);
}

// ---------------------------------------------------------------------------------------------
// Values

const unquote = (token: string) => {
  const trimmed = token.trim();
  const quote = trimmed.charAt(0);
  return (quote === "'" || quote === '"') &&
    trimmed.endsWith(quote) &&
    trimmed.length >= 2
    ? trimmed.slice(1, -1).replace(/\\(.)/g, '$1')
    : trimmed;
};
const literal = String.raw`('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[-+]?\d+(?:\.\d+)?|true|false)`;
const quote = (type: AttributeType, value: string) => {
  const trimmed = value.trim();
  return type === 'integer' || type === 'double' || type === 'boolean'
    ? trimmed
    : `'${trimmed.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
};

export function serializePredicate(
  catalog: Catalog,
  predicate: Predicate,
): string {
  if (predicate.source !== undefined) return predicate.source;
  const type = attributeNamed(catalog, predicate.attribute)?.type ?? 'unknown';
  const q = (value: string) => quote(type, value);
  const { attribute, operator, values } = predicate;
  if (operator === 'IS NULL' || operator === 'IS NOT NULL')
    return `${attribute} ${operator}`;
  if (operator === 'BETWEEN')
    return `${attribute} BETWEEN ${q(values[0] ?? '')} AND ${q(values[1] ?? '')}`;
  if (operator === 'IN' || operator === 'NOT IN')
    return `${attribute} ${operator} (${values.map(q).join(', ')})`;
  return `${attribute} ${operator} ${q(values[0] ?? '')}`;
}
export const serializePart = (catalog: Catalog, part: Part): string =>
  part.kind === 'predicate' ? serializePredicate(catalog, part) : part.text;

function parsePart(catalog: Catalog, text: string): Part {
  const raw: RawPart = { kind: 'raw', text };
  const name = String.raw`([A-Za-z_][\w.]*)`;
  const nulls = new RegExp(
    String.raw`^${name}\s+IS\s+(NOT\s+)?NULL$`,
    'i',
  ).exec(text);
  const between = new RegExp(
    String.raw`^${name}\s+BETWEEN\s+${literal}\s+AND\s+${literal}$`,
    'i',
  ).exec(text);
  const list = new RegExp(
    String.raw`^${name}\s+(NOT\s+IN|IN)\s*\((.*)\)$`,
    'is',
  ).exec(text);
  const starts = new RegExp(
    String.raw`^${name}\s+STARTS_WITH\s+${literal}$`,
    'i',
  ).exec(text);
  const simple = new RegExp(
    String.raw`^${name}\s*(!=|>=|<=|=|>|<)\s*${literal}$`,
    'i',
  ).exec(text);
  let predicate: Predicate | undefined;
  if (nulls?.[1] !== undefined)
    predicate = {
      kind: 'predicate',
      attribute: nulls[1],
      operator: nulls[2] ? 'IS NOT NULL' : 'IS NULL',
      values: [],
    };
  else if (
    between?.[1] !== undefined &&
    between[2] !== undefined &&
    between[3] !== undefined
  )
    predicate = {
      kind: 'predicate',
      attribute: between[1],
      operator: 'BETWEEN',
      values: [unquote(between[2]), unquote(between[3])],
    };
  else if (
    list?.[1] !== undefined &&
    list[2] !== undefined &&
    list[3] !== undefined
  ) {
    const items = splitTopCommas(list[3]);
    if (!items) return raw;
    predicate = {
      kind: 'predicate',
      attribute: list[1],
      operator: list[2].toUpperCase().replace(/\s+/g, ' '),
      values: items.map(unquote),
    };
  } else if (starts?.[1] !== undefined && starts[2] !== undefined)
    predicate = {
      kind: 'predicate',
      attribute: starts[1],
      operator: 'STARTS_WITH',
      values: [unquote(starts[2])],
    };
  else if (
    simple?.[1] !== undefined &&
    simple[2] !== undefined &&
    simple[3] !== undefined
  )
    predicate = {
      kind: 'predicate',
      attribute: simple[1],
      operator: simple[2],
      values: [unquote(simple[3])],
    };
  if (!predicate) return raw;
  predicate.source = text;
  const known = attributeNamed(catalog, predicate.attribute);
  if (known) {
    // The catalog spells the attribute; the query's own spelling would not match the server's.
    if (!operatorFor(known.type, predicate.operator)) return raw;
    return { ...predicate, attribute: known.name };
  }
  // An attribute the namespace does not report has no type: only is and is not are offered for it.
  return predicate.operator === '=' || predicate.operator === '!='
    ? predicate
    : raw;
}

function splitTopCommas(text: string): string[] | undefined {
  const items: string[] = [];
  let current = '';
  let quoted: string | undefined;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] ?? '';
    if (quoted !== undefined) {
      current += character;
      if (character === '\\') {
        index += 1;
        current += text[index] ?? '';
      } else if (character === quoted) quoted = undefined;
    } else if (character === "'" || character === '"') {
      quoted = character;
      current += character;
    } else if (character === ',') {
      items.push(current);
      current = '';
    } else current += character;
  }
  items.push(current);
  const trimmed = items.map((item) => item.trim());
  return trimmed.every((item) => new RegExp(`^${literal}$`, 'i').test(item))
    ? trimmed
    : undefined;
}

/**
 * The inside of a part that is one parenthesised group with no OR at its top level, such as the
 * `(query)` a view run wraps its own query in: `(A AND B)` says what `A AND B` says, so its clauses
 * can be chips. A group that holds an OR, or is only part of the text, is not unwrapped.
 */
function innerOf(text: string): string | undefined {
  if (!text.startsWith('(') || !text.endsWith(')')) return undefined;
  const inner = text.slice(1, -1);
  const info = scan(inner);
  // The first parenthesis must close at the very end, not earlier: `(A) AND (B)` is two groups.
  if (!info.balanced || info.cuts.some((cut) => cut.keyword === 'OR'))
    return undefined;
  return inner.trim() === '' ? undefined : inner;
}

function partsOf(catalog: Catalog, text: string): Part[] {
  return splitTop(text).flatMap((part) => {
    const inner = innerOf(part);
    return inner === undefined
      ? [parsePart(catalog, part)]
      : partsOf(catalog, inner);
  });
}

export type Parsed = { parts: Part[]; rejected: boolean };
export function parseQuery(catalog: Catalog, text: string): Parsed {
  const trimmed = text.trim();
  if (!trimmed) return { parts: [], rejected: false };
  const info = scan(trimmed);
  if (!info.balanced) return { parts: [], rejected: true };
  if (info.cuts.some((cut) => cut.keyword === 'OR'))
    return { parts: [{ kind: 'raw', text: trimmed }], rejected: false };
  return { parts: partsOf(catalog, trimmed), rejected: false };
}

/** Joins parts with AND. A raw part that holds an OR outside parentheses is wrapped, so appending never changes what it means. */
export function serializeParts(catalog: Catalog, parts: Part[]): string {
  const many = parts.length > 1;
  return parts
    .map((part) =>
      part.kind === 'raw' && many && hasTopLevelOr(part.text)
        ? `(${part.text})`
        : serializePart(catalog, part),
    )
    .join(' AND ');
}

// ---------------------------------------------------------------------------------------------
// Chips: a projection of the parts

export type Chip =
  | { kind: 'status'; values: string[]; index: number }
  | { kind: 'type'; values: string[]; index: number }
  | { kind: 'predicate'; key: string; index: number; predicate: Predicate }
  | { kind: 'custom'; key: string; indexes: number[]; text: string };

/** One chip per representable part, with the Status and Type clauses folded into their choice chips and every raw part gathered into one Custom query chip. */
export function chipsOf(catalog: Catalog, parts: Part[]): Chip[] {
  const chips: Chip[] = [];
  const seen: Record<string, number> = {};
  const rawIndexes: number[] = [];
  parts.forEach((part, index) => {
    if (part.kind === 'raw') return void rawIndexes.push(index);
    const positive = part.operator === '=' || part.operator === 'IN';
    if (
      part.attribute === 'ExecutionStatus' &&
      positive &&
      !chips.some((chip) => chip.kind === 'status')
    )
      return void chips.push({ kind: 'status', values: part.values, index });
    if (
      part.attribute === 'WorkflowType' &&
      positive &&
      !chips.some((chip) => chip.kind === 'type')
    )
      return void chips.push({ kind: 'type', values: part.values, index });
    const occurrence = (seen[part.attribute] = (seen[part.attribute] ?? 0) + 1);
    chips.push({
      kind: 'predicate',
      key: `${part.attribute}#${occurrence}`,
      index,
      predicate: part,
    });
  });
  if (rawIndexes.length)
    chips.push({
      kind: 'custom',
      key: 'custom-query',
      indexes: rawIndexes,
      text: rawIndexes
        .map((index) => {
          const part = parts[index];
          return part === undefined ? '' : serializePart(catalog, part);
        })
        .join(' AND '),
    });
  return chips;
}

const utc = (iso: string) => {
  const time = new Date(/Z$|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
  if (Number.isNaN(time.getTime())) return iso;
  const date = time.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const clock = time.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  });
  return `${date}, ${clock} UTC`;
};
export function valueText(catalog: Catalog, predicate: Predicate): string {
  const type = attributeNamed(catalog, predicate.attribute)?.type ?? 'unknown';
  const shown = (value: string) => (type === 'datetime' ? utc(value) : value);
  const started = predicate.attribute === 'StartTime';
  const operator = operatorFor(type, predicate.operator);
  const label = (
    operator?.label ?? (predicate.operator === '!=' ? 'is not' : 'is')
  ).replace(started ? /^is /i : /^$/, '');
  if (predicate.operator === 'IS NULL' || predicate.operator === 'IS NOT NULL')
    return label;
  if (predicate.operator === 'BETWEEN')
    return `${label} ${shown(predicate.values[0] ?? '')} and ${shown(predicate.values[1] ?? '')}`;
  if (predicate.operator === 'IN' || predicate.operator === 'NOT IN') {
    return predicate.values.length > 3
      ? `${label} ${predicate.values.length} values`
      : `${label} ${predicate.values.map(shown).join(', ')}`;
  }
  return `${label} ${shown(predicate.values[0] ?? '')}`;
}
export const chipLabel = (predicate: Predicate) =>
  friendlyName[predicate.attribute] ?? predicate.attribute;
/** The full value of a chip, for its tooltip, where `valueText` abbreviates a long list. */
export const fullText = (catalog: Catalog, predicate: Predicate) =>
  `${chipLabel(predicate)} ${valueText(catalog, predicate).replace(/\d+ values/, predicate.values.join(', '))}`;

// ---------------------------------------------------------------------------------------------
// Validation, shared by every path that makes a predicate

export type Problem = {
  field: 'first' | 'second' | 'list' | 'choice';
  message: string;
};
const whole = /^-?\d+$/;
const decimal = /^-?\d+(\.\d+)?$/;
const timeMessage = 'Enter a time such as 2026-11-19T00:00:00Z.';

export function validate(
  type: AttributeType,
  operator: Operator,
  first: string,
  second: string,
  list: string[],
): Problem | undefined {
  if (operator.needs === 'none') return undefined;
  const numeric = type === 'integer' || type === 'double';
  const numberMessage =
    type === 'integer'
      ? 'Enter a whole number, such as 100.'
      : 'Enter a number, such as 400.50.';
  const numberOk = (value: string) =>
    (type === 'integer' ? whole : decimal).test(value.trim());
  if (operator.needs === 'list') {
    if (!list.length)
      return { field: 'list', message: 'Enter at least one value.' };
    if (numeric && list.some((item) => !numberOk(item)))
      return { field: 'list', message: numberMessage };
    return undefined;
  }
  if (operator.needs === 'two') {
    if (!first.trim() || !second.trim())
      return {
        field: !first.trim() ? 'first' : 'second',
        message: 'Enter both ends of the range.',
      };
    if (numeric) {
      if (!numberOk(first)) return { field: 'first', message: numberMessage };
      if (!numberOk(second)) return { field: 'second', message: numberMessage };
      if (Number(first) > Number(second))
        return {
          field: 'first',
          message: 'The first number must not be above the second.',
        };
    }
    if (type === 'datetime') {
      if (!validTime(first)) return { field: 'first', message: timeMessage };
      if (!validTime(second)) return { field: 'second', message: timeMessage };
      if (toUtc(first) > toUtc(second))
        return {
          field: 'first',
          message: 'The first time must not be after the second.',
        };
    }
    return undefined;
  }
  if (type === 'boolean')
    return first === 'true' || first === 'false'
      ? undefined
      : { field: 'choice', message: 'Choose true or false.' };
  if (!first.trim()) {
    return {
      field: 'first',
      message:
        type === 'text'
          ? 'Enter the words to find.'
          : numeric
            ? numberMessage
            : type === 'datetime'
              ? timeMessage
              : 'Enter a value.',
    };
  }
  if (numeric && !numberOk(first))
    return { field: 'first', message: numberMessage };
  if (type === 'datetime' && !validTime(first))
    return { field: 'first', message: timeMessage };
  return undefined;
}
export const validTime = (value: string) =>
  !Number.isNaN(new Date(toUtc(value)).getTime()) &&
  /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d)?(\.\d+)?)?(Z)?$/.test(value.trim());
/** A time as written, read as UTC unless it names an offset. */
export const toUtc = (value: string) => {
  const trimmed = value.trim();
  const full = /^\d{4}-\d\d-\d\d$/.test(trimmed)
    ? `${trimmed}T00:00:00`
    : /T\d\d:\d\d$/.test(trimmed)
      ? `${trimmed}:00`
      : trimmed;
  return full.endsWith('Z') ? full : `${full}Z`;
};
export const timeText = (value: string) => toUtc(value).replace(/\.\d+Z$/, 'Z');

/** The predicate a form produces; the form has already passed `validate`. */
export function predicateFrom(
  attribute: string,
  type: AttributeType,
  operator: Operator,
  first: string,
  second: string,
  list: string[],
): Predicate {
  const base = {
    kind: 'predicate' as const,
    attribute,
    operator: operator.value,
  };
  const fix = (value: string) =>
    type === 'datetime' ? timeText(value) : value.trim();
  if (operator.needs === 'none') return { ...base, values: [] };
  if (operator.needs === 'list')
    return { ...base, values: list.map((item) => item.trim()) };
  if (operator.needs === 'two')
    return { ...base, values: [fix(first), fix(second)] };
  return { ...base, values: [fix(first)] };
}
