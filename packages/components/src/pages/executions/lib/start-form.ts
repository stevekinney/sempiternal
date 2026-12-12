// The Start workflow form. With an application manifest the host declares each workflow type, the
// task queues it may run on and a JSON Schema for its start arguments, so the form has one field
// per argument and checks it before anything is sent. Without a manifest the form asks for plain
// inputs and checks nothing; the raw JSON path sends arguments exactly as written.
import { bytesToBase64, type WireValue } from 'sempiternal-web';

/** The subset of a draft-07 JSON Schema the form reads. Anything it does not know is not checked. */
export type JsonSchema = {
  type?: string | string[];
  title?: string;
  description?: string;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  enum?: unknown[];
  examples?: unknown[];
  default?: unknown;
  items?: JsonSchema | JsonSchema[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  minItems?: number;
  maxItems?: number;
};

export type FieldKind =
  'text' | 'number' | 'integer' | 'boolean' | 'choice' | 'json';

export type StartField = {
  /** A stable key for the field: its position in the argument array. */
  name: string;
  index: number;
  label: string;
  description?: string;
  pattern?: string;
  example?: string;
  kind: FieldKind;
  required: boolean;
  choices?: string[];
  schema: JsonSchema;
};

const isSchema = (value: unknown): value is JsonSchema =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function typeOf(schema: JsonSchema): string | undefined {
  const { type } = schema;
  if (Array.isArray(type)) return type.find((entry) => entry !== 'null');
  return type;
}

function kindOf(schema: JsonSchema): FieldKind {
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return 'choice';
  switch (typeOf(schema)) {
    case 'string':
      return 'text';
    case 'number':
      return 'number';
    case 'integer':
      return 'integer';
    case 'boolean':
      return 'boolean';
    default:
      return 'json';
  }
}

/**
 * One field per argument of a tuple schema. A schema that is not a tuple (a list of one shape, or
 * nothing at all) has no fields to draw, and the form asks for the arguments as JSON instead.
 */
export function startFields(schema: unknown): StartField[] | undefined {
  if (!isSchema(schema) || !Array.isArray(schema.items)) return undefined;
  const required = schema.minItems ?? 0;
  return schema.items.filter(isSchema).map((item, index) => {
    const kind = kindOf(item);
    const example = item.examples?.[0] ?? item.default;
    return {
      name: `argument-${index + 1}`,
      index,
      label: item.title ?? `Argument ${index + 1}`,
      ...(item.description === undefined
        ? {}
        : { description: item.description }),
      ...(item.pattern === undefined ? {} : { pattern: item.pattern }),
      ...(example === undefined
        ? {}
        : {
            example:
              typeof example === 'string' ? example : JSON.stringify(example),
          }),
      kind,
      required: index < required,
      ...(kind === 'choice'
        ? { choices: (item.enum ?? []).map((choice) => String(choice)) }
        : {}),
      schema: item,
    };
  });
}

function matches(pattern: string, value: string): boolean {
  try {
    return new RegExp(pattern, 'u').test(value);
  } catch {
    // A pattern this browser cannot compile is the server's to check.
    return true;
  }
}

/** A sentence for the first way a parsed value breaks its schema, or undefined when it passes. */
export function checkValue(
  schema: JsonSchema,
  value: unknown,
  label: string,
): string | undefined {
  if (Array.isArray(schema.enum) && !schema.enum.some((one) => one === value))
    return `${label} must be one of ${schema.enum.map(String).join(', ')}`;
  switch (typeOf(schema)) {
    case 'string': {
      if (typeof value !== 'string') return `${label} must be text`;
      if (schema.minLength !== undefined && value.length < schema.minLength)
        return `${label} must be at least ${schema.minLength} characters`;
      if (schema.maxLength !== undefined && value.length > schema.maxLength)
        return `${label} must be at most ${schema.maxLength} characters`;
      if (schema.pattern !== undefined && !matches(schema.pattern, value))
        return `${label} must match ${schema.pattern}`;
      return undefined;
    }
    case 'number':
    case 'integer': {
      if (typeof value !== 'number' || !Number.isFinite(value))
        return `${label} must be a number`;
      if (typeOf(schema) === 'integer' && !Number.isInteger(value))
        return `${label} must be a whole number`;
      if (schema.minimum !== undefined && value < schema.minimum)
        return `${label} must be at least ${schema.minimum}`;
      if (schema.maximum !== undefined && value > schema.maximum)
        return `${label} must be at most ${schema.maximum}`;
      return undefined;
    }
    case 'boolean':
      return typeof value === 'boolean'
        ? undefined
        : `${label} must be true or false`;
    case 'array':
      return Array.isArray(value) ? undefined : `${label} must be a JSON array`;
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value))
        return `${label} must be a JSON object`;
      for (const key of schema.required ?? [])
        if (!Object.hasOwn(value, key))
          return `${label} needs the field ${key}`;
      for (const [key, property] of Object.entries(schema.properties ?? {})) {
        if (!Object.hasOwn(value, key) || !isSchema(property)) continue;
        const problem = checkValue(
          property,
          (value as Record<string, unknown>)[key],
          `${label}.${key}`,
        );
        if (problem !== undefined) return problem;
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

export type ParsedField =
  | { ok: true; value: unknown; omitted: boolean }
  | { ok: false; problem: string };

/** What a typed value becomes for its field, or the sentence that says why it is not acceptable. */
export function parseField(field: StartField, text: string): ParsedField {
  const trimmed = text.trim();
  if (trimmed === '') {
    return field.required
      ? { ok: false, problem: `${field.label} is required` }
      : { ok: true, value: undefined, omitted: true };
  }
  let value: unknown;
  switch (field.kind) {
    case 'text':
      // A text argument is sent as typed, spaces included.
      value = text;
      break;
    case 'number':
    case 'integer':
      value = Number(trimmed);
      break;
    case 'boolean':
      if (trimmed !== 'true' && trimmed !== 'false')
        return { ok: false, problem: `${field.label} must be true or false` };
      value = trimmed === 'true';
      break;
    case 'choice':
      value = (field.schema.enum ?? []).find((one) => String(one) === trimmed);
      if (value === undefined)
        return {
          ok: false,
          problem: `${field.label} must be one of ${(field.choices ?? []).join(', ')}`,
        };
      break;
    case 'json':
      try {
        value = JSON.parse(trimmed);
      } catch {
        return { ok: false, problem: `${field.label} is not valid JSON` };
      }
      break;
  }
  const problem = checkValue(field.schema, value, field.label);
  return problem === undefined
    ? { ok: true, value, omitted: false }
    : { ok: false, problem };
}

export type FieldCheck =
  | { ok: true; values: unknown[] }
  | { ok: false; problems: Record<string, string> };

/** Checks every field. Nothing is sent unless this says `ok`, and an omitted trailing argument is left off. */
export function checkFields(
  fields: readonly StartField[],
  texts: Readonly<Record<string, string>>,
): FieldCheck {
  const problems: Record<string, string> = {};
  const values: unknown[] = [];
  let gap = false;
  for (const field of fields) {
    const parsed = parseField(field, texts[field.name] ?? '');
    if (!parsed.ok) {
      problems[field.name] = parsed.problem;
      continue;
    }
    if (parsed.omitted) {
      gap = true;
      continue;
    }
    if (gap) {
      problems[field.name] =
        `${field.label} needs the arguments before it, because arguments go by position`;
      continue;
    }
    values.push(parsed.value);
  }
  return Object.keys(problems).length === 0
    ? { ok: true, values }
    : { ok: false, problems };
}

/** The sentence for text that is not a JSON array, or undefined when it is one. */
export function argumentsProblem(text: string): string | undefined {
  try {
    return Array.isArray(JSON.parse(text))
      ? undefined
      : 'Arguments are a JSON array, such as ["ord-064"]';
  } catch {
    return 'That is not valid JSON';
  }
}

/**
 * Each element of a JSON array as one `json/plain` payload, which is the wire form the gateway
 * accepts without checking the arguments against a manifest.
 */
export function wireArguments(text: string): {
  encoding: 'wire';
  payloads: { metadata: Record<string, string>; data: string }[];
} {
  const encode = (value: string) =>
    bytesToBase64(new TextEncoder().encode(value));
  const elements = JSON.parse(text) as WireValue[];
  return {
    encoding: 'wire',
    payloads: elements.map((element) => ({
      metadata: { encoding: encode('json/plain') },
      data: encode(JSON.stringify(element)),
    })),
  };
}

/** A request id and, when none was typed, a workflow id that names its type and cannot repeat. */
export function newIdentity(workflowType: string): {
  requestId: string;
  workflowId: string;
} {
  const requestId = crypto.randomUUID();
  return { requestId, workflowId: `${workflowType}-${requestId.slice(0, 8)}` };
}

/** What a sent start was, for the notice that says it was sent. */
export type StartSummary = {
  workflowType: string;
  taskQueue: string;
  workflowId: string;
  /** How the arguments were checked before they were sent. */
  checked: 'manifest' | 'raw' | 'plain';
};
