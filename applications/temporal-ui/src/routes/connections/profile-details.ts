// What the Connections page shows about each profile: addresses, names and the paths a profile
// points at, never the contents of a file behind one. The gateway cannot list profiles, so the
// server load reads them and hands the page this summary.

import { homedir } from 'node:os';
import { sep } from 'node:path';
import type { ConnectionProfile } from '@temporal-toolkit/components/pages/connections';
import type { OperatorConnectionConfiguration } from 'sempiternal-web/server';
import type { ConnectionProfile as ListedProfile } from '#lib/server/profiles.js';

export type ProfileDetailDependencies = {
  listProfiles(): Promise<ListedProfile[]>;
  resolveProfile(id: string): Promise<OperatorConnectionConfiguration>;
  /** The namespace last chosen on a connection, from the cookie. */
  rememberedNamespace(id: string): string | undefined;
};

export async function describeProfiles(
  dependencies: ProfileDetailDependencies,
): Promise<ConnectionProfile[]> {
  const listed = await dependencies.listProfiles();
  return Promise.all(
    listed.map(async (profile): Promise<ConnectionProfile> => {
      const remembered = dependencies.rememberedNamespace(profile.id);
      const rememberedNamespace =
        remembered === undefined ? {} : { rememberedNamespace: remembered };
      if (profile.error !== undefined) {
        return {
          id: profile.id,
          address: profile.address,
          namespace: profile.namespace,
          tls: profile.tls,
          error: profile.error,
          ...rememberedNamespace,
        };
      }
      const settings = await dependencies.resolveProfile(profile.id);
      const credential = settings.bearerTokenFile
        ? { kind: 'Bearer token file' as const, path: settings.bearerTokenFile }
        : settings.oidcSessionFile
          ? {
              kind: 'OIDC session file' as const,
              path: settings.oidcSessionFile,
            }
          : undefined;
      return {
        id: profile.id,
        address: settings.address,
        namespace: settings.namespace,
        tls: settings.tls,
        ...(settings.tlsCertPath && { tlsCertPath: settings.tlsCertPath }),
        ...(settings.tlsKeyPath && { tlsKeyPath: settings.tlsKeyPath }),
        ...(settings.tlsCaPath && { tlsCaPath: settings.tlsCaPath }),
        ...(settings.tlsServerName && {
          tlsServerName: settings.tlsServerName,
        }),
        ...(settings.codecEndpoint && {
          codecEndpoint: settings.codecEndpoint,
        }),
        ...(credential && { credential }),
        ...rememberedNamespace,
      };
    }),
  );
}

/** The path with the home directory written as `~`, so a long prefix does not fill the line. */
export function withTildeHome(path: string, home = homedir()): string {
  return path === home || path.startsWith(`${home}${sep}`)
    ? `~${path.slice(home.length)}`
    : path;
}
