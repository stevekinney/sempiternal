import type { OperationTransport } from 'sempiternal-web';
import type { TemporalUiScope } from '../host/types.js';

/**
 * The key a resource is scoped by: `[connectionId, authorizationKey, namespace]`. A change to any
 * part drops results read under the old one, so a result never survives into a scope it was not
 * read for.
 */
export function scopeKeyOf(
  transport: OperationTransport,
  scope: TemporalUiScope,
): string {
  return JSON.stringify([
    scope.connectionId,
    transport.context.authorizationKey,
    scope.namespace ?? null,
  ]);
}
