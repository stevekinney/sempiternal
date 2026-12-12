import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { join } from 'node:path';
import type { ArtifactDescriptor } from '../artifacts.js';
import { incidentCaptureOperation } from '../incident.js';
import { TemporalOperationError } from '../protocol.js';
import { referenceKey } from '../references.js';
import { verifyReplayCorpus } from '../replay-corpus.js';
import { privateFile, readBytes } from './artifact-files.js';

export function artifactFailure(
  operationId: string,
  code: 'INVALID_INPUT' | 'CONFLICT' | 'NOT_FOUND',
  message: string,
): never {
  throw new TemporalOperationError({
    operationId,
    code,
    message,
    outcome: 'not-dispatched',
    retry: 'do-not-retry',
  });
}

export function artifactDigest(data: string | Buffer) {
  return createHash('sha256').update(data).digest('hex');
}

function againstScope(
  artifact: Omit<ArtifactDescriptor, 'resourceUri'>,
  scope: { namespace: string; connectionId: string },
) {
  return (
    scope.namespace === artifact.namespace &&
    scope.connectionId === artifact.connectionId
  );
}

export async function checkArtifactContents(
  artifact: Omit<ArtifactDescriptor, 'resourceUri'>,
  folder: string,
  operationId: string,
) {
  const { file, size } = await privateFile(
    join(folder, 'data'),
    constants.O_RDONLY,
    artifact.sizeBytes,
  );
  let value: unknown;
  try {
    if (size !== artifact.sizeBytes)
      artifactFailure(
        operationId,
        'CONFLICT',
        'Upload has not reached its declared size.',
      );
    const bytes = await readBytes(file, size, 0);
    if (artifactDigest(bytes) !== artifact.sha256)
      artifactFailure(
        operationId,
        'INVALID_INPUT',
        'Artifact SHA-256 does not match its declaration.',
      );
    try {
      value = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      );
    } catch {
      artifactFailure(
        operationId,
        'INVALID_INPUT',
        'Artifact must contain UTF-8 JSON.',
      );
    }
  } finally {
    await file.close();
  }
  if (artifact.kind === 'replay-corpus') {
    const corpus = await verifyReplayCorpus(value).catch(() =>
      artifactFailure(
        operationId,
        'INVALID_INPUT',
        'Artifact is not a valid replay corpus.',
      ),
    );
    if (!againstScope(artifact, corpus.selection))
      artifactFailure(
        operationId,
        'INVALID_INPUT',
        'Corpus contents are outside the declared scope.',
      );
    return { kind: 'replay-corpus' as const, data: corpus };
  }
  const result = incidentCaptureOperation.output.safeParse(value);
  if (!result.success)
    artifactFailure(
      operationId,
      'INVALID_INPUT',
      'Artifact is not a valid incident capture.',
    );
  const incident = result.data;
  if (
    !againstScope(artifact, incident.execution) ||
    (incident.history.state === 'captured' &&
      referenceKey(incident.history.data.execution) !==
        referenceKey(incident.execution)) ||
    (incident.replayHistory?.state === 'captured' &&
      referenceKey(incident.replayHistory.data.execution) !==
        referenceKey(incident.execution))
  )
    artifactFailure(
      operationId,
      'INVALID_INPUT',
      'Incident contents are outside the declared execution.',
    );
  return { kind: 'incident' as const, data: incident };
}
