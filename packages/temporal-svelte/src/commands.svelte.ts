import {
  canceled,
  referenceKey,
  TemporalOperationError,
  workerPresence,
} from 'sempiternal-web';
import type {
  OperationDescriptor,
  OperationError,
  ResourceReference,
  WireRecord,
  WorkerPresence,
} from 'sempiternal-web';
import { resourceError } from './read-resource.svelte.js';

type CommandState = {
  id: number;
  operation: string;
  /** Whether a worker polling the Workflow's task queue must answer this command. */
  requiresWorker: boolean;
  target: ResourceReference;
  issuedAt: number;
  correlation?: WireRecord;
} & (
  | { status: 'pending' }
  | { status: 'success'; result: unknown }
  | {
      status: 'error';
      error: OperationError;
      /** What the server saw on the task queue when a worker-dependent command timed out. */
      worker?: WorkerPresence;
    }
);

/** Track each command with its captured target and normalized outcome. */
export function createCommandTracker(options: {
  scopeKey: () => string;
  invalidate?: (
    descriptor: OperationDescriptor,
    target: ResourceReference,
  ) => void;
  maximumHistory?: number;
}) {
  let commands = $state.raw<readonly CommandState[]>([]);
  let currentScope = options.scopeKey();
  let sequence = 0;
  let disposed = false;

  function publish(command: CommandState) {
    const next = [
      ...commands.filter((entry) => entry.id !== command.id),
      command,
    ];
    const maximumHistory = options.maximumHistory ?? 40;
    const remove = new Set(
      next
        .filter((entry) => entry.status !== 'pending')
        .slice(0, Math.max(0, next.length - maximumHistory))
        .map((entry) => entry.id),
    );
    commands = next.filter((entry) => !remove.has(entry.id));
  }

  return {
    get commands() {
      return options.scopeKey() === currentScope ? commands : [];
    },
    forTarget(operation: string, target: ResourceReference) {
      return options.scopeKey() === currentScope
        ? commands.filter(
            (entry) =>
              entry.operation === operation &&
              referenceKey(entry.target) === referenceKey(target),
          )
        : [];
    },
    async run<Result>(
      descriptor: OperationDescriptor,
      target: ResourceReference,
      dispatch: () => Promise<Result>,
      correlation?: WireRecord,
    ): Promise<Result> {
      if (disposed) throw canceled(descriptor.id);
      const capturedScope = options.scopeKey();
      if (capturedScope !== currentScope) {
        currentScope = capturedScope;
        commands = [];
      }
      const command = {
        id: ++sequence,
        operation: descriptor.id,
        requiresWorker: descriptor.requiresWorker,
        target,
        issuedAt: Date.now(),
        correlation,
      };
      const canPublish = () =>
        !disposed &&
        options.scopeKey() === capturedScope &&
        currentScope === capturedScope;
      publish({ ...command, status: 'pending' });
      let result: Result;
      try {
        result = await dispatch();
      } catch (cause) {
        const error = resourceError(descriptor.id, cause);
        if (canPublish())
          publish({
            ...command,
            status: 'error',
            error,
            worker: workerPresence(error),
          });
        throw new TemporalOperationError(error, { cause });
      }
      if (canPublish()) {
        publish({ ...command, status: 'success', result });
        options.invalidate?.(descriptor, target);
      }
      return result;
    },
    dispose() {
      disposed = true;
      commands = [];
    },
  };
}
