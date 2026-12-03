// Cinder ships its source, `.svelte.ts` rune modules included. When Vite pre-bundles it for the dev
// server or a browser test, vite-plugin-svelte (7.3.1 and 7.3.2) compiles each `.svelte.ts` with
// `svelte.compileModule`, which does not strip types, so pre-bundling fails on the first type
// annotation. Outside pre-bundling the plugin runs after Vite's own TypeScript transform. This
// pre-bundling plugin strips the types first, with that same transform; a configuration's own
// `optimizeDeps.rolldownOptions.plugins` run before the ones vite-plugin-svelte adds.

import { transformWithOxc, type Rolldown } from 'vite';

export const stripSvelteModuleTypes: Rolldown.Plugin = {
  name: 'temporal-ui-strip-svelte-module-types',
  transform: {
    filter: { id: /^[^?#]+\.svelte\.ts(?:[?#]|$)/ },
    async handler(code: string, id: string) {
      const stripped = await transformWithOxc(code, id.split(/[?#]/)[0]!, {
        lang: 'ts',
      });
      return { code: stripped.code, map: stripped.map };
    },
  },
};
