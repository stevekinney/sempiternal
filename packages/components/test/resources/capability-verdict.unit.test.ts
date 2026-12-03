import { expect, test } from 'vitest';
import { verdictIn } from '../../src/resources/capability-resource.svelte.js';
import { viewsConfiguredFrom } from '../../src/pages/attention/resources/attention-views.svelte.js';

const allowed = {
  operation: 'workflow.terminate',
  installation: 'installed',
  authorization: 'allowed',
  capability: { state: 'supported', maturity: 'stable' },
  dispatch: 'direct',
} as const;

test('no verdict until the host has answered', () => {
  expect(verdictIn(undefined, 'workflow.terminate')).toBeUndefined();
});

test('an answered call has the verdict of its entry', () => {
  expect(
    verdictIn(
      { data: { observedAt: 7, checks: [allowed as never] } },
      'workflow.terminate',
    ),
  ).toMatchObject({ kind: 'available', observedAt: 7 });
});

test('a call the host left out of its answer is unknown, never still waiting', () => {
  expect(
    verdictIn(
      { data: { observedAt: 7, checks: [allowed as never] } },
      'workflow.cancel',
    ),
  ).toEqual({ kind: 'unknown', observedAt: 7 });
});

test('saved views are configured only when view.list is installed', () => {
  expect(
    viewsConfiguredFrom([{ ...allowed, operation: 'view.list' } as never]),
  ).toBe(true);
  expect(
    viewsConfiguredFrom([
      {
        ...allowed,
        operation: 'view.list',
        installation: 'unknown-operation',
      } as never,
    ]),
  ).toBe(false);
});

test('a capability report that leaves out view.list is a failed read, not a wait', () => {
  expect(() => viewsConfiguredFrom([allowed as never])).toThrow(/view\.list/);
});
