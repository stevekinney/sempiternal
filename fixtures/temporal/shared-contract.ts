import { format, resolveConfig } from 'prettier';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { workflowOperations } from 'temporal-gateway';
import { z } from 'zod';

const { describe, start } = workflowOperations;
const operations = [
  {
    operation: describe,
    output: describe.output.omit({ observation: true }),
    path: ['workflow', 'describe'],
    tool: 'temporal_workflow_describe',
    description:
      'Inspect a Workflow execution or resolve the current Run of its chain.',
  },
  {
    operation: start,
    output: start.output.omit({ observation: true }),
    path: ['workflow', 'start'],
    tool: 'temporal_workflow_start',
    description:
      'Submit a Workflow start with a caller-supplied Temporal request ID.',
  },
];

export const workflowContract = {
  version: 'temporal.workflow/v1',
  operations: operations.map(
    ({ operation, path, tool, description, output }) => ({
      id: operation.descriptor.id,
      schemaVersion: operation.descriptor.schemaVersion,
      authorizationAction: operation.descriptor.authorizationAction,
      capability: operation.descriptor.capability,
      behavior: operation.descriptor.behavior,
      idempotency: operation.descriptor.idempotency,
      path,
      tool,
      description,
      input: z.toJSONSchema(operation.input, { io: 'input' }),
      output: z.toJSONSchema(output),
    }),
  ),
};

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = new URL('../../cli/contracts/workflow-v1.json', import.meta.url);
  const filename = fileURLToPath(file);
  const expected = await format(JSON.stringify(workflowContract), {
    ...(await resolveConfig(filename)),
    parser: 'json',
  });
  if (process.argv.includes('--write')) await writeFile(file, expected);
  else if ((await readFile(file, 'utf8')) !== expected)
    throw new Error(
      'Shared Workflow contract drift. Regenerate and review the schema and semantic fixtures.',
    );
}
