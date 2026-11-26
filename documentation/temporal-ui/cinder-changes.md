# Cinder changes

Cinder is linked from local source (`/Users/stevekinney/Developer/corvidae/components/cinder`) and is changed only when a milestone cannot proceed without it. Every change is recorded here with its path, reason and milestone.

## Changes

None. M0 made no change to Cinder.

## Gaps found

- The workspace pins Svelte 5.58.0 while Cinder's own `node_modules` holds Svelte 5.57.1 (and `@lucide/svelte` links to 5.57.0 and 5.57.1). Through a `link:`, Vite follows the symlink to Cinder's real path, where a second runtime is possible. M0 does not change Cinder for this. It resolves every `svelte` import to the application's copy (`tooling/single-svelte-runtime.ts`) and proves one runtime with `tooling/check-single-svelte.ts`, including a negative control that guarantees a second runtime and must fail.
- `PayloadInspector` cuts its one-line summary (a few short pairs, shown when every value is 36 characters or fewer) at an ellipsis when the card is narrower than the line, so the standalone activity Result card read "URL s3://media-uploads/resized/42.webp, Width…" on desktop and phone with the value cut off. Cinder has no prop to switch the summary off or to wrap it. M2-D adds one rule to the application's override stylesheet that lets the summary wrap (override budget raised from 3 to 4), and the underlying behaviour is for Cinder to change.
