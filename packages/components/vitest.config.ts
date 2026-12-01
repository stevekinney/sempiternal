import { svelte } from '@sveltejs/vite-plugin-svelte';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import { singleSvelteRuntime } from '../../tooling/single-svelte-runtime.ts';
import { stripSvelteModuleTypes } from '../../tooling/strip-svelte-module-types.ts';

const hostEntry = new URL('./src/index.ts', import.meta.url).pathname;

// Two projects: `logic` runs in Node and also compiles `.svelte.ts` rune files; `component` runs in
// real Chromium, never a DOM shim. Both resolve one Svelte runtime for the host and for Cinder.
// Cinder ships `.svelte.ts` rune modules that dependency pre-bundling cannot compile on its own; see
// tooling/strip-svelte-module-types.ts.
const shared = {
  plugins: [svelte(), singleSvelteRuntime(hostEntry)],
  resolve: { dedupe: ['svelte'] },
  optimizeDeps: { rolldownOptions: { plugins: [stripSvelteModuleTypes] } },
};

export default defineConfig({
  test: {
    reporters: ['verbose'],
    projects: [
      {
        ...shared,
        test: {
          name: 'logic',
          environment: 'node',
          include: ['test/**/*.unit.test.ts'],
        },
      },
      {
        ...shared,
        test: {
          name: 'component',
          include: ['test/**/*.component.test.ts'],
          // Component files run one at a time. Vitest's Playwright commands (click, type, focus)
          // find the tester iframe by its name, "vitest-iframe", and every file in parallel gets an
          // iframe of that name, so a command can land on a neighbour's iframe while it is being
          // torn down and fail with "Frame was detached". On a cold cache, where files overlap the
          // most, that failed the first click of a short file every run; serial files never do.
          fileParallelism: false,
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
