import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  browserDirectories,
  codecFindings,
  codecPatterns,
  findCodecAccess,
} from './check-ui-codec.ts';

// One positive and one negative case for every exact pattern.
const cases: Record<string, { positive: string; negative: string }> = {
  'HTTP codec builder': {
    positive: "import { createHttpCodec } from 'sempiternal-web/codecs';",
    negative: "import { payloadOperations } from 'sempiternal-web/codecs';",
  },
  'browser-side decoder mode': {
    positive: "const mode = 'browser-http';",
    negative: "const mode = 'server-http';",
  },
  'payload resource that takes a decoder': {
    positive: 'const payload = createPayloadResource({ decoder });',
    negative: 'const payloads = recordedPayloadsOf(events);',
  },
  'payload decoder type': {
    positive: 'let decoder: PayloadDecoder | undefined;',
    negative: 'let decoded: PayloadReading | undefined;',
  },
  'codec token, key, secret, credentials or headers': {
    positive: 'const codecToken = env.CODEC_TOKEN;',
    negative: 'const codec = await answer(); // the host holds the codec',
  },
  'codec credential in a name or a string': {
    positive: "const name = 'codec-token';",
    negative: 'const label = "Decode with codec";',
  },
  'import of a codec endpoint': {
    positive: "import { codecEndpoint } from './profile.js';",
    negative:
      "import { profile } from './profile.js'; // shows profile.codecEndpoint",
  },
  'fetch or URL aimed at a codec': {
    positive: 'await fetch(`${base}/codec/decode`, { method: "POST" });',
    negative: 'await fetch(`${base}/temporal/local`, { method: "POST" });',
  },
  'codec namespace header': {
    positive: "headers.set('x-namespace', namespace);",
    negative: "const header = 'x-request-id';",
  },
};

test('every exact pattern has a positive and a negative case', () => {
  assert.deepEqual(
    Object.keys(cases).sort(),
    codecPatterns.map(({ name }) => name).sort(),
  );
});

for (const [name, { positive, negative }] of Object.entries(cases)) {
  test(`${name}: matches a reach for a codec and leaves ordinary code alone`, () => {
    assert.ok(findCodecAccess(positive).includes(name), positive);
    assert.ok(!findCodecAccess(negative).includes(name), negative);
  });
}

test('naming the payload.decode operation and reading an encoding are how a page decodes through the host, and are never matched', () => {
  assert.deepEqual(
    findCodecAccess(
      "import { payloadOperations } from 'sempiternal-web/codecs'; await transport().execute(payloadOperations.decode, locator); const encoding = 'binary/encrypted';",
    ),
    [],
  );
});

test('the script exits non-zero on a scratch browser file that builds an HTTP codec, ignores a server file, and exits zero on the clean tree', () => {
  const directory = mkdtempSync(join(tmpdir(), 'codec-'));
  try {
    mkdirSync(join(directory, 'src'));
    writeFileSync(
      join(directory, 'src/server.server.ts'),
      "import { createHttpCodec } from 'sempiternal-web/codecs';\n",
    );
    const clean = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'check-ui-codec.ts'), join(directory, 'src')],
      { encoding: 'utf8' },
    );
    assert.equal(clean.status, 0, clean.stderr);
    writeFileSync(
      join(directory, 'src/page.ts'),
      "import { createHttpCodec } from 'sempiternal-web/codecs';\n",
    );
    const dirty = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'check-ui-codec.ts'), join(directory, 'src')],
      { encoding: 'utf8' },
    );
    assert.equal(dirty.status, 1);
    assert.match(dirty.stderr, /HTTP codec builder/);
    execFileSync(
      process.execPath,
      [join(import.meta.dirname, 'check-ui-codec.ts')],
      { encoding: 'utf8' },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('no browser code in the kit or the application holds a codec endpoint or a credential', () => {
  assert.deepEqual(codecFindings(browserDirectories), []);
});
