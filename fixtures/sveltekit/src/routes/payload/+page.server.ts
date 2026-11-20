import { createPayloadResource } from 'temporal-svelte';
import { bytesToBase64 } from 'temporal-integration';
import { createHttpCodec } from 'temporal-integration/codecs';
import type { PayloadSource } from 'temporal-integration/codecs';
import { fixtureSession } from '#lib/fixture.server.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ cookies, url }) => {
  const { scope } = fixtureSession(cookies);
  const source: PayloadSource = {
    resource: {
      kind: 'workflow-execution',
      connectionId: scope.connectionId,
      namespace: 'fixture',
      workflowId: 'payload-fixture',
      runId: '78caa35c-2265-4b78-bccf-b3bfaac620cc',
    },
    fieldPath: ['input', 0],
    payload: {
      metadata: {
        encoding: bytesToBase64(new TextEncoder().encode('fixture/encrypted')),
      },
      data: bytesToBase64(new TextEncoder().encode('fixture ciphertext')),
    },
  };
  const provenance = {
    configurationId: 'first-codec',
    mode: 'browser-http' as const,
    context: { ...scope, namespace: 'fixture' },
  };
  const codec = createHttpCodec({
    endpoint: new URL('/fixture-codec', url),
    provenance,
    fetch() {
      throw new Error('SSR attempted to contact a browser-only codec');
    },
  });
  const resource = createPayloadResource({
    scope: () => scope,
    decoder: () => codec,
    readPayload: () => source,
  });
  try {
    await resource.refresh();
    const snapshot = resource.result;
    if (!snapshot || snapshot.data.decoded)
      throw new Error('SSR must seed the original wire payload');
    return { scope, provenance, source, snapshot };
  } finally {
    resource.dispose();
  }
};
