// The handlers a run can be sent a message through, and where the list came from. The page has
// four sources, in this order of trust: the project manifest the host declares (names, kinds and a
// schema for each argument), the handler names the worker's own metadata query reports (no schema),
// the worker's refusal of that query, and nothing at all. Whatever the source, the composer is the
// same; the source changes only which handlers are listed and whether arguments are checked.
import type { WirePayload } from 'sempiternal-web';
import {
  startFields,
  type StartField,
} from '../../executions/lib/start-form.js';
import type { DeclaredWorkflow } from '../operations.js';

export type MessageKind = 'query' | 'signal' | 'update';
export const messageKinds: readonly MessageKind[] = [
  'query',
  'signal',
  'update',
];

export type Handler = {
  kind: MessageKind;
  name: string;
  description: string | undefined;
  /** One field per argument, when a schema says what they are; `undefined` means raw JSON. */
  fields: StartField[] | undefined;
};

/** The handlers a manifest declares for one workflow type, each with the fields its schema names. */
export function handlersOfDeclaration(workflow: DeclaredWorkflow): Handler[] {
  return workflow.messages.map((message) => ({
    kind: message.kind,
    name: message.name,
    description: message.description,
    fields: startFields(message.inputSchema),
  }));
}

const readable = new Set(['json/plain', 'json/protobuf']);
const decode = (encoded: string | undefined): string | undefined => {
  if (encoded === undefined) return undefined;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(
      Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0)),
    );
  } catch {
    return undefined;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const definitions: readonly [MessageKind, string][] = [
  ['query', 'queryDefinitions'],
  ['signal', 'signalDefinitions'],
  ['update', 'updateDefinitions'],
];

/**
 * The handler names a worker's `__temporal_workflow_metadata` answer lists. The answer is a JSON
 * payload; one that is not readable as JSON, or has no definition, lists nothing, and that is said
 * as "lists none" and not as an error. Names carry no argument schema.
 */
export function handlersOfMetadata(
  payloads: readonly WirePayload[],
): Handler[] {
  const handlers: Handler[] = [];
  for (const payload of payloads) {
    const encoding = decode(payload.metadata?.encoding);
    const text = decode(payload.data);
    if (encoding === undefined || !readable.has(encoding) || text === undefined)
      continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    const definition = isRecord(parsed) ? parsed.definition : undefined;
    if (!isRecord(definition)) continue;
    for (const [kind, key] of definitions) {
      const listed = definition[key];
      if (!Array.isArray(listed)) continue;
      for (const item of listed) {
        if (
          !isRecord(item) ||
          typeof item.name !== 'string' ||
          item.name === ''
        )
          continue;
        handlers.push({
          kind,
          name: item.name,
          description:
            typeof item.description === 'string' && item.description !== ''
              ? item.description
              : undefined,
          fields: undefined,
        });
      }
    }
  }
  return handlers;
}
