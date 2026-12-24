import { expect, test, vi } from 'vitest';
import { handle } from '../../src/hooks.server.js';

// The registry loads the whole Temporal client, which this hook only needs at shutdown.
vi.mock('../../src/lib/server/registry.js', () => ({
  closeConnectionRegistry: async () => {},
}));
vi.mock('../../src/lib/server/oidc/index.js', () => ({
  getOidcSignIn: async () => undefined,
}));

test('every response the hook resolves asks search engines not to index it', async () => {
  for (const status of [200, 404, 500]) {
    const response = await handle({
      event: {
        request: new Request('http://127.0.0.1:5173/connections'),
        url: new URL('http://127.0.0.1:5173/connections'),
      },
      resolve: async () => new Response('page', { status }),
    } as unknown as Parameters<typeof handle>[0]);
    expect(response.status).toBe(status);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
  }
});
