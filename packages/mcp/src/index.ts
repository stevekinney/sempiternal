import { resolve } from 'node:path';
import {
  withConfiguredTemporalOperator,
  type ConfiguredTemporalOperatorOptions,
  type OperatorConnectionConfiguration,
} from 'sempiternal-web/server';
import {
  operatorCommandConfiguration,
  type OperatorCommandFlags,
} from './command-configuration.js';

export {
  operatorCommandConfiguration,
  operatorConnectionFlags,
  resolveOperatorCommandConnection,
  type OperatorCommandFlags,
} from './command-configuration.js';
export {
  operatorToolDescription,
  operatorToolName,
} from 'sempiternal-web/server';

export {
  createMcpHttpHandler,
  startMcpHttpServer,
  type McpHttpHandlerOptions,
  type McpHttpAuditEvent,
} from './mcp-http.js';

export type { McpGatewayOptions, McpScopeGrant } from './mcp-gateway.js';

/** Create the authenticated MCP gateway without loading its OAuth dependencies for STDIO. */
export async function createMcpGateway(
  options: import('./mcp-gateway.js').McpGatewayOptions,
) {
  const gateway = await import('./mcp-gateway.js');
  return gateway.createMcpGateway(options);
}

/** Run the configured Temporal operator as an MCP server over process STDIO. */
export async function serveConfiguredOperator(
  settings: OperatorConnectionConfiguration,
  options: ConfiguredTemporalOperatorOptions = {},
) {
  const { serveOperator } = await import('./operator-mcp.js');
  await withConfiguredTemporalOperator(
    settings,
    options,
    ({ operations, execute, namespace }) =>
      serveOperator(operations, execute, namespace),
  );
}

export type McpLauncher = {
  command: string;
  arguments?: readonly string[];
  executable: string;
};

/** Print stdio configuration or probe the launcher and return its exit code. */
export async function runMcpBootstrap(
  command: 'mcp.configuration' | 'mcp.check',
  settings: OperatorConnectionConfiguration,
  values: OperatorCommandFlags,
  launcher: McpLauncher,
) {
  const { timeoutMs } = operatorCommandConfiguration(values);
  const { createMcpLaunchConfiguration, probeMcpReadiness } =
    await import('./mcp-bootstrap.js');
  const configuration = createMcpLaunchConfiguration(
    settings,
    launcher.command,
    {
      leadingArguments: launcher.arguments,
      includeCredentialPaths:
        command === 'mcp.check' || values['include-credential-paths'],
      profilesFile: values['profiles-file'] && resolve(values['profiles-file']),
    },
  );
  const args = [
    ...configuration.args,
    ...(values.timeout ? ['--timeout', values.timeout] : []),
    ...(values.module ? ['--module', resolve(values.module)] : []),
    ...(values['receipt-directory']
      ? ['--receipt-directory', resolve(values['receipt-directory'])]
      : []),
    ...(values['views-directory']
      ? ['--views-directory', resolve(values['views-directory'])]
      : []),
    ...(values['artifacts-directory']
      ? ['--artifacts-directory', resolve(values['artifacts-directory'])]
      : []),
  ];
  if (command === 'mcp.configuration') {
    process.stdout.write(JSON.stringify({ ...configuration, args }) + '\n');
    return 0;
  }
  const report = await probeMcpReadiness({
    command: process.execPath,
    args: [launcher.executable, ...args],
    namespace: settings.namespace,
    timeoutMs,
  });
  process.stdout.write(JSON.stringify(report) + '\n');
  return report.ok ? 0 : 1;
}
