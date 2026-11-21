import { createContext } from 'svelte';
import type { OperationTransport } from 'temporal-web';

/** Set a transport getter at the component-tree boundary. */
export const [getTemporalTransport, setTemporalTransport] =
  createContext<() => OperationTransport>();
