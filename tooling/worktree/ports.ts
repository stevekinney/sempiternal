// The ports one checkout uses, for its test servers and its development servers alike, so two
// checkouts of this repository can run both at the same time.
//
// Every port is a base plus one offset per checkout:
//   - `SEMPITERNAL_TEST_PORT_OFFSET`, when set, is the offset;
//   - otherwise the main checkout (and CI, and an unpacked tarball) uses 0, which keeps the
//     documented ports: 4173 to 4178 and 17233 to 17235 for tests, 7233 for Temporal, 5173 and
//     5174 for the Vite development servers;
//   - otherwise a linked worktree derives its offset from its own canonical path.
//
// A derived offset is a multiple of 100, so two checkouts' test ports differ, and a linked
// worktree's development ports end in 50 to 52, which no test port and no documented port does.
// Two worktrees whose paths hash to the same offset fail loudly, because every server binds a
// strict port; set the variable in one of them.

import { createHash } from 'node:crypto';
import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

/** The variable that names a checkout's offset explicitly. */
export const offsetVariable = 'SEMPITERNAL_TEST_PORT_OFFSET';
/** The largest offset that keeps the highest test port (17235) a valid port. */
export const maximumOffset = 48_300;
/**
 * How many offsets a path can derive. The largest is 31900, which keeps every derived port below
 * 49152, where the operating system hands out ephemeral ports.
 */
const derivedSlots = 318;
/** Offset 1000 would put a worktree's preview ports (4173, 4174) on the main checkout's 5173 and 5174. */
const reservedSlot = 10;
/** Where a linked worktree's development ports start, before its offset. */
const derivedDevelopmentBase = 10_050;

/** The servers `tooling/worktree/dev.ts` runs. */
export const developmentServices = [
  'temporal',
  'temporal-ui',
  'playground',
] as const;
export type DevelopmentService = (typeof developmentServices)[number];

/** The ports the main checkout's development servers use. */
const documentedDevelopmentPorts: Readonly<Record<DevelopmentService, number>> =
  { temporal: 7233, 'temporal-ui': 5173, playground: 5174 };

/** The canonical form of `path`: Git, Pueue and the kernel all report resolved paths. */
export function canonicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** Whether `root` is a linked worktree: its `.git` is a file that points at the main checkout. */
export function isLinkedWorktree(root: string): boolean {
  try {
    return lstatSync(join(root, '.git')).isFile();
  } catch {
    return false;
  }
}

/** The offset the checkout at `root` derives from its path: a multiple of 100, never 0 or 1000. */
export function derivedOffset(root: string): number {
  const digest = createHash('sha256').update(canonicalPath(root)).digest();
  const slot = 1 + (digest.readUInt32BE(0) % derivedSlots);
  return (slot >= reservedSlot ? slot + 1 : slot) * 100;
}

/** The offset for the checkout at `root`; throws when the variable names an unusable one. */
export function checkoutPortOffset(
  root: string,
  environment: NodeJS.ProcessEnv = process.env,
): number {
  const named = environment[offsetVariable];
  if (named === undefined)
    return isLinkedWorktree(root) ? derivedOffset(root) : 0;
  const offset = Number(named);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > maximumOffset)
    throw new Error(
      `${offsetVariable} must be an integer between 0 and ${maximumOffset}.`,
    );
  return offset;
}

/** The port `service` binds in a checkout with `offset`. */
export function developmentPort(
  service: DevelopmentService,
  offset: number,
): number {
  if (offset === 0) return documentedDevelopmentPorts[service];
  return derivedDevelopmentBase + offset + developmentServices.indexOf(service);
}
