import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  namespaceOperations,
  scheduleOperations,
} from '../operations/administration.js';
import { nexusOperations } from '../operations/nexus.js';
import { deploymentOperations } from '../operations/workers.js';
import { TemporalOperationError } from '../protocol.js';
import type {
  Operation,
  OperationInput,
  OperationOutput,
} from '../operation.js';
import type { ReconciliationObservation } from '../reconciliation.js';
import type { WireValue } from '../wire.js';
import type { ReconciliationAdapter } from './reconciliation.js';
import type { CallContext, OperationExecutor } from './execute.js';
import { searchAttributeTypeName } from './search-attribute-types.js';

type Execute = OperationExecutor['execute'];

function unsupported(message: string): never {
  throw new TemporalOperationError({
    code: 'UNSUPPORTED',
    operationId: 'reconciliation.prepare',
    message,
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  });
}

async function invoke<Input extends z.ZodType, Output extends z.ZodType>(
  execute: Execute,
  operation: Operation<Input, Output>,
  input: OperationInput<Operation<Input, Output>>,
  context: CallContext,
): Promise<OperationOutput<Operation<Input, Output>>> {
  const result = await execute(
    operation.descriptor.id,
    input,
    context.request.scope,
    context.request,
    {
      signal: context.signal,
      timeoutMs: Math.max(1, context.deadline - Date.now()),
    },
  );
  if (!result.ok) throw new TemporalOperationError(result.error);
  return operation.output.parse(result.data);
}

function requestId() {
  return `reconciliation-${randomUUID()}`;
}

