import { redirect } from '@sveltejs/kit';
import {
  namespaceOperations,
  protocolVersion,
  successSchema,
} from 'temporal-web';
import type { PageServerLoad } from './$types';
import { createGatewayHandler } from '#lib/server/gateway.js';
import { lastNamespaceCookieName } from '#lib/server/last-namespace.js';
import { listProfiles } from '#lib/server/profiles.js';
import { getConnectionRegistry } from '#lib/server/registry.js';
import { ensureSession } from '#lib/server/session.js';
import { rootRedirectTarget } from './root-redirect.js';

// `/` renders nothing: this load always redirects. The namespace list goes through the same
// gateway handler the browser uses, so the redirect sees exactly what the person would.
export const load: PageServerLoad = async ({ cookies, url }) => {
  const sessionKey = ensureSession(cookies);
  const gateway = createGatewayHandler({ registry: getConnectionRegistry() });
  const profiles = await listProfiles().catch(() => []);
  const target = await rootRedirectTarget({
    connectionIds: profiles.map((profile) => profile.id),
    rememberedNamespace: (id) => cookies.get(lastNamespaceCookieName(id)),
    async listNamespaces(connectionId, signal) {
      const response = await gateway({
        connectionId,
        origin: url.origin,
        sessionKey,
        request: new Request(
          `${url.origin}/temporal/${encodeURIComponent(connectionId)}`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json',
            },
            body: JSON.stringify({
              version: protocolVersion,
              operation: namespaceOperations.list.descriptor.id,
              context: { connectionId, authorizationKey: sessionKey },
              input: {},
            }),
            signal,
          },
        ),
      });
      const body = successSchema.parse(await response.json());
      return namespaceOperations.list.output
        .parse(body.data)
        .entries.filter((entry) => entry.namespaceInfo.state === 'registered')
        .map((entry) => entry.namespaceInfo.name);
    },
  });
  redirect(302, target);
};
