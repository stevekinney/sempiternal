// Connection profiles for the UI server. Reading them makes no gRPC call: connections are opened
// lazily by the registry (connections.ts), so listing profiles stays cheap and works when a
// server is down.

import { join, resolve } from 'node:path';
import {
  defaultOperatorDirectory,
  readLocalFile,
  resolveOperatorConnection,
  type OperatorConnectionConfiguration,
} from 'sempiternal-web/server';

/** The connection id used when no profiles file exists: one connection to a local server. */
export const defaultConnectionId = 'local';

export type ConnectionProfile = {
  /** The profile name, which is also the `connectionId` in every URL and gateway scope. */
  id: string;
  address: string;
  namespace: string;
  tls: boolean;
  cluster: boolean;
  /** Why the profile cannot be used, when resolving it failed. */
  error?: string;
};

export function profilesFilePath(
  environment: NodeJS.ProcessEnv = process.env,
): string {
  return resolve(
    environment.TEMPORAL_UI_PROFILES_FILE ??
      environment.TEMPORAL_PROFILES_FILE ??
      join(defaultOperatorDirectory(), 'profiles.json'),
  );
}

async function profileNames(path: string): Promise<string[] | undefined> {
  let text: string;
  try {
    text = await readLocalFile(path, 1024 * 1024);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error('Could not read the connection profiles file.');
  }
  const parsed: unknown = JSON.parse(text);
  const profiles =
    typeof parsed === 'object' && parsed !== null && 'profiles' in parsed
      ? (parsed as { profiles: unknown }).profiles
      : undefined;
  if (typeof profiles !== 'object' || profiles === null) {
    throw new Error('The connection profiles file has no "profiles" object.');
  }
  return Object.keys(profiles);
}

/** Resolves one profile into the settings a connection is built from. */
export async function resolveProfile(
  id: string,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<OperatorConnectionConfiguration> {
  const path = profilesFilePath(environment);
  const names = await profileNames(path);
  if (names === undefined) {
    if (id !== defaultConnectionId)
      throw new Error(`Unknown connection "${id}".`);
    return resolveOperatorConnection({ context: defaultConnectionId });
  }
  if (!names.includes(id)) throw new Error(`Unknown connection "${id}".`);
  return resolveOperatorConnection({ profile: id, profilesFile: path });
}

/** Lists every profile, or the single `local` connection when there is no profiles file. */
export async function listProfiles(
  environment: NodeJS.ProcessEnv = process.env,
): Promise<ConnectionProfile[]> {
  const names = (await profileNames(profilesFilePath(environment))) ?? [
    defaultConnectionId,
  ];
  return Promise.all(
    names.map(async (id): Promise<ConnectionProfile> => {
      try {
        const settings = await resolveProfile(id, environment);
        return {
          id,
          address: settings.address,
          namespace: settings.namespace,
          tls: settings.tls,
          cluster: settings.cluster,
        };
      } catch (error) {
        return {
          id,
          address: '',
          namespace: 'default',
          tls: false,
          cluster: false,
          error: (error as Error).message,
        };
      }
    }),
  );
}
