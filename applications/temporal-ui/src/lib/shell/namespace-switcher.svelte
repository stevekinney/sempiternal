<script lang="ts">
  import { Select } from '@lostgradient/cinder';
  import { createNamespaceListResource } from './namespace-list.svelte.js';
  import { getTemporalTransport } from 'temporal-svelte';

  let {
    connectionId,
    namespace,
    onChoose,
  }: {
    connectionId: string | undefined;
    namespace: string | undefined;
    onChoose: (namespace: string) => void;
  } = $props();

  const transport = getTemporalTransport();
  const namespaces = createNamespaceListResource({
    transport,
    connectionId: () => connectionId ?? '',
  });

  $effect(() =>
    connectionId === undefined ? undefined : namespaces.activate(),
  );

  // Keep the current namespace selectable while the list loads or when the read fails.
  const names = $derived.by(() => {
    const listed = namespaces.result?.data.names ?? [];
    return namespace !== undefined && !listed.includes(namespace)
      ? [namespace, ...listed]
      : listed;
  });
  const status = $derived(
    connectionId === undefined
      ? 'Choose a connection first'
      : namespaces.initialError !== undefined
        ? 'Namespaces could not be listed'
        : namespaces.isInitialLoading
          ? 'Loading namespaces'
          : undefined,
  );
</script>

<Select
  id="namespace-switcher"
  label="Namespace"
  size="sm"
  placeholder={status ?? 'Choose a namespace'}
  disabled={connectionId === undefined}
  value={namespace ?? ''}
  options={[
    ...(namespace === undefined
      ? [
          {
            value: '',
            label: status ?? 'Choose a namespace',
            disabled: true,
          },
        ]
      : []),
    ...names.map((name) => ({ value: name, label: name })),
  ]}
  onValueChange={(next: string) =>
    next !== '' && next !== namespace && onChoose(next)}
/>
