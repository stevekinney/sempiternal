// The gateway session. The cookie is an `httpOnly`, `sameSite=strict` random value; its value is
// the `authorizationKey` of every gateway scope, so rotating it (sign-out) makes every older key
// fail with UNAUTHENTICATED. The layout load hands the current key to the page, which claims it in
// each envelope.

import { randomUUID } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';

export const sessionCookieName = 'temporal-ui-session';

/**
 * Whether a cookie set for this request must be `secure`: exactly when the page is served over
 * HTTPS. SvelteKit's own default is `secure` everywhere but `http://localhost`, and the app runs on
 * `http://127.0.0.1`, where some browsers drop a secure cookie; served over HTTPS, a cookie that is
 * not secure would also travel over plain HTTP.
 */
export const secureCookie = (url: URL) => url.protocol === 'https:';

const options = (url: URL) =>
  ({
    path: '/',
    httpOnly: true,
    sameSite: 'strict',
    secure: secureCookie(url),
  }) as const;

/** Returns the session key, issuing one when the browser has none. */
export function ensureSession(
  cookies: Pick<Cookies, 'get' | 'set'>,
  url: URL,
): string {
  const existing = cookies.get(sessionCookieName);
  if (existing !== undefined && existing !== '') return existing;
  return rotateSession(cookies, url);
}

/** Sets a key chosen by the caller, such as the one a completed sign-in stored tokens under. */
export function setSession(
  cookies: Pick<Cookies, 'set'>,
  key: string,
  url: URL,
): void {
  cookies.set(sessionCookieName, key, options(url));
}

/** Replaces the session key, which invalidates every key issued before it. */
export function rotateSession(cookies: Pick<Cookies, 'set'>, url: URL): string {
  const key = randomUUID();
  cookies.set(sessionCookieName, key, options(url));
  return key;
}
