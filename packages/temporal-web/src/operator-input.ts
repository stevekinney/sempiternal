import { workflowExplainOperation } from './workflow-explain.js';
import { historyCompareOperation } from './history-comparison.js';
import { incidentCaptureOperation } from './incident.js';
import { readLocalFile, readText } from './operator-configuration.js';
import type { ConnectionContext } from './references.js';

const maximumRequestBytes = 4 * 1024 * 1024;

type OperatorInputFlags = {
  input?: string;
  left?: string;
  right?: string;
  'request-file'?: string;
  'workflow-id'?: string;
  'run-id'?: string;
  'follow-runs'?: boolean;
  'workflow-type'?: string;
  'task-queue'?: string;
  'request-id'?: string;
  arguments?: string;
  'include-replay-history'?: boolean;
};

export async function readOperatorInput(
  command: string,
  flags: OperatorInputFlags,
  { connectionId }: ConnectionContext,
  namespace: string,
): Promise<unknown> {
  const requestFile = flags['request-file'];
  const workflowId = flags['workflow-id'];
  const runId = flags['run-id'];
  const followRuns = flags['follow-runs'];
  const workflowType = flags['workflow-type'];
  const taskQueue = flags['task-queue'];
  const requestId = flags['request-id'];
  const includeReplayHistory = flags['include-replay-history'];
  const startFlags = [workflowType, taskQueue, requestId, flags.arguments];
  try {
    if (
      followRuns !== undefined &&
      (command !== 'workflow.result' || !workflowId || !runId)
    )
      throw new Error(
        '--follow-runs requires workflow result with --workflow-id and --run-id.',
      );
    if (flags.left !== undefined || flags.right !== undefined) {
      if (
        command !== historyCompareOperation.descriptor.id ||
        !flags.left ||
        !flags.right
      )
        throw new Error('Specify both --left and --right for history compare.');
      if (
        [
          flags.input,
          requestFile,
          workflowId,
          runId,
          includeReplayHistory,
          ...startFlags,
        ].some((value) => value !== undefined)
      )
        throw new Error('Specify incident files or JSON input.');
      const maximumArtifactBytes = 32 * 1024 * 1024;
      const [left, right] = await Promise.all([
        readLocalFile(flags.left, maximumArtifactBytes),
        readLocalFile(flags.right, maximumArtifactBytes),
      ]);
      return { left: JSON.parse(left), right: JSON.parse(right) };
    }
    if (
      [workflowId, runId, includeReplayHistory, ...startFlags].some(
        (value) => value !== undefined,
      )
    ) {
      if (flags.input !== undefined || requestFile !== undefined)
        throw new Error('Specify JSON input or workflow flags.');
      if (
        command === 'workflow.start' &&
        runId === undefined &&
        includeReplayHistory === undefined
      )
        return {
          namespace,
          workflowId,
          workflowType,
          taskQueue,
          requestId,
          arguments: {
            encoding: 'application',
            values: JSON.parse(flags.arguments ?? '[]'),
          },
        };
      if (startFlags.every((value) => value === undefined)) {
        const reference = { connectionId, namespace, workflowId };
        if (
          command === 'workflow.result' &&
          includeReplayHistory === undefined
        ) {
          if (!workflowId || !runId)
            throw new Error(
              'Workflow result requires --workflow-id and --run-id.',
            );
          return {
            execution: { kind: 'workflow-execution', ...reference, runId },
            followRuns,
          };
        }
        if (
          command === 'workflow.describe' &&
          includeReplayHistory === undefined
        )
          return {
            selector: runId
              ? { kind: 'workflow-execution', ...reference, runId }
              : { kind: 'workflow-chain', ...reference },
          };
        if (
          command === workflowExplainOperation.descriptor.id &&
          includeReplayHistory === undefined
        ) {
          if (!workflowId || !runId)
            throw new Error(
              'Workflow explain requires --workflow-id and --run-id.',
            );
          return {
            execution: { kind: 'workflow-execution', ...reference, runId },
          };
        }
        if (
          [
            'workflow.metadata',
            'workflow.stack-trace',
            'workflow.trace',
          ].includes(command) &&
          includeReplayHistory === undefined
        ) {
          if (!workflowId || !runId)
            throw new Error(
              'Workflow inspection requires --workflow-id and --run-id.',
            );
          return {
            execution: { kind: 'workflow-execution', ...reference, runId },
          };
        }
        if (command === incidentCaptureOperation.descriptor.id) {
          if (!workflowId || !runId)
            throw new Error(
              'Incident capture requires --workflow-id and --run-id.',
            );
          return {
            execution: { kind: 'workflow-execution', ...reference, runId },
            includeReplayHistory,
          };
        }
      }
      throw new Error('Workflow flags do not apply to this command.');
    }

    const serialized =
      requestFile === '-'
        ? await readText(process.stdin, maximumRequestBytes)
        : requestFile
          ? await readLocalFile(requestFile, maximumRequestBytes)
          : (flags.input ?? '{}');
    if (Buffer.byteLength(serialized) > maximumRequestBytes)
      throw new Error('Input exceeds the size limit.');
    return JSON.parse(serialized);
  } catch (error) {
    if (error instanceof SyntaxError)
      throw new Error('Operation input must be valid JSON.', { cause: error });
    throw error;
  }
}
