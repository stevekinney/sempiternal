// A bundle a person pasted, checked the way the gateway will check it: its shape, then its
// checksum. The check here only saves a request that is certain to be refused; the gateway checks
// again, and what it says is final.
import {
  savedViewBundleSchema,
  verifySavedViewBundle,
  type SavedViewBundle,
} from 'sempiternal-web';

export const invalidBundleMessage =
  'The saved-view bundle is invalid or its checksum does not match.';

export type BundleCheck = { ok: true; bundle: SavedViewBundle } | { ok: false };

/**
 * Parses a pasted bundle and verifies its checksum. A host that cannot hash in the browser (an
 * insecure origin has no `crypto.subtle`) skips the checksum here and leaves it to the gateway.
 */
export async function checkBundleText(text: string): Promise<BundleCheck> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false };
  }
  const shaped = savedViewBundleSchema.safeParse(value);
  if (!shaped.success) return { ok: false };
  if (globalThis.crypto?.subtle === undefined)
    return { ok: true, bundle: shaped.data };
  try {
    return { ok: true, bundle: await verifySavedViewBundle(value) };
  } catch {
    return { ok: false };
  }
}

/** The bytes a bundle occupies as the gateway counts them. */
export function bundleBytes(bundle: unknown): number {
  return new TextEncoder().encode(JSON.stringify(bundle)).byteLength;
}

/** The bundle as pasted text, indented so it can be read. */
export function bundleText(bundle: unknown): string {
  return JSON.stringify(bundle, null, 2);
}

/** A project name that passes the name pattern, made from a namespace name. */
export function defaultProjectName(namespace: string): string {
  const cleaned = namespace
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  return `${cleaned === '' ? 'saved' : cleaned}-views`;
}
