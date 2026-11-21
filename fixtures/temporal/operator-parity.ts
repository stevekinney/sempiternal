import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { Client } from '@temporalio/client';
import {
  activityOperations,
  doctorOperation,
  compareIncidentHistories,
  historyCompareOperation,
  historyCorpusCaptureOperation,
  incidentCaptureOperation,
  schemaOperation,
  resetPlanOperations,
  savedViewOperations,
  type WorkflowExecution,
  batchOperations,
  clusterOperations,
  deploymentOperations,
  namespaceOperations,
  nexusOperations,
  scheduleOperations,
  workerOperations,
  workflowControlOperations,
  workflowOperations,
  workflowExplainOperation,
} from 'temporal-web';
import { createHttpHandler, createTemporalOperator } from 'temporal-web/server';
import type { RequestContext } from 'temporal-web/server';
import { z } from 'zod';
import { probeDefinition, startTemporalServer, until } from './environment.ts';
import { verifyRecoveryParity } from './recovery-parity.ts';
import { verifyReplayCorpusParity } from './replay-corpus-parity.ts';
import { verifyWorkflowExplainParity } from './workflow-explain-parity.ts';
import { operatorEntry } from '../../tooling/temporal-server.ts';

const exec = promisify(execFile);
const contract = z.array(
  z.object({
    descriptor: z.object({ id: z.string() }),
    inputSchema: z.object({ type: z.literal('object') }).passthrough(),
    outputSchema: z.object({}).passthrough(),
  }),
);

