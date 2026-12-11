import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmod,
  copyFile,
  mkdtemp,
  readFile,
  readdir,
  rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { workflowOperations } from 'sempiternal-web';
import { z } from 'zod';
import { until, withTemporalFixture } from './environment.ts';
import {
  cliInvoker,
  grpcResponseLoss,
  mcpInvoker,
  webInvoker,
  type Invoke,
  type ParityResult,
} from './parity-transports.ts';
import { operatorEntry } from '../../tooling/temporal-server.ts';
import toolchain from '../../tooling/toolchain.json' with { type: 'json' };
import { verifyWorktreeDevelopment } from './worktree-development-assertions.ts';
import { verifyArtifactTransferParity } from './artifact-transfer-parity.ts';
import { verifyOperatorParity } from './operator-parity.ts';
import { verifyShutdownAfterParentDeath } from './parity-server-lifetime.ts';

const moduleDirectory = fileURLToPath(new URL('../../cli', import.meta.url));
const { values } = parseArgs({
  options: {
    'server-executable': { type: 'string' },
    'server-version': { type: 'string' },
  },
});
const scratch = await mkdtemp(join(tmpdir(), 'temporal-parity-'));
const binary = join(
  scratch,
  process.platform === 'win32' ? 'temporal-server.exe' : 'temporal-server',
);
const execute = promisify(execFile);
const statusSchema = workflowOperations.describe.output.omit({
  observation: true,
});
const startSchema = workflowOperations.start.output.omit({ observation: true });
const resultSchemaForReceipt = z.object({
  operationId: z.string(),
  requestId: z.string(),
});

