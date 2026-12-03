import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getOidcSignIn, stateCookieName } from '#lib/server/oidc/index.js';
import { secureCookie } from '#lib/server/session.js';

// Starts a sign-in: remembers its state in a cookie and sends the browser to the provider. The
// cookie is `lax` because the provider's redirect back is a cross-site navigation.
export const GET: RequestHandler = async ({ url, cookies }) => {
  const signIn = await getOidcSignIn();
  if (signIn === undefined) error(404, 'Sign-in is not configured.');
  const { location, state } = await signIn.begin(
    url.searchParams.get('returnUrl') ?? '/',
  );
  cookies.set(stateCookieName, state, {
    path: '/auth/sso',
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookie(url),
    maxAge: 600,
  });
  // Kit's redirect() refuses another origin, and the provider always is one.
  return new Response(null, {
    status: 302,
    headers: { location: location.href, 'cache-control': 'no-store' },
  });
};
