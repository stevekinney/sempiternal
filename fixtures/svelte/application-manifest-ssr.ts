import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import type { readApplicationManifestScenario } from './src/application-manifest-scenario.ts';

export async function verifySvelteApplicationManifest(
  ...parameters: Parameters<typeof readApplicationManifestScenario>
) {
  const server = await createServer({
    root: fileURLToPath(new URL('./', import.meta.url)),
    server: { middlewareMode: true, watch: null, ws: false },
    ssr: { noExternal: ['temporal-svelte'] },
  });
  try {
    const scenario: unknown = (
      await server.ssrLoadModule('/src/application-manifest-scenario.ts')
    ).readApplicationManifestScenario;
    if (typeof scenario !== 'function')
      throw new Error('Vite did not load the Svelte manifest scenario.');
    const run = scenario as typeof readApplicationManifestScenario;
    return await run(...parameters);
  } finally {
    await server.close();
  }
}