export async function verifyOperatorParity(
  client: Client,
  address: string,
  namespace: string,
  prefix: string,
  taskQueue: string,
  probe: Pick<WorkflowExecution, 'workflowId' | 'runId'>,
  serverExecutable: string,
) {
  const scope = { connectionId: 'local', authorizationKey: randomUUID() };
  const origin = 'http://localhost';
  const replayMetadata = {
    workflowBundle: 'operator-parity',
    dataConverter: 'temporal-sdk-default',
    sdkVersion: 'fixture',
  };
  const viewsDirectory = join(dirname(serverExecutable), 'views');
  const { executor } = createTemporalOperator(client, {
    identity: 'parity-web',
    viewsDirectory,
    historyExportMetadata: () => replayMetadata,
  });
  const request: RequestContext = {
    principal: 'parity-web',
    scope,
    authorize: ({ resource }) =>
      ('namespace' in resource ? resource.namespace === namespace : true)
        ? 'allowed'
        : 'forbidden',
  };
  const http = createHttpHandler({
    origin,
    executor,
    authenticate: () => request,
  });
  const args = [
    '--address',
    address,
    '--namespace',
    namespace,
    '--views-directory',
    viewsDirectory,
    '--receipt-directory',
    join(dirname(serverExecutable), 'operator-receipts'),
  ];
  const metadataModule = join(dirname(serverExecutable), 'replay-metadata.mjs');
  await writeFile(
    metadataModule,
    `export default ({ identity }) => ({ identity, historyExportMetadata: () => (${JSON.stringify(replayMetadata)}) });`,
  );
  const moduleArgs = ['--module', metadataModule];
  const cli = async (operation: string, input: unknown, cluster = true) => {
    let stdout: string;
    let exitCode = 0;
    try {
      ({ stdout } = await exec(process.execPath, [
        operatorEntry,
        operation,
        ...args,
        ...moduleArgs,
        ...(cluster ? ['--cluster'] : []),
        '--input',
        JSON.stringify(input),
      ]));
    } catch (error) {
      ({ stdout, code: exitCode } = z
        .object({ stdout: z.string(), code: z.number() })
        .parse(error));
    }
    const envelope = JSON.parse(stdout);
    assert.equal(exitCode, envelope.ok ? 0 : 1);
    return envelope;
  };
  const web = async (operation: string, input: unknown) => {
    const response = await http(
      new Request(`${origin}/temporal`, {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ version: 1, operation, input, context: scope }),
      }),
    );
    return response.json();
  };
  const mcp = new McpClient({ name: 'operator-parity', version: '1' });
  const toolName = (operation: string) =>
    `temporal_${operation.replaceAll(/[.-]/g, '_')}`;
  const tool = async (operation: string, input: Record<string, unknown>) => {
    const reply = await mcp.callTool({
      name: toolName(operation),
      arguments: input,
    });
    const envelope = z
      .object({ ok: z.boolean() })
      .passthrough()
      .parse(reply.structuredContent);
    assert.equal(reply.isError, !envelope.ok);
    return envelope;
  };
  try {
    await mcp.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [operatorEntry, 'mcp', ...args, ...moduleArgs, '--cluster'],
      }),
    );
    const { stdout } = await exec(process.execPath, [
      operatorEntry,
      'schema',
      '--views-directory',
      viewsDirectory,
    ]);
    const available = contract.parse(JSON.parse(stdout));
    const operations = [
      {
        doctor: doctorOperation,
        incident: incidentCaptureOperation,
        compare: historyCompareOperation,
        corpus: historyCorpusCaptureOperation,
        explain: workflowExplainOperation,
        schema: schemaOperation,
      },
      resetPlanOperations,
      savedViewOperations,
      workflowOperations,
      workflowControlOperations,
      workerOperations,
      deploymentOperations,
      activityOperations,
      namespaceOperations,
      scheduleOperations,
      batchOperations,
      clusterOperations,
      nexusOperations,
    ].flatMap((group) =>
      Object.values(group).map(({ descriptor }) => descriptor.id),
    );
    assert.deepEqual(
      available.map(({ descriptor }) => descriptor.id).sort(),
      operations.sort(),
    );
    const { tools } = await mcp.listTools();
    assert.deepEqual(
      tools.map(({ name }) => name).sort(),
      operations.map(toolName).sort(),
    );
    for (const { descriptor, inputSchema } of available) {
      const found = tools.find(({ name }) => name === toolName(descriptor.id));
      assert.deepEqual(found?.inputSchema, inputSchema);
      assert.ok(found?.outputSchema);
    }
    const explain = workflowExplainOperation.descriptor.id;
    for (const [name, invoke] of [
      ['http', web],
      ['cli', cli],
      ['mcp', tool],
    ] as const) {
      const workflowId = `${prefix}-operator-${name}`;
      const start = await invoke('workflow.start', {
        namespace,
        workflowId,
        workflowType: 'probeWorkflow',
        taskQueue: `${taskQueue}-offline`,
        requestId: randomUUID(),
        arguments: { encoding: 'application', values: ['shared'] },
      });
      assert.equal(start.ok, true, JSON.stringify(start));
      const { execution } = workflowOperations.start.output.parse(start.data);
      const input = { selector: execution };
      const [described, cliResult, mcpResult] = await Promise.all([
        web('workflow.describe', input),
        cli('workflow.describe', input),
        tool('workflow.describe', input),
      ]);
      assert.equal(described.ok, true);
      assert.equal(
        workflowOperations.describe.output.parse(described.data).execution
          .runId,
        execution.runId,
      );
      assert.deepEqual(cliResult, described);
      assert.deepEqual(mcpResult, described);
      if (name === 'cli')
        await verifyWorkflowExplainParity(execution, {
          web,
          tool,
          executor,
          request,
          args,
        });
    }
    const incident = incidentCaptureOperation.descriptor.id;
    const execution: WorkflowExecution = {
      kind: 'workflow-execution',
      connectionId: scope.connectionId,
      namespace,
      ...probe,
    };
    const completedExplanation = await web(explain, { execution });
    assert.equal(completedExplanation.ok, true);
    const completed = workflowExplainOperation.output.parse(
      completedExplanation.data,
    );
    assert.equal(completed.blocking.state, 'closed');
    assert.equal(completed.events.at(-1)?.type, 'workflow-execution-completed');
    const { stdout: cliArtifact } = await exec(process.execPath, [
      operatorEntry,
      'incident',
      'capture',
      ...args,
      '--workflow-id',
      probe.workflowId,
      '--run-id',
      probe.runId,
    ]);
    const captures = [
      await web(incident, { execution }),
      JSON.parse(cliArtifact),
      await tool(incident, { execution }),
    ];
    const artifacts = captures.map((result) => {
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.ok(!Object.hasOwn(result.data, 'replayHistory'));
      assert.ok(!JSON.stringify(result.data).includes('"observation"'));
      return incidentCaptureOperation.output.parse(result.data);
    });
    const [expected] = artifacts;
    assert.equal(expected?.history.state, 'captured');
    for (const artifact of artifacts) {
      assert.deepEqual(artifact.execution, execution);
      assert.equal(artifact.workflow.status, 'completed');
      assert.equal(artifact.history.state, 'captured');
      assert.deepEqual(
        artifact.history.data.timeline,
        expected.history.data.timeline,
      );
      assert.equal(artifact.taskQueue.state, 'captured');
      assert.equal(artifact.taskQueue.data.name, taskQueue);
      assert.equal(artifact.taskQueue.data.workflow.state, 'captured');
      assert.equal(artifact.taskQueue.data.activity.state, 'captured');
      assert.equal(artifact.workers.state, 'captured');
      assert.equal(artifact.workers.data.workflowPollers.state, 'captured');
      assert.ok(artifact.workers.data.workflowPollers.data.length > 0);
      assert.equal(artifact.workers.data.inventory.state, 'captured');
      assert.ok(
        artifact.workers.data.inventory.data.entries.some(
          (entry) =>
            entry.taskQueue === taskQueue && entry.status === 'running',
        ),
      );
    }
    const diagnostic = await tool('history.export-diagnostic', { execution });
    assert.equal(diagnostic.ok, true);
    assert.deepEqual(
      workflowOperations.exportDiagnosticHistory.output.parse(diagnostic.data)
        .timeline,
      expected.history.data.timeline,
    );
    const { stdout: optedIn } = await exec(process.execPath, [
      operatorEntry,
      'incident',
      'capture',
      ...args,
      '--workflow-id',
      probe.workflowId,
      '--run-id',
      probe.runId,
      '--include-replay-history',
    ]);
    assert.deepEqual(
      incidentCaptureOperation.output.parse(JSON.parse(optedIn).data)
        .replayHistory,
      { state: 'unavailable', code: 'UNSUPPORTED' },
    );

    const distinct = await client.workflow.start('probeWorkflow', {
      workflowId: `${prefix}-compare`,
      taskQueue,
      args: ['comparison-only-value'],
      workflowExecutionTimeout: probeDefinition.timeoutSeconds * 1000,
    });
    await distinct.query('probeState');
    await distinct.signal('finishProbe', 'done');
    await distinct.result();
    const rightExecution = {
      ...execution,
      workflowId: distinct.workflowId,
      runId: distinct.firstExecutionRunId,
    };
    await verifyReplayCorpusParity(expected.execution, rightExecution, {
      web,
      cli,
      tool,
      executor,
      request,
    });
    const replayCapture = async (execution: WorkflowExecution) => {
      const result = await web(incident, {
        execution,
        includeReplayHistory: true,
      });
      assert.equal(result.ok, true, JSON.stringify(result));
      const artifact = incidentCaptureOperation.output.parse(result.data);
      assert.equal(artifact.replayHistory?.state, 'captured');
      return artifact;
    };
    const left = await replayCapture(expected.execution);
    const right = await replayCapture(rightExecution);
    const compare = historyCompareOperation.descriptor.id;
    for (const input of [
      { left, right },
      { left: expected, right },
    ]) {
      const comparison = compareIncidentHistories(input);
      assert.equal(
        comparison.mode,
        input.left === left ? 'encoded' : 'timeline',
      );
      assert.deepEqual(await web(compare, input), {
        version: 1,
        ok: true,
        data: comparison,
      });
      assert.deepEqual(await cli(compare, input, false), {
        version: 1,
        ok: true,
        data: comparison,
      });
      assert.deepEqual(await tool(compare, input), {
        version: 1,
        ok: true,
        data: comparison,
      });
      assert.ok(!JSON.stringify(comparison).includes('comparison-only-value'));
    }
    const leftPath = join(dirname(serverExecutable), 'left-incident.json');
    const rightPath = join(dirname(serverExecutable), 'right-incident.json');
    await Promise.all([
      writeFile(leftPath, JSON.stringify(left)),
      writeFile(rightPath, JSON.stringify(right)),
    ]);
    const { stdout: fileComparison } = await exec(process.execPath, [
      operatorEntry,
      'history',
      'compare',
      '--left',
      leftPath,
      '--right',
      rightPath,
    ]);
    const compared = historyCompareOperation.output.parse(
      JSON.parse(fileComparison).data,
    );
    assert.equal(compared.status, 'different');
    assert.equal(compared.mode, 'encoded');
    assert.deepEqual(compared.firstDivergence, {
      reason: 'event-details',
      left: { eventId: '1', eventType: 1 },
      right: { eventId: '1', eventType: 1 },
      changedFields: ['input'],
    });
    assert.equal(compared.left.runId, expected.execution.runId);
    assert.equal(compared.right.runId, rightExecution.runId);

    await verifyRecoveryParity(expected.execution, {
      web,
      cli,
      tool,
      executor,
      request,
    });
    const forbidden = {
      namespace: 'outside-operator-scope',
      workflowId: prefix,
      workflowType: 'probeWorkflow',
      taskQueue,
      requestId: randomUUID(),
      arguments: { encoding: 'application', values: [] },
    };
    const rejected = await web('workflow.start', forbidden);
    assert.equal(rejected.error.code, 'FORBIDDEN');
    assert.deepEqual(await cli('workflow.start', forbidden), rejected);
    assert.deepEqual(await tool('workflow.start', forbidden), rejected);
    const read = { namespace };
    const namespaceResult = await web('namespace.describe', read);
    assert.equal(namespaceResult.ok, true);
    assert.deepEqual(await cli('namespace.describe', read), namespaceResult);
    assert.deepEqual(await tool('namespace.describe', read), namespaceResult);

    const noGrant = await cli('cluster.list', {}, false);
    assert.equal(noGrant.error.code, 'FORBIDDEN');
    await using remote = await startTemporalServer(['default'], {
      serverExecutable,
      cluster: { name: 'remote', initialFailoverVersion: 2 },
    });
    const configured = await cli('cluster.connect', {
      address: remote.address,
      connectionEnabled: true,
      replicationEnabled: false,
    });
    assert.equal(configured.ok, true, JSON.stringify(configured));
    const page = await web('cluster.list', { pageSize: 1 });
    assert.equal(page.ok, true, JSON.stringify(page));
    const first = clusterOperations.list.output.parse(page.data);
    assert.equal(first.entries.length, 1);
    assert.ok(first.cursor);
    const next = { pageSize: 1, cursor: first.cursor };
    const nextPage = await web('cluster.list', next);
    assert.equal(nextPage.error.code, 'INVALID_RESPONSE');
    assert.deepEqual(await cli('cluster.list', next), nextPage);
    assert.deepEqual(await tool('cluster.list', next), nextPage);
    const listing = await web('cluster.list', {});
    assert.deepEqual(await cli('cluster.list', {}), listing);
    assert.deepEqual(await tool('cluster.list', {}), listing);
    const clusters = clusterOperations.list.output.parse(listing.data).entries;
    assert.deepEqual(clusters.map(({ name }) => name).sort(), [
      'active',
      'remote',
    ]);
    assert.equal(
      clusters.find(({ name }) => name === 'remote')?.replicationEnabled,
      false,
    );
    const removed = await until(
      'remote cluster metadata cache refresh and removal',
      () => tool('cluster.remove', { clusterName: 'remote' }),
      (result) => {
        if (result.ok) return true;
        assert.equal(
          z.object({ error: z.object({ code: z.string() }) }).parse(result)
            .error.code,
          'NOT_FOUND',
        );
        return false;
      },
    );
    assert.equal(removed.ok, true);
    const remaining = await web('cluster.list', {});
    assert.deepEqual(
      clusterOperations.list.output
        .parse(remaining.data)
        .entries.map(({ name }) => name),
      ['active'],
    );
  } finally {
    await mcp.close();
  }
}
