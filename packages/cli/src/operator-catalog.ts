import { operatorToolDescription, operatorToolName } from 'sempiternal-mcp';
import { Client, Connection } from '@temporalio/client';
import {
  applicationManifestOperation,
  artifactOperations,
  describeOperationSchemas,
  doctorOperation,
  hostOperations,
  savedViewOperations,
  taskQueueTelemetryOperation,
  storedReceiptOperations,
  inspectWriteReceiptOperation,
  workerFleetOperations,
  workflowOperations,
  workflowStreamOperations,
} from 'sempiternal-web';
import { payloadOperations } from 'sempiternal-web/codecs';
import { createTemporalOperator } from 'sempiternal-web/server';
import {
  authorizationFlags,
  codecFlags,
  developmentFlags,
  operatorFlags,
  replayFlags,
  serverFlags,
  uiFlags,
} from './operator-flags.js';

type FlagOptions = Readonly<
  Record<
    string,
    { type: 'string' | 'boolean'; multiple?: boolean; short?: string }
  >
>;
type Contract = ReturnType<typeof describeOperationSchemas>[number];
export type CommandEntry = {
  path: string;
  purpose: string;
  flags: string[];
  example?: string;
  requirement?: string;
  contract?: Contract;
  mcpTool?: string;
};

function flags(options: FlagOptions, names = Object.keys(options)): string[] {
  return names.filter((name) => name !== 'help').map((name) => `--${name}`);
}

