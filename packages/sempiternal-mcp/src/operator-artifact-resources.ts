import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  ErrorCode,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { artifactDescriptorSchema, artifactOperations } from 'sempiternal-web';
import type { ArtifactDescriptor } from 'sempiternal-web';
import type { OperationEnvelope } from 'sempiternal-web';

type Execute = (
  operation: string,
  input: unknown,
  signal: AbortSignal,
) => Promise<OperationEnvelope<unknown>>;

export function artifactResource(artifact: ArtifactDescriptor) {
  return {
    uri: artifact.resourceUri,
    name: artifact.artifactId,
    description: `First byte range of the ${artifact.kind} artifact. Use artifact.read for the descriptor and next offset.`,
    mimeType: 'application/octet-stream',
  };
}

export function artifactResourceLink(value: unknown) {
  const result = artifactDescriptorSchema.safeParse(value);
  return result.success
    ? { type: 'resource_link' as const, ...artifactResource(result.data) }
    : undefined;
}

function readInput(uri: string) {
  const match =
    /^temporal-artifact:\/([^/]+)\/([0-9a-f-]+)\/(0|[1-9][0-9]*)$/.exec(uri);
  if (match) {
    try {
      return artifactOperations.read.input.parse({
        namespace: decodeURIComponent(match[1]!),
        artifactId: match[2],
        offset: Number(match[3]),
      });
    } catch {
      // Report every invalid URI through the MCP parameter error.
    }
  }
  throw new McpError(
    ErrorCode.InvalidParams,
    'Expected a valid artifact range URI.',
  );
}

/** Expose the same bounded and authorized reads through MCP resources. */
export function installArtifactResources(
  server: Server,
  execute: Execute,
  namespace: string,
) {
  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
    resourceTemplates: [
      {
        uriTemplate: 'temporal-artifact:/{namespace}/{artifactId}/{offset}',
        name: 'Finalized Temporal artifact byte range',
        description:
          'Read up to 64 KiB at a byte offset. Use artifact.read to retrieve the descriptor and next offset.',
        mimeType: 'application/octet-stream',
      },
    ],
  }));
  server.setRequestHandler(
    ListResourcesRequestSchema,
    async (_, { signal }) => {
      const result = await execute(
        artifactOperations.list.descriptor.id,
        { namespace },
        signal,
      );
      if (!result.ok)
        throw new McpError(ErrorCode.InvalidRequest, result.error.message);
      return {
        resources: artifactOperations.list.output
          .parse(result.data)
          .artifacts.map(artifactResource),
      };
    },
  );
  server.setRequestHandler(
    ReadResourceRequestSchema,
    async ({ params }, { signal }) => {
      const result = await execute(
        artifactOperations.read.descriptor.id,
        readInput(params.uri),
        signal,
      );
      if (!result.ok)
        throw new McpError(ErrorCode.InvalidRequest, result.error.message);
      const { data } = artifactOperations.read.output.parse(result.data);
      return {
        contents: [
          { uri: params.uri, mimeType: 'application/octet-stream', blob: data },
        ],
      };
    },
  );
}
