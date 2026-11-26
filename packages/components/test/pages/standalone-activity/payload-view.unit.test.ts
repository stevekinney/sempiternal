import { describe, expect, test } from 'vitest';
import { viewPayloads } from '../../../src/pages/standalone-activity/lib/payload-view.js';

const text = (value: string) => Buffer.from(value, 'utf8').toString('base64');
const payload = (encoding: string, data: string) => ({
  metadata: { encoding: text(encoding) },
  data: text(data),
});

describe('[standalone-activity] payload view', () => {
  test('nothing is none', () => {
    expect(viewPayloads(undefined)).toEqual({ state: 'none' });
    expect(viewPayloads([])).toEqual({ state: 'none' });
  });

  test('one JSON payload is its value and several are a list of values', () => {
    expect(viewPayloads([payload('json/plain', '{"a":1}')])).toEqual({
      state: 'value',
      value: { a: 1 },
    });
    expect(
      viewPayloads([
        payload('json/plain', '1'),
        payload('json/plain', '"two"'),
      ]),
    ).toEqual({
      state: 'value',
      value: [1, 'two'],
    });
  });

  test('plain text is read as text and a null payload as null', () => {
    expect(viewPayloads([payload('text/plain', 'hello')])).toEqual({
      state: 'value',
      value: 'hello',
    });
    expect(
      viewPayloads([{ metadata: { encoding: text('binary/null') } }]),
    ).toEqual({ state: 'value', value: null });
  });

  test('any other encoding stays encoded and is named with its size', () => {
    expect(viewPayloads([payload('binary/encrypted', 'secret-bytes')])).toEqual(
      {
        state: 'encoded',
        encoding: 'binary/encrypted',
        bytes: 12,
      },
    );
  });

  test('JSON that does not parse, and a payload with no encoding, stay encoded', () => {
    expect(viewPayloads([payload('json/plain', '{broken')])).toMatchObject({
      state: 'encoded',
      encoding: 'json/plain',
    });
    expect(viewPayloads([{ data: text('abc') }])).toEqual({
      state: 'encoded',
      encoding: 'unknown',
      bytes: 3,
    });
  });

  test('one encoded payload keeps the whole list encoded, so a value is never half shown', () => {
    expect(
      viewPayloads([
        payload('json/plain', '1'),
        payload('binary/encrypted', 'x'),
      ]),
    ).toMatchObject({ state: 'encoded', encoding: 'binary/encrypted' });
  });
});
