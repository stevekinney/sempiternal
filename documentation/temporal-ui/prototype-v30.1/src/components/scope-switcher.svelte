<script lang="ts">
  import { Dropdown, Text } from '@lostgradient/cinder';

  // The scope every page reads: one connection, one namespace. Sample choices; the prototype keeps
  // the selection in memory only.
  type Props = { connection: string; namespace: string };
  let { connection = $bindable(), namespace = $bindable() }: Props = $props();

  const connections = ['local', 'staging'];
  const namespaces = ['default', 'orders', 'billing'];
</script>

<nav class="scope" aria-label="Scope">
  <Dropdown id="scope-connection">
    <Dropdown.Trigger variant="ghost" size="sm" aria-label={`Connection: ${connection}`}><span class="identifier">{connection}</span></Dropdown.Trigger>
    <Dropdown.Menu>
      <Dropdown.Label id="scope-connection-label">Connection</Dropdown.Label>
      {#each connections as name (name)}
        <Dropdown.Item itemRole="menuitemradio" checked={name === connection} onclick={() => (connection = name)}>{name}</Dropdown.Item>
      {/each}
    </Dropdown.Menu>
  </Dropdown>
  <Text variant="body" as="span" class="separator" aria-hidden="true">/</Text>
  <Dropdown id="scope-namespace">
    <Dropdown.Trigger variant="ghost" size="sm" aria-label={`Namespace: ${namespace}`}><span class="identifier">{namespace}</span></Dropdown.Trigger>
    <Dropdown.Menu>
      <Dropdown.Label id="scope-namespace-label">Namespace</Dropdown.Label>
      {#each namespaces as name (name)}
        <Dropdown.Item itemRole="menuitemradio" checked={name === namespace} onclick={() => (namespace = name)}>{name}</Dropdown.Item>
      {/each}
    </Dropdown.Menu>
  </Dropdown>
</nav>

<style>
  .scope {
    display: flex;
    align-items: center;
    gap: 0;
    min-inline-size: 0;
  }
  .identifier { font-family: var(--cinder-font-mono); font-size: 0.95em; }
  .scope :global(.separator) {
    color: var(--cinder-text-muted);
    /* The slash sits flush between the two trigger faces, so each word is one trigger padding away
       from it on either side. Pulling it in further would make the two triggers overlap. */
    user-select: none;
    /* The separator has its own room: a trigger's hover fill and focus ring stay a full step clear
       of the slash on both sides, so neither touches it. */
    margin-inline: var(--cinder-space-3);
  }
</style>
