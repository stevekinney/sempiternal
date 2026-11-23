import { svelte } from '@sveltejs/vite-plugin-svelte';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import { singleSvelteRuntime } from '../../tooling/single-svelte-runtime.ts';

const hostEntry = new URL('./src/index.ts', import.meta.url).pathname;

// Two projects: `logic` runs in Node and also compiles `.svelte.ts` rune files; `component` runs in
// real Chromium, never a DOM shim. Both resolve one Svelte runtime for the host and for Cinder.
const shared = {
  plugins: [svelte(), singleSvelteRuntime(hostEntry)],
  resolve: { dedupe: ['svelte'] },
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