try {
  if (values['server-executable']) {
    await copyFile(values['server-executable'], binary);
    await chmod(binary, 0o755);
  } else {
    await execute('go', ['build', '-buildvcs=false', '-o', binary, '.'], {
      cwd: moduleDirectory,
    });
  }
  const offline = await execute(process.execPath, [
    operatorEntry,
    'workflow',
    'start',
    '--help',
  ]);
  assert.match(offline.stdout, /request-id/);
  const serverHelp = await execute(process.execPath, [
    operatorEntry,
    'server',
    'start',
    '--native-executable',
    binary,
    '--help',
  ]);
  assert.match(serverHelp.stdout, /Usage: sempiternal server start/);
  assert.match(serverHelp.stdout, /--?shutdown-on-stdin-close/);
  await assert.rejects(
    execute(process.execPath, [
      operatorEntry,
      'server',
      'start',
      '--database',
      'local.sqlite',
      '--persistence-config',
      'external.yaml',
    ]),
    /Use either --database or --persistence-config/,
  );
  const earlyClose = execute(
    process.execPath,
    [
      operatorEntry,
      'server',
      'start',
      '--native-executable',
      binary,
      '--port',
      '0',
      '--shutdown-on-stdin-close',
    ],
    { timeout: 20_000 },
  );
  earlyClose.child.stdin?.end();
  assert.equal((await earlyClose).stdout, '');
  await verifyShutdownAfterParentDeath(scratch, binary);
  console.log('Verified clean stdin shutdown after abrupt parent exit.');
  await withTemporalFixture(
    async ({
      environment,
      namespace,
      prefix,
      taskQueue,
      probe,
      workflowBundle,
    }) => {
      const { client, address } = environment;
      const { serverVersion } = await client.workflowService.getClusterInfo({});
      assert.equal(
        serverVersion,
        values['server-version'] ?? toolchain.temporalServer,
      );
      console.log(`Running parity against Temporal Server ${serverVersion}.`);
      await verifyOperatorParity(
        client,
        address,
        namespace,
        prefix,
        taskQueue,
        probe,
        binary,
        workflowBundle,
      );
      await verifyArtifactTransferParity(
        client,
        address,
        namespace,
        probe,
        scratch,
      );
      await verifyWorktreeDevelopment(scratch, binary, workflowBundle.code);
      console.log('Passed shared gateway CLI, MCP, and HTTP operator parity.');
      const describe = (workflowId: string, runId?: string) => ({
        selector:
          runId === undefined
            ? {
                kind: 'workflow-chain' as const,
                connectionId: 'fixture',
                namespace,
                workflowId,
              }
            : {
                kind: 'workflow-execution' as const,
                connectionId: 'fixture',
                namespace,
                workflowId,
                runId,
              },
      });

      const workflowId = `${prefix}-describe-parity`;
      const failed = await client.workflow.start('failureWorkflow', {
        workflowId,
        taskQueue,
      });
      await assert.rejects(failed.result());
      const current = await client.workflow.start('probeWorkflow', {
        workflowId,
        taskQueue,
        args: ['current'],
      });
      assert.notEqual(failed.firstExecutionRunId, current.firstExecutionRunId);

      const requestIDs = {
        web: randomUUID(),
        cli: randomUUID(),
        mcp: randomUUID(),
      };
      const proxy = await grpcResponseLoss(
        address,
        new Set([requestIDs.cli, requestIDs.mcp]),
      );
      let web: Awaited<ReturnType<typeof webInvoker>> | undefined;
      let mcp: Awaited<ReturnType<typeof mcpInvoker>> | undefined;
      const connection = (surface: string) => [
        '--address',
        proxy.address,
        '--namespace',
        namespace,
        '--context',
        'fixture',
        '--receipt-directory',
        join(scratch, surface),
      ];
      try {
        web = await webInvoker(client, namespace, requestIDs.web);
        mcp = await mcpInvoker(connection('mcp'));
        const surfaces: {
          name: keyof typeof requestIDs;
          invoke: Invoke;
          accepted: ReadonlyMap<string, string>;
        }[] = [
          { name: 'web', invoke: web.invoke, accepted: web.accepted },
          {
            name: 'cli',
            invoke: cliInvoker(connection('cli')),
            accepted: proxy.accepted,
          },
          { name: 'mcp', invoke: mcp.invoke, accepted: proxy.accepted },
        ];
        for (const selection of [
          {
            input: describe(workflowId, failed.firstExecutionRunId),
            runId: failed.firstExecutionRunId,
            status: 'failed',
          },
          {
            input: describe(workflowId),
            runId: current.firstExecutionRunId,
            status: 'running',
          },
        ]) {
          const rows = await Promise.all(
            surfaces.map(({ invoke }) =>
              invoke('workflow.describe', selection.input),
            ),
          );
          for (const raw of rows) {
            assert.equal(raw.outcome, 'succeeded');
            assert.equal(raw.submission, 'none');
            assert.equal(raw.error, null);
            assert.deepEqual(raw.target, {
              context: 'fixture',
              namespace,
              workflowId,
              runId: selection.runId,
            });
            const data = statusSchema.parse(raw.data);
            assert.equal(data.status, selection.status);
            assert.equal(data.execution.runId, selection.runId);
          }
          for (const row of rows.slice(1))
            assert.deepEqual(row.data, rows[0]!.data);
        }
        for (const { invoke } of surfaces) {
          const chain = describe(workflowId).selector;
          const malformed = await invoke('workflow.describe', {
            selector: { ...chain, runId: failed.firstExecutionRunId },
          });
          assert.equal(malformed.error?.code, 'INVALID_INPUT');
          const forbidden = await invoke('workflow.describe', {
            selector: { ...chain, namespace: 'another-namespace' },
          });
          assert.equal(forbidden.error?.code, 'FORBIDDEN');
          assert.equal(forbidden.submission, 'none');
        }
        await Promise.all(
          surfaces.map(async ({ name, invoke: initialInvoke, accepted }) => {
            let invoke = initialInvoke;
            const start = (
              suffix: string,
              requestId: string,
              encoded = false,
            ) => ({
              namespace,
              workflowId: `${prefix}-${name}-${suffix}`,
              workflowType: 'probeWorkflow',
              taskQueue: `${taskQueue}-offline`,
              requestId,
              arguments: encoded
                ? {
                    encoding: 'wire' as const,
                    payloads: [
                      {
                        metadata: { encoding: 'anNvbi9wbGFpbg==' },
                        data: 'InBhcml0eSI=',
                      },
                    ],
                  }
                : {
                    encoding: 'application' as const,
                    values: ['parity', null, [1, 'ñ']],
                  },
            });
            const assertStart = async (
              result: ParityResult,
              input: ReturnType<typeof start>,
            ) => {
              assert.equal(result.outcome, 'succeeded');
              assert.equal(result.submission, 'accepted');
              assert.equal(result.error, null);
              const data = startSchema.parse(result.data);
              assert.equal(data.execution.workflowId, input.workflowId);
              assert.equal(data.execution.namespace, namespace);
              assert.equal(data.execution.connectionId, 'fixture');
              assert.equal(data.correlation?.requestId, input.requestId);
              assert.equal(result.target.runId, data.execution.runId);
              const state = await client.workflow
                .getHandle(input.workflowId, data.execution.runId)
                .describe();
              assert.equal(state.runId, data.execution.runId);
              return data;
            };

            const normal = start('accepted', randomUUID());
            const created = await assertStart(
              await invoke('workflow.start', normal),
              normal,
            );
            assert.equal(created.disposition, 'started');
            const history = await client.workflow
              .getHandle(normal.workflowId, created.execution.runId)
              .fetchHistory();
            const args =
              history.events?.[0]?.workflowExecutionStartedEventAttributes
                ?.input?.payloads ?? [];
            assert.deepEqual(
              args.map((value) => ({
                encoding: Buffer.from(
                  value.metadata?.encoding ?? [],
                ).toString(),
                data: Buffer.from(value.data ?? []).toString(),
              })),
              [
                { encoding: 'json/plain', data: '"parity"' },
                { encoding: 'json/plain', data: 'null' },
                { encoding: 'json/plain', data: '[1,"ñ"]' },
              ],
            );

            const lost = start('lost', requestIDs[name], true);
            const uncertain = await invoke('workflow.start', lost);
            assert.equal(uncertain.outcome, 'unknown');
            assert.equal(uncertain.submission, 'unknown');
            assert.equal(uncertain.error?.code, 'UNKNOWN_OUTCOME');
            assert.equal(uncertain.error?.retry, 'reconcile-first');
            assert.equal(uncertain.receipt?.requestId, lost.requestId);
            assert.deepEqual(uncertain.target, {
              context: 'fixture',
              namespace,
              workflowId: lost.workflowId,
            });
            const runId = accepted.get(lost.requestId);
            assert.ok(
              runId,
              'The fault must occur after a real successful Start response',
            );
            if (name !== 'web') {
              const receipt = uncertain.receipt;
              assert.ok(receipt);
              // The store keeps receipts in one directory per namespace, so the receipt is found
              // wherever its layout puts it rather than at a path this test would repeat.
              const files = (
                await readdir(join(scratch, name), { recursive: true })
              ).map(String);
              const requestFile = files.find(
                (file) => basename(file) === `${receipt.operationId}.json`,
              );
              assert.ok(
                requestFile,
                'The lost start keeps its request receipt',
              );
              assert.ok(
                !files.some(
                  (file) =>
                    basename(file) === `${receipt.operationId}.accepted.json`,
                ),
                'A lost start has no accepted receipt',
              );
              const stored = z
                .object({ receipt: resultSchemaForReceipt })
                .parse(
                  JSON.parse(
                    await readFile(join(scratch, name, requestFile), 'utf8'),
                  ),
                );
              assert.deepEqual(stored.receipt, receipt);
            }

            if (name === 'mcp') {
              await mcp?.close();
              mcp = await mcpInvoker(connection('mcp'));
              invoke = mcp.invoke;
            }

            const reconciled = await invoke(
              'workflow.describe',
              describe(lost.workflowId),
            );
            assert.equal(reconciled.outcome, 'succeeded');
            assert.equal(
              statusSchema.parse(reconciled.data).execution.runId,
              runId,
            );
            const replay = await assertStart(
              await invoke('workflow.start', lost),
              lost,
            );
            assert.equal(replay.execution.runId, runId);
            if (name !== 'web') {
              const cached = await assertStart(
                await invoke('workflow.start', lost),
                lost,
              );
              assert.equal(cached.execution.runId, runId);
              const conflict = await invoke('workflow.start', {
                ...lost,
                taskQueue: 'different-queue',
              });
              assert.equal(conflict.error?.code, 'CONFLICT');
            }
            const durableHistory = await client.workflow
              .getHandle(lost.workflowId, runId)
              .fetchHistory();
            const wireInput =
              durableHistory.events?.[0]
                ?.workflowExecutionStartedEventAttributes?.input?.payloads;
            assert.equal(wireInput?.length, 1);
            assert.equal(
              Buffer.from(wireInput[0]?.data ?? []).toString('base64'),
              'InBhcml0eSI=',
            );
            const visibility = await until(
              `${name} lost-start visibility`,
              (signal) =>
                environment.connection.withAbortSignal(signal, () =>
                  environment.connection.workflowService.listWorkflowExecutions(
                    {
                      namespace,
                      query: `WorkflowId = "${lost.workflowId}"`,
                    },
                  ),
                ),
              ({ executions }) => executions.length > 0,
            );
            assert.deepEqual(
              visibility.executions.map(({ execution }) => execution?.runId),
              [runId],
            );
          }),
        );
        console.log(
          'Passed workflow.describe and workflow.start parity through HTTP, CLI, and STDIO MCP.',
        );
      } finally {
        await mcp?.close();
        await web?.close();
        proxy.close();
      }
    },
    {
      serverExecutable: binary,
      flags: [
        'system.clusterMetadataRefreshInterval=1s',
        'frontend.WorkerHeartbeatsEnabled=true',
        'frontend.enableCancelWorkerPollsOnShutdown=true',
        'frontend.workerVersioningDataAPIs=true',
        'frontend.workerVersioningRuleAPIs=true',
      ],
    },
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}
