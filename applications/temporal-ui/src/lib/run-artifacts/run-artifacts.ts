import {
  artifactOperations,
  TemporalOperationError,
  type ArtifactDescriptor,
  type OperationTransport,
} from 'sempiternal-web';

/** The run an operator is looking at, as the address names it. */
export type RunReference = {
  namespace: string;
  workflowId: string;
  runId: string;
};

/**
 * What the run view shows of an artifact before it is opened: the descriptor's own fields and
 * nothing of the contents. `artifact.list` answers only finalized, unexpired artifacts, so every
 * preview is of a finalized one.
 */
export type ArtifactPreview = Pick<
  ArtifactDescriptor,
  'artifactId' | 'kind' | 'sizeBytes' | 'sha256' | 'createdAt' | 'expiresAt'
> & { finalized: true };

/** Why a reference shows no contents, in a sentence an operator can act on. */
export type Withheld = {
  cause: 'forbidden' | 'not-configured' | 'not-found' | 'failed';
  reason: string;
};

export type Listing =
  | { state: 'listed'; previews: ArtifactPreview[] }
  | ({ state: 'withheld' } & Withheld);

export type Chunk =
  | { state: 'read'; bytes: Uint8Array; nextOffset: number | undefined }
  | ({ state: 'withheld' } & Withheld);

/** Maps a failed artifact call to the reason shown in place of contents. */
export function withheldBecause(error: unknown): Withheld {
  const code =
    error instanceof TemporalOperationError ? error.detail.code : undefined;
  if (code === 'FORBIDDEN')
    return {
      cause: 'forbidden',
      reason: 'You are not permitted to read this artifact.',
    };
  if (code === 'UNSUPPORTED')
    return {
      cause: 'not-configured',
      reason: 'No artifact store is configured for this connection.',
    };
  if (code === 'NOT_FOUND')
    return {
      cause: 'not-found',
      reason: 'This artifact has expired or was discarded.',
    };
  return { cause: 'failed', reason: 'The artifact could not be read.' };
}

/** Lists the finalized artifacts whose descriptor names this run. Reads descriptors only. */
export async function listRunArtifacts(
  transport: OperationTransport,
  run: RunReference,
  options: { signal?: AbortSignal } = {},
): Promise<Listing> {
  try {
    const { artifacts } = await transport.execute(
      artifactOperations.list,
      run,
      options,
    );
    return {
      state: 'listed',
      previews: artifacts
        // The store filters by run; a descriptor that does not name this run is never shown.
        .filter(
          (artifact) =>
            artifact.workflowId === run.workflowId &&
            artifact.runId === run.runId,
        )
        .map(
          ({ artifactId, kind, sizeBytes, sha256, createdAt, expiresAt }) => ({
            artifactId,
            kind,
            sizeBytes,
            sha256,
            createdAt,
            expiresAt,
            finalized: true,
          }),
        ),
    };
  } catch (error) {
    return { state: 'withheld', ...withheldBecause(error) };
  }
}

/** Reads one bounded chunk (the operation's default of 64 KiB) of an artifact, only ever called when it is opened. */
export async function readArtifactChunk(
  transport: OperationTransport,
  run: RunReference,
  artifactId: string,
  offset: number,
  options: { signal?: AbortSignal } = {},
): Promise<Chunk> {
  try {
    const answer = await transport.execute(
      artifactOperations.read,
      {
        namespace: run.namespace,
        artifactId,
        offset,
      },
      options,
    );
    return {
      state: 'read',
      bytes: Uint8Array.from(atob(answer.data), (character) =>
        character.charCodeAt(0),
      ),
      nextOffset: answer.nextOffset,
    };
  } catch (error) {
    return { state: 'withheld', ...withheldBecause(error) };
  }
}

/** A byte count in the units a person reads: `150 000` bytes is `146.5 KiB`. */
export function artifactSizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/** A stored time, in a fixed locale and zone so two operators read the same words. */
export function artifactTimeText(milliseconds: number): string {
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short',
  }).format(milliseconds);
}
