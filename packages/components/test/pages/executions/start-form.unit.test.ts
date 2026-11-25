import { describe, expect, it } from 'vitest';
import {
  argumentsProblem,
  checkFields,
  checkValue,
  newIdentity,
  parseField,
  startFields,
  wireArguments,
} from '../../../src/pages/executions/lib/start-form.js';

const schema = {
  type: 'array',
  items: [
    {
      type: 'string',
      title: 'Order ID',
      pattern: '^ord-[0-9]+$',
      examples: ['ord-064'],
    },
    { type: 'number', minimum: 0 },
    { type: 'boolean' },
    { type: 'string', enum: ['a', 'b'] },
    {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
  ],
  additionalItems: false,
  minItems: 3,
  maxItems: 5,
};

describe('start fields from a draft-07 tuple', () => {
  const fields = startFields(schema);

  it('has one field per argument, titled or numbered, required up to minItems', () => {
    expect(
      fields?.map((field) => [field.label, field.kind, field.required]),
    ).toEqual([
      ['Order ID', 'text', true],
      ['Argument 2', 'number', true],
      ['Argument 3', 'boolean', true],
      ['Argument 4', 'choice', false],
      ['Argument 5', 'json', false],
    ]);
    expect(fields?.[0]?.example).toBe('ord-064');
  });

  it('has no fields for a schema that is not a tuple', () => {
    expect(
      startFields({ type: 'array', items: { type: 'string' } }),
    ).toBeUndefined();
    expect(startFields(undefined)).toBeUndefined();
    expect(startFields({ type: 'array', items: [], maxItems: 0 })).toEqual([]);
  });
});

describe('checking a value against its schema', () => {
  it('checks text, numbers, booleans, enums and objects', () => {
    expect(checkValue({ type: 'string', pattern: '^a+$' }, 'b', 'X')).toBe(
      'X must match ^a+$',
    );
    expect(checkValue({ type: 'string', minLength: 3 }, 'ab', 'X')).toBe(
      'X must be at least 3 characters',
    );
    expect(checkValue({ type: 'string', maxLength: 1 }, 'ab', 'X')).toBe(
      'X must be at most 1 characters',
    );
    expect(checkValue({ type: 'integer' }, 1.5, 'X')).toBe(
      'X must be a whole number',
    );
    expect(checkValue({ type: 'number', maximum: 3 }, 4, 'X')).toBe(
      'X must be at most 3',
    );
    expect(checkValue({ type: 'boolean' }, 'yes', 'X')).toBe(
      'X must be true or false',
    );
    expect(checkValue({ enum: ['a'] }, 'b', 'X')).toBe('X must be one of a');
    expect(checkValue({ type: 'object', required: ['id'] }, {}, 'X')).toBe(
      'X needs the field id',
    );
    expect(
      checkValue(
        { type: 'object', properties: { id: { type: 'string' } } },
        { id: 4 },
        'X',
      ),
    ).toBe('X.id must be text');
    expect(
      checkValue({ type: 'string', pattern: '^a+$' }, 'aaa', 'X'),
    ).toBeUndefined();
  });

  it('leaves a pattern this browser cannot compile to the server', () => {
    expect(
      checkValue({ type: 'string', pattern: '(?<' }, 'x', 'X'),
    ).toBeUndefined();
  });
});

describe('parsing a typed field', () => {
  const [text, number, boolean, choice, json] = startFields(schema) ?? [];
  if (!text || !number || !boolean || !choice || !json)
    throw new Error('fields');

  it('sends text as typed and numbers as numbers', () => {
    expect(parseField(text, 'ord-1')).toEqual({
      ok: true,
      value: 'ord-1',
      omitted: false,
    });
    expect(parseField(number, ' 4.5 ')).toEqual({
      ok: true,
      value: 4.5,
      omitted: false,
    });
    expect(parseField(boolean, 'false')).toEqual({
      ok: true,
      value: false,
      omitted: false,
    });
    expect(parseField(choice, 'a')).toEqual({
      ok: true,
      value: 'a',
      omitted: false,
    });
    expect(parseField(json, '{"id":"x"}')).toEqual({
      ok: true,
      value: { id: 'x' },
      omitted: false,
    });
  });

  it('refuses what does not suit, and requires what is required', () => {
    expect(parseField(text, '')).toEqual({
      ok: false,
      problem: 'Order ID is required',
    });
    expect(parseField(number, 'lots')).toEqual({
      ok: false,
      problem: 'Argument 2 must be a number',
    });
    expect(parseField(choice, 'z')).toEqual({
      ok: false,
      problem: 'Argument 4 must be one of a, b',
    });
    expect(parseField(json, '{')).toEqual({
      ok: false,
      problem: 'Argument 5 is not valid JSON',
    });
    expect(parseField(choice, '')).toEqual({
      ok: true,
      value: undefined,
      omitted: true,
    });
  });
});

describe('checking every field', () => {
  const fields = startFields(schema) ?? [];

  it('collects the values in order and leaves a trailing optional argument off', () => {
    expect(
      checkFields(fields, {
        'argument-1': 'ord-1',
        'argument-2': '3',
        'argument-3': 'true',
      }),
    ).toEqual({ ok: true, values: ['ord-1', 3, true] });
  });

  it('refuses when any field fails and names each one, so nothing is sent', () => {
    const result = checkFields(fields, {
      'argument-1': 'order-1',
      'argument-2': 'x',
    });
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(Object.keys(result.problems)).toEqual([
        'argument-1',
        'argument-2',
        'argument-3',
      ]);
  });

  it('refuses an argument after a gap, because arguments go by position', () => {
    const result = checkFields(fields, {
      'argument-1': 'ord-1',
      'argument-2': '3',
      'argument-3': 'true',
      'argument-5': '{"id":"x"}',
    });
    expect(result.ok).toBe(false);
  });
});

describe('raw arguments', () => {
  it('requires a JSON array', () => {
    expect(argumentsProblem('[1]')).toBeUndefined();
    expect(argumentsProblem('{}')).toBe(
      'Arguments are a JSON array, such as ["ord-064"]',
    );
    expect(argumentsProblem('nope')).toBe('That is not valid JSON');
  });

  it('turns each element into one json/plain payload, keeping non-ASCII text intact', () => {
    const wire = wireArguments('["ünï", {"a": [1, 2]}]');
    expect(wire.encoding).toBe('wire');
    const decode = (value: string) =>
      new TextDecoder().decode(
        Uint8Array.from(atob(value), (c) => c.charCodeAt(0)),
      );
    expect(wire.payloads.map((entry) => decode(entry.data))).toEqual([
      '"ünï"',
      '{"a":[1,2]}',
    ]);
    expect(
      wire.payloads.map((entry) => decode(entry.metadata.encoding ?? '')),
    ).toEqual(['json/plain', 'json/plain']);
  });
});

describe('identity', () => {
  it('makes a request id and a workflow id that names its type, differently each time', () => {
    const one = newIdentity('order');
    const two = newIdentity('order');
    expect(one.workflowId).toMatch(/^order-[0-9a-f]{8}$/);
    expect(one.requestId).not.toBe(two.requestId);
    expect(one.workflowId).not.toBe(two.workflowId);
  });
});
