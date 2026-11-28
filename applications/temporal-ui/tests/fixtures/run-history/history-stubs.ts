// The runs the History specs read. They are the run-now scenarios with more recorded in them: a
// signal, a child workflow, a marker, and enough activities to make a long log. Every answer comes
// from `runHandlers`, so the events are validated against the gateway's own schemas.

import type { Page } from '@playwright/test';
import {
  installGatewayStub,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  runHandlers,
  runPath,
  timelineOf,
  type RunScenario,
  type RunStub,
} from '../run-now/run-stubs.ts';

export const historyPath = (id?: string) => `${runPath(id)}/history`;

/** A closed run with a signal, a child workflow and a marker among its work. */
export const rich = {
  status: 'completed',
  extraEvents: [
    {
      type: 'workflow-execution-signaled',
      attributes: { signalName: 'approve' },
    },
    { type: 'marker-recorded', attributes: { markerName: 'Version' } },
    {
      type: 'start-child-workflow-execution-initiated',
      attributes: {
        workflowId: 'invoice-9',
        workflowType: { name: 'invoice' },
      },
    },
    {
      type: 'child-workflow-execution-started',
      links: { initiatedEventId: 2 },
      attributes: {
        workflowExecution: {
          workflowId: 'invoice-9',
          runId: 'a1b2c3d4-0000-4000-8000-0000000000aa',
        },
        workflowType: { name: 'invoice' },
      },
    },
    {
      type: 'child-workflow-execution-completed',
      links: { initiatedEventId: 2 },
      attributes: {
        workflowExecution: {
          workflowId: 'invoice-9',
          runId: 'a1b2c3d4-0000-4000-8000-0000000000aa',
        },
      },
    },
  ],
} as const satisfies RunScenario;

/** The same, still open. */
export const richOpen = {
  ...rich,
  status: 'running',
} as const satisfies RunScenario;

/** A closed run of exactly 200 events, the length the visual passes use. */
export const long = {
  status: 'completed',
  extraActivities: 60,
  extraEvents: [
    {
      type: 'workflow-execution-signaled',
      attributes: { signalName: 'approve' },
    },
  ],
} as const satisfies RunScenario;

/** The id of the first event of a type in a scenario, as the stub records it. */
export function eventIdOf(scenario: RunScenario, type: string): string {
  const found = timelineOf(scenario).events.find(
    (event) => event.type === type,
  );
  if (found === undefined) throw new Error(`no ${type} event in the scenario`);
  return found.eventId;
}

export const eventCount = (scenario: RunScenario) =>
  timelineOf(scenario).events.length;

/** Opens the History tab of a run the stubbed application reads. */
export async function openHistory(
  page: Page,
  scenario: RunScenario,
  options: { query?: string; handlers?: StubHandlers } = {},
): Promise<{
  stub: RunStub;
  requests: { operation: string; input: unknown }[];
}> {
  const stub = runHandlers(scenario);
  const installed = await installGatewayStub(page, {
    ...stub.handlers,
    ...options.handlers,
  });
  await visit(page, `${historyPath()}${options.query ?? ''}`);
  return {
    stub,
    requests: installed.requests.map((request) => ({
      operation: request.operation,
      input: request.input,
    })),
  };
}
