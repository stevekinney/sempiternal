/** The checks `test-packed-customer-worker.ts` makes on a release installed from npm. */
import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';

/** The exact version `--published` names, or nothing when the option is absent. */
export function publishedVersion(arguments_: string[]) {
  const { published } = parseArgs({
    args: arguments_,
    options: { published: { type: 'string' } },
  }).values;
  if (published !== undefined)
    assert.match(
      published,
      /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/,
      '--published takes an exact version',
    );
  return published;
}

/** Fail unless the pnpm lockfile records `integrity` for this exact release. */
export function assertLockedIntegrity(
  lockfile: string,
  name: string,
  version: string,
  integrity: string,
) {
  const lines = lockfile.split('\n');
  const key = `${name}@${version}`;
  const locked = lines.flatMap((line, index) => {
    if (line !== `  ${key}:` && line !== `  '${key}':`) return [];
    const resolution = /^ {4}resolution: \{integrity: ([^,}]+)/.exec(
      lines[index + 1] ?? '',
    );
    return resolution ? [String(resolution[1])] : [];
  });
  assert.ok(locked.length, `no lockfile integrity for ${key}`);
  assert.deepEqual(locked, [integrity], `lockfile integrity of ${key}`);
}

/** Fail if the consumer could have taken anything from a checkout or a file. */
export function assertRegistryOnly(manifest: string, lockfile: string) {
  // A specifier has its target right after the colon. A YAML key, such as the
  // `get-caller-file` dependency, has a space or the end of the line there.
  const local = `${manifest}\n${lockfile}`
    .split('\n')
    .filter((line) => /\b(file|link|workspace):\S/.test(line));
  assert.deepEqual(local, [], 'local or workspace specifiers');
}

/**
 * Read a `tsc --pretty false` run made without `skipLibCheck`. Fail on any error
 * in a declaration file of `releases`, and report no one else's.
 */
export function assertDeclarationsCheck(
  status: number | null,
  output: string,
  releases: string[],
) {
  if (status === 0) return;
  const errors = output.split('\n').filter((line) => /error TS\d+:/.test(line));
  assert.ok(
    (status === 1 || status === 2) && errors.length,
    `tsc exited ${status} without a diagnostic:\n${output}`,
  );
  assert.deepEqual(
    errors.filter((line) => {
      const file = `/${line.slice(0, line.indexOf('('))}`;
      return releases.some((name) => file.includes(`/node_modules/${name}/`));
    }),
    [],
    'type errors in the declarations of the release',
  );
}
