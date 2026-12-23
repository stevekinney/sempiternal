import assert from 'node:assert/strict';

const fields = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const;

type Manifest = { name: string } & Partial<
  Record<(typeof fields)[number], Record<string, string>>
>;

/** A packed manifest must name only what an installer outside this workspace can resolve. */
export function assertResolvedSpecifiers(manifest: Manifest) {
  for (const field of fields)
    for (const [dependency, specifier] of Object.entries(manifest[field] ?? {}))
      assert.doesNotMatch(
        specifier,
        /^(?:workspace|catalog|file|link):/,
        `${manifest.name} ${field} ${dependency} is unresolved: ${specifier}`,
      );
}
