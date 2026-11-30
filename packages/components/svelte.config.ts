// svelte-package keeps its scratch files in `<outDir>/__package__` and clears that folder as it
// works. The dev server's kit watcher (`tooling/dev-temporal-ui.ts`) packages continuously into the
// default `.svelte-kit`, so a `pnpm run build` in the same worktree that shared it raced the watcher
// and killed it with ENOTEMPTY. A build runs under `tooling/build-in-place.ts`, which hands it a
// working folder of its own; anything else (the watcher, svelte-check, Vitest) keeps the default.
const work = process.env.BUILD_IN_PLACE_WORK;

export default work === undefined ? {} : { outDir: work };
