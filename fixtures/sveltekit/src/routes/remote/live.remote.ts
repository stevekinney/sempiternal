import { setTimeout } from 'node:timers/promises';
import { getRequestEvent, query } from '$app/server';
import { error } from '@sveltejs/kit';
import type { KitLiveWindow } from 'temporal-svelte/kit';
import {
  protocolVersion,
  visibilityCriteriaSchema,
} from 'temporal-integration';
import type { OperationEnvelope } from 'temporal-integration';
import { z } from 'zod';
import {
  fixtureSearchFailure,
  fixtureSession,
  liveFixtureRuns,
} from '#lib/fixture.server.js';

export const observeFixture = query.live(
  z.strictObject({
    criteria: visibilityCriteriaSchema,
    fixtureId: z.uuid(),
    scopeKey: z.string().max(24),
    resume: z.strictObject({
      offset: z.int().min(0).max(100),
      windowId: z.union([z.literal('seed'), z.uuid()]),
      expiresAt: z.int().positive(),
    }),
  }),
  async function* ({
    criteria,
    fixtureId,
    scopeKey,
    resume,
  }): AsyncGenerator<
    KitLiveWindow<string> | Extract<OperationEnvelope<never>, { ok: false }>
  > {
    const { cookies, request } = getRequestEvent();
    const context = fixtureSession(cookies);
    const fault = cookies.get('fixture-search-fault');
    const operationId = 'fixture.observe';
    if (
      criteria.namespace !== 'fixture' ||
      context.scope.authorizationKey !== scopeKey ||
      fault === 'forbidden'
    ) {
      yield {
        version: protocolVersion,
        ok: false,
        error: {
          operationId,
          code: 'FORBIDDEN',
          message: 'Live query scope denied.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      };
      return;
    }
    const failure = fixtureSearchFailure(fault, operationId);
    if (failure) {
      yield { version: protocolVersion, ok: false, error: failure };
      return;
    }
    const diagnostics = liveFixtureRuns.get(fixtureId);
    if (!diagnostics) error(404, 'Live query fixture not found');

    const label = `${resume.windowId === 'seed' ? 'seed' : criteria.query}:${resume.offset}`;
    const deadline = Math.min(resume.expiresAt, Date.now() + 2_500);
    const window = (
      count: number,
      fromOffset = resume.offset,
    ): KitLiveWindow<string> => ({
      fromOffset,
      entries: Array.from(
        { length: count },
        (_, index) =>
          `${context.principal}:${criteria.query}:${fromOffset + index}`,
      ),
    });

    diagnostics.starts.push(label);
    try {
      if (Date.now() >= deadline) {
        yield window(0);
        return;
      }
      yield window(1);
      if (resume.windowId === 'seed')
        throw new Error('SSR advanced the live query after its seed.');

      if (criteria.query === 'events' && resume.offset === 1) {
        yield window(2);
        yield { ...window(3), rotate: true };
      } else if (criteria.query === 'gap' && resume.offset === 0) {
        yield window(1, 2);
      } else if (criteria.query === 'held') {
        await setTimeout(Math.max(0, deadline - Date.now()), undefined, {
          signal: request.signal,
        });
        yield window(2);
      }
    } catch (cause) {
      if (!request.signal.aborted) throw cause;
    } finally {
      diagnostics.closes.push(label);
    }
  },
);
