import type { ReadResource } from 'temporal-svelte';
import { doctorOperation, namespaceOperations } from 'sempiternal-web';
import type { OperationTransport } from 'sempiternal-web';
import { createReadOperation } from '../../resources/read-operation.svelte.js';
import type { ConnectionProfile } from './types.js';

/**
 * The reads one server's row and doctor report need. The doctor runs first; the other four read
 * the server only after its connectivity check passed, so a server that is down costs one read and
 * not five.
 */
export function createProfileReads(options: {
  profile: () => ConnectionProfile;
  transport: () => OperationTransport;
}) {
  const scope = () => ({
    connectionId: options.profile().id,
    namespace: options.profile().namespace,
  });
  const shared = { transport: options.transport, scope };
  const usable = () => options.profile().error === undefined;
  const doctor = createReadOperation({
    ...shared,
    operation: doctorOperation,
    readInput: () => ({ namespace: options.profile().namespace }),
    enabled: usable,
  });
  const dependents = {
    health: createReadOperation({
      ...shared,
      operation: namespaceOperations.health,
      readInput: () => ({}),
      enabled: () => false,
    }),
    systemInformation: createReadOperation({
      ...shared,
      operation: namespaceOperations.systemInformation,
      readInput: () => ({}),
      enabled: () => false,
    }),
    clusterInformation: createReadOperation({
      ...shared,
      operation: namespaceOperations.clusterInformation,
      readInput: () => ({}),
      enabled: () => false,
    }),
    namespaces: createReadOperation({
      ...shared,
      operation: namespaceOperations.list,
      readInput: () => ({}),
      enabled: () => false,
    }),
  };
  const resources: ReadResource<unknown>[] = [
    doctor,
    ...Object.values(dependents),
  ];
  return {
    doctor,
    ...dependents,
    /** True once the doctor has shown that the address answers. */
    get reachable() {
      return doctor.result?.data.checks.connectivity.status === 'pass';
    },
    /** Starts every read; returns the function that stops them. */
    activate(): () => void {
      const releases = resources.map((resource) => resource.activate());
      return () => releases.forEach((release) => release());
    },
    /** Reads what depends on the server answering. Called when the doctor reports reachability. */
    readDependents() {
      for (const resource of Object.values(dependents))
        void resource.refresh().catch(() => undefined);
    },
  };
}

export type ProfileReads = ReturnType<typeof createProfileReads>;
