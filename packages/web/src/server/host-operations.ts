import type { z } from 'zod';
import { hostOperations } from '../host-operations.js';
import type {
  Operation,
  OperationOutput,
  OperationTransport,
} from '../operation.js';
import type { CallContext, InstalledOperation } from './execute.js';
import { installOperation } from './execute.js';

export type HostOperationHandlers = {
  [Name in keyof typeof hostOperations]?: (
    input: z.output<(typeof hostOperations)[Name]['input']>,
    context: CallContext,
  ) => Promise<OperationOutput<(typeof hostOperations)[Name]>>;
};

/** Install only the host capabilities explicitly owned by the embedding host. */
export function installHostOperations(
  handlers: HostOperationHandlers,
): InstalledOperation[] {
  return [
    handlers.devUp && installOperation(hostOperations.devUp, handlers.devUp),
    handlers.devStatus &&
      installOperation(hostOperations.devStatus, handlers.devStatus),
    handlers.devDown &&
      installOperation(hostOperations.devDown, handlers.devDown),
    handlers.serverStart &&
      installOperation(hostOperations.serverStart, handlers.serverStart),
    handlers.serverStatus &&
      installOperation(hostOperations.serverStatus, handlers.serverStatus),
    handlers.serverStop &&
      installOperation(hostOperations.serverStop, handlers.serverStop),
    handlers.codecStart &&
      installOperation(hostOperations.codecStart, handlers.codecStart),
    handlers.codecStatus &&
      installOperation(hostOperations.codecStatus, handlers.codecStatus),
    handlers.codecStop &&
      installOperation(hostOperations.codecStop, handlers.codecStop),
    handlers.authLogin &&
      installOperation(hostOperations.authLogin, handlers.authLogin),
    handlers.authStatus &&
      installOperation(hostOperations.authStatus, handlers.authStatus),
    handlers.authLogout &&
      installOperation(hostOperations.authLogout, handlers.authLogout),
    handlers.historyReplay &&
      installOperation(hostOperations.historyReplay, handlers.historyReplay),
  ].filter(
    (operation): operation is InstalledOperation => operation !== undefined,
  );
}

/** Delegate an explicit allowlist to a persistent, authorized operator host. */
export function forwardHostOperations(
  transport: OperationTransport,
  enabled: readonly (keyof HostOperationHandlers)[],
): HostOperationHandlers {
  function forward<Output extends z.ZodType>(
    operation: Operation<typeof hostOperations.serverStart.input, Output>,
  ) {
    return (input: { preset: string }, context: CallContext) => {
      if (operation.descriptor.behavior === 'command') context.markDispatched();
      return transport.execute(operation, input, { signal: context.signal });
    };
  }
  return {
    devUp: enabled.includes('devUp')
      ? forward(hostOperations.devUp)
      : undefined,
    devStatus: enabled.includes('devStatus')
      ? forward(hostOperations.devStatus)
      : undefined,
    devDown: enabled.includes('devDown')
      ? forward(hostOperations.devDown)
      : undefined,
    serverStart: enabled.includes('serverStart')
      ? forward(hostOperations.serverStart)
      : undefined,
    serverStatus: enabled.includes('serverStatus')
      ? forward(hostOperations.serverStatus)
      : undefined,
    serverStop: enabled.includes('serverStop')
      ? forward(hostOperations.serverStop)
      : undefined,
    codecStart: enabled.includes('codecStart')
      ? forward(hostOperations.codecStart)
      : undefined,
    codecStatus: enabled.includes('codecStatus')
      ? forward(hostOperations.codecStatus)
      : undefined,
    codecStop: enabled.includes('codecStop')
      ? forward(hostOperations.codecStop)
      : undefined,
    authLogin: enabled.includes('authLogin')
      ? forward(hostOperations.authLogin)
      : undefined,
    authStatus: enabled.includes('authStatus')
      ? forward(hostOperations.authStatus)
      : undefined,
    authLogout: enabled.includes('authLogout')
      ? forward(hostOperations.authLogout)
      : undefined,
    historyReplay: enabled.includes('historyReplay')
      ? forward(hostOperations.historyReplay)
      : undefined,
  };
}
