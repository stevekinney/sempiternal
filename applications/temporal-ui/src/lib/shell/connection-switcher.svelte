<script lang="ts">
  import { Select } from '@lostgradient/cinder';
  import type { ConnectionProfile } from '#lib/server/profiles.js';

  let {
    profiles,
    connectionId,
    onChoose,
  }: {
    profiles: ConnectionProfile[];
    connectionId: string | undefined;
    onChoose: (connectionId: string) => void;
  } = $props();

  const options = $derived(
    profiles.map((profile) => ({
      value: profile.id,
      label: profile.id,
      ...(profile.error === undefined
        ? { suffix: profile.address }
        : { suffix: 'Unavailable', disabled: true }),
    })),
  );
</script>

<Select
  id="connection-switcher"
  label="Connection"
  size="sm"
  placeholder="Choose a connection"
  value={connectionId ?? ''}
  {options}
  onValueChange={(next: string) =>
    next !== '' && next !== connectionId && onChoose(next)}
/>
