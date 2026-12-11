#!/usr/bin/env node
import { authorizationFlags, operatorFlags } from './operator-flags.js';
import { Console } from 'node:console';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runOfflineDiscovery } from './operator-discovery.js';
import {
  describeOperationSchemas,
  doctorOperation,
  projectStatusOperation,
  taskQueueDiagnosisOperation,
  type TaskQueueDiagnosis,
} from 'sempiternal-web';
import {
  beginOperatorOIDCLogin,
  clearOperatorOIDCSession,
  inspectOperatorOIDCSession,
  resolveOperatorConnection,
  withConfiguredTemporalOperator,
} from 'sempiternal-web/server';
import {
  operatorCommandConfiguration,
  resolveOperatorCommandConnection,
} from 'sempiternal-mcp';
import { readOperatorInput } from './operator-input.js';
import {
  formatProjectStatus,
  statusWatchOptions,
  watchProjectStatus,
} from './operator-status.js';

const output = (value: unknown) =>
  process.stdout.write(`${JSON.stringify(value)}\n`);
const authUsage = 'Usage: sempiternal auth <login|status|logout> [options]';

/** Render the queue diagnosis as concise, actionable terminal text. */
export function formatTaskQueueDiagnosis(report: TaskQueueDiagnosis): string {
  const text = (value: string) => JSON.stringify(value).slice(1, -1);
  const target = (
    version: TaskQueueDiagnosis['rows'][number]['samples'][number]['routing'],
  ) => {
    if (version.state !== 'reported') return version.state;
    const display = (target: typeof version.data.current) =>
      target.type === 'version'
        ? `${text(target.deployment)}/${text(target.buildId)}`
        : target.type === 'legacy-version'
          ? text(target.version)
          : 'unversioned';
    const { current, ramp } = version.data;
    return ramp.type === 'active'
      ? `${display(current)}, ramping ${ramp.percentage}% to ${display(ramp.target)}`
      : display(current);
  };
  const lines = [
    `Task Queue Diagnosis: ${text(report.queue.namespace)}/${text(report.queue.taskQueue)}`,
    `Observed: ${new Date(report.observedAt).toISOString()}`,
    `Summary: ${text(report.summary)}`,
  ];
  for (const row of report.rows) {
    lines.push('', `Task type: ${row.queue.taskType}`);
    for (const [index, sample] of row.samples.entries()) {
      const { statistics, pollers, configuration, routing } = sample;
      lines.push(
        `  Sample ${index + 1} at ${new Date(sample.observedAt).toISOString()}`,
      );
      if (statistics.state === 'reported') {
        const { approximateBacklogCount, tasksAddRate, tasksDispatchRate } =
          statistics.data;
        lines.push(
          `    Backlog: ~${approximateBacklogCount} tasks. Added ${tasksAddRate}/s, dispatched ${tasksDispatchRate}/s.`,
        );
      } else
        lines.push(
          `    Backlog: ${statistics.state}${statistics.state === 'unavailable' ? ` (${statistics.code})` : ''}`,
        );
      if (pollers.state === 'reported')
        lines.push(
          `    Recent pollers: ${pollers.data.count} (${pollers.data.versionKnownCount} with version information)`,
        );
      else
        lines.push(
          `    Recent pollers: ${pollers.state}${pollers.state === 'unavailable' ? ` (${pollers.code})` : ''}`,
        );
      if (configuration.state === 'reported')
        lines.push(
          `    Queue limit: ${configuration.data.configuredRequestsPerSecond ?? 'unreported'} configured, ${configuration.data.effectiveRequestsPerSecond ?? 'unreported'} effective (tasks/s)`,
        );
      lines.push(`    Routing: ${target(routing)}`);
    }
    if (row.workers?.state === 'reported')
      lines.push(
        `  Worker Registry: ${row.workers.data.entries.length} observed${row.workers.data.hasMore ? ', additional entries available' : ''}`,
      );
    if (row.telemetry?.state === 'reported') {
      const {
        source,
        observedAt,
        limits: _limits,
        ...metrics
      } = row.telemetry.data;
      lines.push(
        `  Telemetry from ${text(source)} at ${new Date(observedAt).toISOString()}: ${JSON.stringify(metrics)}`,
      );
    }
    for (const finding of row.findings) {
      lines.push(`  Finding ${finding.code}: ${text(finding.summary)}`);
      for (const evidence of finding.evidence)
        lines.push(
          `    Evidence: sample ${evidence.sample + 1}, ${evidence.section}`,
        );
      if (finding.nextCheck) lines.push(`    Next check: ${finding.nextCheck}`);
    }
  }
  if (report.followUps.length) {
    lines.push('', 'Follow-ups:');
    for (const followUp of report.followUps)
      lines.push(`  ${followUp.operation} ${JSON.stringify(followUp.input)}`);
  }
  return `${lines.join('\n')}\n`;
}

