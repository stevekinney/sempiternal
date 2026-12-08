import { relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { secondSvelteRuntime } from '../../tooling/second-svelte-runtime.ts';
import { singleSvelteRuntime } from '../../tooling/single-svelte-runtime.ts';
import { stripSvelteModuleTypes } from '../../tooling/strip-svelte-module-types.ts';

const workspaceRoot = fileURLToPath(new URL('../../', import.meta.url));
const hostEntry = fileURLToPath(
  new URL('./src/routes/+layout.svelte', import.meta.url),
);

// The checks in tooling/check-single-svelte.ts build into scratch directories and read source
// maps; the negative control adds a plugin that guarantees a second Svelte runtime.
const buildDirectory = process.env.TEMPORAL_UI_BUILD_DIRECTORY;
const frameworkDirectory = process.env.TEMPORAL_UI_FRAMEWORK_DIRECTORY;
const secondRuntime = process.env.TEMPORAL_UI_SECOND_SVELTE_RUNTIME_FROM;
const secondRuntimeRoot = process.env.TEMPORAL_UI_SECOND_SVELTE_RUNTIME_ROOT;
// Those checks start their own Vite server with a changed configuration. Sharing the default cache
// would make it re-bundle dependencies there and delete the bundle a running dev server serves.
const cacheDirectory = process.env.TEMPORAL_UI_VITE_CACHE_DIRECTORY;
const releaseVersion = process.env.TEMPORAL_UI_RELEASE_VERSION;

export default defineConfig({
  ...(cacheDirectory === undefined ? {} : { cacheDir: cacheDirectory }),
  plugins: [
    ...(secondRuntime === undefined || secondRuntimeRoot === undefined
      ? []
      : [secondSvelteRuntime(secondRuntime, secondRuntimeRoot)]),
    singleSvelteRuntime(hostEntry),
    sveltekit({
      adapter: adapter({ out: buildDirectory ?? 'build' }),
      ...(releaseVersion === undefined
        ? {}
        : { version: { name: releaseVersion } }),
      compilerOptions: {
        cssHash: ({ filename, css, hash }) =>
          `svelte-${hash(
            filename
              ? relative(workspaceRoot, filename).split(sep).join('/')
              : css,
          )}`,
      },
      ...(frameworkDirectory === undefined
        ? {}
        : { outDir: frameworkDirectory }),
    }),
  ],
  resolve: { dedupe: ['svelte'] },
  // Cinder ships `.svelte.ts` rune modules that dependency pre-bundling cannot compile on its own;
  // see tooling/strip-svelte-module-types.ts.
  optimizeDeps: { rolldownOptions: { plugins: [stripSvelteModuleTypes] } },

  ssr: {
    noExternal: [
      '@lostgradient/cinder',
      '@lostgradient/markdown',
      '@temporal-toolkit/components',
    ],
  },
  build: { sourcemap: process.env.TEMPORAL_UI_BUILD_SOURCEMAP === 'true' },
});
