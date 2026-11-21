import {
  historyCorpusCaptureOperation,
  sealReplayCorpus,
} from '../replay-corpus.js';
import type { ReplayCorpus } from '../replay-corpus.js';
import type { WorkflowExecution } from '../references.js';
import { referenceKey } from '../references.js';
import { workflowOperations } from '../workflow.js';
import { installOperation } from './execute.js';
import type { OperationExecutor } from './execute.js';

const historyBytes = 16 * 1024 * 1024;

export function installReplayCorpusCapture(
  execute: OperationExecutor['execute'],
) {
  return installOperation(
    historyCorpusCaptureOperation,
    async ({ namespace, runs, source }, context) => {
      const { request, signal } = context;
      const { connectionId } = request.scope;
      const entries: ReplayCorpus['entries'] = [];
      let usedBytes = 0;
      for (const run of runs) {
        signal.throwIfAborted();
        const execution: WorkflowExecution = {
          kind: 'workflow-execution',
          connectionId,
          namespace,
          ...run,
        };
        const result = await execute(
          workflowOperations.exportHistory.descriptor.id,
          { execution, source },
          request.scope,
          request,
          { signal, timeoutMs: Math.max(1, context.deadline - Date.now()) },
        );
        if (!result.ok) {
          entries.push({
            state: 'unavailable',
            execution,
            code: result.error.code,
            reason: 'export',
          });
          continue;
        }
        const history = workflowOperations.exportHistory.output.parse(
          result.data,
        );
        if (referenceKey(history.execution) !== referenceKey(execution)) {
          entries.push({
            state: 'unavailable',
            execution,
            code: 'INVALID_RESPONSE',
            reason: 'export',
          });
          continue;
        }
        const bytes = Buffer.byteLength(JSON.stringify(history));
        if (usedBytes + bytes > historyBytes) {
          entries.push({
            state: 'unavailable',
            execution,
            code: 'CONFLICT',
            reason: 'size-limit',
          });
          continue;
        }
        usedBytes += bytes;
        entries.push({ state: 'captured', history });
      }
      return sealReplayCorpus({
        version: 1,
        mode: 'replay-corpus',
        selection: { kind: 'exact', source, connectionId, namespace },
        capturedAt: Date.now(),
        entries,
      });
    },
  );
}
