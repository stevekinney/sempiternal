import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

// Source maps let the packed-consumer check read which Svelte package every bundled file came
// from, so it can prove the kit, Cinder and the consumer share one Svelte.
export default defineConfig({
  plugins: [svelte()],
  build: { sourcemap: true },
});
