import { z } from 'zod';
import { operationJsonSchema } from '../discovery.js';
import { applicationManifestOperation } from '../application-manifest.js';
import type { ApplicationManifest } from '../application-manifest.js';
import type { WorkflowMessageContract } from '../message-contracts.js';
import type { OperationInput } from '../operation.js';
import { TemporalOperationError } from '../protocol.js';
import type { WorkflowExecution } from '../references.js';
import type { MessageInput } from '../wire.js';
import { workflowOperations } from '../workflow.js';
import type { TemporalConnection } from './connection.js';
import { scopedCall } from './connection.js';
import type { CallContext } from './execute.js';
import { installOperation } from './execute.js';

type Workflow = ApplicationManifest['workflows'][number];
type Message = WorkflowMessageContract<z.ZodType, z.ZodType>;
type RegisteredWorkflow = {
  start: Workflow['start'];
  taskQueues: ReadonlySet<string>;
  messages: Map<string, Message>;
};
type Start = OperationInput<typeof workflowOperations.start>;
type TargetMessage = {
  execution: WorkflowExecution;
  name: string;
  arguments: MessageInput;
};

function compileManifest({
  version,
  revision,
  source,
  workflows,
}: ApplicationManifest) {
  const scopes = new Map<string, Map<string, RegisteredWorkflow>>();
  const description = applicationManifestOperation.output.parse({
    version,
    revision,
    source,
    provenance: 'project-declared',
    workflows: workflows.map((workflow) => {
      const { namespace, taskQueues, description, contract } = workflow;
      const { workflowType, protocolVersion } = contract;
      const scope =
        scopes.get(namespace) ?? new Map<string, RegisteredWorkflow>();
      if (scope.has(workflowType))
        throw new Error(
          'Duplicate Workflow type in an application manifest namespace.',
        );
      scopes.set(namespace, scope);
      const messages = new Map<string, Message>();
      const declared = Object.values(contract.messages).map((message) => {
        const { kind, name, description, input, output } = message;
        const key = kind + ':' + name;
        if (messages.has(key))
          throw new Error(
            'Duplicate message in an application manifest Workflow.',
          );
        messages.set(key, message);
        return {
          kind,
          name,
          ...(description !== undefined && { description }),
          inputSchema: operationJsonSchema(input, 'input'),
          ...(kind !== 'signal' && {
            outputSchema: operationJsonSchema(output, 'output'),
          }),
        };
      });
      scope.set(workflowType, {
        start: workflow.start,
        taskQueues: new Set(taskQueues),
        messages,
      });
      return {
        namespace,
        taskQueues,
        ...(description !== undefined && { description }),
        workflowType,
        protocolVersion,
        startSchema: operationJsonSchema(workflow.start, 'input'),
        ...(workflow.result && {
          resultSchema: operationJsonSchema(workflow.result, 'output'),
        }),
        messages: declared,
      };
    }),
  });
  return { scopes, description };
}

export function createApplicationInputValidation(
  temporal: TemporalConnection,
  manifest: ApplicationManifest,
) {
  const { scopes, description } = compileManifest(manifest);
  const operations = workflowOperations;

  function invalid(operationId: string, message: string): never {
    throw new TemporalOperationError({
      code: 'INVALID_INPUT',
      operationId,
      message,
      outcome: 'not-dispatched',
      retry: 'do-not-retry',
    });
  }

  async function validateArguments(
    schema: z.ZodType,
    input: MessageInput,
    operationId: string,
  ) {
    if (
      input.encoding === 'application' &&
      !(await schema.safeParseAsync(input.values)).success
    )
      invalid(
        operationId,
        'Arguments do not match the declared application schema.',
      );
  }

  async function start(input: Start, operationId: string) {
    if (input.arguments.encoding === 'wire') return;
    const declared = scopes.get(input.namespace)?.get(input.workflowType);
    if (!declared) return;
    if (!declared.taskQueues.has(input.taskQueue))
      invalid(
        operationId,
        'Task Queue is outside the declared application Workflow configuration.',
      );
    await validateArguments(declared.start, input.arguments, operationId);
  }

  async function message(
    namespace: string,
    workflowType: string,
    kind: Message['kind'],
    name: string,
    input: MessageInput,
    operationId: string,
  ) {
    if (input.encoding === 'wire') return;
    const declared = scopes.get(namespace)?.get(workflowType);
    if (!declared) return;
    const handler = declared.messages.get(kind + ':' + name);
    if (!handler)
      return invalid(
        operationId,
        'Message is not declared for this application Workflow.',
      );
    await validateArguments(handler.input, input, operationId);
  }

  async function existing(
    kind: Message['kind'],
    input: TargetMessage,
    context: CallContext,
  ) {
    const { execution } = input;
    if (input.arguments.encoding === 'wire' || !scopes.has(execution.namespace))
      return;
    await context.checkAuthorization(
      operations.describe.descriptor,
      execution,
      { selector: execution },
    );
    const { workflowExecutionInfo: info } = await scopedCall(
      temporal.connection,
      context,
      () =>
        temporal.workflowService.describeWorkflowExecution({
          namespace: execution.namespace,
          execution,
        }),
    );
    if (
      !info?.type?.name ||
      info.execution?.workflowId !== execution.workflowId ||
      info.execution?.runId !== execution.runId
    )
      throw new TemporalOperationError({
        code: 'INVALID_RESPONSE',
        operationId: operations[kind].descriptor.id,
        message:
          'Describe did not resolve the exact Workflow type for application validation.',
        outcome: 'not-dispatched',
        retry: 'do-not-retry',
      });
    await message(
      execution.namespace,
      info.type.name,
      kind,
      input.name,
      input.arguments,
      operations[kind].descriptor.id,
    );
  }

  return {
    discovery: installOperation(
      applicationManifestOperation,
      async ({ namespace }) => ({
        ...description,
        workflows: description.workflows.filter(
          (workflow) => workflow.namespace === namespace,
        ),
      }),
    ),
    start: (input: Start) => start(input, operations.start.descriptor.id),
    existing,
    async signalWithStart(
      input: OperationInput<typeof operations.signalWithStart>,
    ) {
      const id = operations.signalWithStart.descriptor.id;
      await start(input, id);
      await message(
        input.namespace,
        input.workflowType,
        'signal',
        input.signalName,
        input.signalArguments,
        id,
      );
    },
    async updateWithStart(
      input: OperationInput<typeof operations.updateWithStart>,
    ) {
      const id = operations.updateWithStart.descriptor.id;
      await start(input, id);
      await message(
        input.namespace,
        input.workflowType,
        'update',
        input.update.name,
        input.update.arguments,
        id,
      );
    },
  };
}
