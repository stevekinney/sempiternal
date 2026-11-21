import type { z } from 'zod';
import { checksumArtifact } from '../artifact-checksum.js';
import type { Operation } from '../operation.js';
import {
  operationPlanCommand,
  operationPlanLifetime,
  operationPlanOperations,
  sealOperationPlan,
  verifyOperationPlan,
} from '../operation-plans.js';
import type { OperationPlan } from '../operation-plans.js';
import { activityOperations } from '../operations/activities.js';
import {
  batchOperations,
  namespaceOperations,
} from '../operations/administration.js';
import { TemporalOperationError } from '../protocol.js';
import { referenceKey } from '../references.js';
import type { ResourceReference } from '../references.js';
import { workflowOperations } from '../workflow.js';
import { authorizeBatchTargets } from './batch.js';
import { installOperation } from './execute.js';
import { inspectAdministrationPlan } from './operation-plan-administration.js';
import { failOperationPlan as fail } from './operation-plan-administration.js';
import type { CallContext, OperationExecutor } from './execute.js';

const { prepare, show, apply } = operationPlanOperations;
type Request = OperationPlan['request'];
type Preconditions = OperationPlan['preconditions'];
type Execution = Extract<
  ResourceReference,
  { kind: 'workflow-execution' | 'activity-execution' }
