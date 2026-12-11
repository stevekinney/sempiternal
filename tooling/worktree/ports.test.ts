import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { defaultRunner } from './pueue.ts';
import {
  checkoutPortOffset,
  derivedOffset,
  developmentPort,
  developmentServices,
  isLinkedWorktree,
  maximumOffset,
} from './ports.ts';

const repository = realpathSync(join(import.meta.dirname, '../..'));
/** The bases `tooling/browser-test-ports.ts` callers and the test profiles add the offset to. */
const testBases = [4173, 4174, 4175, 4176, 4177, 4178, 17233, 17234, 17235];

function checkout(kind: 'main' | 'linked'): string {
  const root = mkdtempSync(join(tmpdir(), 'worktree-ports-'));
  if (kind === 'main') mkdirSync(join(root, '.git'));
  else writeFileSync(join(root, '.git'), 'gitdir: /elsewhere/.git/worktrees/x');
  return root;
}

function portsFor(offset: number): number[] {
  return [
    ...testBases.map((base) => base + offset),
    ...developmentServices.map((service) => developmentPort(service, offset)),
  ];
}

test('the main checkout keeps the documented ports', () => {
  const root = checkout('main');
  assert.equal(checkoutPortOffset(root, {}), 0);
  assert.deepEqual(
    developmentServices.map((service) => developmentPort(service, 0)),
    [7233, 5173, 5174],
  );
});

test('a linked worktree derives a stable offset from its own path', () => {
  const first = checkout('linked');
  const second = checkout('linked');
  assert.equal(isLinkedWorktree(first), true);
  assert.equal(checkoutPortOffset(first, {}), derivedOffset(first));
  assert.equal(derivedOffset(first), derivedOffset(first));
  assert.notEqual(checkoutPortOffset(first, {}), 0);
  // Two random paths almost never share one of 318 offsets; these two are checked, not assumed.
  if (derivedOffset(first) !== derivedOffset(second))
    assert.equal(
      portsFor(derivedOffset(first)).some((port) =>
        portsFor(derivedOffset(second)).includes(port),
      ),
      false,
    );
});

test('the variable overrides the derived offset and rejects unusable values', () => {
  const root = checkout('linked');
  const named = (value: string) =>
    checkoutPortOffset(root, { SEMPITERNAL_TEST_PORT_OFFSET: value });
  assert.equal(named('0'), 0);
  assert.equal(named('200'), 200);
  assert.equal(named(String(maximumOffset)), maximumOffset);
  for (const value of ['-1', '1.5', 'wrong', String(maximumOffset + 1)])
    assert.throws(() => named(value), /SEMPITERNAL_TEST_PORT_OFFSET must be/);
});

test('no derivable offset puts a port on another checkout’s or in the ephemeral range', () => {
  // Every offset a path can derive: multiples of 100 from 100 to 31900, without 1000.
  const offsets = [0];
  for (let offset = 100; offset <= 31_900; offset += 100)
    if (offset !== 1000) offsets.push(offset);
  const owner = new Map<number, number>();
  // What a person may also run by hand in the main checkout: `pnpm dev:temporal --ui`.
  owner.set(8233, 0);
  for (const offset of offsets)
    for (const port of portsFor(offset)) {
      assert.equal(
        owner.get(port),
        undefined,
        `port ${port} belongs to offsets ${owner.get(port)} and ${offset}`,
      );
      assert.ok(port < 49_152, `port ${port} is an ephemeral port`);
      owner.set(port, offset);
    }
});

test('derived offsets stay inside the offsets the disjointness test covers', () => {
  for (let index = 0; index < 2_000; index += 1) {
    const offset = derivedOffset(`/checkouts/worktree-${index}`);
    assert.equal(offset % 100, 0);
    assert.ok(offset >= 100 && offset <= 31_900 && offset !== 1000);
  }
});

test('this checkout’s kind is read the same way from the file system and from Git', () => {
  const result = defaultRunner(
    [
      'git',
      'rev-parse',
      '--path-format=absolute',
      '--git-dir',
      '--git-common-dir',
    ],
    { cwd: repository },
  );
  assert.equal(result.code, 0, result.stderr);
  const [gitDirectory, commonDirectory] = result.stdout.trim().split('\n');
  assert.equal(isLinkedWorktree(repository), gitDirectory !== commonDirectory);
  assert.equal(
    checkoutPortOffset(repository, {}),
    isLinkedWorktree(repository) ? derivedOffset(repository) : 0,
  );
});
