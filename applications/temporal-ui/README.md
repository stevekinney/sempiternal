# Temporal UI application

The SvelteKit application that hosts the `temporal-ui` kit against the Temporal gateway.

## Running the dev server

```sh
pnpm --filter temporal-ui run dev
```

The application imports the kit from `packages/components/dist`, not from its source. The dev script (`tooling/dev-temporal-ui.ts`) therefore builds the kit once, then runs `svelte-package --watch` beside `vite dev`, so an edit to a kit page or component reaches the running server without a manual `pnpm --filter @temporal-toolkit/components build`. Stopping the script stops both processes. The kit's `package.json` exports and the generated registry are not watched: after changing either, restart the dev server.

## Running the built server

The production build uses `@sveltejs/adapter-node`. Commands and gateway reads are checked against the request's public origin, and adapter-node assumes `https://<host>` unless you tell it otherwise. Always set `ORIGIN` to the address the browser opens:

```sh
ORIGIN=http://127.0.0.1:3000 PORT=3000 HOST=127.0.0.1 node build/index.js
```

Without `ORIGIN`, every gateway call answers `FORBIDDEN` with "Cross-origin operation denied." The server prints a warning at startup when `ORIGIN` (or both `PROTOCOL_HEADER` and `HOST_HEADER`) is missing. The Playwright helpers and the future launcher set it for you.

## Cinder generated files

While Cinder is linked from local source, its generated files must exist. Package scripts only check them and never write into the Cinder checkout. Run `pnpm run cinder:prepare` once from the repository root to generate or refresh them.