>;
export function installOperationPlans(
  execute: OperationExecutor['execute'],
  executeReviewed: OperationExecutor['execute'] = execute,
) {
  async function invoke<Input extends z.ZodType, Output extends z.ZodType>(
    operation: Operation<Input, Output>,
    input: z.input<Input>,
    context: CallContext,
  ) {
    const result = await execute(
      operation.descriptor.id,
      input,
      context.request.scope,
      context.request,
      {
        signal: context.signal,
        timeoutMs: Math.max(1, context.deadline - Date.now()),
      },
    );
    if (!result.ok) throw new TemporalOperationError(result.error);
    return operation.output.parse(result.data);
  }

  async function freeze(
    input: z.output<typeof batchOperations.start.input>,
    context: CallContext,
  ) {
    const { target, namespace } = input;
    if (!('query' in target)) return target;
    const query = target.query;
    const workflows: Extract<Execution, { kind: 'workflow-execution' }>[] = [];
    const activities: Extract<Execution, { kind: 'activity-execution' }>[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const previous = cursor;
      if (target.type === 'query') {
        const result = await invoke(
          workflowOperations.search,
          { criteria: { namespace, query }, pageSize: 100, cursor },
          context,
        );
        workflows.push(...result.entries.map(({ execution }) => execution));
        cursor = result.cursor;
      } else {
        const result = await invoke(
          activityOperations.list,
          { namespace, query, pageSize: 100, cursor },
          context,
        );
        activities.push(
          ...result.entries.map(({ activityId, runId }) => ({
            kind: 'activity-execution' as const,
            namespace,
            activityId,
            runId,
            connectionId: context.request.scope.connectionId,
          })),
        );
        cursor = result.cursor;
      }
      if (!cursor) break;
      if (cursor === previous)
        fail(
          prepare.descriptor.id,
          'CONFLICT',
          'Visibility did not advance while freezing batch targets.',
        );
    }
    if (cursor || workflows.length + activities.length > 1000)
      fail(
        prepare.descriptor.id,
        'INVALID_INPUT',
        'The query exceeds the bounded batch review. Narrow the query or explicitly review it as a live query.',
      );
    if (workflows.length + activities.length === 0)
      fail(
        prepare.descriptor.id,
        'INVALID_INPUT',
        'The query selected no exact runs.',
      );
    return target.type === 'query'
      ? { type: 'exact' as const, executions: workflows }
      : { type: 'exact-activities' as const, executions: activities };
  }

  async function inspect(
    action: Request,
    context: CallContext,
    operationId: string,
  ): Promise<Preconditions> {
    const scope = context.request.scope;
    const resource = prepare.reference({ request: action }, scope);
    await context.checkAuthorization(
      operationPlanCommand(action.operation).descriptor,
      resource,
      action.input,
    );
    if (resource.connectionId !== scope.connectionId)
      fail(
        operationId,
        'INVALID_INPUT',
        'The operation plan target is outside the selected connection.',
      );
    if (!('namespace' in resource))
      return inspectAdministrationPlan(
        action,
        resource,
        operationId,
        (operation, input) => invoke(operation, input, context),
      );
    const namespace = await invoke(
      namespaceOperations.describe,
      { namespace: resource.namespace },
      context,
    );
    const states: Preconditions = [
      {
        resource: namespaceOperations.describe.reference(
          { namespace: resource.namespace },
          scope,
        ),
        namespaceId: namespace.namespaceInfo.id,
        ...(action.operation === 'namespace.delete'
          ? { stateCode: namespace.namespaceInfo.stateCode }
          : {}),
      },
    ];
    let executions: readonly Execution[];
    if (
      action.operation === 'workflow.terminate' ||
      action.operation === 'workflow.request-cancellation' ||
      action.operation === 'workflow.delete'
    ) {
      executions = [action.input.execution];
    } else if (
      action.operation === 'batch.start' ||
      action.operation === 'batch.stop'
    ) {
      const { namespace, jobId } = action.input;
      let job;
      try {
        job = await invoke(
          batchOperations.describe,
          { namespace, jobId },
          context,
        );
      } catch (error) {
        if (
          !(error instanceof TemporalOperationError) ||
          error.detail.code !== 'NOT_FOUND' ||
          action.operation !== 'batch.start'
        )
          throw error;
      }
      if (action.operation === 'batch.stop') {
        if (job?.state !== 'running' || job.jobId !== jobId)
          fail(
            operationId,
            'CONFLICT',
            'The reviewed batch job must be running.',
          );
        return [
          ...states,
          {
            resource,
            stateCode: job.stateCode,
            startTime: job.observation.startTime,
          },
        ];
      }
      if (job)
        fail(
          operationId,
          'CONFLICT',
          'The reviewed batch job ID is already in use.',
        );
      states.push({ resource });
      await authorizeBatchTargets(action.input, context);
      const target = action.input.target;
      executions = 'executions' in target ? target.executions : [];
    } else {
      return [
        ...states,
        ...(await inspectAdministrationPlan(
          action,
          resource,
          operationId,
          (operation, input) => invoke(operation, input, context),
        )),
      ];
    }

    const keys = new Set<string>();
    for (const execution of executions) {
      const key = referenceKey(execution);
      if (
        execution.connectionId !== scope.connectionId ||
        execution.namespace !== resource.namespace ||
        keys.has(key)
      )
        fail(
          operationId,
          'INVALID_INPUT',
          'Exact targets must be unique and share the selected connection and namespace.',
        );
      keys.add(key);
    }

    async function executionState(execution: Execution) {
      if (execution.kind === 'activity-execution') {
        const { activityId, namespace, runId } = execution;
        const result = await invoke(
          activityOperations.describe,
          {
            namespace,
            activityId,
            runId,
            includeHeartbeatDetails: false,
            includeLastFailure: false,
          },
          context,
        );
        if (result.runId !== runId)
          fail(
            operationId,
            'CONFLICT',
            'Describe resolved a different Activity Run.',
          );
        return { resource: execution, stateCode: result.info.statusCode };
      }
      const result = await invoke(
        workflowOperations.describe,
        { selector: execution },
        context,
      );
      if (referenceKey(result.execution) !== referenceKey(execution))
        fail(
          operationId,
          'CONFLICT',
          'Describe resolved a different Workflow Run.',
        );
      if (
        (action.operation === 'workflow.terminate' ||
          action.operation === 'workflow.request-cancellation') &&
        result.status !== 'running' &&
        result.status !== 'paused'
      )
        fail(
          operationId,
          'CONFLICT',
          'The reviewed Workflow must still be open.',
        );
      if (
        action.operation === 'workflow.delete' &&
        ['running', 'paused', 'unknown', 'unspecified'].includes(result.status)
      )
        fail(
          operationId,
          'CONFLICT',
          'The reviewed Workflow must have a confirmed terminal status.',
        );
      return { resource: execution, stateCode: result.statusCode };
    }

    for (let index = 0; index < executions.length; index += 16)
      states.push(
        ...(await Promise.all(
          executions.slice(index, index + 16).map(executionState),
        )),
      );
    return states;
  }

  return [
    installOperation(prepare, async ({ request, queryMode }, context) => {
      let selection: OperationPlan['selection'] = { type: 'exact', count: 1 };
      if (request.operation === 'batch.start') {
        const { target } = request.input;
        if ('query' in target) {
          if (!queryMode)
            fail(
              prepare.descriptor.id,
              'INVALID_INPUT',
              'Choose whether to freeze the query or submit it live.',
            );
          if (queryMode === 'live') {
            selection = { type: 'live-query', query: target.query };
          } else {
            await context.checkAuthorization(
              batchOperations.start.descriptor,
              prepare.reference({ request }, context.request.scope),
              request.input,
            );
            const frozen = await freeze(request.input, context);
            if (!('executions' in frozen))
              throw new Error('Expected frozen batch executions.');
            selection = {
              type: 'frozen-query',
              count: frozen.executions.length,
              query: target.query,
            };
            request = {
              ...request,
              input: { ...request.input, target: frozen },
            };
          }
        } else {
          if (queryMode)
            fail(
              prepare.descriptor.id,
              'INVALID_INPUT',
              'Query mode requires a query selector.',
            );
          selection = { type: 'exact', count: target.executions.length };
        }
      } else if (queryMode) {
        fail(
          prepare.descriptor.id,
          'INVALID_INPUT',
          'Query mode requires a batch query.',
        );
      }
      const preconditions = await inspect(
        request,
        context,
        prepare.descriptor.id,
      );
      const preparedAt = Date.now();
      return sealOperationPlan({
        version: 1,
        request,
        selection,
        preconditions,
        preparedAt,
        expiresAt: preparedAt + operationPlanLifetime,
        connectionId: context.request.scope.connectionId,
        limitations: [
          'Temporal can change a target after this precondition check. Apply is not atomic.',
          ...(selection.type === 'live-query'
            ? [
                'Temporal evaluates the query during batch processing. The plan does not enumerate the affected runs.',
              ]
            : []),
          ...(request.operation === 'schedule.patch' &&
          request.input.change.type === 'backfill'
            ? [
                'Matching times estimate potential Schedule Actions. Temporal applies the configured overlap and catch-up behavior.',
              ]
            : []),
          ...(request.operation === 'batch.start'
            ? [
                'Acceptance creates a batch job. Read the job separately for progress and partial failures.',
              ]
            : []),
        ],
      });
    }),
    installOperation(show, async ({ plan }) => {
      try {
        return await verifyOperationPlan(plan);
      } catch {
        return fail(
          show.descriptor.id,
          'INVALID_INPUT',
          'The operation plan is invalid or has been modified.',
        );
      }
    }),
    installOperation(apply, async ({ plan, confirm }, context) => {
      try {
        await verifyOperationPlan(plan);
      } catch {
        fail(
          apply.descriptor.id,
          'INVALID_INPUT',
          'The operation plan is invalid or has been modified.',
        );
      }
      if (
        confirm !== plan.digest ||
        plan.connectionId !== context.request.scope.connectionId
      )
        fail(
          apply.descriptor.id,
          'INVALID_INPUT',
          'Confirmation and connection must match the reviewed plan.',
        );
      const now = Date.now();
      if (
        plan.expiresAt !== plan.preparedAt + operationPlanLifetime ||
        plan.preparedAt > now ||
        plan.expiresAt <= now
      )
        fail(
          apply.descriptor.id,
          'CONFLICT',
          'The reviewed plan has expired or has an invalid time window.',
        );
      const action = plan.request;
      const target =
        action.operation === 'batch.start' ? action.input.target : undefined;
      if (target && 'query' in target) {
        if (
          plan.selection.type !== 'live-query' ||
          plan.selection.query !== target.query
        )
          fail(
            apply.descriptor.id,
            'INVALID_INPUT',
            'A live batch must match its reviewed query.',
          );
      } else if (
        plan.selection.type === 'live-query' ||
        plan.selection.count !== (target?.executions.length ?? 1) ||
        (!target && plan.selection.type !== 'exact')
      ) {
        fail(
          apply.descriptor.id,
          'INVALID_INPUT',
          'The plan selection does not match its exact targets.',
        );
      }
      const current = await inspect(action, context, apply.descriptor.id);
      if (
        (await checksumArtifact(current)) !==
        (await checksumArtifact(plan.preconditions))
      )
        fail(
          apply.descriptor.id,
          'CONFLICT',
          'The reviewed state changed before apply.',
        );
      if (Date.now() >= plan.expiresAt)
        fail(
          apply.descriptor.id,
          'CONFLICT',
          'The plan expired during validation.',
        );
      const result = await executeReviewed(
        action.operation,
        action.input,
        context.request.scope,
        context.request,
        {
          signal: context.signal,
          timeoutMs: Math.max(1, context.deadline - Date.now()),
        },
      );
      if (!result.ok) throw new TemporalOperationError(result.error);
      return apply.output.parse(result.data);
    }),
  ];
}
