// Shared by the live setup, the live server, the teardown and the port check: where the live
// profile points, which ports the UI test servers use, and the small state file the setup leaves
// for specs and teardown.

import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';

export const root = join(import.meta.dirname, '..');
export const liveProfilePath = join(
  root,
  'tooling/temporal-ui-live-profile.json',
);
export const stubProfilePath = join(
  root,
  'tooling/temporal-ui-stub-profile.json',
);
export const stateDirectory = join(root, '.toolkit/temporal-ui');
export const statePath = join(stateDirectory, 'live-state.json');
/** Where the live application keeps receipts, saved views and artifacts (see the Playwright configuration). */
export const liveDataDirectory = join(stateDirectory, 'data-live');
export const scratchBundlePath = join(stateDirectory, 'scratch-workflows.json');
export const serverLogPath = join(stateDirectory, 'live-server.log');

/** The ports the UI Playwright configuration serves the built application on. */
export const stubApplicationPort = 4175;
export const liveApplicationPort = 4176;

export type LiveState = {
  /** The live Temporal server's process id, so teardown can stop it. */
  pid: number;
  address: string;
  /** The namespaces the seeded server serves, including the seeded fixture namespaces. */
  namespaces: string[];
  /** The seeded fixture's own namespace and task queue, taken from its manifest. */
  fixture: {
    namespace: string;
    handlerNamespace: string;
    taskQueue: string;
    prefix: string;
  };
  manifest: string;
};

/** The dedicated Temporal gRPC port, read from the live profile. */
export function liveTemporalPort(): number {
  const profile = JSON.parse(readFileSync(liveProfilePath, 'utf8')) as {
    profiles: Record<string, { address: string }>;
  };
  const address = Object.values(profile.profiles)[0]?.address ?? '';
  const port = Number(address.split(':').at(-1));
  if (!Number.isInteger(port) || port < 1)
    throw new Error(`The live profile has no usable address: ${address}`);
  return port;
}

export function readLiveState(): LiveState {
  return JSON.parse(readFileSync(statePath, 'utf8')) as LiveState;
}

/** True when something accepts a TCP connection on the loopback port. */
export function portAccepts(port: number, timeoutMs = 1_000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const finish = (result: boolean) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}
