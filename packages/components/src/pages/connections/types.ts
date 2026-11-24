/** A path the profile names, shown as written. The file behind it is never read by this page. */
export type ConnectionCredential = {
  kind: 'Bearer token file' | 'OIDC session file';
  path: string;
};

/**
 * One named profile as the host knows it. The gateway answers questions about a server but cannot
 * list the profiles themselves, so the host passes them in. Everything here is a name, an address
 * or a path: no credential value ever reaches the page.
 */
export type ConnectionProfile = {
  /** The profile name, which is also the connection id in every URL and gateway scope. */
  id: string;
  address: string;
  namespace: string;
  tls: boolean;
  tlsCertPath?: string;
  tlsKeyPath?: string;
  tlsCaPath?: string;
  tlsServerName?: string;
  codecEndpoint?: string;
  credential?: ConnectionCredential;
  /** The namespace last chosen on this connection, remembered by the host. */
  rememberedNamespace?: string;
  /** Why the profile cannot be used, when resolving it failed. */
  error?: string;
};
