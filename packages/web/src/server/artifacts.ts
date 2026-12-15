import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { lock } from 'proper-lockfile';
import { z } from 'zod';
import {
  artifactChunkBytes,
  artifactDescriptorSchema,
  artifactOperations,
  maximumArtifactBytes,
} from '../artifacts.js';
import { historyCompareOperation } from '../history-comparison.js';
import { namespaceReference } from '../operations/shared.js';
import { TemporalOperationError } from '../protocol.js';
import {
  absent,
  privateDirectory,
  privateFile,
  readBytes,
  replaceManifest,
} from './artifact-files.js';
import {
  artifactDigest as digest,
  artifactFailure as fail,
  checkArtifactContents,
} from './artifact-content.js';
import { installOperation } from './execute.js';
import type { CallContext, OperationExecutor } from './execute.js';

type ArtifactStoreOptions = {
  directory: string;
  maximumBytes?: number;
  capacityBytes?: number;
  retentionMs?: number;
  partition?: string;
};
type State = z.output<typeof stateSchema>;
const operations = artifactOperations;
const maximumEntries = 64;
const day = 24 * 60 * 60 * 1000;
const storedArtifactSchema = artifactDescriptorSchema.omit({
  resourceUri: true,
});
const stateSchema = z.strictObject({
  artifact: storedArtifactSchema,
  owner: z.string().regex(/^[a-f0-9]{64}$/),
  finalized: z.boolean(),
});
const artifactDirectoryId = z.uuidv4();
const maximumManifestBytes = 16 * 1024;

function descriptor({ artifact }: State) {
  return {
    ...artifact,
    resourceUri: `temporal-artifact:/${encodeURIComponent(artifact.namespace)}/${artifact.artifactId}/0`,
  };
}

function progress({ artifact }: State, receivedBytes: number) {
  return {
    artifactId: artifact.artifactId,
    receivedBytes,
    sizeBytes: artifact.sizeBytes,
    expiresAt: artifact.expiresAt,
  };
}

