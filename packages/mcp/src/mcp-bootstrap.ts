import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { OperatorConnectionConfiguration } from 'sempiternal-web/server';
import { doctorOutputSchema } from 'sempiternal-web';

/** A redacted stdio launch description that can be inspected or rendered by a host. */
export const mcpLaunchConfigurationSchema = z.strictObject({
  version: z.literal(1),
  transport: z.literal('stdio'),
  command: z.string().min(1),
  args: z.array(z.string().min(1)),
  connection: z.strictObject({
    address: z.string().min(1),
    namespace: z.string().min(1),
    context: z.string().min(1),
    tls: z.boolean(),
    profile: z.string().min(1).optional(),
  }),
  credentials: z.strictObject({
    temporal: z.enum(['none', 'bearer-file', 'oidc-session']),
    codec: z.enum(['none', 'bearer-file']),
    tls: z.literal('client-certificate').optional(),
  }),
  requiredInputs: z.array(z.string().min(1)),
});
export type McpLaunchConfiguration = z.infer<
  typeof mcpLaunchConfigurationSchema
>;

/** Build a safe launch description without copying credential values or paths. */
export function createMcpLaunchConfiguration(
  settings: OperatorConnectionConfiguration,
  command: string,
  options: {
    includeCredentialPaths?: boolean;
    profilesFile?: string;
    leadingArguments?: readonly string[];
  } = {},
): McpLaunchConfiguration {
  const tlsFiles = [
    ['--tls-cert-path', settings.tlsCertPath],
    ['--tls-key-path', settings.tlsKeyPath],
    ['--tls-ca-path', settings.tlsCaPath],
  ] as const;
  const credentialArguments = options.includeCredentialPaths
    ? [
        ...(settings.bearerTokenFile
          ? ['--bearer-token-file', settings.bearerTokenFile]
          : []),
        ...(settings.oidcSessionFile
          ? ['--oidc-session-file', settings.oidcSessionFile]
          : []),
        ...(settings.codecBearerTokenFile
          ? ['--codec-bearer-token-file', settings.codecBearerTokenFile]
          : []),
        ...tlsFiles.flatMap(([flag, path]) => (path ? [flag, path] : [])),
      ]
    : [];
  return mcpLaunchConfigurationSchema.parse({
    version: 1,
    transport: 'stdio',
    command,
    args: [
      ...(options.leadingArguments ?? []),
      '--address',
      settings.address,
      '--namespace',
      settings.namespace,
      '--context',
      settings.context,
      ...(settings.tls ? ['--tls'] : []),
      ...(settings.tlsServerName
        ? ['--tls-server-name', settings.tlsServerName]
        : []),
      ...(settings.cluster ? ['--cluster'] : []),
      ...(settings.codecEndpoint
        ? ['--codec-endpoint', settings.codecEndpoint]
        : []),
      ...(settings.profile ? ['--profile', settings.profile] : []),
      ...(options.profilesFile
        ? ['--profiles-file', options.profilesFile]
        : []),
      ...credentialArguments,
    ],
    connection: {
      address: settings.address,
      namespace: settings.namespace,
      context: settings.context,
      tls: settings.tls,
      ...(settings.profile ? { profile: settings.profile } : {}),
    },
    credentials: {
      temporal: settings.oidcSessionFile
        ? 'oidc-session'
        : settings.bearerTokenFile
          ? 'bearer-file'
          : 'none',
      codec: settings.codecBearerTokenFile ? 'bearer-file' : 'none',
      ...(settings.tlsCertPath ? { tls: 'client-certificate' } : {}),
    },
    requiredInputs: [
      ...(settings.bearerTokenFile && !options.includeCredentialPaths
        ? ['--bearer-token-file']
        : []),
      ...(settings.oidcSessionFile && !options.includeCredentialPaths
        ? ['--oidc-session-file']
        : []),
      ...(settings.codecBearerTokenFile && !options.includeCredentialPaths
        ? ['--codec-bearer-token-file']
        : []),
      ...(!options.includeCredentialPaths
        ? tlsFiles.flatMap(([flag, path]) => (path ? [flag] : []))
        : []),
    ],
  });
}

