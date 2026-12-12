// The gateway operations this page uses, and nothing else. Endpoint creation and update are not
// here because the design draws no form for them.
import { nexusOperations } from 'sempiternal-web';
import type { z } from 'zod';

export const listEndpoints = nexusOperations.listEndpoints;
export const deleteEndpoint = nexusOperations.deleteEndpoint;
export const describeEndpoint = nexusOperations.describeEndpoint;

export type NexusEndpoint = z.output<
  typeof nexusOperations.describeEndpoint.output
>['endpoint'];
export type NexusEndpointTarget = NexusEndpoint['target'];
