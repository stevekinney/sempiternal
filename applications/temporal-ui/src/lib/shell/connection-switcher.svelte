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

  // A native select ignores `placeholder`, so with no connection in scope (the chooser) the empty
  // value gets an option of its own, and the control says what to do instead of reading as blank.
  const options = $derived([
    ...(connectionId === undefined
      ? [{ value: '', label: 'Choose a connection', disabled: true }]
      : []),
    ...profiles.map((profile) => ({
      value: profile.id,
      label: profile.id,
      ...(profile.error === undefined
        ? { suffix: profile.address }
        : { suffix: 'Unavailable', disabled: true }),
    })),
  ]);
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
