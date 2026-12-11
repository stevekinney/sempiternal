# Temporal Toolset

Use `temporal-toolset` when your agent runs in the same Node process as your Temporal operator. It builds [Armorer](https://www.npmjs.com/package/armorer) tools from the same installed operations that power the CLI and [MCP server](../sempiternal-mcp/README.md). Tool names, descriptions, and input schemas match MCP discovery. Host-enabled operations and trusted extensions appear when the operator installs them.

Run `pnpm pack:local` from the workspace and install the archives with the published Armorer package.

```sh
npm install armorer@2.5.0 ./artifacts/sempiternal-web-0.1.0.tgz ./artifacts/temporal-toolset-0.1.0.tgz
```

## Use an agent SDK

Use the same [connection profile](../../cli/README.md#connection-profiles-and-doctor) you pass to `sempiternal`. The configured session owns the connection and closes it when the callback finishes. Create and invoke your tools within that callback.

This example exposes Workflow Describe and History Page to the [OpenAI Agents SDK](https://openai.github.io/openai-agents-js/). Install `@openai/agents@0.15.0` for this integration.

```ts
import { Agent, run } from '@openai/agents';
import { createToolbox } from 'armorer';
import { createTemporalTools } from 'temporal-toolset';
import { toTemporalOpenAIAgentTools } from 'temporal-toolset/open-ai/agents';
import {
  resolveOperatorConnection,
  withConfiguredTemporalOperator,
} from 'sempiternal-web/server';

const settings = await resolveOperatorConnection({ profile: 'development' });

const result = await withConfiguredTemporalOperator(
  settings,
  {},
  async (operator) => {
    const toolbox = createToolbox(
      createTemporalTools(operator, ['workflow.describe', 'history.page']),
    );
    const tools = await toTemporalOpenAIAgentTools(toolbox);
    const agent = new Agent({
      name: 'Workflow inspector',
      instructions:
        'Use Temporal tools to answer questions about workflow runs.',
      tools,
    });
    return run(
      agent,
      `Describe workflow order-123 in namespace ${operator.namespace} on connection ${operator.scope.connectionId}.`,
    );
  },
);

console.log(result.finalOutput);
```

Pass exact operation IDs to expose a smaller catalog. Omit the list to expose every installed operation, including commands. Armorer marks commands as mutating and marks reads and observations as read-only. Your Temporal operator enforces authorization, runtime capabilities, and plan requirements at dispatch.

## Host authorization and results

For a hosted application, pass the `operations` from `createTemporalOperator` and an `execute` callback that calls `operator.executor.execute(id, input, request.scope, request, { signal })` with the authenticated `RequestContext`. Bind the callback to the caller or resolve the caller's context for each invocation. The model supplies operation input. The host supplies credentials, authorization, and connection scope.

Armorer validates tool arguments before dispatch. An operation that reaches the executor returns the Temporal envelope as tool content. Check `ok` and use `error.outcome` and `error.retry` to distinguish a rejected call from a write that needs reconciliation. A configured session also preserves Workflow Start receipts. See the [operator reference](../../documentation/operator-reference.md) for operation inputs and prerequisites.

## `temporal-toolset`

| Export | Behavior |
| --- | --- |
| `createTemporalTools` | Convert the installed operations into Armorer tools. Select exact operation IDs, or omit the list to expose the full catalog. Unknown IDs and colliding tool names fail during setup. |
| `TemporalToolsetOperator` | The operation catalog and trusted dispatch function required to build tools. A configured operator session already supplies both. |

## `temporal-toolset/open-ai/agents`

Use this adapter to preserve Temporal's optional arguments and payload maps. It uses [non-strict JSON Schema tools](https://openai.github.io/openai-agents-js/guides/tools/#non-strict-json-schema-tools) for model input and executes via the Armorer toolbox, which still validates arguments before dispatch. For SDKs that connect over MCP, use the [standalone server or HTTP gateway](../sempiternal-mcp/README.md).

| Export | Behavior |
| --- | --- |
| `toTemporalOpenAIAgentTools` | Convert the available tools in an Armorer toolbox to OpenAI Agents SDK function tools. Pass the returned array to an agent's `tools` option. |
