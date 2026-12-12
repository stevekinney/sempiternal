import { resolveOperatorConnection } from 'sempiternal-web/server';
import type { ConfiguredTemporalOperatorOptions } from 'sempiternal-web/server';

/** Flags shared by the standalone MCP command and the Temporal CLI. */
export const operatorConnectionFlags = {
  profile: { type: 'string' },
  'profiles-file': { type: 'string' },
  'codec-endpoint': { type: 'string' },
  'codec-bearer-token-file': { type: 'string' },
  address: { type: 'string' },
  namespace: { type: 'string' },
  context: { type: 'string' },
  'bearer-token-file': { type: 'string' },
  'oidc-session-file': { type: 'string' },
  'receipt-directory': { type: 'string' },
  'artifacts-directory': { type: 'string' },
  'views-directory': { type: 'string' },
  'include-credential-paths': { type: 'boolean' },
  timeout: { type: 'string' },
  tls: { type: 'boolean' },
  'tls-cert-path': { type: 'string' },
  'tls-key-path': { type: 'string' },
  'tls-ca-path': { type: 'string' },
  'tls-server-name': { type: 'string' },
  cluster: { type: 'boolean' },
  module: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

function parseOperatorTimeout(value: string) {
  const pattern = /(\d+(?:\.\d*)?|\.\d+)(ns|us|µs|μs|ms|s|m|h)/gy;
  const units: Record<string, number> = {
    ns: 1e-6,
    us: 1e-3,
    µs: 1e-3,
    μs: 1e-3,
    ms: 1,
    s: 1000,
    m: 60_000,
    h: 3_600_000,
  };
  const segments = [...value.matchAll(pattern)];
  const milliseconds = Math.ceil(
    segments.reduce(
      (sum, [, amount, unit]) => sum + Number(amount) * units[unit!]!,
      0,
    ),
  );
  if (
    segments.map(([segment]) => segment).join('') !== value ||
    milliseconds < 1 ||
    milliseconds > 2_147_483_647
  )
    throw new Error('Specify a positive --timeout duration such as 15s.');
  return milliseconds;
}

export type OperatorCommandFlags = {
  [
    Name in keyof typeof operatorConnectionFlags
  ]?: (typeof operatorConnectionFlags)[Name]['type'] extends 'boolean'
    ? boolean
    : string;
};

/** Translate flags to options for the shared Temporal operator session. */
export function operatorCommandConfiguration(
  values: OperatorCommandFlags,
): ConfiguredTemporalOperatorOptions {
  return {
    timeoutMs:
      values.timeout === undefined
        ? undefined
        : parseOperatorTimeout(values.timeout),
    module: values.module,
    receiptDirectory: values['receipt-directory'],
    viewsDirectory: values['views-directory'],
    artifactsDirectory: values['artifacts-directory'],
  };
}

/** Resolve the same named profiles and explicit overrides for both launchers. */
export function resolveOperatorCommandConnection(values: OperatorCommandFlags) {
  return resolveOperatorConnection({
    profile: values.profile,
    profilesFile: values['profiles-file'],
    address: values.address,
    namespace: values.namespace,
    context: values.context,
    tls: values.tls,
    tlsCertPath: values['tls-cert-path'],
    tlsKeyPath: values['tls-key-path'],
    tlsCaPath: values['tls-ca-path'],
    tlsServerName: values['tls-server-name'],
    cluster: values.cluster,
    bearerTokenFile: values['bearer-token-file'],
    oidcSessionFile: values['oidc-session-file'],
    codecEndpoint: values['codec-endpoint'],
    codecBearerTokenFile: values['codec-bearer-token-file'],
  });
}
