import { describe, expect, test } from 'vitest';
import { describeDescription } from '../../../src/pages/nexus-endpoints/lib/endpoint-facts.js';

const base64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');
const payload = (encoding: string, data: string) => ({
  metadata: { encoding: base64(encoding) },
  data: base64(data),
});

describe('describeDescription', () => {
  test('no payload and an empty payload are no description', () => {
    expect(describeDescription(undefined)).toEqual({ state: 'none' });
    expect(describeDescription({})).toEqual({ state: 'none' });
    expect(describeDescription(payload('json/plain', '"  "'))).toEqual({
      state: 'none',
    });
  });

  test('a json/plain string and plain text are read as text', () => {
    expect(
      describeDescription(payload('json/plain', '"Charges and refunds"')),
    ).toEqual({ state: 'text', text: 'Charges and refunds' });
    expect(describeDescription(payload('plain/text', 'Reservations'))).toEqual({
      state: 'text',
      text: 'Reservations',
    });
  });

  test('a json/plain value that is not a string stays encoded', () => {
    expect(describeDescription(payload('json/plain', '{"a":1}'))).toEqual({
      state: 'encoded',
      encoding: 'json/plain',
    });
    expect(describeDescription(payload('json/plain', 'not json'))).toEqual({
      state: 'encoded',
      encoding: 'json/plain',
    });
  });

  test('any other encoding stays encoded and is named', () => {
    expect(describeDescription(payload('binary/protobuf', 'x'))).toEqual({
      state: 'encoded',
      encoding: 'binary/protobuf',
    });
  });

  test('data with no encoding metadata stays encoded as unknown', () => {
    expect(describeDescription({ data: base64('hello') })).toEqual({
      state: 'encoded',
      encoding: 'unknown',
    });
  });

  test('bytes that are not valid text stay encoded', () => {
    expect(
      describeDescription({
        metadata: { encoding: base64('plain/text') },
        data: Buffer.from([0xff, 0xfe, 0xfd]).toString('base64'),
      }),
    ).toEqual({ state: 'encoded', encoding: 'plain/text' });
  });
});
