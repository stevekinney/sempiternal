import '$app/server';
import { fail } from '@sveltejs/kit';
import type { OperationEnvelope } from 'temporal-integration';
import { operationErrorStatus } from 'temporal-integration';

/** Preserve the protocol error DTO through a SvelteKit form action. */
export function toTemporalActionResult<Data>(result: OperationEnvelope<Data>) {
  return result.ok ? result : fail(operationErrorStatus(result.error), result);
}
