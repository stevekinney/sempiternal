import {
  extensionListOperation,
  trustedExtensionManifestSchema,
} from '../trusted-extension-manifest.js';
import type { TrustedExtensionManifest } from '../trusted-extension-manifest.js';
import { installOperation } from './execute.js';
import type { InstalledOperation } from './execute.js';
import type { RequestContext } from './authorization.js';

/** Install explicit host-owned handlers whose manifest binds their namespace and operation IDs. */
export type TrustedOperatorExtension = {
  manifest: TrustedExtensionManifest;
  operations: readonly InstalledOperation[];
};

export function installTrustedExtensions(
  extensions: readonly TrustedOperatorExtension[] = [],
) {
  const manifests: TrustedExtensionManifest[] = [];
  const identifiers = new Set<string>();
  const operations = extensions.flatMap((extension) => {
    const manifest = trustedExtensionManifestSchema.parse(extension.manifest);
    if (identifiers.has(manifest.id))
      throw new Error(`Duplicate extension ${manifest.id}`);
    identifiers.add(manifest.id);
    const names = new Set(
      extension.operations.map(({ descriptor }) => descriptor.id),
    );
    if (
      names.size !== manifest.operationIds.length ||
      manifest.operationIds.some(
        (id) => !id.startsWith(`${manifest.id}.`) || !names.has(id),
      )
    )
      throw new Error(
        `Installed operations do not match the manifest for extension ${manifest.id}`,
      );
    manifests.push(manifest);
    const scopedRequest = (request: RequestContext): RequestContext => ({
      ...request,
      authorize: (check) =>
        'namespace' in check.resource &&
        check.resource.namespace === manifest.namespace &&
        check.resource.connectionId === request.scope.connectionId
          ? request.authorize(check)
          : 'forbidden',
    });
    return extension.operations.map((operation): InstalledOperation => ({
      ...operation,
      inspect: operation.inspect
        ? (input, namespace, request, signal) =>
            operation.inspect!(input, namespace, scopedRequest(request), signal)
        : undefined,
      invoke(input, request, call, hooks) {
        return operation.invoke(input, scopedRequest(request), call, hooks);
      },
    }));
  });
  return [
    ...operations,
    installOperation(extensionListOperation, async ({ namespace }) => ({
      extensions: manifests.filter(
        (manifest) => manifest.namespace === namespace,
      ),
    })),
  ];
}
