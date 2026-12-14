import { operatorConnectionFlags } from 'sempiternal-mcp';

export const authorizationFlags = {
  'session-file': { type: 'string' },
  profile: { type: 'string' },
  'profiles-file': { type: 'string' },
  issuer: { type: 'string' },
  'client-id': { type: 'string' },
  address: { type: 'string' },
  tls: { type: 'boolean' },
  scopes: { type: 'string' },
  'callback-port': { type: 'string' },
} as const;

export const operatorFlags = {
  ...operatorConnectionFlags,
  'shutdown-on-stdin-close': { type: 'boolean' },
  input: { type: 'string' },
  'request-file': { type: 'string' },
  left: { type: 'string' },
  right: { type: 'string' },
  'workflow-id': { type: 'string' },
  'run-id': { type: 'string' },
  'follow-runs': { type: 'boolean' },
  'include-replay-history': { type: 'boolean' },
  'include-queue-diagnosis': { type: 'boolean' },
  'workflow-type': { type: 'string' },
  'task-queue': { type: 'string' },
  'task-type': { type: 'string' },
  'sample-interval-ms': { type: 'string' },
  'request-id': { type: 'string' },
  arguments: { type: 'string' },
  output: { type: 'string' },
  watch: { type: 'boolean' },
  'watch-samples': { type: 'string' },
  'watch-interval-ms': { type: 'string' },
} as const;

export const serverFlags = {
  'mcp-port': { type: 'string' },
  'mcp-token-file': { type: 'string' },
  'mcp-temporal-token-file': { type: 'string' },
  'native-executable': { type: 'string' },
  'codec-key-file': { type: 'string' },
  'codec-module': { type: 'string' },
  'codec-port': { type: 'string' },
  ui: { type: 'boolean' },
  'ui-port': { type: 'string' },
  'ui-codec-endpoint': { type: 'string' },
  'ui-oidc-config': { type: 'string' },
  'shutdown-on-stdin-close': { type: 'boolean' },
  port: { type: 'string' },
  namespace: { type: 'string', multiple: true },
  database: { type: 'string' },
  'persistence-config': { type: 'string' },
  'jwks-file': { type: 'string' },
  'archive-directory': { type: 'string' },
  'cluster-name': { type: 'string' },
  'initial-failover-version': { type: 'string' },
  'global-namespaces': { type: 'boolean' },
  'dynamic-config-file': { type: 'string' },
  'dynamic-config-value': { type: 'string', multiple: true },
} as const;

export const codecFlags = {
  port: { type: 'string', default: '8081' },
  'key-file': { type: 'string' },
  module: { type: 'string' },
  'allow-origin': { type: 'string', multiple: true },
  'shutdown-on-stdin-close': { type: 'boolean' },
} as const;

export const developmentFlags = {
  module: { type: 'string' },
  worktree: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

export const replayFlags = {
  bundle: { type: 'string' },
  history: { type: 'string', multiple: true },
  corpus: { type: 'string' },
  module: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const;

export const uiFlags = {
  address: { type: 'string' },
  namespace: { type: 'string' },
  port: { type: 'string' },
  'oidc-config': { type: 'string' },
  'public-origin': { type: 'string' },
  'codec-endpoint': { type: 'string' },
  tls: { type: 'boolean' },
  'tls-ca-path': { type: 'string' },
  'tls-cert-path': { type: 'string' },
  'tls-key-path': { type: 'string' },
  'tls-server-name': { type: 'string' },
  'shutdown-on-stdin-close': { type: 'boolean' },
} as const;
