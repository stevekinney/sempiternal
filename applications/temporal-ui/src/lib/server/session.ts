// The gateway session. The cookie is an `httpOnly`, `sameSite=strict` random value; its value is
// the `authorizationKey` of every gateway scope, so rotating it (sign-out) makes every older key
// fail with UNAUTHENTICATED. The layout load hands the current key to the page, which claims it in
// each envelope.

import { randomUUID } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';

export const sessionCookieName = 'temporal-ui-session';

const options = {
  path: '/',
  httpOnly: true,
  sameSite: 'strict',
  secure: false,
} as const;

/** Returns the session key, issuing one when the browser has none. */
export function ensureSession(cookies: Pick<Cookies, 'get' | 'set'>): string {
  const existing = cookies.get(sessionCookieName);
  if (existing !== undefined && existing !== '') return existing;
  return rotateSession(cookies);
}

/** Sets a key chosen by the caller, such as the one a completed sign-in stored tokens under. */
export function setSession(cookies: Pick<Cookies, 'set'>, key: string): void {
  cookies.set(sessionCookieName, key, options);
}

/** Replaces the session key, which invalidates every key issued before it. */
export function rotateSession(cookies: Pick<Cookies, 'set'>): string {
  const key = randomUUID();
  cookies.set(sessionCookieName, key, options);
  return key;
}
