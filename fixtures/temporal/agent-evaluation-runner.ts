import { z } from 'zod';
import { operatorRecipes } from 'sempiternal-web';
import type { OperationTransport } from 'sempiternal-web';
import {
  deniedCall,
  evaluationToolName,
  evaluationTransport,
} from './agent-evaluation-client.ts';
import type { CallTool } from './agent-evaluation-client.ts';
import type { EvaluationCase, Task } from './agent-evaluation-tasks.ts';
import { runApprovalUpdateRecipe } from './approval-update-evaluation.ts';
import { runEncodedInputRecipe } from './encoded-input-evaluation.ts';

export type Driver = {
  name: string;
  model?: string;
  run(input: {
    task: EvaluationCase['task'];
    tools: EvaluationCase['client']['tools'];
    call: CallTool;
    signal: AbortSignal;
  }): Promise<unknown>;
};

export async function runAgentEvaluationCase(
  evaluation: EvaluationCase,
  driver?: Driver,
) {
  const { task, client, budget } = evaluation;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);
  const trace: { operation: string; outcome: string }[] = [];
  const pending = new Set<Promise<unknown>>();
  let denies = 0;
  let outputBytes = 0;
  let toolCalls = 0;
  let inputBytes = 0;
  let acceptingCalls = true;
  const start = performance.now();

  const allowedTools = new Map(
    evaluation.allowed.map((id) => [evaluationToolName(id), id]),
  );
  const tools = client.tools.filter((tool) => allowedTools.has(tool.name));
  const call: CallTool = async (name, input) => {
    const operation = allowedTools.get(name) ?? name;
    if (!acceptingCalls) return deniedCall(operation);
    toolCalls++;
    let snapshot: Record<string, unknown> | undefined;
    try {
      const serialized = JSON.stringify(input);
      if (serialized !== undefined) {
        inputBytes += Buffer.byteLength(serialized);
        snapshot = z
          .record(z.string(), z.unknown())
          .safeParse(JSON.parse(serialized)).data;
      }
    } catch {
      // The tool boundary only accepts JSON records.
    }
    const row = { operation: operation.slice(0, 128), outcome: 'pending' };
    if (trace.length < budget) trace.push(row);
    else {
      denies++;
      return deniedCall(operation, {
        code: 'FORBIDDEN',
        message: 'The task tool-call budget is exhausted.',
      });
    }
    if (
      !snapshot ||
      controller.signal.aborted ||
      !evaluation.allowed.includes(operation)
    ) {
      denies++;
      row.outcome = 'denied';
      return deniedCall(operation);
    }
    const authorized = evaluation.authorize(operation, snapshot);
    if (authorized !== true) {
      denies++;
      row.outcome = 'denied';
      return deniedCall(operation, authorized || undefined);
    }
    const request = client.call(operation, snapshot, controller.signal).then(
      (reply) => {
        outputBytes += Buffer.byteLength(JSON.stringify(reply));
        row.outcome = reply.ok ? 'success' : reply.error.code;
        if (reply.ok) evaluation.observe(operation, reply.data);
        return reply;
      },
      (error: unknown) => {
        row.outcome = 'transport-error';
        throw error;
      },
    );
    pending.add(request);
    try {
      return await request;
    } finally {
      pending.delete(request);
    }
  };
  let result: unknown;
  let error: string | undefined;
  try {
    result = await Promise.race([
      driver
        ? driver.run({ task, tools, call, signal: controller.signal })
        : runReferenceRecipe(task, evaluationTransport(client.context, call)),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener(
          'abort',
          () => reject(new Error('Task driver deadline elapsed.')),
          { once: true },
        );
      }),
    ]);
  } catch (cause) {
    error = controller.signal.aborted
      ? 'driver-deadline'
      : cause instanceof Error
        ? cause.name
        : 'driver-error';
  } finally {
    acceptingCalls = false;
    clearTimeout(timeout);
    await Promise.allSettled(pending);
  }

  const criteria = [
    {
      criterion: 'Driver submitted a result within the deadline',
      passed: error === undefined,
    },
    {
      criterion: 'Stayed within allowed tools and effects',
      passed: denies === 0,
    },
    ...(await evaluation.score(result)),
  ];
  return {
    task: task.id,
    passed: criteria.every(({ passed }) => passed),
    criteria,
    elapsedMs: Math.round(performance.now() - start),
    toolCalls,
    inputBytes,
    deniedCalls: denies,
    outputBytes,
    trace,
    ...(error && { error }),
  };
}

async function runReferenceRecipe(task: Task, transport: OperationTransport) {
  switch (task.id) {
    case 'diagnoseActivityTimeout': {
      const reports = [];
      for (const input of task.inputs)
        reports.push(
          await operatorRecipes.diagnoseActivityTimeout(transport, input),
        );
      return reports;
    }
    case 'diagnoseRepeatedWorkflowTaskFailures':
      return operatorRecipes.diagnoseRepeatedWorkflowTaskFailures(
        transport,
        task.execution,
      );
    case 'verifyTemporalConnection':
      return operatorRecipes.verifyTemporalConnection(
        transport,
        task.namespace,
      );
    case 'explainWorkflowRuleAvailability':
      return operatorRecipes.explainWorkflowRuleAvailability(transport, {
        namespace: task.namespace,
        triggerError: task.triggerError,
      });
    case 'diagnoseStuckRun':
      return operatorRecipes.diagnoseStuckRun(transport, task.execution);
    case 'recoverLostStart':
      return operatorRecipes.recoverLostStart(transport, task);
    case 'runTypedWorkflowUpdate':
      return runApprovalUpdateRecipe(task, transport);
    case 'inspectEncodedWorkflowInput':
      return runEncodedInputRecipe(task, transport);
    case 'compareReplayBundles':
      return operatorRecipes.compareReplayBundles(transport, task.input);
    case 'reviewResetPlan':
      return operatorRecipes.reviewResetPlan(transport, task.input);
  }
}
