import { createContext } from 'svelte';
import type { TemporalUiHost } from './types.js';

/**
 * The host is stored as a getter so scope changes stay reactive, mirroring `setTemporalTransport`
 * in temporal-svelte. A consumer sets two contexts: this one and the transport.
 */
export const [getTemporalUiHost, setTemporalUiHost] =
  createContext<() => TemporalUiHost>();
