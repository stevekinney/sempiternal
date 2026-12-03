import { randomUUID } from 'node:crypto';
import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getOidcSignIn, stateCookieName } from '#lib/server/oidc/index.js';
import { InvalidSignInState } from '#lib/server/oidc/sign-in.js';
import { secureCookie, setSession } from '#lib/server/session.js';

const escapeAttribute = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// Finishes a sign-in. Only a state this browser started is accepted, and only then is a session
// key issued (a fresh one, so a key set before sign-in never becomes a signed-in key). The answer
// is a page that moves on to the return path, not a redirect: the session cookie is
// `sameSite=strict`, and a redirect would still count as the provider's cross-site navigation.
export const GET: RequestHandler = async ({ url, cookies }) => {
  const signIn = await getOidcSignIn();
  if (signIn === undefined) error(404, 'Sign-in is not configured.');
  const cookieState = cookies.get(stateCookieName);
  cookies.delete(stateCookieName, {
    path: '/auth/sso',
    secure: secureCookie(url),
  });
  const providerError = url.searchParams.get('error');
  if (providerError !== null)
    error(400, `The sign-in provider refused the sign-in (${providerError}).`);
  const sessionKey = randomUUID();
  let returnPath: string;
  try {
    ({ returnPath } = await signIn.complete(url, cookieState, sessionKey));
  } catch (failure) {
    if (failure instanceof InvalidSignInState)
      error(
        400,
        'This sign-in was not started in this browser, or it expired. Start again.',
      );
    error(400, 'The sign-in provider did not accept the sign-in.');
  }
  setSession(cookies, sessionKey, url);
  const target = escapeAttribute(returnPath);
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${target}"><title>Signed in</title><p>Signed in. <a href="${target}">Continue</a>.</p>\n`,
    {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      },
    },
  );
};
