import { expect, test } from 'vitest';
import { originConfigurationWarning } from '../../src/lib/server/origin-warning.js';

test('a missing ORIGIN produces a warning that names the variable and the symptom', () => {
  const warning = originConfigurationWarning({});
  expect(warning).toContain('ORIGIN');
  expect(warning).toContain('Cross-origin operation denied');
});

test('an empty ORIGIN counts as missing', () => {
  expect(originConfigurationWarning({ ORIGIN: '' })).toBeDefined();
});

test('ORIGIN, or both forwarding headers, silence the warning', () => {
  expect(
    originConfigurationWarning({ ORIGIN: 'http://127.0.0.1:3000' }),
  ).toBeUndefined();
  expect(
    originConfigurationWarning({
      PROTOCOL_HEADER: 'x-forwarded-proto',
      HOST_HEADER: 'x-forwarded-host',
    }),
  ).toBeUndefined();
  expect(
    originConfigurationWarning({ PROTOCOL_HEADER: 'x-forwarded-proto' }),
  ).toBeDefined();
});
