import type { Handle } from '@sveltejs/kit/hooks';
import { originConfigurationWarning } from '#lib/server/origin-warning.js';
import { bindStdinLifetime } from '#lib/server/parent-lifetime.js';
import { closeConnectionRegistry } from '#lib/server/registry.js';
import { registerShutdown } from '#lib/server/shutdown.js';

// Checked on the first request, which never happens during `vite build`, so the warning appears
// only where a missing `ORIGIN` can actually cause trouble. The dev server derives the origin.
let originChecked = process.env.NODE_ENV === 'development';

export const handle: Handle = ({ event, resolve }) => {
  if (!originChecked) {
    originChecked = true;
    const warning = originConfigurationWarning(process.env);
    if (warning !== undefined) console.warn(`[temporal-ui] ${warning}`);
  }
  return resolve(event);
};

registerShutdown(process, closeConnectionRegistry);
bindStdinLifetime(process);
