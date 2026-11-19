import type { z } from 'zod';
import type { OperationTransport, RequestOptions } from './operation.js';
import type { ConnectionContext } from './references.js';

export type FakeCall = {
  operation: string;
  input: unknown;
  options: RequestOptions | undefined;
};

/** Build an in-memory transport with the same operation validation as Fetch. */
export function createFakeTransport(
  context: ConnectionContext,
  answer: (call: FakeCall) => unknown | Promise<unknown>,
): OperationTransport & { readonly calls: readonly FakeCall[] } {
  const calls: FakeCall[] = [];
  return {
    context,
    calls,
    async execute<Input extends z.ZodType, Output extends z.ZodType>(
      operation: import('./operation.js').Operation<Input, Output>,
      input: z.input<Input>,
      options?: RequestOptions,
    ) {
      const call = {
        operation: operation.descriptor.id,
        input: operation.input.parse(input),
        options,
      };
      calls.push(call);
      return operation.output.parse(await answer(call));
    },
  };
}