export const mcpReadinessSchema = z.strictObject({
  ok: z.boolean(),
  handshake: z.strictObject({
    status: z.enum(['pass', 'fail']),
    message: z.string().min(1),
  }),
  schema: z.strictObject({
    status: z.enum(['pass', 'fail']),
    message: z.string().min(1),
  }),
  doctor: doctorOutputSchema,
  error: z.string().min(1).optional(),
});
export type McpReadinessReport = z.infer<typeof mcpReadinessSchema>;

export type McpToolContract = {
  name: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
};

/** Reduce independent MCP and Temporal observations into a readiness report. */
export function checkMcpReadiness(input: {
  tools: readonly McpToolContract[];
  doctor: unknown;
}): McpReadinessReport {
  const expected = input.tools.find(
    (tool) =>
      tool.name === 'temporal_workflow_start' &&
      isObjectSchema(tool.inputSchema) &&
      isObjectSchema(tool.outputSchema),
  );
  const handshake = {
    status: 'pass' as const,
    message: 'The MCP stdio session completed initialization.',
  };
  const schema = expected
    ? {
        status: 'pass' as const,
        message: 'MCP tools/list exposed the Workflow start contract.',
      }
    : {
        status: 'fail' as const,
        message: 'MCP tools/list did not expose temporal_workflow_start.',
      };
  const doctor = doctorOutputSchema.parse(input.doctor);
  return mcpReadinessSchema.parse({
    ok: schema.status === 'pass' && doctor.ok,
    handshake,
    schema,
    doctor,
  });
}

function isObjectSchema(value: unknown): value is { type: 'object' } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    value.type === 'object'
  );
}

const unavailableDoctor = {
  ok: false,
  checks: Object.fromEntries(
    ['connectivity', 'tls', 'auth', 'namespace', 'codec'].map((name) => [
      name,
      { status: 'skip', message: 'MCP doctor was not reached.' },
    ]),
  ),
};

/** Launch a real MCP child, perform initialization/tools-list, then run doctor over MCP. */
export async function probeMcpReadiness(options: {
  command: string;
  args?: readonly string[];
  namespace: string;
  timeoutMs?: number;
  cwd?: string;
}): Promise<McpReadinessReport> {
  const transport = new StdioClientTransport({
    command: options.command,
    args: [...(options.args ?? [])],
    cwd: options.cwd,
    stderr: 'pipe',
  });
  const client = new Client({ name: 'sempiternal-mcp-check', version: '1' });
  const signal = AbortSignal.timeout(options.timeoutMs ?? 10_000);
  transport.stderr?.on('data', () => {});
  let initialized = false;
  let tools: McpToolContract[] = [];
  try {
    await client.connect(transport, { signal });
    initialized = true;
    tools = (
      await client.listTools(
        {
          _meta: {
            'temporal.tools': [
              'temporal_workflow_start',
              'temporal_connection_doctor',
            ],
          },
        },
        { signal },
      )
    ).tools;
    const doctorCall = await client.callTool(
      {
        name: 'temporal_connection_doctor',
        arguments: { namespace: options.namespace },
      },
      undefined,
      { signal },
    );
    const doctor = z
      .object({ ok: z.literal(true), data: doctorOutputSchema })
      .safeParse(doctorCall.structuredContent);
    if (doctorCall.isError || !doctor.success)
      throw new Error(
        'MCP doctor did not return structured Temporal evidence.',
      );
    return checkMcpReadiness({ tools, doctor: doctor.data.data });
  } catch {
    const observations = checkMcpReadiness({
      tools,
      doctor: unavailableDoctor,
    });
    const message = signal.aborted
      ? 'The MCP readiness deadline elapsed.'
      : initialized
        ? 'MCP schema discovery or doctor could not be verified.'
        : 'The MCP child did not complete initialization.';
    return mcpReadinessSchema.parse({
      ...observations,
      ok: false,
      ...(initialized ? {} : { handshake: { status: 'fail', message } }),
      error: message,
    });
  } finally {
    await client.close();
  }
}
