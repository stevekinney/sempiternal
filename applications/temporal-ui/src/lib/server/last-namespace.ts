// The last namespace chosen on each connection, remembered in an `httpOnly` cookie that the root
// redirect (M1) reads. The connection id is encoded into the cookie name.

import type { Cookies } from '@sveltejs/kit';
import { secureCookie } from './session.js';

export const lastNamespaceCookiePrefix = 'temporal-ui-last-namespace.';

export function lastNamespaceCookieName(connectionId: string): string {
  return `${lastNamespaceCookiePrefix}${encodeURIComponent(connectionId)}`;
}

export function rememberNamespace(
  cookies: Pick<Cookies, 'set'>,
  connectionId: string,
  namespace: string,
  url: URL,
): void {
  cookies.set(lastNamespaceCookieName(connectionId), namespace, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    // The session cookie's own policy: Secure only over https, so the plain-http loopback origin the
    // launcher serves keeps the choice.
    secure: secureCookie(url),
  });
}
