import { fileURLToPath } from 'node:url';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { secondSvelteRuntime } from '../../tooling/second-svelte-runtime.ts';
import { singleSvelteRuntime } from '../../tooling/single-svelte-runtime.ts';

const hostEntry = fileURLToPath(
  new URL('./src/routes/+layout.svelte', import.meta.url),
);

// The checks in tooling/check-single-svelte.ts build into scratch directories and read source
// maps; the negative control adds a plugin that guarantees a second Svelte runtime.
const buildDirectory = process.env.TEMPORAL_UI_BUILD_DIRECTORY;
const frameworkDirectory = process.env.TEMPORAL_UI_FRAMEWORK_DIRECTORY;
const secondRuntime = process.env.TEMPORAL_UI_SECOND_SVELTE_RUNTIME_FROM;

export default defineConfig({
  plugins: [
    ...(secondRuntime === undefined
      ? []
      : [secondSvelteRuntime(secondRuntime)]),
    singleSvelteRuntime(hostEntry),
    sveltekit({
      adapter: adapter({ out: buildDirectory ?? 'build' }),
      ...(frameworkDirectory === undefined
        ? {}
        : { outDir: frameworkDirectory }),
    }),
  ],
  resolve: { dedupe: ['svelte'] },
  ssr: {
    noExternal: [
      '@lostgradient/cinder',
      '@lostgradient/markdown',
      '@temporal-toolkit/components',
    ],
  },
  build: { sourcemap: process.env.TEMPORAL_UI_BUILD_SOURCEMAP === 'true' },
});
