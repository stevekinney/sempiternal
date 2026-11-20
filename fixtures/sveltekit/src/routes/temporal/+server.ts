import type { RequestHandler } from './$types';
import { createHttpHandler } from 'temporal-integration/server';
import { executor, fixtureSession } from '#lib/fixture.server.js';

export const POST: RequestHandler = (event) =>
  createHttpHandler({
    origin: event.url.origin,
    executor,
    authenticate: () => fixtureSession(event.cookies),
  })(event.request);