const connectionFlags = flags(operatorFlags, [
  'profile',
  'profiles-file',
  'address',
  'tls',
  'tls-cert-path',
  'tls-key-path',
  'tls-ca-path',
  'tls-server-name',
  'namespace',
  'context',
  'cluster',
  'bearer-token-file',
  'oidc-session-file',
  'module',
  'timeout',
  'output',
  'codec-endpoint',
  'codec-bearer-token-file',
]);
const workflowReferenceFlags = ['--workflow-id', '--run-id'];
const operationFlags: Record<string, readonly string[]> = {
  'workflow.start': [
    '--workflow-id',
    '--workflow-type',
    '--task-queue',
    '--request-id',
    '--arguments',
    '--receipt-directory',
  ],
  'workflow.describe': workflowReferenceFlags,
  'workflow.result': [...workflowReferenceFlags, '--follow-runs'],
  'workflow.metadata': workflowReferenceFlags,
  'workflow.stack-trace': workflowReferenceFlags,
  'workflow.trace': workflowReferenceFlags,
  'receipt.get': ['--receipt-directory'],
  'receipt.inspect-write': ['--receipt-directory'],
  'receipt.list': ['--receipt-directory'],
  'workflow.explain': workflowReferenceFlags,
  'incident.capture': [
    ...workflowReferenceFlags,
    '--include-replay-history',
    '--include-queue-diagnosis',
  ],
  'history.compare': ['--left', '--right'],
  'connection.status': [
    '--output',
    '--watch',
    '--watch-samples',
    '--watch-interval-ms',
  ],
  'task-queue.diagnose': [
    '--task-queue',
    '--task-type',
    '--sample-interval-ms',
    '--output',
  ],
};
const nativeCommands: CommandEntry[] = [
  {
    path: 'ui start',
    purpose:
      'Serve the Temporal UI on loopback for an existing Temporal frontend.',
    flags: flags(uiFlags),
    example:
      'sempiternal ui start --address 127.0.0.1:7233 --namespace default --port 8233',
    requirement:
      'Requires the packaged Temporal UI (or TEMPORAL_UI_ENTRY) and a reachable Temporal frontend.',
  },
  {
    path: 'server start',
    purpose:
      'Start an embedded OSS Temporal server on loopback and report its address.',
    flags: flags(serverFlags),
    example: 'sempiternal server start --port 0 --namespace default',
    requirement:
      'Requires the embedded server executable for the current platform.',
  },
  {
    path: 'codec start',
    purpose: 'Serve Temporal Payload Codec requests on loopback.',
    flags: flags(codecFlags),
    example: 'sempiternal codec start --key-file codec-key.bin',
    requirement: 'Supply exactly one of --key-file or --module.',
  },
  {
    path: 'auth login',
    purpose:
      'Sign in to an OIDC provider and persist the session for later invocations.',
    flags: flags(authorizationFlags),
    example:
      'sempiternal auth login --profile engineering --issuer https://id.example.com --client-id temporal',
    requirement:
      'Requires an issuer, client ID, and session path from the profile or --session-file.',
  },
  {
    path: 'auth status',
    purpose: 'Inspect the state of a saved OIDC session.',
    flags: ['--profile', '--profiles-file', '--session-file'],
    example: 'sempiternal auth status --session-file session.json',
  },
  {
    path: 'auth logout',
    purpose: 'Remove the local OIDC session.',
    flags: ['--profile', '--profiles-file', '--session-file'],
    example: 'sempiternal auth logout --session-file session.json',
  },
  {
    path: 'dev up',
    purpose: 'Start a worktree-scoped server, Worker, and seed scenario.',
    flags: flags(developmentFlags),
    example: 'sempiternal dev up --module ./development.js',
    requirement:
      'Requires a trusted module that configures the Worker and seed callback.',
  },
  ...(['status', 'down'] as const).map((action) => ({
    path: `dev ${action}`,
    purpose:
      action === 'status'
        ? 'Inspect the worktree development environment.'
        : 'Stop the worktree development environment.',
    flags: ['--worktree'],
    example: `sempiternal dev ${action} --worktree .`,
  })),
  {
    path: 'history replay',
    purpose:
      'Replay an encoded History or a frozen corpus with an SDK Workflow bundle.',
    flags: flags(replayFlags),
    example:
      'sempiternal history replay --bundle workflows.js --corpus corpus.json',
    requirement:
      'Requires a bundle and either --corpus or one or more --history inputs.',
  },
  {
    path: 'mcp',
    purpose:
      'Serve the installed Temporal operations through MCP over stdin and stdout.',
    flags: [
      ...connectionFlags,
      '--views-directory',
      '--artifacts-directory',
      '--receipt-directory',
    ],
  },
  {
    path: 'mcp tools',
    purpose:
      'Describe the built-in MCP tool catalog and its input and output contract identifiers.',
    flags: [],
  },
  {
    path: 'mcp configuration',
    purpose:
      'Print STDIO client launch configuration with credential paths redacted by default.',
    flags: [
      ...connectionFlags,
      '--include-credential-paths',
      '--receipt-directory',
      '--views-directory',
      '--artifacts-directory',
    ],
    example: 'sempiternal mcp configuration --profile local',
  },
  {
    path: 'mcp check',
    purpose:
      'Start a STDIO MCP subprocess, validate tool discovery, and run Temporal doctor through it.',
    flags: [
      ...connectionFlags,
      '--receipt-directory',
      '--views-directory',
      '--artifacts-directory',
    ],
    example: 'sempiternal mcp check --profile local',
  },
  {
    path: 'schema',
    purpose:
      'Print the schemas installed by the selected operator configuration.',
    flags: [...connectionFlags, '--views-directory', '--artifacts-directory'],
  },
  {
    path: 'schema list',
    purpose: 'List the built-in operation schemas offline.',
    flags: [],
  },
  {
    path: 'schema get',
    purpose: 'Print one built-in input and output schema by operation ID.',
    flags: [],
    example: 'sempiternal schema get workflow.start',
  },
  {
    path: 'help',
    purpose: 'Show help for a command or return its machine-readable entry.',
    flags: ['--json'],
    example: 'sempiternal help batch start',
  },
  {
    path: 'help search',
    purpose: 'Search command paths, flags, and descriptions.',
    flags: ['--json'],
    example: 'sempiternal help search workflow',
  },
  {
    path: 'completion',
    purpose:
      'Print Bash, Zsh, Fish, or PowerShell command and flag completions.',
    flags: [],
    example: 'sempiternal completion zsh',
  },
  ...(['bash', 'zsh', 'fish', 'powershell'] as const).map((shell) => ({
    path: `completion ${shell}`,
    purpose: `Print command and flag completions for ${shell}.`,
    flags: [],
    example: `sempiternal completion ${shell}`,
  })),
];

