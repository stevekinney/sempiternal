// The negative control for tooling/check-single-svelte.ts. It forces every `svelte` and
// `svelte/*` import made from a file under Cinder's real path to resolve to a second copy of Svelte,
// installed under `secondRoot/node_modules/svelte` with a version of its own, so a second runtime is
// guaranteed. It is listed ahead of the single-runtime plugin and is only ever added by the check,
// never by a normal build.
//
// The copy's entry is read from its own `exports` map with the condition the build needs (`browser`
// for the client, `default` for the server), because Node's resolver always picks the server entry
// and the configuration's `dedupe` would send Vite's resolver back to the application's copy.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

type Exports = Record<string, string | Record<string, string>>;

export function secondSvelteRuntime(
  cinderDirectory: string,
  secondRoot: string,
): Plugin {
  const svelte = join(secondRoot, 'node_modules/svelte');
  const exports = (
    JSON.parse(readFileSync(join(svelte, 'package.json'), 'utf8')) as {
      exports: Exports;
    }
  ).exports;
  return {
    name: 'temporal-ui-second-svelte-runtime',
    enforce: 'pre',
    resolveId(source, importer, options) {
      if (
        !/^svelte(\/.*)?$/.test(source) ||
        importer === undefined ||
        !importer.startsWith(cinderDirectory)
      ) {
        return null;
      }
      const entry = exports[source === 'svelte' ? '.' : `.${source.slice(6)}`];
      const target =
        typeof entry === 'string'
          ? entry
          : options.ssr
            ? entry?.default
            : (entry?.browser ?? entry?.default);
      if (target === undefined)
        throw new Error(`The second Svelte exports nothing for ${source}.`);
      return join(svelte, target);
    },
  };
}
