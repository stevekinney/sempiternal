import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkoutPortOffset } from './worktree/ports.ts';

const defaults = [4173, 4174, 4175, 4176, 17233];

function readTestPorts(offset?: string) {
  const environment = { ...process.env };
  if (offset === undefined) delete environment.SEMPITERNAL_TEST_PORT_OFFSET;
  else environment.SEMPITERNAL_TEST_PORT_OFFSET = offset;
  return spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `
        import { plainSveltePreviewPort, kitPreviewPort } from './tooling/browser-test-ports.ts';
        import { stubApplicationPort, liveApplicationPort, liveTemporalPort } from './tooling/temporal-ui-live-state.ts';
        console.log(JSON.stringify([
          plainSveltePreviewPort, kitPreviewPort,
          stubApplicationPort, liveApplicationPort, liveTemporalPort(),
        ]));
      `,
    ],
    {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      env: environment,
      encoding: 'utf8',
    },
  );
}

test('browser test endpoints retain their defaults at offset 0', () => {
  const result = readTestPorts('0');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), defaults);
});

test('with no offset named, the checkout uses its own: 0 unless it is a linked worktree', () => {
  const result = readTestPorts();
  assert.equal(result.status, 0, result.stderr);
  const offset = checkoutPortOffset(
    fileURLToPath(new URL('../', import.meta.url)),
    {},
  );
  assert.deepEqual(
    JSON.parse(result.stdout),
    defaults.map((port) => port + offset),
  );
});

test('both browser harnesses and the live server use the same worktree offset', () => {
  const result = readTestPorts('100');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [4273, 4274, 4275, 4276, 17333]);
});

test('invalid offsets fail before the browser harness starts', () => {
  for (const offset of ['-1', '1.5', 'wrong', '48301']) {
    const result = readTestPorts(offset);
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /SEMPITERNAL_TEST_PORT_OFFSET must be an integer/,
    );
  }
});
