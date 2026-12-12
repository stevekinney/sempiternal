import { createTool, type Tool } from 'armorer';
import { operationJsonSchema, wireRecordSchema } from 'sempiternal-web';
import {
  operatorToolDescription,
  operatorToolName,
  type ConfiguredTemporalOperator,
  type OperatorEnvelope,
} from 'sempiternal-web/server';

/** The installed contracts and trusted dispatch function for an operator session. */
export type TemporalToolsetOperator = Pick<
  ConfiguredTemporalOperator,
  'operations' | 'execute'
>;

/** Create one Armorer tool per installed operation, or select exact operation IDs. */
export function createTemporalTools(
  operator: TemporalToolsetOperator,
  operationIds?: readonly string[],
): Tool[] {
  const selected = operationIds && new Set(operationIds);
  const names = new Set<string>();
  const tools = operator.operations.flatMap(({ descriptor, input }) => {
    if (selected && !selected.delete(descriptor.id)) return [];
    const name = operatorToolName(descriptor.id);
    if (names.has(name))
      throw new Error(`Duplicate Temporal tool name: ${name}`);
    names.add(name);
    const mutates = descriptor.behavior === 'command';
    return [
      createTool({
        name,
        description: operatorToolDescription(descriptor),
        input,
        inputSchema: wireRecordSchema.parse({
          ...operationJsonSchema(input, 'input'),
          type: 'object',
        }),
        metadata: { readOnly: !mutates, mutates, dangerous: mutates },
        async execute(arguments_, { signal }): Promise<OperatorEnvelope> {
          return operator.execute(descriptor.id, arguments_, signal);
        },
      }),
    ];
  });
  if (selected?.size)
    throw new Error(
      `Unknown Temporal operation IDs: ${[...selected].join(', ')}`,
    );
  return tools;
}
