import type { z } from 'zod';
import type { ConnectionContext, ResourceReference } from './references.js';
import type { WireRecord } from './wire.js';

export type OperationDescriptor = {
  id: string;
  schemaVersion: 1;
  family: string;
  behavior: 'read' | 'command' | 'observation';
  inputSchemaId: string;
  outputSchemaId: string;
  capability: string;
  authorizationAction: string;
  idempotency: 'none' | 'request-id' | 'update-id' | 'operation-specific';
  invalidates: readonly string[];
  /**
   * True when a worker polling the Workflow's task queue must answer before the request can
   * finish, as for a Query or an Update. With no worker polling, such a request waits out its
   * deadline; the server then reports how many workers it saw polling.
   */
  requiresWorker: boolean;
};

export type Operation<
  InputSchema extends z.ZodType,
  OutputSchema extends z.ZodType,
> = {
  descriptor: OperationDescriptor;
  input: InputSchema;
  output: OutputSchema;
  reference: (
    input: z.output<InputSchema>,
    context: ConnectionContext,
  ) => ResourceReference;
  correlation?: (input: z.output<InputSchema>) => WireRecord | undefined;
};

export type OperationInput<Contract extends { input: z.ZodType }> = z.input<
  Contract['input']
>;
export type OperationOutput<Contract extends { output: z.ZodType }> = z.output<
  Contract['output']
>;

type OperationOptions<
  InputSchema extends z.ZodType,
  OutputSchema extends z.ZodType,
> = Omit<Operation<InputSchema, OutputSchema>, 'descriptor'> &
  Pick<OperationDescriptor, 'id' | 'family' | 'behavior'> &
  Partial<
    Pick<
      OperationDescriptor,
      'capability' | 'idempotency' | 'invalidates' | 'requiresWorker'
    >
  >;

/** Define the schemas shared by typed callers and an explicitly installed server operation. */
export function defineOperation<
  InputSchema extends z.ZodType,
  OutputSchema extends z.ZodType,
>({
  id,
  family,
  behavior,
  capability = id,
  idempotency = 'none',
  invalidates = [],
  requiresWorker = false,
  ...contract
}: OperationOptions<InputSchema, OutputSchema>): Operation<
  InputSchema,
  OutputSchema
> {
  return {
    descriptor: {
      id,
      schemaVersion: 1,
      family,
      behavior,
      capability,
      idempotency,
      invalidates,
      requiresWorker,
      inputSchemaId: `${id}.input.v1`,
      outputSchemaId: `${id}.output.v1`,
      authorizationAction: `temporal.${id}`,
    },
    ...contract,
  };
}

export type RequestOptions = { signal?: AbortSignal; timeoutMs?: number };

export type OperationTransport = {
  readonly context: ConnectionContext;
  execute<Input extends z.ZodType, Output extends z.ZodType>(
    operation: Operation<Input, Output>,
    input: z.input<Input>,
    options?: RequestOptions,
  ): Promise<z.output<Output>>;
};

export type ResumableSubscription<Cursor, Batch> = {
  observe(
    cursor: Cursor | undefined,
    options: { signal: AbortSignal },
  ): AsyncIterable<Batch, void>;
};
