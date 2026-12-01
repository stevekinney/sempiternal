// A Vite plugin that makes every `svelte` and `svelte/*` import resolve as if it were written in
// the host's own entry file. pnpm keeps Cinder at its own real path, where `svelte` could otherwise
// resolve to a different copy than the host's (a second runtime breaks context and effect
// scheduling). It is the explicit form of "alias `svelte` and `svelte/*` to the
// host's copy": an alias to a directory would bypass the package `exports` map, so the plugin asks
// Vite's own resolver instead, from the host's side.

import type { Plugin } from 'vite';

/** Resolution option that lets a caller skip this plugin (used only by the negative control). */
export const bypassOption = 'temporal-ui-bypass-single-svelte';

export function singleSvelteRuntime(hostEntry: string): Plugin {
  return {
    name: 'temporal-ui-single-svelte-runtime',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!/^svelte(\/.*)?$/.test(source) || importer === hostEntry)
        return null;
      return this.resolve(source, hostEntry, { ...options, skipSelf: true });
    },
  };
}
