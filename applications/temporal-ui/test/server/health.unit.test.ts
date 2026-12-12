import { expect, test } from 'vitest';
import type { OperationExecutor } from 'sempiternal-web/server';
import {
  healthResponse,
  registryHealthCheck,
} from '../../src/lib/server/health.js';
import { connectionWith, registryFor } from './support.js';

test('/healthz answers 503 until the health function reports serving, then 200', async () => {
  let serving = false;
  const check = async () => serving;
  expect((await healthResponse(check)).status).toBe(503);
  serving = true;
  const ready = await healthResponse(check);
  expect(ready.status).toBe(200);
  expect(ready.headers.get('cache-control')).toBe('no-store');
});

test('a health function that throws counts as not ready', async () => {
  const response = await healthResponse(async () => {
    throw new Error('connection refused');
  });
  expect(response.status).toBe(503);
  expect(await response.text()).toBe('Temporal is not answering yet.\n');
});

test('the registry check asks server.health on the first connection and is ready only for serving', async () => {
  let status = 'not-serving';
  const asked: string[] = [];
  const executor = {
    descriptor: () => ({ behavior: 'read' }),
    execute: async (id: string) => {
      asked.push(id);
      // The shape sempiternal-web's server.health returns (statusCode 1 is SERVING in gRPC health).
      return { version: 1, ok: true, data: { status, statusCode: 1 } };
    },
  } as unknown as OperationExecutor;
  const check = registryHealthCheck(
    registryFor(connectionWith(executor)),
    async () => 'local',
  );
  expect((await healthResponse(check)).status).toBe(503);
  status = 'serving';
  expect((await healthResponse(check)).status).toBe(200);
  expect(asked).toEqual(['server.health', 'server.health']);
  const none = registryHealthCheck(
    registryFor(connectionWith(executor)),
    async () => undefined,
  );
  expect((await healthResponse(none)).status).toBe(503);
});
