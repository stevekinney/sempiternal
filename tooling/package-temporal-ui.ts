// Copies the built Temporal UI (`applications/temporal-ui/build`) into `packages/sempiternal-cli/ui`,
// where the CLI's launcher finds it in an installed package. Runs as the CLI's `prepack`, so a
// tarball can never ship without the UI or with a stale copy. With `--remove` (the `postpack`), it
// deletes the copy again, so a packed copy never shadows a newer monorepo build for the launcher.

import { cpSync, existsSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const build = fileURLToPath(new URL('applications/temporal-ui/build/', root));
const target = fileURLToPath(new URL('packages/sempiternal-cli/ui/', root));

if (process.argv.includes('--remove')) {
  rmSync(target, { recursive: true, force: true });
  process.exit(0);
}
if (!existsSync(`${build}index.js`))
  throw new Error(
    `The Temporal UI is not built: ${build}index.js is missing. Run \`pnpm --filter temporal-ui run build\` before packing sempiternal-cli.`,
  );
rmSync(target, { recursive: true, force: true });
cpSync(build, target, { recursive: true });
console.log(`Copied the Temporal UI into ${target}`);
