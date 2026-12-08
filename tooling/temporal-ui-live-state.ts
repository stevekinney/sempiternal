// Shared by the live setup, the live server, the teardown and the port check: where the live
// profile points, which ports the UI test servers use, and the small state file the setup leaves
// for specs and teardown.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { basename, join } from 'node:path';
import { browserTestPort } from './browser-test-ports.ts';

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
export const stubApplicationPort = browserTestPort(4175);
export const liveApplicationPort = browserTestPort(4176);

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

type TestProfiles = {
  profiles: Record<string, { address: string; namespace: string }>;
};

function readProfiles(path: string): TestProfiles {
  return JSON.parse(readFileSync(path, 'utf8')) as TestProfiles;
}

function testAddress(address: string): string {
  const match = /^127[.]0[.]0[.]1:([0-9]+)$/.exec(address);
  if (!match)
    throw new Error(`The test profile has no usable address: ${address}`);
  return `127.0.0.1:${browserTestPort(Number(match[1]))}`;
}

/** Materialize the test-only connection configuration for this run's ports. */
export function writeBrowserTestProfile(path: string): string {
  const profile = readProfiles(path);
  for (const entry of Object.values(profile.profiles)) {
    entry.address = testAddress(entry.address);
  }
  mkdirSync(stateDirectory, { recursive: true });
  const output = join(stateDirectory, basename(path));
  writeFileSync(output, JSON.stringify(profile));
  return output;
}

export function liveTemporalAddress(): string {
  const live = readProfiles(liveProfilePath).profiles.live;
  if (!live) throw new Error('The test profile file has no live profile.');
  return testAddress(live.address);
}

export function liveTemporalPort(): number {
  return Number(liveTemporalAddress().split(':')[1]);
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
