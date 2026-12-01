import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import { singleSvelteRuntime } from '../../tooling/single-svelte-runtime.ts';
import { stripSvelteModuleTypes } from '../../tooling/strip-svelte-module-types.ts';

const hostEntry = fileURLToPath(
  new URL('./src/routes/+layout.svelte', import.meta.url),
);

// Two projects: `logic` runs in Node, `component` in real Chromium (never a DOM shim). Both resolve
// one Svelte runtime for the application and for Cinder. Cinder ships `.svelte.ts` rune modules that
// dependency pre-bundling cannot compile on its own; see tooling/strip-svelte-module-types.ts.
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