async function runOperatorAuth(args: readonly string[]): Promise<void> {
  const command = args[0];
  if (!command || command === '--help' || command === '-h') {
    process.stdout.write(`${authUsage}\n`);
    return;
  }
  if (!['login', 'status', 'logout'].includes(command))
    throw new Error(authUsage);
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(
      `${authUsage}\n  --profile NAME  --profiles-file PATH  --session-file PATH  --issuer URL  --client-id ID  --address HOST:PORT  --tls  --scopes SCOPES  --callback-port PORT\n`,
    );
    return;
  }
  const { values } = parseArgs({
    args: args.slice(1),
    allowNegative: true,
    options: authorizationFlags,
  });
  const {
    oidcSessionFile: sessionFile,
    address,
    tls,
  } = await resolveOperatorConnection({
    profile: values.profile,
    profilesFile: values['profiles-file'],
    address: values.address,
    tls: values.tls,
    oidcSessionFile: values['session-file'],
  });
  if (!sessionFile)
    throw new Error(
      'Invalid auth options. Pass --session-file and use --help for the available options.',
    );
  const path = resolve(sessionFile);
  if (command === 'status') {
    const summary = await inspectOperatorOIDCSession(path);
    if (!summary)
      throw new Error(
        'could not use the configured OIDC session; run sempiternal auth login',
      );
    process.stdout.write(JSON.stringify(summary) + '\n');
    return;
  }
  if (command === 'logout') return clearOperatorOIDCSession(path);
  const issuer = values['issuer'];
  const clientId = values['client-id'];
  const scopes = String(values['scopes'] ?? 'openid offline_access')
    .split(/\s+/)
    .filter(Boolean);
  const callbackPort = Number(values['callback-port'] ?? 0);
  if (!issuer || !clientId)
    throw new Error('Login requires an issuer and client ID.');
  const flow = await beginOperatorOIDCLogin({
    sessionFile: path,
    issuer,
    clientId,
    scopes,
    address,
    tls,
    callbackPort,
  });
  process.stdout.write(
    `Open this URL in your browser:\n${flow.authorizationUrl}\n`,
  );
  process.stdout.write(JSON.stringify(await flow.completion) + '\n');
}

