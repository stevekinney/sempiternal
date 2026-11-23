import type { OperationCapability } from 'temporal-web';

export type CapabilityEntry = OperationCapability;

export type CapabilityKind =
  | 'available'
  | 'preview'
  | 'plan-required'
  | 'not-installed'
  | 'host-configuration'
  | 'unauthenticated'
  | 'forbidden'
  | 'authorization-unknown'
  | 'invalid-input'
  | 'unknown'
  | 'unsupported'
  | 'disabled'
  | 'runtime-forbidden';

export const capabilityKinds: readonly CapabilityKind[] = [
  'available',
  'preview',
  'plan-required',
  'not-installed',
  'host-configuration',
  'unauthenticated',
  'forbidden',
  'authorization-unknown',
  'invalid-input',
  'unknown',
  'unsupported',
  'disabled',
  'runtime-forbidden',
];

/**
 * Turns the contract's evidence into one reason, in the order the host decides: is the operation
 * installed, is the caller allowed this exact call, does runtime evidence support it, and does
 * policy require a plan. An entry that stops early carries nothing from the later steps.
 */
export function capabilityKind(entry: CapabilityEntry): CapabilityKind {
  if (entry.installation === 'unknown-operation') return 'not-installed';
  if (entry.installation === 'host-configuration-required')
    return 'host-configuration';
  if (entry.authorization === 'unauthenticated') return 'unauthenticated';
  if (entry.authorization === 'forbidden') return 'forbidden';
  if (entry.authorization === 'invalid-input') return 'invalid-input';
  if (entry.authorization !== 'allowed') return 'authorization-unknown';
  const { capability } = entry;
  if (capability?.state === 'unknown') return 'unknown';
  if (capability?.state === 'unsupported') return 'unsupported';
  if (capability?.state === 'disabled') return 'disabled';
  if (capability?.state === 'forbidden') return 'runtime-forbidden';
  if (entry.dispatch === 'review-plan-required') return 'plan-required';
  return capability?.state === 'supported' && capability.maturity === 'preview'
    ? 'preview'
    : 'available';
}

export type CapabilityCopy = {
  label: string;
  title: string;
  body: string;
  tone: 'neutral' | 'warning' | 'info';
  /** True when the control is held back, so the page shows the reason instead of the control. */
  blocks: boolean;
};

export const capabilityCopy: Record<CapabilityKind, CapabilityCopy> = {
  available: {
    label: 'Available',
    title: 'This host reports it as available',
    body: 'The operation is installed, the host allows this exact call, and its runtime evidence says it is supported. That is evidence from the host, not a promise that the call will succeed.',
    tone: 'neutral',
    blocks: false,
  },
  preview: {
    label: 'Available, preview',
    title: 'This host reports it as a preview',
    body: 'The operation is installed and allowed, and the runtime evidence calls it a preview, so its behavior can still change.',
    tone: 'neutral',
    blocks: false,
  },
  'plan-required': {
    label: 'Plan required',
    title: 'This host sends it only from a reviewed plan',
    body: 'You are allowed to do this, but the host refuses a direct call and runs it only from a plan that someone prepared and reviewed. A direct call is refused as forbidden, with nothing sent to Temporal.',
    tone: 'info',
    blocks: true,
  },
  'not-installed': {
    label: 'Not installed',
    title: 'This host does not install this operation',
    body: 'The host has no operation by this name, so a call would be refused before it left. Nothing in this app, and nothing you can change, adds it. A different or newer host might.',
    tone: 'neutral',
    blocks: true,
  },
  'host-configuration': {
    label: 'Host configuration required',
    title: 'This host has not been set up for this',
    body: 'The operation exists, but it works only when whoever runs this host configures it. Until then it is not installed, and the host cannot say anything about your access to it.',
    tone: 'neutral',
    blocks: true,
  },
  unauthenticated: {
    label: 'Not signed in',
    title: 'The host does not know who is asking',
    body: 'The host cannot decide whether you may do this without knowing who you are. Sign in to the connection, then check again.',
    tone: 'warning',
    blocks: true,
  },
  forbidden: {
    label: 'Not authorized',
    title: 'You are not allowed to do this here',
    body: 'The host checked this exact call against your access and refused it. The refusal is about you and this call, not about the server. Ask whoever manages access to this connection.',
    tone: 'warning',
    blocks: true,
  },
  'authorization-unknown': {
    label: 'Access not known',
    title: 'The host cannot say whether you may do this',
    body: 'This operation has no access check the host can run ahead of time. The call is neither promised nor refused until you send it, and a refusal then would be final for that call.',
    tone: 'neutral',
    blocks: false,
  },
  'invalid-input': {
    label: 'Cannot be checked',
    title: 'This page proposed a call the host cannot check',
    body: 'The input this action would send does not match the operation’s schema, so no access or capability check ran. That points to a defect in this page, not to anything about your access or the server.',
    tone: 'warning',
    blocks: true,
  },
  unknown: {
    label: 'No runtime evidence',
    title: 'The host has no evidence either way',
    body: 'The operation is installed and you are allowed to try it, but the host has no runtime evidence about whether the connected server supports it. It may work and it may be refused. This is not a refusal.',
    tone: 'neutral',
    blocks: false,
  },
  unsupported: {
    label: 'Unsupported',
    title: 'The runtime says this is not supported',
    body: 'The host’s runtime evidence says the connected server does not support this action. A call would be refused, so it is not offered.',
    tone: 'neutral',
    blocks: true,
  },
  disabled: {
    label: 'Disabled',
    title: 'The runtime says this is turned off',
    body: 'The host’s runtime evidence says this action is disabled for this connection. Whoever runs the host or the server decides whether it is enabled; this page cannot change it.',
    tone: 'neutral',
    blocks: true,
  },
  'runtime-forbidden': {
    label: 'Refused by the runtime',
    title: 'The runtime refuses this caller',
    body: 'The host allowed the call, but its runtime evidence says this caller is forbidden for the action. Ask whoever manages access to this connection which of the two rules is meant to apply.',
    tone: 'warning',
    blocks: true,
  },
};

/** What the person running the host does to enable an operation, where the toolkit says so. */
export function hostEnables(operation: string): string {
  if (operation.startsWith('view.'))
    return 'Start the CLI and the STDIO MCP server with --views-directory PATH.';
  if (
    operation.startsWith('receipt.') ||
    operation === 'workflow.update' ||
    operation.startsWith('batch.')
  ) {
    return 'Start the CLI and the STDIO MCP server with --receipt-directory PATH.';
  }
  return 'Whoever runs the host sets it in the host’s operator configuration.';
}

/** The families whose evidence includes what Temporal itself advertises. */
export const advertisedFamilies = [
  'schedule',
  'task-queue-versioning',
] as const;
