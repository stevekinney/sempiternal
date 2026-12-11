// Generated from the pinned SDK by tooling/inventory.ts.
import { z } from 'zod';
import * as wire from './wire.js';

// prettier-ignore
export const failureDefinitions = {
  'application': ['applicationFailureInfo', z.strictObject({ type: z.string().optional(), nonRetryable: z.boolean().optional(), details: wire.wireRecordSchema.optional(), nextRetryDelay: wire.wireRecordSchema.optional(), category: z.number().int().optional() })],
  'timeout': ['timeoutFailureInfo', z.strictObject({ timeoutType: z.number().int().optional(), lastHeartbeatDetails: wire.wireRecordSchema.optional() })],
  'canceled': ['canceledFailureInfo', z.strictObject({ details: wire.wireRecordSchema.optional(), identity: z.string().optional() })],
  'terminated': ['terminatedFailureInfo', z.strictObject({ identity: z.string().optional() })],
  'server': ['serverFailureInfo', z.strictObject({ nonRetryable: z.boolean().optional() })],
  'reset-workflow': ['resetWorkflowFailureInfo', z.strictObject({ lastHeartbeatDetails: wire.wireRecordSchema.optional() })],
  'activity': ['activityFailureInfo', z.strictObject({ scheduledEventId: wire.decimalSchema.optional(), startedEventId: wire.decimalSchema.optional(), identity: z.string().optional(), activityType: wire.wireRecordSchema.optional(), activityId: z.string().optional(), retryState: z.number().int().optional() })],
  'child-workflow-execution': ['childWorkflowExecutionFailureInfo', z.strictObject({ namespace: z.string().optional(), workflowExecution: wire.wireRecordSchema.optional(), workflowType: wire.wireRecordSchema.optional(), initiatedEventId: wire.decimalSchema.optional(), startedEventId: wire.decimalSchema.optional(), retryState: z.number().int().optional() })],
  'nexus-operation-execution': ['nexusOperationExecutionFailureInfo', z.strictObject({ scheduledEventId: wire.decimalSchema.optional(), endpoint: z.string().optional(), service: z.string().optional(), operation: z.string().optional(), operationId: z.string().optional(), operationToken: z.string().optional() })],
  'nexus-handler': ['nexusHandlerFailureInfo', z.strictObject({ type: z.string().optional(), retryBehavior: z.number().int().optional() })],
} as const;
