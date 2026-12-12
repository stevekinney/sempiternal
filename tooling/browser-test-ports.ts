import { join } from 'node:path';
import { checkoutPortOffset } from './worktree/ports.ts';

// 0 in the main checkout and in CI; a linked worktree derives its own (tooling/worktree/ports.ts).
const offset = checkoutPortOffset(join(import.meta.dirname, '..'));

export function browserTestPort(defaultPort: number): number {
  return defaultPort + offset;
}

export const plainSveltePreviewPort = browserTestPort(4173);
export const kitPreviewPort = browserTestPort(4174);
export const plainSveltePreviewUrl = `http://127.0.0.1:${plainSveltePreviewPort}`;
export const kitPreviewUrl = `http://127.0.0.1:${kitPreviewPort}`;
