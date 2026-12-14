# Temporal CLI

This package provides the `sempiternal` command and its STDIO MCP server. The last release under the previous package name remains available as `sempiternal-cli@0.2.2`. Use it alongside the official Temporal CLI, which owns the `temporal` command. Both adapters use the operation and authorization contracts from `sempiternal-web`. The `sempiternal mcp` subcommand uses the same server available as the independently installable [`sempiternal-mcp`](../mcp/README.md) executable.

Update scripts to invoke `sempiternal` and regenerate saved MCP launch configurations with `sempiternal mcp configuration`.

```sh
sempiternal --help
sempiternal workflow describe --help
sempiternal doctor --profile development
sempiternal mcp check --profile development
```

Run `sempiternal schema` to inspect the shared input and output schemas, or `sempiternal mcp tools` to list MCP names and contract identifiers. Use `sempiternal mcp configuration` to generate launch configuration and `sempiternal mcp` to start the STDIO server.

Use `sempiternal task-queue diagnose --task-queue orders` to read queue capacity findings and next checks. Add `--output json` to get the shared operation envelope. The `--include-queue-diagnosis` flag adds a snapshot to `sempiternal incident capture`.

Use `sempiternal connection status --watch` for bounded NDJSON samples. Use `sempiternal connection capabilities` to inspect the actions offered for exact proposed inputs. See the command guide for view bundles and durable write recovery.

`sempiternal server start` reads `temporal.config.yaml` from the working directory. Set `database` for a SQLite file, add an inline `persistence` block for external databases, or pass `--persistence-config PATH` to use standalone YAML. See the [server configuration guide](../../cli/README.md#use-an-external-persistence-store).

The executable is this package’s main public interface. Run `sempiternal help <command>` for examples and prerequisites, and `sempiternal schema get <operation-id>` for the complete request and result schemas. The [command guide](../../cli/README.md) documents setup, profiles, server lifetime, codecs, replay, and trusted modules. The [operator reference](../../documentation/operator-reference.md) lists the command paths, flags, and shared operations.

## `sempiternal/approval`

Import `openApproval` from `sempiternal/approval` in Workflow code to open a durable approval request without adding `sempiternal-web` to the Workflow's own imports. The entry point re-exports `sempiternal-web/approval/workflow`: `openApproval`, `ApprovalController`, `ApprovalSettlement`, and the shared protocol `approvalProtocolVersion`, `approvalMessageNames`, `approvalMessages`, `approvalFailureTypes`, `ApprovalFailureType`, `approvalUpdateId`, `approvalCommandId`, `canonicalJson`, `approvalDigestSchema`, `approvalOutcomeSchema`, `approvalActionSchema`, `ApprovalAction`, `approvalActionBindingSchema`, `ApprovalActionBinding`, `approvalRequestSchema`, `ApprovalRequest`, `approvalDecisionSchema`, `ApprovalDecision`, `approvalReceiptSchema`, `ApprovalReceipt`, `approvalStatusSchema`, `ApprovalStatus`, `approvalStateSchema`, `ApprovalState`. Install `@temporalio/workflow` alongside it. Decide and inspect requests with `sempiternal approval decide` and `sempiternal approval inspect`. The [native approval contract](../../documentation/native-approval-contract.md#approval-protocol) describes the protocol.
