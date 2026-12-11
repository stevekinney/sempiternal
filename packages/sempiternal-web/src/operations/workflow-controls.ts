import { z } from 'zod';
import { workflowExecutionSchema } from '../references.js';
import type { WorkflowExecution } from '../references.js';
import { name, rawCommand, requestId } from './shared.js';

const target = { execution: workflowExecutionSchema };
const reference = (input: { execution: WorkflowExecution }) => input.execution;
const invalidates = ['workflow.describe', 'workflow.search', 'history.page'];
const lifecycle = z.strictObject({ ...target, ...requestId, reason: name });
const version = { deployment: name, buildId: name };

export const workflowControlOperations = {
  pause: rawCommand(
    { id: 'workflow.pause', input: lifecycle, reference },
    invalidates,
    'request-id',
  ),
  resume: rawCommand(
    { id: 'workflow.resume', input: lifecycle, reference },
    invalidates,
    'request-id',
  ),
  delete: rawCommand(
    { id: 'workflow.delete', input: z.strictObject(target), reference },
    invalidates,
  ),
  changeVersion: rawCommand(
    {
      id: 'workflow.change-version',
      reference,
      input: z.strictObject({
        ...target,
        override: z.discriminatedUnion('type', [
          z.strictObject({ type: z.literal('clear') }),
          z.strictObject({ type: z.literal('auto-upgrade') }),
          z.strictObject({ type: z.literal('pinned'), ...version }),
          z.strictObject({ type: z.literal('one-time'), ...version }),
        ]),
      }),
    },
    invalidates,
  ),
  changePriority: rawCommand(
    {
      id: 'workflow.change-priority',
      reference,
      input: z.strictObject({
        ...target,
        change: z.discriminatedUnion('type', [
          z.strictObject({ type: z.literal('reset') }),
          z.strictObject({
            type: z.literal('set'),
            priorityKey: z.number().positive().int(),
            fairnessKey: name.optional(),
            fairnessWeight: z.number().positive().optional(),
          }),
        ]),
      }),
    },
    invalidates,
  ),
};
