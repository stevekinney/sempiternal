// The one place that names the approved design. Prototype version 30.1 is the single design for
// every page. It carries the run pages of version 29.3 with no change to their source, adds the
// milestone 4 pages, and makes a few shared changes that its change notes list (most are opt-in; the
// plan review's failure line, the capacity clock's zone and Executions' batch link are not). The
// frozen `src/` of 29.3 stays committed as history; the snapshot tool, the design-review checker and anything else that reads the
// prototype take its location and its version from `tooling/prototype-reference.json` through this
// module, so there is nothing to keep in step. The frozen `src/` is committed under
// `documentation/temporal-ui/prototype-v30.1`, so the pin does not depend on a temporary directory
// that a reboot or a cleanup can remove. `TEMPORAL_UI_PROTOTYPE_DIRECTORY` replaces the
// location for one run (a checkout somewhere else); it never replaces the version, and the digest
// below still has to match, so a different prototype cannot be read by accident.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

export type PrototypeReference = {
  /** The approved design version, such as `30.1`. */
  version: string;
  /** Earlier approved versions that the reviews of milestones 1 to 3 were made against and still state. */
  earlierVersions?: string[];
  /** Where the frozen prototype's `src/` lives: a path from the repository root, or an absolute path. */
  directory: string;
  /** A digest of every file under `src/`, so an edited or replaced prototype is noticed. */
  sourceDigest: string;
};

export const referencePath = join(
  import.meta.dirname,
  'prototype-reference.json',
);

const repositoryRoot = resolve(import.meta.dirname, '..');

export function loadReference(path = referencePath): PrototypeReference {
  const pinned = JSON.parse(readFileSync(path, 'utf8')) as PrototypeReference;
  const reference = {
    ...pinned,
    directory: isAbsolute(pinned.directory)
      ? pinned.directory
      : resolve(repositoryRoot, pinned.directory),
  };
  const override = process.env.TEMPORAL_UI_PROTOTYPE_DIRECTORY;
  return override === undefined || override === ''
    ? reference
    : { ...reference, directory: override };
}

const reference = loadReference();
export const prototypeVersion = reference.version;
export const earlierPrototypeVersions = reference.earlierVersions ?? [];
export const prototypeDirectory = reference.directory;
export const prototypeSourceDigest = reference.sourceDigest;

function* sourceFiles(directory: string): Generator<string> {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
    (a, b) => a.name.localeCompare(b.name),
  )) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(path);
    else if (statSync(path).isFile()) yield path;
  }
}

/** A digest of the file names and contents under `<directory>/src`, in a stable order. */
export function digestSource(directory: string): string {
  const root = join(directory, 'src');
  const hash = createHash('sha256');
  for (const file of sourceFiles(root)) {
    hash.update(file.slice(root.length));
    hash.update('\0');
    hash.update(readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex');
}

/** What is wrong with the prototype at `directory`, or nothing when it is the pinned one. */
export function checkPrototype(
  directory: string,
  expected: PrototypeReference = reference,
): string[] {
  if (!existsSync(join(directory, 'src/routes.ts')))
    return [
      `The prototype directory ${directory} is missing. The committed manifest stands as the record until the location is corrected in tooling/prototype-reference.json (or TEMPORAL_UI_PROTOTYPE_DIRECTORY names a copy of prototype version ${expected.version}).`,
    ];
  const digest = digestSource(directory);
  return digest === expected.sourceDigest
    ? []
    : [
        `The prototype at ${directory} is not prototype version ${expected.version}: its source digest is ${digest}, and tooling/prototype-reference.json pins ${expected.sourceDigest}.`,
      ];
}
