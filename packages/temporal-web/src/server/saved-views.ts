import { z } from 'zod';
import { base64Schema } from '../wire.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readLocalFile } from '../operator-configuration.js';
import { TemporalOperationError } from '../protocol.js';
import { taskIssuePreset } from '../references.js';
import { savedViewOperations, savedViewSchema } from '../saved-views.js';
import type { SavedView } from '../saved-views.js';
import { workflowOperations } from '../workflow.js';
import { installOperation } from './execute.js';
import type { CallContext, OperationExecutor } from './execute.js';

const operations = savedViewOperations;
function absent(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
function failure(
  code: 'NOT_FOUND' | 'CONFLICT' | 'INVALID_INPUT',
  operationId: string,
  message: string,
): never {
  throw new TemporalOperationError({
    code,
    operationId,
    message,
    outcome: 'not-dispatched',
    retry: 'do-not-retry',
  });
}
function builtin(name: string, namespace: string): SavedView | undefined {
  if (name === 'task-issues')
    return { name, preset: taskIssuePreset(namespace) };
  if (name === 'recent-failures')
    return {
      name,
      sinceSeconds: 86400,
      preset: {
        version: 1,
        criteria: { namespace, query: 'ExecutionStatus = "Failed"' },
      },
    };
}

export function installSavedViews(
  directory: string,
  execute: OperationExecutor['execute'],
) {
  const folder = (namespace: string, context: CallContext) =>
    join(
      directory,
      createHash('sha256')
        .update(JSON.stringify([context.request.scope.connectionId, namespace]))
        .digest('hex'),
    );
  const path = (namespace: string, name: string, context: CallContext) =>
    join(folder(namespace, context), name + '.json');
  async function read(namespace: string, name: string, context: CallContext) {
    const builtIn = builtin(name, namespace);
    if (builtIn) return builtIn;
    try {
      const view = savedViewSchema.parse(
        JSON.parse(
          await readLocalFile(path(namespace, name, context), 1024 * 1024),
        ),
      );
      if (view.name !== name || view.preset.criteria.namespace !== namespace)
        throw new Error(
          'Saved view identity does not match its storage scope.',
        );
      return view;
    } catch (error) {
      if (!absent(error)) throw error;
      return failure(
        'NOT_FOUND',
        operations.get.descriptor.id,
        'Saved view was not found.',
      );
    }
  }
  return [
    installOperation(operations.save, async (view, context) => {
      const { namespace } = view.preset.criteria;
      if (builtin(view.name, namespace))
        failure(
          'CONFLICT',
          operations.save.descriptor.id,
          'Built-in views are read-only.',
        );
      const destination = path(namespace, view.name, context);
      const temporary = destination + '.' + randomUUID();
      context.markDispatched();
      await mkdir(folder(namespace, context), { recursive: true, mode: 0o700 });
      try {
        await writeFile(temporary, JSON.stringify(view, null, 2) + '\n', {
          mode: 0o600,
          flag: 'wx',
        });
        context.signal.throwIfAborted();
        await rename(temporary, destination);
      } finally {
        await rm(temporary, { force: true });
      }
      return view;
    }),
    installOperation(operations.get, ({ namespace, name }, context) =>
      read(namespace, name, context),
    ),
    installOperation(operations.list, async ({ namespace, after }, context) => {
      const files = await readdir(folder(namespace, context), {
        withFileTypes: true,
      }).catch((error: unknown) => {
        if (!absent(error)) throw error;
        return [];
      });
      const names = [
        ...new Set([
          'recent-failures',
          'task-issues',
          ...files
            .filter(
              (entry) =>
                entry.isFile() &&
                /^[a-z0-9][a-z0-9-]{0,63}\.json$/.test(entry.name),
            )
            .map((entry) => entry.name.slice(0, -5)),
        ]),
      ]
        .sort()
        .filter((name) => after === undefined || name > after);
      return {
        names: names.slice(0, 100),
        ...(names.length > 100 && { next: names[99] }),
      };
    }),
    installOperation(
      operations.delete,
      async ({ namespace, name }, context) => {
        if (builtin(name, namespace))
          failure(
            'CONFLICT',
            operations.delete.descriptor.id,
            'Built-in views are read-only.',
          );
        try {
          context.markDispatched();
          await rm(path(namespace, name, context));
          return { deleted: true };
        } catch (error) {
          if (!absent(error)) throw error;
          return { deleted: false };
        }
      },
    ),
    installOperation(
      operations.run,
      async (
        { namespace, name, asOf = Date.now(), cursor, pageSize },
        context,
      ) => {
        const view = await read(namespace, name, context);
        const { query } = view.preset.criteria;
        const lower =
          view.sinceSeconds === undefined
            ? undefined
            : new Date(asOf - view.sinceSeconds * 1000).toISOString();
        const effectiveQuery = lower
          ? [
              query ? '(' + query + ')' : '',
              'StartTime >= "' + lower + '"',
              'StartTime <= "' + new Date(asOf).toISOString() + '"',
            ]
              .filter(Boolean)
              .join(' AND ')
          : query;
        const binding = createHash('sha256')
          .update(
            JSON.stringify([context.request.scope.connectionId, view, asOf]),
          )
          .digest('hex');
        let serverCursor: string | undefined;
        if (cursor) {
          const continuation = z.strictObject({
            binding: z.string(),
            cursor: base64Schema,
          });
          try {
            const previous = continuation.parse(
              JSON.parse(Buffer.from(cursor, 'base64').toString('utf8')),
            );
            if (previous.binding !== binding)
              throw new Error('Cursor binding differs');
            serverCursor = previous.cursor;
          } catch {
            failure(
              'INVALID_INPUT',
              operations.run.descriptor.id,
              'The saved view or asOf changed. Run it again from the first page.',
            );
          }
        }
        const result = await execute(
          workflowOperations.search.descriptor.id,
          {
            criteria: { namespace, query: effectiveQuery },
            cursor: serverCursor,
            pageSize,
          },
          context.request.scope,
          context.request,
          {
            signal: context.signal,
            timeoutMs: Math.max(1, context.deadline - Date.now()),
          },
        );
        if (!result.ok) throw new TemporalOperationError(result.error);
        const page = workflowOperations.search.output.parse(result.data);
        return {
          entries: page.entries,
          ...(page.cursor && {
            cursor: Buffer.from(
              JSON.stringify({ binding, cursor: page.cursor }),
            ).toString('base64'),
          }),
          view,
          effectiveQuery,
          asOf,
        };
      },
    ),
  ];
}
