import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import {
  failureSchema,
  operationRequestSchema,
  TemporalOperationError,
} from 'sempiternal-web';
import type {
  ConnectionContext,
  Operation,
  TaskQueueDiagnosis,
  TaskQueueDiagnosisInput,
} from 'sempiternal-web';
import { createHttpTransport } from 'sempiternal-web/http';
import type { z } from 'zod';
import type { TaskQueueDiagnosisTimelineEntry } from '../../packages/temporal-svelte/dist/index.js';

const workspace = new URL('../../packages/temporal-svelte/', import.meta.url);
const distribution = new URL('dist/', workspace);
const require = createRequire(new URL('package.json', workspace));
const { compileModule } = require('svelte/compiler') as {
  compileModule(
    source: string,
    options: { filename: string; generate: 'client' },
  ): { js: { code: string } };
};

/** Compile packaged runes for live parity without mounting a UI. Browser lifecycle has a separate Playwright gate. */
async function loadSvelteResources() {
  const hooks = registerHooks({
    load(url, context, next) {
      if (!url.startsWith(distribution.href) || !url.endsWith('.svelte.js'))
        return next(url, context);
      return {
        format: 'module',
        source: compileModule(readFileSync(new URL(url), 'utf8'), {
          filename: url,
          generate: 'client',
        }).js.code,
        shortCircuit: true,
      };
    },
  });
  try {
    return await import('../../packages/temporal-svelte/dist/index.js');
  } finally {
    hooks.deregister();
  }
}

export async function createSvelteParity(
  context: ConnectionContext,
  web: (id: string, input: unknown) => Promise<unknown>,
) {
  const {
    createReadResource,
    createCommandTracker,
    createTaskQueueDiagnosisResource,
  } = await loadSvelteResources();
  const scopeKey = () => context.authorizationKey;
  const transport = createHttpTransport({
    endpoint: '/temporal',
    context,
    async fetch(_, init) {
      const request = operationRequestSchema.parse(
        JSON.parse(String(init?.body)),
      );
      const envelope = await web(request.operation, request.input);
      return Response.json(envelope, {
        status: failureSchema.safeParse(envelope).success ? 400 : 200,
      });
    },
  });
  return {
    async queueDiagnosis(input: TaskQueueDiagnosisInput): Promise<{
      summary: string | undefined;
      timeline: readonly TaskQueueDiagnosisTimelineEntry[];
      followUps: TaskQueueDiagnosis['followUps'];
    }> {
      const diagnosis = createTaskQueueDiagnosisResource({
        transport: () => transport,
        readTarget: () => input,
      });
      try {
        await diagnosis.refresh();
        if (diagnosis.resource.initialError)
          throw new TemporalOperationError(diagnosis.resource.initialError);
        return {
          summary: diagnosis.summary,
          timeline: diagnosis.timeline,
          followUps: diagnosis.followUps,
        };
      } finally {
        diagnosis.dispose();
      }
    },
    async read<Input extends z.ZodType, Output extends z.ZodType>(
      operation: Operation<Input, Output>,
      input: z.input<Input>,
    ) {
      const resource = createReadResource({
        operationId: operation.descriptor.id,
        readInput: () => input,
        key: () => JSON.stringify(input),
        scopeKey,
        read: (value, signal) =>
          transport.execute(operation, value, { signal }),
      });
      try {
        await resource.refresh();
        if (resource.initialError)
          throw new TemporalOperationError(resource.initialError);
        if (!resource.result)
          throw new Error('Svelte did not publish an operation result');
        return resource.result.data;
      } finally {
        resource.dispose();
      }
    },
    async command<Input extends z.ZodType, Output extends z.ZodType>(
      operation: Operation<Input, Output>,
      input: z.input<Input>,
    ) {
      const commands = createCommandTracker({ scopeKey });
      const resource = operation.reference(
        operation.input.parse(input),
        context,
      );
      try {
        return await commands.run(operation.descriptor, resource, () =>
          transport.execute(operation, input),
        );
      } finally {
        commands.dispose();
      }
    },
  };
}
