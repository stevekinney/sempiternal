#!/usr/bin/env node
import { Console } from 'node:console';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  operatorCommandConfiguration,
  operatorConnectionFlags,
  resolveOperatorCommandConnection,
  runMcpBootstrap,
  serveConfiguredOperator,
} from './index.js';

async function main() {
  const { values, positionals } = parseArgs({
    allowNegative: true,
    allowPositionals: true,
    options: operatorConnectionFlags,
  });
  const [command] = positionals;
  if (values.help) {
    const flags = Object.entries(operatorConnectionFlags).map(
      ([name, option]) =>
        `  --${name}${option.type === 'string' ? ' VALUE' : ''}`,
    );
    process.stdout.write(
      [
        'Usage: sempiternal-mcp [configuration|check] [options]',
        ...flags,
        '',
      ].join('\n'),
    );
    return;
  }
  if (
    positionals.length > 1 ||
    (command !== undefined &&
      command !== 'configuration' &&
      command !== 'check')
  )
    throw new Error('Usage: sempiternal-mcp [configuration|check] [options]');
  if (values['include-credential-paths'] && command !== 'configuration')
    throw new Error(
      '--include-credential-paths only applies to configuration.',
    );
  globalThis.console = new Console(process.stderr);
  const settings = await resolveOperatorCommandConnection(values);
  if (command) {
    process.exitCode = await runMcpBootstrap(
      command === 'check' ? 'mcp.check' : 'mcp.configuration',
      settings,
      values,
      {
        command: 'sempiternal-mcp',
        executable: fileURLToPath(import.meta.url),
      },
    );
  } else {
    await serveConfiguredOperator(
      settings,
      operatorCommandConfiguration(values),
    );
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'Temporal MCP failed.'}\n`,
  );
  process.exitCode = 1;
});
