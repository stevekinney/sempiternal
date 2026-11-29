import { describe, expect, test } from 'vitest';
import {
  capabilityCopy,
  capabilityKind,
  capabilityKinds,
  type CapabilityEntry,
} from '../../src/lib/capability.js';
import { statusTones, toneOf } from '../../src/lib/status-tone.js';

const installed = {
  operation: 'batch.start',
  installation: 'installed',
} as const;
const allowed = { ...installed, authorization: 'allowed' } as const;
const supported = { state: 'supported', maturity: 'stable' } as const;

// One assertion per kind, in the order the host decides.
const cases: [string, CapabilityEntry, string][] = [
  [
    'not-installed',
    {
      operation: 'x',
      installation: 'unknown-operation',
      authorization: 'not-applicable',
    },
    'not-installed',
  ],
  [
    'host-configuration',
    {
      operation: 'x',
      installation: 'host-configuration-required',
      authorization: 'not-applicable',
    },
    'host-configuration',
  ],
  [
    'unauthenticated',
    { ...installed, authorization: 'unauthenticated' },
    'unauthenticated',
  ],
  ['forbidden', { ...installed, authorization: 'forbidden' }, 'forbidden'],
  [
    'invalid-input',
    { ...installed, authorization: 'invalid-input' },
    'invalid-input',
  ],
  [
    'authorization-unknown',
    { ...installed, authorization: 'unknown' },
    'authorization-unknown',
  ],
  [
    'unknown',
    {
      ...allowed,
      capability: { state: 'unknown', reason: 'r' },
      dispatch: 'direct',
    },
    'unknown',
  ],
  [
    'unsupported',
    {
      ...allowed,
      capability: { state: 'unsupported', reason: 'r' },
      dispatch: 'direct',
    },
    'unsupported',
  ],
  [
    'disabled',
    {
      ...allowed,
      capability: { state: 'disabled', reason: 'r' },
      dispatch: 'direct',
    },
    'disabled',
  ],
  [
    'runtime-forbidden',
    {
      ...allowed,
      capability: { state: 'forbidden', reason: 'r' },
      dispatch: 'direct',
    },
    'runtime-forbidden',
  ],
  [
    'plan-required',
    { ...allowed, capability: supported, dispatch: 'review-plan-required' },
    'plan-required',
  ],
  [
    'preview',
    {
      ...allowed,
      capability: { state: 'supported', maturity: 'preview' },
      dispatch: 'direct',
    },
    'preview',
  ],
  [
    'available',
    { ...allowed, capability: supported, dispatch: 'direct' },
    'available',
  ],
];

describe('capability kind', () => {
  test('covers the thirteen kinds the prototype defines', () => {
    expect(new Set(cases.map(([, , kind]) => kind))).toEqual(
      new Set(capabilityKinds),
    );
    expect(capabilityKinds).toHaveLength(13);
    expect(Object.keys(capabilityCopy).sort()).toEqual(
      [...capabilityKinds].sort(),
    );
  });

  test.each(cases)('%s', (_name, entry, kind) => {
    expect(capabilityKind(entry)).toBe(kind);
  });

  test('earlier evidence wins over later evidence', () => {
    // An unauthenticated caller is never told the runtime state, and installation comes first.
    expect(
      capabilityKind({
        ...installed,
        authorization: 'unauthenticated',
        capability: { state: 'disabled', reason: 'r' },
      }),
    ).toBe('unauthenticated');
    expect(
      capabilityKind({
        operation: 'x',
        installation: 'unknown-operation',
        authorization: 'allowed',
      }),
    ).toBe('not-installed');
    expect(
      capabilityKind({
        ...allowed,
        capability: { state: 'disabled', reason: 'r' },
        dispatch: 'review-plan-required',
      }),
    ).toBe('disabled');
  });
});

describe('status tone', () => {
  test('every status word resolves to a tone, and an unknown word is neutral', () => {
    const tones = new Set([
      'success',
      'warning',
      'danger',
      'info',
      'accent',
      'neutral',
    ]);
    for (const word of Object.keys(statusTones))
      expect(tones.has(toneOf(word))).toBe(true);
    expect(Object.keys(statusTones)).toHaveLength(36);
    expect(toneOf('Healthy')).toBe('success');
    expect(toneOf('Failed')).toBe('danger');
    expect(toneOf('constructor')).toBe('neutral');
    expect(toneOf('Anything else')).toBe('neutral');
  });
});