export function installArtifactOperations(
  options: ArtifactStoreOptions,
  execute: OperationExecutor['execute'],
) {
  const directory = resolve(options.directory);
  const maximumBytes = z
    .int()
    .positive()
    .max(maximumArtifactBytes)
    .parse(options.maximumBytes ?? maximumArtifactBytes);
  const capacity = z
    .int()
    .min(maximumBytes)
    .max(1024 ** 3)
    .parse(options.capacityBytes ?? 4 * maximumBytes);
  const retentionMs = z
    .int()
    .min(1000)
    .max(7 * day)
    .parse(options.retentionMs ?? day);

  function owner(namespace: string, context: CallContext) {
    return digest(
      JSON.stringify([
        options.partition ?? '',
        context.request.principal,
        context.request.scope.connectionId,
        namespace,
      ]),
    );
  }

  async function readState(artifactId: string) {
    const folder = join(directory, artifactId);
    try {
      await privateDirectory(folder);
      const { file, size } = await privateFile(
        join(folder, 'manifest.json'),
        constants.O_RDONLY,
        maximumManifestBytes,
      );
      try {
        const state = stateSchema.parse(
          JSON.parse((await readBytes(file, size, 0)).toString('utf8')),
        );
        if (state.artifact.artifactId !== artifactId)
          throw new Error('Artifact identity does not match its storage path.');
        return { state, folder };
      } finally {
        await file.close();
      }
    } catch (error) {
      if (absent(error)) return;
      throw error;
    }
  }

  async function entries() {
    try {
      await privateDirectory(directory);
    } catch (error) {
      if (absent(error)) return [];
      throw error;
    }
    const names = (await readdir(directory)).filter(
      (name) => artifactDirectoryId.safeParse(name).success,
    );
    if (names.length > maximumEntries)
      throw new Error('Artifact storage exceeds its record limit.');
    return (await Promise.all(names.map(readState))).filter(
      (entry) => entry !== undefined,
    );
  }

  async function get(
    namespace: string,
    artifactId: string,
    context: CallContext,
    operationId: string,
    finalized = true,
  ) {
    const missing = () =>
      fail(operationId, 'NOT_FOUND', 'Artifact was not found.');
    try {
      await privateDirectory(directory);
    } catch (error) {
      if (absent(error)) return missing();
      throw error;
    }
    const target = await readState(artifactId);
    if (
      !target ||
      target.state.owner !== owner(namespace, context) ||
      target.state.artifact.expiresAt <= Date.now()
    )
      return missing();
    if (finalized && !target.state.finalized)
      fail(operationId, 'CONFLICT', 'The upload must be finalized first.');
    return target;
  }

  async function write<T>(context: CallContext, action: () => Promise<T>) {
    const release = await lock(directory, {
      retries: { retries: 8, minTimeout: 25, maxTimeout: 150 },
    });
    try {
      await privateDirectory(directory);
      context.signal.throwIfAborted();
      return await action();
    } finally {
      await release();
    }
  }

  return [
    installOperation(
      operations.begin,
      async ({ namespace, ...input }, context) => {
        const id = operations.begin.descriptor.id;
        if (input.sizeBytes > maximumBytes)
          fail(
            id,
            'INVALID_INPUT',
            'Artifact exceeds the configured size limit.',
          );
        context.markDispatched();
        await mkdir(directory, { recursive: true, mode: 0o700 });
        await privateDirectory(directory);
        return write(context, async () => {
          const now = Date.now();
          for (const name of await readdir(directory)) {
            if (
              name.startsWith('.pending-') &&
              artifactDirectoryId.safeParse(name.slice(9)).success
            )
              await rm(join(directory, name), { recursive: true, force: true });
          }
          const active = [];
          for (const entry of await entries()) {
            if (entry.state.artifact.expiresAt <= now)
              await rm(entry.folder, { recursive: true });
            else active.push(entry.state);
          }
          if (
            active.length >= maximumEntries ||
            active.reduce(
              (total, { artifact }) => total + artifact.sizeBytes,
              input.sizeBytes,
            ) > capacity
          )
            fail(
              id,
              'CONFLICT',
              'Artifact storage capacity is exhausted. Discard an artifact or wait for expiry.',
            );
          const artifactId = randomUUID();
          const state: State = {
            artifact: {
              ...input,
              namespace,
              artifactId,
              connectionId: context.request.scope.connectionId,
              mediaType: 'application/json',
              encoding: 'utf-8',
              createdAt: now,
              expiresAt: now + retentionMs,
            },
            owner: owner(namespace, context),
            finalized: false,
          };
          const staging = join(directory, '.pending-' + artifactId);
          await mkdir(staging, { mode: 0o700 });
          try {
            await writeFile(
              join(staging, 'manifest.json'),
              JSON.stringify(state),
              { mode: 0o600, flag: 'wx' },
            );
            await writeFile(join(staging, 'data'), '', {
              mode: 0o600,
              flag: 'wx',
            });
            context.signal.throwIfAborted();
            await rename(staging, join(directory, artifactId));
          } finally {
            await rm(staging, { recursive: true, force: true });
          }
          return progress(state, 0);
        });
      },
    ),
    installOperation(
      operations.append,
      async ({ namespace, artifactId, offset, data }, context) => {
        const id = operations.append.descriptor.id;
        const bytes = Buffer.from(data, 'base64');
        if (
          !bytes.length ||
          bytes.length > artifactChunkBytes ||
          bytes.toString('base64') !== data
        )
          fail(
            id,
            'INVALID_INPUT',
            'Upload chunk must use canonical base64 within its byte limit.',
          );
        await get(namespace, artifactId, context, id, false);
        return write(context, async () => {
          const { state, folder } = await get(
            namespace,
            artifactId,
            context,
            id,
            false,
          );
          const { file, size } = await privateFile(
            join(folder, 'data'),
            constants.O_RDWR,
            state.artifact.sizeBytes,
          );
          try {
            if (
              offset < size &&
              offset + bytes.length <= size &&
              bytes.equals(await readBytes(file, bytes.length, offset))
            )
              return progress(state, size);
            if (state.finalized || offset !== size)
              fail(
                id,
                'CONFLICT',
                'Chunk must match the next upload offset or an identical recorded range.',
              );
            if (offset + bytes.length > state.artifact.sizeBytes)
              fail(
                id,
                'INVALID_INPUT',
                'Chunk exceeds the declared upload size.',
              );
            context.markDispatched();
            let written = 0;
            try {
              while (written < bytes.length) {
                const { bytesWritten } = await file.write(
                  bytes,
                  written,
                  bytes.length - written,
                  offset + written,
                );
                if (!bytesWritten)
                  throw new Error(
                    'Artifact storage could not write the chunk.',
                  );
                written += bytesWritten;
              }
              await file.sync();
            } catch (error) {
              await file.truncate(size);
              throw error;
            }
            return progress(state, offset + written);
          } finally {
            await file.close();
          }
        });
      },
    ),
    installOperation(
      operations.finalize,
      async ({ namespace, artifactId }, context) => {
        const id = operations.finalize.descriptor.id;
        await get(namespace, artifactId, context, id, false);
        return write(context, async () => {
          const { state, folder } = await get(
            namespace,
            artifactId,
            context,
            id,
            false,
          );
          if (state.finalized) return descriptor(state);
          await checkArtifactContents(state.artifact, folder, id);
          context.markDispatched();
          await replaceManifest(
            folder,
            { ...state, finalized: true },
            context.signal,
          );
          return descriptor(state);
        });
      },
    ),
    installOperation(
      operations.list,
      async ({ namespace, workflowId, runId }, context) => {
        const key = owner(namespace, context);
        const now = Date.now();
        const artifacts = (await entries()).flatMap(({ state }) =>
          state.owner === key &&
          state.finalized &&
          state.artifact.expiresAt > now &&
          (workflowId === undefined ||
            state.artifact.workflowId === workflowId) &&
          (runId === undefined || state.artifact.runId === runId)
            ? [descriptor(state)]
            : [],
        );
        return {
          artifacts: artifacts.sort(
            (left, right) =>
              right.createdAt - left.createdAt ||
              left.artifactId.localeCompare(right.artifactId),
          ),
        };
      },
    ),
    installOperation(
      operations.read,
      async ({ namespace, artifactId, offset, limit }, context) => {
        const id = operations.read.descriptor.id;
        const { state, folder } = await get(namespace, artifactId, context, id);
        const { sizeBytes } = state.artifact;
        if (offset >= sizeBytes)
          fail(
            id,
            'INVALID_INPUT',
            'Read offset must be inside the finalized artifact.',
          );
        const { file, size } = await privateFile(
          join(folder, 'data'),
          constants.O_RDONLY,
          sizeBytes,
        );
        try {
          if (size !== sizeBytes)
            throw new Error('Finalized artifact size changed.');
          const length = Math.min(limit, size - offset);
          return {
            artifact: descriptor(state),
            offset,
            data: (await readBytes(file, length, offset)).toString('base64'),
            nextOffset: offset + length < size ? offset + length : undefined,
          };
        } finally {
          await file.close();
        }
      },
    ),
    installOperation(
      operations.discard,
      async ({ namespace, artifactId }, context) => {
        try {
          await privateDirectory(directory);
        } catch (error) {
          if (absent(error)) return { discarded: false };
          throw error;
        }
        return write(context, async () => {
          let target;
          try {
            target = await get(
              namespace,
              artifactId,
              context,
              operations.discard.descriptor.id,
              false,
            );
          } catch (error) {
            if (
              error instanceof TemporalOperationError &&
              error.detail.code === 'NOT_FOUND'
            )
              return { discarded: false };
            throw error;
          }
          context.markDispatched();
          await rm(target.folder, { recursive: true });
          return { discarded: true };
        });
      },
    ),
    installOperation(
      operations.compareIncidents,
      async ({ namespace, leftArtifactId, rightArtifactId }, context) => {
        const id = operations.compareIncidents.descriptor.id;
        const [left, right] = await Promise.all(
          [leftArtifactId, rightArtifactId].map(async (artifactId) => {
            const { state, folder } = await get(
              namespace,
              artifactId,
              context,
              id,
            );
            const size = state.artifact.sizeBytes;
            for (let offset = 0; offset < size; offset += artifactChunkBytes)
              await context.checkAuthorization(
                operations.read.descriptor,
                namespaceReference({ namespace }, context.request.scope),
                {
                  namespace,
                  artifactId,
                  offset,
                  limit: Math.min(artifactChunkBytes, size - offset),
                },
              );
            const contents = await checkArtifactContents(
              state.artifact,
              folder,
              id,
            );
            if (contents.kind !== 'incident')
              fail(
                id,
                'INVALID_INPUT',
                'History comparison requires two incident captures.',
              );
            return contents.data;
          }),
        );
        const data = historyCompareOperation.input.parse({ left, right });
        const result = await execute(
          historyCompareOperation.descriptor.id,
          data,
          context.request.scope,
          context.request,
          { signal: context.signal },
        );
        if (!result.ok) throw new TemporalOperationError(result.error);
        return historyCompareOperation.output.parse(result.data);
      },
    ),
  ];
}