export function createTemporalReconciliationAdapter(
  execute: Execute,
): ReconciliationAdapter {
  return {
    async read(
      desired,
      context,
    ): Promise<ReconciliationObservation | undefined> {
      switch (desired.type) {
        case 'schedule': {
          try {
            const result = await invoke(
              execute,
              scheduleOperations.describe,
              { namespace: desired.namespace, scheduleId: desired.scheduleId },
              context,
            );
            const identity: Record<string, string> = {
              namespace: desired.namespace,
              scheduleId: desired.scheduleId,
            };
            return {
              type: desired.type,
              identity,
              values: {
                paused: result.schedule.state.paused,
                ...(result.schedule.state.notes !== undefined && {
                  notes: result.schedule.state.notes,
                }),
              } as Record<string, WireValue>,
              version: result.conflictToken,
              resource: scheduleOperations.describe.reference(
                desired,
                context.request.scope,
              ),
            };
          } catch (error) {
            if (
              error instanceof TemporalOperationError &&
              error.detail.code === 'NOT_FOUND'
            )
              return undefined;
            throw error;
          }
        }
        case 'namespace': {
          const result = await invoke(
            execute,
            namespaceOperations.describe,
            { namespace: desired.namespace },
            context,
          );
          const identity: Record<string, string> = {
            namespace: desired.namespace,
          };
          return {
            type: desired.type,
            identity,
            values: {
              ...(result.namespaceInfo.description && {
                description: result.namespaceInfo.description,
              }),
              ...(result.namespaceInfo.ownerEmail && {
                ownerEmail: result.namespaceInfo.ownerEmail,
              }),
            } as Record<string, WireValue>,
            version: result.namespaceInfo.id,
            resource: namespaceOperations.describe.reference(
              desired,
              context.request.scope,
            ),
          };
        }
        case 'search-attributes': {
          const result = await invoke(
            execute,
            namespaceOperations.searchAttributeSchema,
            { namespace: desired.namespace },
            context,
          );
          const attributes = Object.fromEntries(
            Object.entries(result.customAttributes).map(([name, type]) => [
              name,
              typeof type === 'number' ? searchAttributeTypeName(type) : type,
            ]),
          );
          for (const [name, type] of Object.entries(desired.set)) {
            if (Object.hasOwn(attributes, name) && attributes[name] !== type)
              unsupported(
                `Search Attribute ${name} already has a different type. Review explicit removal separately.`,
              );
          }
          return {
            type: desired.type,
            identity: { namespace: desired.namespace },
            values: attributes,
            resource: namespaceOperations.searchAttributeSchema.reference(
              { namespace: desired.namespace },
              context.request.scope,
            ),
          };
        }
        case 'nexus-endpoint': {
          try {
            const result = await invoke(
              execute,
              nexusOperations.describeEndpoint,
              { endpointId: desired.endpointId },
              context,
            );
            const identity: Record<string, string> = {
              endpointId: desired.endpointId,
            };
            const target =
              result.endpoint.target.type === 'worker'
                ? result.endpoint.target
                : undefined;
            return {
              type: desired.type,
              identity,
              values: {
                name: result.endpoint.name,
                ...(target && {
                  targetNamespace: target.namespace,
                  taskQueue: target.taskQueue,
                }),
                ...(result.endpoint.description && {
                  description: result.endpoint.description,
                }),
              } as Record<string, WireValue>,
              version: result.endpoint.version,
              resource: nexusOperations.describeEndpoint.reference(
                desired,
                context.request.scope,
              ),
            };
          } catch (error) {
            if (
              error instanceof TemporalOperationError &&
              error.detail.code === 'NOT_FOUND'
            )
              return undefined;
            throw error;
          }
        }
        case 'worker-deployment': {
          try {
            const result = await invoke(
              execute,
              deploymentOperations.describe,
              { namespace: desired.namespace, deployment: desired.deployment },
              context,
            );
            const identity: Record<string, string> = {
              namespace: desired.namespace,
              deployment: desired.deployment,
            };
            return {
              type: desired.type,
              identity,
              values: {
                ...(result.workerDeploymentInfo.managerIdentity && {
                  manager: result.workerDeploymentInfo.managerIdentity,
                }),
              } as Record<string, WireValue>,
              version: result.conflictToken,
              resource: deploymentOperations.describe.reference(
                desired,
                context.request.scope,
              ),
            };
          } catch (error) {
            if (
              error instanceof TemporalOperationError &&
              error.detail.code === 'NOT_FOUND'
            )
              return undefined;
            throw error;
          }
        }
      }
    },
    async apply(desired, change, context) {
      if (change.type === 'create')
        unsupported(
          `Creating ${desired.type} resources is not supported by reconciliation.`,
        );
      switch (desired.type) {
        case 'schedule': {
          await invoke(
            execute,
            scheduleOperations.patch,
            {
              namespace: desired.namespace,
              scheduleId: desired.scheduleId,
              requestId: requestId(),
              change: desired.set.paused
                ? { type: 'pause', note: desired.set.notes }
                : { type: 'resume', note: desired.set.notes },
            },
            context,
          );
          return;
        }
        case 'namespace': {
          await invoke(
            execute,
            namespaceOperations.update,
            namespaceOperations.update.input.parse({
              namespace: desired.namespace,
              description: String(change.after.description ?? ''),
            }),
            context,
          );
          return;
        }
        case 'search-attributes': {
          const additions = Object.fromEntries(
            Object.entries(change.after).filter(
              ([name]) =>
                Object.hasOwn(desired.set, name) &&
                !Object.hasOwn(change.before, name),
            ),
          );
          if (Object.keys(additions).length)
            await invoke(
              execute,
              namespaceOperations.addSearchAttributes,
              namespaceOperations.addSearchAttributes.input.parse({
                namespace: desired.namespace,
                attributes: additions,
              }),
              context,
            );
          const removals = desired.clear.filter((name) =>
            Object.hasOwn(change.before, name),
          );
          if (removals.length)
            await invoke(
              execute,
              namespaceOperations.removeSearchAttributes,
              { namespace: desired.namespace, attributes: removals },
              context,
            );
          return;
        }
        case 'nexus-endpoint': {
          if (!change.version)
            unsupported(
              'Nexus endpoint reconciliation requires a native version.',
            );
          await invoke(
            execute,
            nexusOperations.updateEndpoint,
            nexusOperations.updateEndpoint.input.parse({
              endpointId: desired.endpointId,
              version: change.version,
              name: change.after.name,
              targetNamespace: String(change.after.targetNamespace ?? ''),
              taskQueue: String(change.after.taskQueue ?? ''),
              ...(change.after.description !== undefined && {
                description: change.after.description,
              }),
            }),
            context,
          );
          return;
        }
        case 'worker-deployment': {
          if (!change.version)
            unsupported(
              'Worker Deployment reconciliation requires a native conflict token.',
            );
          const manager = desired.clear.includes('manager')
            ? { kind: 'clear' as const }
            : { kind: 'set' as const, identity: desired.set.manager };
          await invoke(
            execute,
            deploymentOperations.setManager,
            deploymentOperations.setManager.input.parse({
              namespace: desired.namespace,
              deployment: desired.deployment,
              conflictToken: change.version,
              change: manager,
            }),
            context,
          );
        }
      }
    },
  };
}
