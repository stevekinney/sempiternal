import { taskQueueDiagnosisOperation } from 'sempiternal-web';
import type {
  OperationTransport,
  TaskQueueDiagnosis,
  TaskQueueDiagnosisInput,
} from 'sempiternal-web';
import { createReadController } from './read-resource.svelte.js';
import type {
  ReadResourceOptions,
  ResourceResult,
} from './read-resource.svelte.js';

function scopeKey(transport: OperationTransport, namespace: string) {
  return JSON.stringify([
    transport.context.connectionId,
    transport.context.authorizationKey,
    namespace,
  ]);
}

export type TaskQueueDiagnosisTimelineEntry = {
  queue: TaskQueueDiagnosis['rows'][number]['queue'];
  sampleIndex: number;
  observedAt: number;
  sections: {
    [
      Section in Exclude<
        keyof TaskQueueDiagnosis['rows'][number]['samples'][number],
        'observedAt'
      >
    ]: TaskQueueDiagnosis['rows'][number]['samples'][number][Section]['state'];
  };
};

/** Read a bounded Task Queue diagnosis with an inspectable sample timeline. */
export function createTaskQueueDiagnosisResource(options: {
  transport: () => OperationTransport;
  readTarget: () => TaskQueueDiagnosisInput;
  initial?: ResourceResult<TaskQueueDiagnosis>;
  freshness?: ReadResourceOptions<
    { transport: OperationTransport; details: TaskQueueDiagnosisInput },
    TaskQueueDiagnosis
  >['freshness'];
}) {
  const source = () => ({
    transport: options.transport(),
    details: options.readTarget(),
  });
  const controller = createReadController({
    operationId: taskQueueDiagnosisOperation.descriptor.id,
    readInput: source,
    key: ({ transport, details }) =>
      JSON.stringify([scopeKey(transport, details.queue.namespace), details]),
    scopeKey: ({ transport, details }) =>
      scopeKey(transport, details.queue.namespace),
    read: ({ transport, details }, signal) =>
      transport.execute(taskQueueDiagnosisOperation, details, { signal }),
    initial: options.initial,
    freshness: options.freshness,
  });
  const resource = controller.resource;
  return {
    resource,
    get summary() {
      return resource.result?.data.summary;
    },
    get timeline(): readonly TaskQueueDiagnosisTimelineEntry[] {
      return (resource.result?.data.rows ?? []).flatMap((row) =>
        row.samples.map((sample, index) => ({
          queue: row.queue,
          sampleIndex: index,
          observedAt: sample.observedAt,
          sections: {
            statistics: sample.statistics.state,
            pollers: sample.pollers.state,
            configuration: sample.configuration.state,
            routing: sample.routing.state,
            versions: sample.versions.state,
          },
        })),
      );
    },
    get followUps() {
      return resource.result?.data.followUps ?? [];
    },
    refresh: resource.refresh,
    cancel: controller.stopRead,
    activate: resource.activate,
    dispose: resource.dispose,
  };
}
