import { expect, test } from 'vitest';
import { localTime } from '../../src/lib/time.js';

const at = (hour: number, minute: number, second = 0) =>
  new Date(2026, 10, 20, hour, minute, second).getTime();

test('reads as a local 12-hour time like the prototype', () => {
  expect(localTime(at(21, 45))).toBe('9:45 PM');
  expect(localTime(at(9, 5))).toBe('9:05 AM');
  expect(localTime(at(0, 5))).toBe('12:05 AM');
  expect(localTime(at(12, 0))).toBe('12:00 PM');
});

test('seconds are opt-in and there is never a time-zone suffix', () => {
  expect(localTime(at(21, 42, 10), true)).toBe('9:42:10 PM');
  expect(localTime(at(21, 42, 10))).not.toMatch(/UTC|GMT|[A-Z]{2,}T\b/);
});

test('uses an ordinary space before the meridiem', () => {
  expect(localTime(at(21, 45))).toMatch(/^\d{1,2}:\d{2} [AP]M$/);
});
