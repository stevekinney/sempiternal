import { describe, expect, test } from 'vitest';
import {
  absent,
  ageText,
  durationText,
  groupDigits,
  parseTaskType,
  rateText,
  statisticsFacts,
} from '../../../src/pages/task-queue/lib/queue-facts.js';

const reported = (count: string, age?: number) => ({
  approximateBacklogCount: count,
  ...(age === undefined
    ? {}
    : { approximateBacklogAge: { seconds: String(age), nanos: 0 } }),
  tasksAddRate: 4.125,
  tasksDispatchRate: 0,
  rateLimitingActive: false,
  observation: {},
});
const now = Date.parse('2026-11-21T21:42:10Z');

describe('the task type of a link', () => {
  test('is one of the three, and nothing else is a task type', () => {
    expect(parseTaskType('workflow')).toBe('workflow');
    expect(parseTaskType('activity')).toBe('activity');
    expect(parseTaskType('nexus')).toBe('nexus');
    expect(parseTaskType('Workflow')).toBeUndefined();
    expect(parseTaskType('priority')).toBeUndefined();
    expect(parseTaskType(undefined)).toBeUndefined();
  });
});

describe('numbers and times', () => {
  test('digits group, durations read in the largest unit, and rates keep two decimals', () => {
    expect(groupDigits('1240')).toBe('1,240');
    expect(groupDigits('12345678901234567890')).toBe(
      '12,345,678,901,234,567,890',
    );
    expect(durationText(38_000)).toBe('38 s');
    expect(durationText(180_000)).toBe('3 min');
    expect(durationText(3_900_000)).toBe('1 h 5 min');
    expect(ageText(undefined)).toBeUndefined();
    expect(ageText({ seconds: '38', nanos: 0 })).toBe('38 s');
    expect(rateText(4.125)).toBe('4.13');
    expect(rateText(31)).toBe('31');
  });
});

describe('the statistics of a queue', () => {
  test('a backlog with no pollers is stuck, and says why runs wait', () => {
    const facts = statisticsFacts(
      reported('1240', 180),
      { count: 0, lastPollAt: undefined },
      now,
    );
    expect(facts.status).toBe('Stuck');
    expect(facts.headline).toBe('1,240 tasks waiting, no pollers');
    expect(facts.oldest).toBe('3 min');
    expect(facts.pollers).toBe('0');
  });

  test('a single waiting task reads as singular', () => {
    const facts = statisticsFacts(
      reported('1', 5),
      { count: 0, lastPollAt: undefined },
      now,
    );
    expect(facts.headline).toBe('1 task waiting, no pollers');
  });

  test('an empty queue says none waiting even when the server reports a zero age', () => {
    const polled = { count: 2, lastPollAt: now - 1000 };
    expect(statisticsFacts(reported('0', 0), polled, now).oldest).toBe(
      'None waiting',
    );
  });

  test('a backlog with pollers is a backlog, and no backlog says who polls', () => {
    const polled = { count: 2, lastPollAt: now - 1000 };
    expect(statisticsFacts(reported('1240', 38), polled, now).status).toBe(
      'Backlog',
    );
    const quiet = statisticsFacts(reported('0'), polled, now);
    expect(quiet.status).toBe('No backlog');
    expect(quiet.headline).toBe('2 pollers, last poll 1 s ago');
    expect(quiet.oldest).toBe('None waiting');
    expect(quiet.pollers).toBeUndefined();
  });

  test('a queue is never called stuck when its pollers could not be read', () => {
    const facts = statisticsFacts(reported('1240', 38), undefined, now);
    expect(facts.status).toBe('Backlog');
    expect(facts.pollers).toBe('Not read');
  });

  test('statistics the server did not report are never drawn as zero', () => {
    const facts = statisticsFacts(
      undefined,
      { count: 1, lastPollAt: now - 3000 },
      now,
    );
    expect(facts.status).toBe('Not reported');
    expect(facts.headline).toBe('Backlog not reported');
    for (const value of [
      facts.backlog,
      facts.oldest,
      facts.added,
      facts.dispatched,
    ])
      expect(value).toBe(absent);
    expect(facts.pollers).toBe('1, last poll 3 s ago');
  });

  test('a backlog whose age the server omitted says so', () => {
    const facts = statisticsFacts(
      reported('12'),
      { count: 1, lastPollAt: now },
      now,
    );
    expect(facts.oldest).toBe(absent);
  });
});
