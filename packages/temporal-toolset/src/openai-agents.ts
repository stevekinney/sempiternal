import { tool } from '@openai/agents';
import type { Toolbox } from 'armorer';
import { operationJsonSchema } from 'sempiternal-web';

type OpenAIAgentParameters = Extract<
  Parameters<typeof tool>[0],
  { strict: false }
>['parameters'];

/** Expose Temporal tools to the OpenAI Agents SDK with their original input schemas. */
export async function toTemporalOpenAIAgentTools(
  toolbox: Toolbox,
): Promise<ReturnType<typeof tool>[]> {
  return (await toolbox.getAvailable()).map((entry) =>
    tool({
      name: entry.name,
      description: entry.description,
      // Temporal operations can accept omitted fields and open-ended payload maps.
      strict: false,
      // The SDK's non-strict type requires additionalProperties: true. Its raw
      // schema path also accepts closed objects, which Temporal uses for validation.
      parameters: {
        ...operationJsonSchema(entry.input, 'input'),
        type: 'object',
      } as OpenAIAgentParameters,
      async execute(input, _context, details) {
        const result = await toolbox.execute(
          { name: entry.id, arguments: input },
          { signal: details?.signal },
        );
        if (result.outcome !== 'success')
          throw new Error(
            result.error?.message ?? `Tool call ${result.outcome}.`,
          );
        return result.result;
      },
    }),
  );
}
