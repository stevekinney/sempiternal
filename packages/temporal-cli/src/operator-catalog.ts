import { Client, Connection } from '@temporalio/client';
import {
  artifactOperations,
  describeOperationSchemas,
  doctorOperation,
  hostOperations,
  savedViewOperations,
  storedReceiptOperations,
  workflowStreamOperations,
  type OperationDescriptor,
} from 'temporal-web';
import { payloadOperations } from 'temporal-web/codecs';
import { createTemporalOperator } from 'temporal-web/server';
import {
  authorizationFlags,
  codecFlags,
  developmentFlags,
  operatorFlags,
  replayFlags,
  serverFlags,
} from './operator-flags.js';

const operationPurposes: Record<string, string> = {
  'batch.start':
    'Submit a bulk job for exact Runs or a Visibility query. Observe progress with batch.describe.',
  'batch.stop':
    'Stop processing the remaining targets of a batch job. Completed actions remain in effect.',
  'connection.doctor':
    'Check Temporal connectivity, TLS, authentication, namespace access, and the configured Codec Server.',
  'history.compare':
    'Compare two incident captures and report the first divergent History event.',
  'history.corpus.capture':
    'Freeze the encoded Histories for exact Workflow Runs for reproducible replay.',
  'incident.capture':
    'Collect status, redacted History, Task Queue, and Worker evidence for an exact Run.',
  'plan.apply':
    'Recheck a reviewed plan and submit its destructive or bulk action.',
  'plan.prepare':
    'Collect current evidence and prepare a reviewable destructive or bulk action.',
  'receipt.get':
    'Read a persisted Workflow start receipt in the current scope.',
  'receipt.list':
    'List persisted Workflow start receipts in the current scope.',
  'receipt.reconcile':
    'Read Temporal evidence for an operation receipt without resubmitting the original write.',
  'workflow.describe':
    'Describe an exact Workflow Run or the latest Run in a Workflow chain.',
  'workflow.result':
    'Wait for an exact Workflow Run to close and return its typed outcome and Event ID. Optionally follow recorded successor Runs.',
  'workflow.metadata':
    'Query the SDK Worker for registered Workflow message metadata on an exact Run.',
  'workflow.stack-trace':
    'Query the SDK Worker for a standard or enhanced stack trace on an exact Run.',
  'workflow.trace':
    'Read bounded parent, child, and successor edges from authorized Workflow Histories.',
  'reconciliation.prepare':
    'Read an existing Temporal resource and produce an expiring declarative diff.',
  'reconciliation.apply':
    'Apply a reviewed declarative diff after rechecking live state.',
  'workflow.explain':
    'Explain the recorded state of an exact Workflow Run with Event IDs.',
  'workflow.start':
    'Start a Workflow and return the Run ID and request receipt.',
  'workflow.terminate': 'Terminate an exact Workflow Run.',
  'workflow.update':
    'Send a Workflow Update and wait for its requested lifecycle stage.',
};

/** The MCP tool description for an operation, including when it needs a running worker. */
export function operatorToolDescription(descriptor: OperationDescriptor) {
  const base =
    operationPurposes[descriptor.id] ??
    `Temporal ${descriptor.id} (${descriptor.behavior}). Uses the configured operator scope.`;
  return descriptor.requiresWorker
    ? `${base} A worker polling the Workflow's task queue must answer it; with none polling it waits out its deadline and the error reports how many workers were seen polling.`
    : base;
}

export function operatorToolName(operationId: string) {
  return `temporal_${operationId.replaceAll(/[.-]/g, '_')}`;
}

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
  'receipt.list': ['--receipt-directory'],
  'workflow.explain': workflowReferenceFlags,
  'incident.capture': [...workflowReferenceFlags, '--include-replay-history'],
  'history.compare': ['--left', '--right'],
};
const nativeCommands: CommandEntry[] = [
  {
    path: 'server start',
    purpose:
      'Start an embedded OSS Temporal server on loopback and report its address.',
    flags: flags(serverFlags),
    example: 'temporal server start --port 0 --namespace default',
    requirement:
      'Requires the embedded server executable for the current platform.',
  },
  {
    path: 'codec start',
    purpose: 'Serve Temporal Payload Codec requests on loopback.',
    flags: flags(codecFlags),
    example: 'temporal codec start --key-file codec-key.bin',
    requirement: 'Supply exactly one of --key-file or --module.',
  },
  {
    path: 'auth login',
    purpose:
      'Sign in to an OIDC provider and persist the session for later invocations.',
    flags: flags(authorizationFlags),
    example:
      'temporal auth login --profile engineering --issuer https://id.example.com --client-id temporal',
    requirement:
      'Requires an issuer, client ID, and session path from the profile or --session-file.',
  },
  {
    path: 'auth status',
    purpose: 'Inspect the state of a saved OIDC session.',
    flags: ['--profile', '--profiles-file', '--session-file'],
    example: 'temporal auth status --session-file session.json',
  },
  {
    path: 'auth logout',
    purpose: 'Remove the local OIDC session.',
    flags: ['--profile', '--profiles-file', '--session-file'],
    example: 'temporal auth logout --session-file session.json',
  },
  {
    path: 'dev up',
    purpose: 'Start a worktree-scoped server, Worker, and seed scenario.',
    flags: flags(developmentFlags),
    example: 'temporal dev up --module ./development.js',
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
    example: `temporal dev ${action} --worktree .`,
  })),
  {
    path: 'history replay',
    purpose:
      'Replay an encoded History or a frozen corpus with an SDK Workflow bundle.',
    flags: flags(replayFlags),
    example:
      'temporal history replay --bundle workflows.js --corpus corpus.json',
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
    example: 'temporal mcp configuration --profile local',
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
    example: 'temporal mcp check --profile local',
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
    example: 'temporal schema get workflow.start',
  },
  {
    path: 'help',
    purpose: 'Show help for a command or return its machine-readable entry.',
    flags: ['--json'],
    example: 'temporal help batch start',
  },
  {
    path: 'help search',
    purpose: 'Search command paths, flags, and descriptions.',
    flags: ['--json'],
    example: 'temporal help search workflow',
  },
  {
    path: 'completion',
    purpose:
      'Print Bash, Zsh, Fish, or PowerShell command and flag completions.',
    flags: [],
    example: 'temporal completion zsh',
  },
  ...(['bash', 'zsh', 'fish', 'powershell'] as const).map((shell) => ({
    path: `completion ${shell}`,
    purpose: `Print command and flag completions for ${shell}.`,
    flags: [],
    example: `temporal completion ${shell}`,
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
      ...Object.values(hostOperations),
      ...Object.values(artifactOperations),
      ...Object.values(storedReceiptOperations),
      ...Object.values(payloadOperations),
      ...Object.values(savedViewOperations),
      ...Object.values(workflowStreamOperations),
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
            ? 'temporal doctor'
            : `temporal ${path} --request-file request.json`,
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
