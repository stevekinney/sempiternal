import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import * as web from 'sempiternal-web';
import { proposedActions } from '../../../src/pages/connections/operations.js';

type AnyOperation = {
  descriptor: { id: string };
  input: {
    safeParse(value: unknown): {
      success: boolean;
      error?: { message: string };
    };
  };
};
const isOperation = (value: unknown): value is AnyOperation =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as AnyOperation).descriptor?.id === 'string' &&
  typeof (value as AnyOperation).input?.safeParse === 'function';

function operations(): Map<string, AnyOperation> {
  const found = new Map<string, AnyOperation>();
  for (const value of Object.values(web)) {
    if (isOperation(value)) found.set(value.descriptor.id, value);
    else if (typeof value === 'object' && value !== null)
      for (const member of Object.values(value))
        if (isOperation(member)) found.set(member.descriptor.id, member);
  }
  return found;
}

const actions = proposedActions('local', 'default');

test('proposes at most twenty calls, each once', () => {
  expect(actions.length).toBeGreaterThan(0);
  expect(actions.length).toBeLessThanOrEqual(20);
  expect(new Set(actions.map((action) => action.operation)).size).toBe(
    actions.length,
  );
});

test('every proposed input is valid for its operation, so no row reads as unable to be checked', () => {
  const known = operations();
  for (const action of actions) {
    const operation = known.get(action.operation);
    expect(
      operation,
      `${action.operation} is a sempiternal-web operation`,
    ).toBeDefined();
    const parsed = operation?.input.safeParse(action.input);
    expect(
      parsed?.success,
      `${action.operation}: ${parsed?.error?.message}`,
    ).toBe(true);
  }
});

test('no excluded command is proposed', () => {
  const excluded = (
    JSON.parse(
      readFileSync(
        new URL('../../../excluded-commands.json', import.meta.url),
        'utf8',
      ),
    ) as { commands: { id: string }[] }
  ).commands.map((command) => command.id);
  for (const action of actions)
    expect(excluded).not.toContain(action.operation);
});

test('the inputs name the connection and namespace they were built for', () => {
  const other = proposedActions('staging', 'orders');
  expect(JSON.stringify(other)).toContain('"connectionId":"staging"');
  expect(JSON.stringify(other)).toContain('"namespace":"orders"');
  expect(JSON.stringify(other)).not.toContain('"namespace":"default"');
});
