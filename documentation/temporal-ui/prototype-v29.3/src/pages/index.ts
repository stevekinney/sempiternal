import type { Component } from 'svelte';
import attention from './attention.svelte';
import batches from './batches.svelte';
import clusters from './clusters.svelte';
import commandJournal from './command-journal.svelte';
import connections from './connections.svelte';
import deployments from './deployments.svelte';
import design from './design.svelte';
import domainView from './domain-view.svelte';
import executions from './executions.svelte';
import namespaceSettings from './namespace-settings.svelte';
import namespaces from './namespaces.svelte';
import projectStatus from './project-status.svelte';
import nexusEndpoints from './nexus-endpoints.svelte';
import root from './root.svelte';
import runActions from './run-actions.svelte';
import runFailure from './run-failure.svelte';
import runHistory from './run-history.svelte';
import runMessages from './run-messages.svelte';
import runNow from './run-now.svelte';
import runPayloads from './run-payloads.svelte';
import schedules from './schedules.svelte';
import standaloneActivity from './standalone-activity.svelte';
import standaloneNexus from './standalone-nexus.svelte';
import taskQueues from './task-queues.svelte';
import deploymentList from './deployment-list.svelte';
import taskQueue from './task-queue.svelte';
import workers from './workers.svelte';
import workflowChain from './workflow-chain.svelte';

export const pages: Record<string, Component> = {
  design, root, connections, namespaces, 'nexus-endpoints': nexusEndpoints, clusters, 'command-journal': commandJournal,
  attention, 'project-status': projectStatus, executions, 'workflow-chain': workflowChain, 'run-now': runNow, 'run-history': runHistory, 'run-failure': runFailure,
  'run-messages': runMessages, 'run-payloads': runPayloads, 'run-actions': runActions, 'standalone-activity': standaloneActivity,
  'standalone-nexus': standaloneNexus, schedules, 'task-queue': taskQueue, 'task-queues': taskQueues, 'deployment-list': deploymentList, workers, deployments, batches,
  'namespace-settings': namespaceSettings, 'domain-view': domainView,
};
