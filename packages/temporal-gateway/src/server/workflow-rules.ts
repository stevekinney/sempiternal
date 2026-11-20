import { inspectWorkflowRule } from '../administration-information.js';
import proto from '@temporalio/proto';
import type { OperationDescriptor } from '../operation.js';
import { namespaceOperations as rules } from '../operations/administration.js';
import { TemporalOperationError } from '../protocol.js';
import type { TemporalConnection } from './connection.js';
import { normalizeMessage } from './protobuf.js';
import {
  accepted,
  createRpcAdapters,
  cursor,
  token,
  toDuration,
} from './rpc.js';

const service = proto.temporal.api.workflowservice.v1;

async function dispatchRule<T>(
  operation: OperationDescriptor,
  method: 'Create' | 'Delete' | 'Describe' | 'List',
  dispatch: () => Promise<T>,
) {
  try {
    return await dispatch();
  } catch (error) {
    if (
      !error ||
      typeof error !== 'object' ||
      !('code' in error) ||
      !('details' in error)
    )
      throw error;
    const rejection =
      error.code === 12 &&
      error.details ===
        `method ${method}WorkflowRule${method === 'List' ? 's' : ''} not supported`
        ? {
            code: 'DISABLED' as const,
            message: 'Workflow Rules are disabled in this namespace.',
            grpcCode: 12,
          }
        : error.code === 3 &&
            error.details === 'Workflow Rule with this ID already exists.'
          ? {
              code: 'CONFLICT' as const,
              message: 'A Workflow Rule already uses this ID.',
              grpcCode: 3,
            }
          : error.code === 3 &&
              error.details === 'Workflow Rule with this ID not Found.'
            ? {
                code: 'NOT_FOUND' as const,
                message: 'The Workflow Rule does not exist.',
                grpcCode: 3,
              }
            : undefined;
    if (!rejection) throw error;
    throw new TemporalOperationError({
      ...rejection,
      operationId: operation.id,
      outcome: 'rejected',
      retry: 'do-not-retry',
    });
  }
}

export function createWorkflowRuleOperations(
  { connection, workflowService: rpc }: TemporalConnection,
  identity: string,
) {
  const { read, page, command } = createRpcAdapters(connection);
  return [
    read(rules.rule, async (input) => {
      const observation = normalizeMessage(
        service.DescribeWorkflowRuleResponse,
        await dispatchRule(rules.rule.descriptor, 'Describe', () =>
          rpc.describeWorkflowRule(input),
        ),
      );
      return { rule: inspectWorkflowRule(observation.rule) };
    }),
    page(rules.listRules, async ({ namespace, cursor: continuation }) => {
      const response = await dispatchRule(
        rules.listRules.descriptor,
        'List',
        () =>
          rpc.listWorkflowRules({
            namespace,
            nextPageToken: token(continuation),
          }),
      );
      const schema = proto.temporal.api.rules.v1.WorkflowRule;
      return {
        entries: response.rules.map((rule) =>
          inspectWorkflowRule(normalizeMessage(schema, schema.create(rule))),
        ),
        cursor: cursor(response.nextPageToken),
        observation: normalizeMessage(
          service.ListWorkflowRulesResponse,
          response,
        ),
      };
    }),
    command(rules.createRule, async (input, _, send) => {
      const response = await dispatchRule(
        rules.createRule.descriptor,
        'Create',
        () =>
          send(() =>
            rpc.createWorkflowRule({
              namespace: input.namespace,
              identity,
              description: input.description,
              spec: {
                id: input.ruleId,
                visibilityQuery: input.visibilityQuery,
                expirationTime: toDuration(input.expiresAt),
                activityStart: { predicate: input.activityPredicate },
                actions: [{ activityPause: {} }],
              },
            }),
          ),
      );
      return accepted(
        normalizeMessage(service.CreateWorkflowRuleResponse, response),
      );
    }),
    command(rules.deleteRule, async (input, _, send) => {
      const response = await dispatchRule(
        rules.deleteRule.descriptor,
        'Delete',
        () => send(() => rpc.deleteWorkflowRule(input)),
      );
      return accepted(
        normalizeMessage(service.DeleteWorkflowRuleResponse, response),
      );
    }),
    command(rules.triggerRule, async ({ execution, ruleId }, _, send) => {
      const response = await send(() =>
        rpc.triggerWorkflowRule({
          namespace: execution.namespace,
          execution,
          id: ruleId,
          identity,
        }),
      );
      return accepted(
        normalizeMessage(service.TriggerWorkflowRuleResponse, response),
      );
    }),
  ];
}
