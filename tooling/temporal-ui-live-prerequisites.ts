// The live project starts a real Temporal server, which needs a Go toolchain to build the embedded
// server and a free dedicated port. A missing prerequisite fails with a message that names it; the
// project is never silently skipped.

import { spawnSync } from 'node:child_process';
import { liveTemporalPort, portAccepts } from './temporal-ui-live-state.ts';

export async function assertLivePrerequisites(
  environment: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const go = spawnSync('go', ['version'], {
    env: environment,
    encoding: 'utf8',
  });
  if (go.error !== undefined || go.status !== 0) {
    throw new Error(
      'The live project needs the Go toolchain to build the embedded Temporal server, but `go` is not on PATH. ' +
        'Install Go (see tooling/toolchain.json) and put it on PATH, then run the live project again.',
    );
  }
  const port = liveTemporalPort();
  if (await portAccepts(port)) {
    throw new Error(
      `The live project needs port ${port} for its dedicated Temporal server (the address in tooling/temporal-ui-live-profile.json), but something is already listening on it. Stop that process and run again.`,
    );
  }
}

if (import.meta.main) {
  // `node tooling/temporal-ui-live-prerequisites.ts` checks prerequisites on their own, which is how
  // the negative control runs it with a scrubbed PATH.
  try {
    await assertLivePrerequisites();
    console.log('The live prerequisites are present.');
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
