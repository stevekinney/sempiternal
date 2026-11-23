// The negative control for tooling/check-single-svelte.ts. It forces every `svelte` and
// `svelte/*` import made from a file under Cinder's real path to resolve to the copy in Cinder's
// own `node_modules` (a different version from the workspace's), so a second runtime is
// guaranteed. It is listed ahead of the single-runtime plugin and is only ever added by the
// check, never by a normal build.

import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { Plugin } from 'vite';

export function secondSvelteRuntime(cinderDirectory: string): Plugin {
  const require = createRequire(join(cinderDirectory, 'package.json'));
  return {
    name: 'temporal-ui-second-svelte-runtime',
    enforce: 'pre',
    resolveId(source, importer) {
      if (
        !/^svelte(\/.*)?$/.test(source) ||
        importer === undefined ||
        !importer.startsWith(cinderDirectory)
      ) {
        return null;
      }
      return require.resolve(source);
    },
  };
}
