import { closeConnectionRegistry } from '#lib/server/registry.js';
import { registerShutdown } from '#lib/server/shutdown.js';

registerShutdown(process, closeConnectionRegistry);
