import type { z } from 'zod';
import type { Operation } from '../operation.js';
import type { PreciseTime, WireRecord } from '../wire.js';
import { base64ToBytes, bytesToBase64 } from '../wire.js';
import Long from 'long';
import type { TemporalConnection } from './connection.js';
import { scopedCall } from './connection.js';
import type { CallContext } from './execute.js';
import { installOperation } from './execute.js';

type Acknowledgement = {
  outcome: 'accepted' | 'completed';
  observation: WireRecord;
  correlation?: WireRecord;
};
type Page = { entries: WireRecord[]; cursor?: string; observation: WireRecord };

export function createRpcAdapters(
  connection: TemporalConnection['connection'],
) {
  return {
    read<Input extends z.ZodType, Output extends z.ZodType>(
      operation: Operation<Input, Output>,
      dispatch: (
        input: z.output<Input>,
        context: CallContext,
      ) => Promise<z.input<Output>>,
    ) {
      return installOperation(operation, (input, context) =>
        scopedCall(connection, context, () => dispatch(input, context)),
      );
    },
    page<Input extends z.ZodType, Output extends z.ZodType<Page, Page>>(
      operation: Operation<Input, Output>,
      dispatch: (
        input: z.output<Input>,
        context: CallContext,
      ) => Promise<z.input<Output>>,
    ) {
      return installOperation(operation, (input, context) =>
        scopedCall(connection, context, () => dispatch(input, context)),
      );
    },
    command<Input extends z.ZodType, Output extends z.ZodType<Acknowledgement>>(
      operation: Operation<Input, Output>,
      dispatch: (
        input: z.output<Input>,
        context: CallContext,
        send: <T>(call: () => Promise<T>) => Promise<T>,
      ) => Promise<z.input<Output>>,
    ) {
      return installOperation(operation, (input, context) =>
        dispatch(input, context, (call) => {
          context.markDispatched();
          return scopedCall(connection, context, call);
        }),
      );
    },
  };
}

export const token = (value?: string) =>
  value ? base64ToBytes(value) : undefined;
export const cursor = (value?: Uint8Array | null) =>
  value?.length ? bytesToBase64(value) : undefined;
export const toDuration = (value?: PreciseTime) =>
  value
    ? { seconds: Long.fromString(value.seconds), nanos: value.nanos }
    : undefined;
export const accepted = (observation: WireRecord, requestId?: string) => ({
  outcome: 'accepted' as const,
  observation,
  correlation: requestId ? { requestId } : undefined,
});
