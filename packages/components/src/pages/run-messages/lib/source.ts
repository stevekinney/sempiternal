// Where the forms come from, decided once from what the reads answered. The manifest wins because
// it carries the schemas; a worker's own metadata comes second and names handlers only; a worker
// that refuses the metadata query, or a host that cannot ask it, leaves the person to type the
// handler's name. A source is derived from answers and never chosen from the address.
import type { Handler } from './handlers.js';
import { handlersOfDeclaration } from './handlers.js';
import type { DeclaredWorkflow } from '../operations.js';

/** The codes the host answers when it has no manifest or does not install the operation. */
export const noManifestCodes: readonly string[] = [
  'INVALID_INPUT',
  'UNSUPPORTED',
  'NOT_FOUND',
];

export type ApplicationReading =
  | { state: 'waiting' }
  | {
      state: 'declared';
      source: string;
      revision: string;
      workflow: DeclaredWorkflow;
    }
  | { state: 'undeclared' }
  | { state: 'unreadable'; code: string; message: string };

export type MetadataState =
  | { state: 'not-needed' }
  | { state: 'waiting' }
  | { state: 'no-worker' }
  | { state: 'observed'; handlers: Handler[] }
  | { state: 'rejected' }
  | { state: 'failed'; code: string; message: string };

export type FormSource =
  | {
      kind: 'manifest';
      source: string;
      revision: string;
      handlers: Handler[];
    }
  | { kind: 'metadata'; worker: 'answered' | 'absent'; handlers: Handler[] }
  | { kind: 'rejected' }
  | {
      kind: 'none';
      /** Why nothing could be asked, when something was tried and failed. */
      failure: { code: string; message: string } | undefined;
    };

/** The source the reads settle on, or `undefined` while one of them is still outstanding. */
export function sourceOf(
  application: ApplicationReading,
  metadata: MetadataState,
): FormSource | undefined {
  if (application.state === 'waiting') return undefined;
  if (application.state === 'declared')
    return {
      kind: 'manifest',
      source: application.source,
      revision: application.revision,
      handlers: handlersOfDeclaration(application.workflow),
    };
  switch (metadata.state) {
    case 'waiting':
    case 'not-needed':
      return metadata.state === 'waiting'
        ? undefined
        : { kind: 'none', failure: undefined };
    case 'no-worker':
      return { kind: 'metadata', worker: 'absent', handlers: [] };
    case 'observed':
      return {
        kind: 'metadata',
        worker: 'answered',
        handlers: metadata.handlers,
      };
    case 'rejected':
      return { kind: 'rejected' };
    case 'failed':
      return {
        kind: 'none',
        failure: { code: metadata.code, message: metadata.message },
      };
  }
}

/** Whether the source lists handlers to choose from, as opposed to taking a typed name. */
export const listsHandlers = (source: FormSource) =>
  source.kind === 'manifest' ||
  (source.kind === 'metadata' && source.worker === 'answered');

/** Whether the source checks arguments against a schema before anything is sent. */
export const checksArguments = (source: FormSource) =>
  source.kind === 'manifest';
