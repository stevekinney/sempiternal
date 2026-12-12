import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const manifest = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
) as {
  peerDependencies: Record<string, string>;
  sideEffects: string[];
};

test('declares the host-owned packages as peer dependencies', () => {
  expect(manifest.peerDependencies.svelte).toBe('~5.58.0');
  expect(Object.keys(manifest.peerDependencies)).toEqual(
    expect.arrayContaining([
      'temporal-svelte',
      'sempiternal-web',
      '@lostgradient/cinder',
    ]),
  );
});

test('marks only stylesheets as side effects', () => {
  expect(manifest.sideEffects).toEqual(['**/*.css']);
});
