# Temporal Playground

Run a bundled Workflow using real Temporal Server and a Go SDK Worker in a browser tab. **Run Example** starts a timer and an Activity, then shows the result and Run ID. **Inspect History** reads the events for that run. Expand an event to see its protobuf JSON. **Reset** terminates the Web Worker and discards its in-memory SQLite database.

## Build and preview

Use the repository's pinned Node, pnpm, and Go versions and the system `patch` utility on macOS or Linux.

```sh
pnpm --filter @temporal-toolkit/playground build:playground
pnpm --filter @temporal-toolkit/playground exec vite preview
```

Serve `applications/playground/dist` from a static HTTPS host. Localhost works for preview. The first run loads the engine on demand. The Worker prefers Brotli and uses gzip when it cannot read the Brotli stream. It handles hosts that provide the matching `Content-Encoding` and hosts that serve the compressed files unchanged. Visitors only need their browser.

Use `pnpm --filter @temporal-toolkit/playground dev` to rebuild the engine and start the local development server. The playground owns its Temporal server and Worker inside the tab. To connect to an existing Temporal frontend, use the [standalone UI](../../cli/README.md#run-the-web-ui-separately).

The browser engine uses the version of Temporal Server pinned by the CLI. The build copies that module into a temporary directory, applies the browser SQLite driver patch there, then builds and compresses the WASM. The generated `dist/engine/build.json` records the exact uncompressed, Brotli, and gzip sizes. The app runs the bundled Go example and keeps state for the lifetime of the tab.

## Verify

```sh
pnpm --filter @temporal-toolkit/playground typecheck
pnpm --filter @temporal-toolkit/playground test:browser
```

Build the production assets before running the browser tests. The tests exercise real Workflow execution and History, verify Worker termination on reset, and check that the application works with local static assets.