async function waitForHostShutdown(watchStdin: boolean) {
  const { promise, resolve } = Promise.withResolvers<void>();
  process.once('SIGINT', resolve);
  process.once('SIGTERM', resolve);
  if (watchStdin) {
    process.stdin.once('end', resolve);
    process.stdin.resume();
  }
  try {
    if (!watchStdin || !process.stdin.readableEnded) await promise;
  } finally {
    process.off('SIGINT', resolve);
    process.off('SIGTERM', resolve);
    if (watchStdin) {
      process.stdin.off('end', resolve);
      process.stdin.pause();
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (await runOfflineDiscovery(args)) return;
  const [entry, ...arguments_] = args;
  if (
    entry === 'history.replay' ||
    (entry === 'history' && arguments_[0] === 'replay')
  ) {
    globalThis.console = new Console(process.stderr);
    const { runOperatorReplay } = await import('./operator-replay.js');
    return runOperatorReplay(
      entry === 'history' ? arguments_.slice(1) : arguments_,
    );
  }

  if (entry === 'dev') {
    globalThis.console = new Console(process.stderr);
    const { runOperatorDevelopment } =
      await import('./operator-development.js');
    return runOperatorDevelopment(arguments_);
  }
  if (entry === 'auth') return runOperatorAuth(arguments_);
  if (entry === 'codec') {
    const { runCodecCommand } = await import('./operator-codec.js');
    process.exitCode = await runCodecCommand(arguments_);
    return;
  }
  if (entry === 'ui' && arguments_[0] === 'start') {
    const { runOperatorUi } = await import('./operator-ui.js');
    process.exitCode = await runOperatorUi(arguments_.slice(1));
    return;
  }
  if (entry === 'server' && arguments_[0] === 'start') {
    const { runOperatorHost } = await import('./operator-host.js');
    process.exitCode = await runOperatorHost(arguments_);
    return;
  }
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: operatorFlags,
  });
  if (positionals.length === 0)
    throw new Error('Specify a command. Run sempiternal help for usage.');
  const command = positionals.join('.');
  if (values['include-credential-paths'] && command !== 'mcp.configuration')
    throw new Error(
      '--include-credential-paths only applies to mcp configuration.',
    );
  const status = command === projectStatusOperation.descriptor.id;
  const watch = statusWatchOptions(command, values);
  if (command === 'mcp' || command === 'doctor' || status)
    globalThis.console = new Console(process.stderr);
  if (values.input !== undefined && values['request-file'] !== undefined)
    throw new Error('Specify either --input or --request-file.');
  if (!watch && values.output !== undefined && values.output !== 'json')
    throw new Error('Supported output format is json.');
  const settings = await resolveOperatorCommandConnection(values);
  if (command === 'mcp.configuration' || command === 'mcp.check') {
    const { runMcpBootstrap } = await import('sempiternal-mcp');
    process.exitCode = await runMcpBootstrap(command, settings, values, {
      command: 'sempiternal',
      arguments: ['mcp'],
      executable: fileURLToPath(import.meta.url),
    });
    return;
  }
  const configuration = operatorCommandConfiguration(values);
  if (command === 'mcp') {
    const { serveConfiguredOperator } = await import('sempiternal-mcp');
    await serveConfiguredOperator(settings, configuration);
    return;
  }
  await withConfiguredTemporalOperator(
    settings,
    configuration,
    async ({ operations, execute, scope, namespace, host }) => {
      if (command === 'schema') {
        output(describeOperationSchemas(operations));
      } else if (command === 'doctor') {
        const result = await execute(doctorOperation.descriptor.id, {
          namespace,
        });
        if (!result.ok) {
          output(result);
          process.exitCode = 1;
        } else {
          const report = doctorOperation.output.parse(result.data);
          output(report);
          if (!report.ok) process.exitCode = 1;
        }
      } else {
        const supplied = await readOperatorInput(
          command,
          values,
          scope,
          namespace,
        );
        const input =
          status &&
          values.input === undefined &&
          values['request-file'] === undefined
            ? { namespace }
            : supplied;
        if (watch) {
          const controller = new AbortController();
          const stop = () => controller.abort();
          process.once('SIGINT', stop);
          process.once('SIGTERM', stop);
          try {
            process.exitCode = await watchProjectStatus(
              watch,
              (signal) => execute(command, input, signal),
              output,
              controller.signal,
            );
          } finally {
            process.off('SIGINT', stop);
            process.off('SIGTERM', stop);
          }
          return;
        }
        const result = await execute(command, input);
        if (
          command === taskQueueDiagnosisOperation.descriptor.id &&
          values.output !== 'json' &&
          result.ok
        )
          process.stdout.write(
            formatTaskQueueDiagnosis(
              taskQueueDiagnosisOperation.output.parse(result.data),
            ),
          );
        else if (status && values.output !== 'json' && result.ok)
          process.stdout.write(
            formatProjectStatus(
              projectStatusOperation.output.parse(result.data),
            ),
          );
        else output(result);
        if (!result.ok) process.exitCode = 1;
        else if (
          host?.close &&
          (command === 'host.server.start' ||
            command === 'host.codec.start' ||
            command === 'host.dev.up')
        )
          await waitForHostShutdown(values['shutdown-on-stdin-close'] === true);
        else if (
          command === 'host.auth.login' &&
          input &&
          typeof input === 'object' &&
          'preset' in input &&
          typeof input.preset === 'string'
        )
          await host?.waitForLogin?.(input.preset);
      }
    },
  );
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'Operator failed.'}\n`,
  );
  process.exitCode = 1;
});
