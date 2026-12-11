import proto from '@temporalio/proto';
import {
  advancedSearchAttributesOperation,
  advancedSystemInfoOperation,
} from '../advanced-operations.js';
import { inspectSystemInformation } from '../administration-information.js';
import { inspectSearchAttributeTypes } from './search-attribute-types.js';
import { wireRecordSchema } from '../wire.js';
import { normalizeMessage } from './protobuf.js';
import { scopedCall } from './connection.js';
import type { TemporalConnection } from './connection.js';
import { installOperation } from './execute.js';
import type { CallContext } from './execute.js';

const service = proto.temporal.api.workflowservice.v1;

/** Install only the checked-in, read-only advanced RPC allowlist. */
export function createAdvancedOperations(temporal: TemporalConnection) {
  const { connection, workflowService: rpc } = temporal;
  const call = <T>(context: CallContext, operation: () => Promise<T>) =>
    scopedCall(connection, context, operation);
  return [
    installOperation(advancedSystemInfoOperation, async (_, context) => {
      const response = await call(context, () => rpc.getSystemInfo({}));
      return inspectSystemInformation(
        normalizeMessage(service.GetSystemInfoResponse, response),
      );
    }),
    installOperation(advancedSearchAttributesOperation, async (_, context) => {
      const response = await call(context, () => rpc.getSearchAttributes({}));
      const observation = wireRecordSchema.parse(
        normalizeMessage(service.GetSearchAttributesResponse, response),
      );
      return {
        searchAttributes: inspectSearchAttributeTypes(observation.keys),
        observation,
      };
    }),
  ];
}
