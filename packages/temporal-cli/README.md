# Temporal CLI

Install `temporal-cli` for the `temporal` command and its STDIO MCP server. The `temporal-operator` binary accepts the same commands. Both adapters use the operation and authorization contracts from `temporal-web`. The `temporal mcp` subcommand uses the same server available as the independently installable [`temporal-mcp`](../temporal-mcp/README.md) executable.

```sh
temporal --help
temporal workflow describe --help
temporal doctor --profile development
temporal mcp check --profile development
```

Run `temporal schema` to inspect the shared input and output schemas, or `temporal mcp tools` to list MCP names and contract identifiers. Use `temporal mcp configuration` to generate launch configuration and `temporal mcp` to start the STDIO server.

Use `temporal task-queue diagnose --task-queue orders` to read queue capacity findings and next checks. Add `--output json` to get the shared operation envelope. The `--include-queue-diagnosis` flag adds a snapshot to `temporal incident capture`.

Use `temporal connection status --watch` for bounded NDJSON samples. Use `temporal connection capabilities` to inspect the actions offered for exact proposed inputs. See the command guide for view bundles and durable write recovery.

`temporal server start` reads `temporal.config.yaml` from the working directory. Set `database` for a SQLite file, add an inline `persistence` block for external databases, or pass `--persistence-config PATH` to use standalone YAML. See the [server configuration guide](../../cli/README.md#use-an-external-persistence-store).

The two executables are this package’s public interface. Run `temporal help <command>` for examples and prerequisites, and `temporal schema get <operation-id>` for the complete request and result schemas. The [command guide](../../cli/README.md) documents setup, profiles, server lifetime, codecs, replay, and trusted modules. The [operator reference](../../documentation/operator-reference.md) lists the command paths, flags, and shared operations.
