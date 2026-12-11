import type { z } from 'zod';
import type { DiagnosticEvidence } from './history.js';
import type { ResourceReference, WorkflowExecution } from './references.js';

export type WorkflowMessageContract<
  Input extends z.ZodType,
  Output extends z.ZodType,
> = {
  kind: 'query' | 'signal' | 'update';
  name: string;
  description?: string;
  input: Input;
  output: Output;
};

/** Define application-owned message schemas without SDK dependencies. */
export function defineWorkflowMessages<
  const Messages extends Record<
    string,
    WorkflowMessageContract<z.ZodType, z.ZodType>
  >,
>(configuration: {
  workflowType: string;
  protocolVersion: string;
  messages: Messages;
}) {
  const names = Object.values(configuration.messages).map(
    ({ kind, name }) => `${kind}:${name}`,
  );
  if (new Set(names).size !== names.length)
    throw new Error('Duplicate handler names in this Workflow protocol');
  return configuration;
}

export type ApplicationProjection<Observation, Projected> = (snapshot: {
  requested: ResourceReference;
  resolved: WorkflowExecution;
  evidence: readonly DiagnosticEvidence[];
  observations: Observation;
}) => readonly { data: Projected; sources: readonly ResourceReference[] }[];
