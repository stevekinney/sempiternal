// The gateway operations this page uses, and nothing else. Archive search and signal-with-start are
// not here because the design draws no control for either.
import {
  activityOperations,
  applicationManifestOperation,
  namespaceOperations,
  nexusOperations,
  savedViewOperations,
  workflowOperations,
} from 'sempiternal-web';
import type { z } from 'zod';

export const searchWorkflows = workflowOperations.search;
export const countWorkflows = workflowOperations.count;
export const startWorkflow = workflowOperations.start;
export const describeApplication = applicationManifestOperation;
export const searchAttributes = namespaceOperations.searchAttributeSchema;
export const countStandaloneActivities = activityOperations.count;
export const countStandaloneNexus = nexusOperations.count;
export const listStandaloneActivities = activityOperations.list;
export const listStandaloneNexus = nexusOperations.list;
export const listViews = savedViewOperations.list;
export const getView = savedViewOperations.get;
export const runView = savedViewOperations.run;
export const saveView = savedViewOperations.save;
export const deleteView = savedViewOperations.delete;
export const exportViews = savedViewOperations.export;
export const importViews = savedViewOperations.import;

export type ViewRunPage = z.output<typeof savedViewOperations.run.output>;
export type ViewBundle = z.output<typeof savedViewOperations.export.output>;
export type ApplicationManifest = z.output<
  typeof applicationManifestOperation.output
>;
export type DeclaredWorkflow = ApplicationManifest['workflows'][number];
