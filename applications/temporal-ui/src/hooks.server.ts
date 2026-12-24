import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { redirect } from '@sveltejs/kit';
import { getOidcSignIn } from '#lib/server/oidc/index.js';
import { sessionCookieName } from '#lib/server/session.js';
import { originConfigurationWarning } from '#lib/server/origin-warning.js';
import { bindStdinLifetime } from '#lib/server/parent-lifetime.js';
import { closeConnectionRegistry } from '#lib/server/registry.js';
import { registerShutdown } from '#lib/server/shutdown.js';

// Checked on the first request, which never happens during `vite build`, so the warning appears
// only where a missing `ORIGIN` can actually cause trouble. The dev server derives the origin.
let originChecked = process.env.NODE_ENV === 'development';

// Read the OIDC file before the first request, so a bad file stops the app at startup (the CLI
// launcher then reports it) rather than failing every sign-in later.
export const init: ServerInit = async () => {
  await getOidcSignIn();
};

/** Paths that never need a signed-in session: sign-in itself, readiness, assets and the gateway (which answers UNAUTHENTICATED). */
const openPath = (path: string) =>
  path.startsWith('/auth/') ||
  path === '/healthz' ||
  path.startsWith('/_app/') ||
  path.startsWith('/temporal/') ||
  path === '/favicon.ico' ||
  path.endsWith('/__data.json');

export const handle: Handle = async ({ event, resolve }) => {
  if (!originChecked) {
    originChecked = true;
    const warning = originConfigurationWarning(process.env);
    if (warning !== undefined) console.warn(`[temporal-ui] ${warning}`);
  }
  const signIn = await getOidcSignIn();
  if (
    signIn !== undefined &&
    event.request.method === 'GET' &&
    !openPath(event.url.pathname) &&
    (await signIn.bearerFor(event.cookies.get(sessionCookieName))) === undefined
  )
    redirect(
      303,
      `/auth/sso?returnUrl=${encodeURIComponent(event.url.pathname + event.url.search)}`,
    );
  const response = await resolve(event);
  // An operator console is private, so a publicly reachable one should stay out of search results.
  response.headers.set('x-robots-tag', 'noindex');
  return response;
};

registerShutdown(process, closeConnectionRegistry);
bindStdinLifetime(process);
