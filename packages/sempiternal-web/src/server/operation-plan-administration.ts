import type { z } from 'zod';
import { checksumArtifact } from '../artifact-checksum.js';
import type { Operation } from '../operation.js';
import type { OperationPlan } from '../operation-plans.js';
import { activityOperations } from '../operations/activities.js';
import {
  namespaceOperations,
  scheduleOperations,
} from '../operations/administration.js';
import { clusterOperations } from '../operations/cluster.js';
import { nexusOperations } from '../operations/nexus.js';
import { deploymentOperations } from '../operations/workers.js';
import { TemporalOperationError } from '../protocol.js';
import type { ResourceReference } from '../references.js';

type Read = <Input extends z.ZodType, Output extends z.ZodType>(
  operation: Operation<Input, Output>,
  input: z.input<Input>,
) => Promise<z.output<Output>>;
type Preconditions = OperationPlan['preconditions'];

export function failOperationPlan(
  operationId: string,
  code: 'CONFLICT' | 'INVALID_INPUT',
  message: string,
): never {
  throw new TemporalOperationError({
    operationId,
    code,
    message,
    outcome: 'not-dispatched',
    retry: 'do-not-retry',
  });
}

function requireLifecycle(
  operationId: string,
  status: string,
  deleting: boolean,
) {
  const open = status === 'running' || status === 'paused';
  if (status === 'unknown' || status === 'unspecified' || open === deleting)
    failOperationPlan(
      operationId,
      'CONFLICT',
      deleting
        ? 'The reviewed execution must have a confirmed terminal status.'
        : 'The reviewed execution must still be open.',
    );
}

export async function inspectAdministrationPlan(
  action: OperationPlan['request'],
  resource: ResourceReference,
  operationId: string,
  read: Read,
): Promise<Preconditions> {
  const reject = (message: string) =>
    failOperationPlan(operationId, 'CONFLICT', message);
  switch (action.operation) {
    case 'standalone-activity.cancel':
    case 'standalone-activity.delete':
    case 'standalone-activity.terminate':
    case 'standalone-activity.reset': {
      const { namespace, activityId, runId } = action.input;
      const result = await read(activityOperations.describe, {
        namespace,
        activityId,
        runId,
        includeHeartbeatDetails: false,
        includeLastFailure: false,
      });
      if (result.runId !== runId)
        reject('Describe resolved a different Activity Run.');
      requireLifecycle(
        operationId,
        result.info.status,
        action.operation === 'standalone-activity.delete',
      );
      return [{ resource, stateCode: result.info.statusCode }];
    }
    case 'standalone-nexus.cancel':
    case 'standalone-nexus.delete':
    case 'standalone-nexus.terminate': {
      const { namespace, operationId: nexusId, runId } = action.input;
      const result = await read(nexusOperations.describe, {
        namespace,
        operationId: nexusId,
        runId,
      });
      if (result.runId !== runId)
        reject('Describe resolved a different Nexus Run.');
      requireLifecycle(
        operationId,
        result.info.status,
        action.operation === 'standalone-nexus.delete',
      );
      return [{ resource, stateCode: result.info.statusCode }];
    }
    case 'schedule.patch':
    case 'schedule.delete': {
      const { namespace, scheduleId } = action.input;
      const result = await read(scheduleOperations.describe, {
        namespace,
        scheduleId,
      });
      const revision = result.conflictToken;
      if (
        action.operation !== 'schedule.patch' ||
        action.input.change.type !== 'backfill'
      )
        return [{ resource, revision }];
      const times = await Promise.all(
        action.input.change.windows.map(
          async ({ start, end }) =>
            (
              await read(scheduleOperations.matchingTimes, {
                namespace,
                scheduleId,
                start,
                end,
              })
            ).times,
        ),
      );
      return [
        {
          resource,
          revision,
          estimatedActions: times.reduce(
            (count, window) => count + window.length,
            0,
          ),
          observationDigest: await checksumArtifact(times),
        },
      ];
    }
    case 'namespace.delete':
      return [];
    case 'namespace.remove-search-attributes': {
      const { namespace, attributes } = action.input;
      const unique = new Set(attributes);
      if (unique.size !== attributes.length)
        failOperationPlan(
          operationId,
          'INVALID_INPUT',
          'Search Attributes must be unique.',
        );
      const { customAttributes } = await read(
        namespaceOperations.searchAttributeSchema,
        { namespace },
      );
      const reviewed = attributes.map((name) => {
        const type = Object.hasOwn(customAttributes, name)
          ? customAttributes[name]
          : undefined;
        if (type === undefined)
          reject('Each reviewed Search Attribute must exist in the namespace.');
        return { name, type };
      });
      return [
        { resource, observationDigest: await checksumArtifact(reviewed) },
      ];
    }
    case 'workflow-rule.delete': {
      const { rule } = await read(namespaceOperations.rule, action.input);
      return [{ resource, observationDigest: await checksumArtifact(rule) }];
    }
    case 'deployment.delete':
    case 'deployment.delete-version': {
      const { namespace, deployment } = action.input;
      const details = await read(deploymentOperations.describe, {
        namespace,
        deployment,
      });
      if (details.workerDeploymentInfo.name !== deployment)
        reject('Describe resolved a different Worker Deployment.');
      if (action.operation === 'deployment.delete')
        return [{ resource, revision: details.conflictToken }];
      const { buildId } = action.input;
      const {
        workerDeploymentVersionInfo: {
          statusCode,
          deploymentVersion,
          drainage,
        },
      } = await read(deploymentOperations.describeVersion, {
        namespace,
        deployment,
        buildId,
      });
      if (
        deploymentVersion.deployment !== deployment ||
        deploymentVersion.buildId !== buildId
      )
        reject('Describe resolved a different Worker Deployment Version.');
      return [
        {
          resource,
          revision: details.conflictToken,
          stateCode: statusCode,
          observationDigest: await checksumArtifact(
            drainage.type === 'observed' ? drainage.statusCode : drainage.type,
          ),
        },
      ];
    }
    case 'nexus-endpoint.delete': {
      const { endpointId, version } = action.input;
      const [{ endpoint }, cluster] = await Promise.all([
        read(nexusOperations.describeEndpoint, { endpointId }),
        read(namespaceOperations.clusterInformation, {}),
      ]);
      if (endpoint.id !== endpointId || endpoint.version !== version)
        reject('The reviewed Nexus endpoint version has changed.');
      if (!cluster.clusterId) reject('Temporal did not report a cluster ID.');
      return [
        { resource, clusterId: cluster.clusterId, revision: endpoint.version },
      ];
    }
    case 'cluster.remove': {
      const home = await read(namespaceOperations.clusterInformation, {});
      if (!home.clusterId) reject('Temporal did not report a cluster ID.');
      const { clusterName } = action.input;
      let cursor: string | undefined;
      for (let index = 0; index < 10; index++) {
        const page = await read(clusterOperations.list, {
          pageSize: 100,
          cursor,
        });
        const cluster = page.entries.find(({ name }) => name === clusterName);
        if (cluster) {
          if (cluster.id === home.clusterId)
            reject('The connected cluster cannot be removed by this plan.');
          return [
            {
              resource,
              clusterId: home.clusterId,
              revision: cluster.id,
              observationDigest: await checksumArtifact(cluster),
            },
          ];
        }
        if (!page.cursor || page.cursor === cursor) break;
        cursor = page.cursor;
      }
      return reject(
        'The requested cluster was not found in the bounded cluster listing.',
      );
    }
    default:
      throw new Error('Expected an administrative plan operation.');
  }
}
