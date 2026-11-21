import { worktreeDevelopmentOperations } from './worktree-development.js';
import { z } from 'zod';
import { defineOperation, type Operation } from './operation.js';
import {
  identifierSchema,
  type ConnectionContext,
  type ResourceReference,
} from './references.js';
import { replayReportSchema } from './replay.js';

const presetInput = z.strictObject({ preset: identifierSchema });

const connectionReference = (
  _input: { preset: string },
  context: ConnectionContext,
): ResourceReference => ({
  kind: 'connection',
  connectionId: context.connectionId,
});

export const serverStateSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('running'), endpoint: identifierSchema }),
  z.strictObject({ state: z.literal('closed') }),
]);

export const codecStateSchema = serverStateSchema;

const authorizationUrl = z.url().refine((raw) => {
  const url = new URL(raw);
  return (
    ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
  );
});
export const authStatusSchema = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('authenticated'),
    subject: identifierSchema.optional(),
    expiresAt: z.number().int().positive().optional(),
  }),
  z.strictObject({
    state: z.literal('unauthenticated'),
    authorizationUrl: authorizationUrl.optional(),
  }),
]);

function hostCommand<Output extends z.ZodType>(
  id: string,
  output: Output,
  behavior: 'read' | 'command' | 'observation' = 'command',
) {
  return defineOperation({
    id,
    family: 'host',
    behavior,
    input: presetInput,
    output,
    reference: connectionReference,
  });
}

export const hostOperations = {
  devUp: worktreeDevelopmentOperations.up,
  devStatus: worktreeDevelopmentOperations.status,
  devDown: worktreeDevelopmentOperations.down,
  serverStart: hostCommand('host.server.start', serverStateSchema),
  serverStatus: hostCommand('host.server.status', serverStateSchema, 'read'),
  serverStop: hostCommand('host.server.stop', serverStateSchema),
  codecStart: hostCommand('host.codec.start', codecStateSchema),
  codecStatus: hostCommand('host.codec.status', codecStateSchema, 'read'),
  codecStop: hostCommand('host.codec.stop', codecStateSchema),
  authLogin: hostCommand('host.auth.login', authStatusSchema),
  authStatus: hostCommand('host.auth.status', authStatusSchema, 'read'),
  authLogout: hostCommand('host.auth.logout', authStatusSchema),
  historyReplay: hostCommand('host.history.replay', replayReportSchema),
} satisfies Record<string, Operation<typeof presetInput, z.ZodType>>;

export type HostOperation =
  (typeof hostOperations)[keyof typeof hostOperations];