export async function operatorCatalog(): Promise<CommandEntry[]> {
  // Installing adapters with an SDK lazy connection does not open a socket.
  const connection = Connection.lazy({
    address: '127.0.0.1:1',
    interceptors: [],
  });
  try {
    const { operations } = createTemporalOperator(new Client({ connection }), {
      identity: 'offline-catalog',
    });
    const contracts = describeOperationSchemas([
      ...operations,
      doctorOperation,
      applicationManifestOperation,
      ...Object.values(hostOperations),
      ...Object.values(artifactOperations),
      ...Object.values(storedReceiptOperations),
      inspectWriteReceiptOperation,
      ...Object.values(payloadOperations),
      ...Object.values(savedViewOperations),
      ...Object.values(workflowStreamOperations),
      taskQueueTelemetryOperation,
      ...Object.values(workerFleetOperations),
      workflowOperations.exportHistory,
    ]);
    const seen = new Set<string>();
    const commands = contracts.map((contract) => {
      const { descriptor } = contract;
      if (seen.has(descriptor.id))
        throw new Error(`Duplicate offline operation ${descriptor.id}`);
      seen.add(descriptor.id);
      const path =
        descriptor.id === 'connection.doctor'
          ? 'doctor'
          : descriptor.id.replaceAll('.', ' ');
      const requirement = descriptor.id.startsWith('host.')
        ? 'Requires an explicitly configured host preset.'
        : descriptor.id.startsWith('artifact.')
          ? 'Requires --artifacts-directory or a configured artifact store.'
          : descriptor.id.startsWith('view.')
            ? 'Requires --views-directory or a configured saved-view directory.'
            : descriptor.id.startsWith('payload.')
              ? 'Requires a host-configured payload provider.'
              : descriptor.family === 'workflow-stream'
                ? 'Requires a host-configured Workflow Streams provider.'
                : descriptor.id === taskQueueTelemetryOperation.descriptor.id
                  ? 'Requires a trusted host-configured Task Queue telemetry adapter; no telemetry is collected by default.'
                  : descriptor.family === 'worker-fleet'
                    ? 'Requires a trusted host-configured Worker Fleet adapter.'
                    : descriptor.id ===
                        applicationManifestOperation.descriptor.id
                      ? 'Requires a trusted operator module that sets applicationManifest.'
                      : descriptor.id ===
                          workflowOperations.exportHistory.descriptor.id
                        ? 'Requires a trusted operator module that supplies historyExportMetadata.'
                        : undefined;
      return {
        path,
        purpose: operatorToolDescription(descriptor),
        flags:
          path === 'doctor'
            ? connectionFlags
            : [
                ...connectionFlags,
                '--input',
                '--request-file',
                ...(operationFlags[descriptor.id] ?? []),
                ...(descriptor.id.startsWith('artifact.')
                  ? ['--artifacts-directory']
                  : []),
                ...(descriptor.id.startsWith('view.')
                  ? ['--views-directory']
                  : []),
                ...(descriptor.id.startsWith('host.')
                  ? ['--shutdown-on-stdin-close']
                  : []),
              ],
        example:
          path === 'doctor'
            ? 'sempiternal doctor'
            : descriptor.id === 'task-queue.diagnose'
              ? 'sempiternal task-queue diagnose --task-queue orders --sample-interval-ms 6000'
              : `sempiternal ${path} --request-file request.json`,
        requirement,
        contract,
        mcpTool: operatorToolName(descriptor.id),
      } satisfies CommandEntry;
    });
    return [...nativeCommands, ...commands].sort((left, right) =>
      left.path.localeCompare(right.path, 'en'),
    );
  } finally {
    await connection.close();
  }
}
