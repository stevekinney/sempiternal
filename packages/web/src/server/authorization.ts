import type { Capability } from '../protocol.js';
import type { ConnectionContext, ResourceReference } from '../references.js';
import type { z } from 'zod';
import type { OperationCapability } from '../discovery.js';
import type { Operation, OperationDescriptor } from '../operation.js';

export type Access = 'allowed' | 'forbidden' | 'unauthenticated';
export type AuthorizationCheck = {
  operation: OperationDescriptor;
  resource: ResourceReference;
  input: unknown;
  signal: AbortSignal;
};
export type RequestContext = {
  principal: string;
  scope: ConnectionContext;
  expiresAt?: number;
  revocation?: AbortSignal;
  revalidateEveryMs?: number;
  authorize(check: AuthorizationCheck): Access | Promise<Access>;
  capability?(name: string): Capability | Promise<Capability>;
};

export async function inspectOperationAccess<Input extends z.ZodType>(
  operation: Operation<Input, z.ZodType>,
  input: unknown,
  namespace: string,
  request: RequestContext,
  signal: AbortSignal,
): Promise<Pick<OperationCapability, 'authorization' | 'capability'>> {
  const parsed = operation.input.safeParse(input);
  if (!parsed.success) return { authorization: 'invalid-input' };
  const resource = operation.reference(parsed.data, request.scope);
  if (
    resource.connectionId !== request.scope.connectionId ||
    ('namespace' in resource && resource.namespace !== namespace)
  )
    return { authorization: 'forbidden' };
  if (
    request.revocation?.aborted ||
    (request.expiresAt !== undefined && request.expiresAt <= Date.now())
  )
    return { authorization: 'unauthenticated' };
  signal.throwIfAborted();
  const authorization = await request.authorize({
    operation: operation.descriptor,
    resource,
    input: parsed.data,
    signal,
  });
  signal.throwIfAborted();
  if (authorization !== 'allowed') return { authorization };
  const capability = await request.capability?.(
    operation.descriptor.capability,
  );
  signal.throwIfAborted();
  return {
    authorization,
    capability: capability ?? {
      state: 'unknown',
      reason: 'This host supplied no capability evidence for the operation.',
    },
  };
}

/** Track mutable authorization lifetimes per host security owner. */
export function createAuthorizationScopes() {
  const active = new Map<string, AbortController>();
  return {
    open(key: string) {
      if (active.has(key))
        throw new Error('Authorization context is already active');
      const controller = new AbortController();
      active.set(key, controller);
      return controller.signal;
    },
    signal(key: string) {
      return active.get(key)?.signal ?? AbortSignal.abort();
    },
    invalidate(key: string) {
      const current = active.get(key);
      active.delete(key);
      current?.abort();
    },
    dispose() {
      for (const current of active.values()) current.abort();
      active.clear();
    },
  };
}

/** Coalesce session refresh per owner, discarding responses after logout or replacement. */
export function createSessionRefresh<Session>(options: {
  refresh(current: Session, signal: AbortSignal): Promise<Session>;
  onReplace?: (previous: Session, next: Session | undefined) => void;
}) {
  let session: Session | undefined;
  let active:
    { controller: AbortController; promise: Promise<Session> } | undefined;

  function replace(next: Session | undefined) {
    active?.controller.abort();
    active = undefined;
    const previous = session;
    session = next;
    if (previous !== undefined && previous !== next)
      options.onReplace?.(previous, next);
  }

  return {
    get current() {
      return session;
    },
    replace,
    refresh() {
      if (active) return active.promise;
      const previous = session;
      if (previous === undefined)
        return Promise.reject(new Error('No active application session'));
      const controller = new AbortController();
      const promise = Promise.resolve().then(async () => {
        try {
          const next = await options.refresh(previous, controller.signal);
          controller.signal.throwIfAborted();
          if (active?.controller === controller) {
            active = undefined;
            replace(next);
          }
          return next;
        } catch (error) {
          if (active?.controller === controller) replace(undefined);
          throw error;
        }
      });
      active = { controller, promise };
      return promise;
    },
    logout() {
      replace(undefined);
    },
  };
}
