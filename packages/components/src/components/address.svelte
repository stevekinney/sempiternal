<script lang="ts">
  // An identifier or address: monospace, one click selects all of it, and a copy control. Long
  // values break only after a dot, colon, slash or hyphen, never mid-word or inside a scheme's //.
  import { CopyButton } from '@lostgradient/cinder';

  let { value, label = 'Copy' }: { value: string; label?: string } = $props();
  // Split after each break point; <wbr> adds no text, so selecting and copying give the exact value.
  const parts = $derived(value.split(/(?<=[.\-@]|:(?!\/)|\/(?!\/))/));
</script>

<span class="address">
  <code class="value">
    {#each parts.slice(0, -1) as part, index (index)}{part}<wbr />{/each}<span
      class="tail"
    >
      {parts.at(-1)}<CopyButton
        {value}
        label={`${label} ${value}`}
        copiedLabel={`${value} copied`}
      />
    </span>
  </code>
</span>

<style>
  .address {
    display: inline;
  }
  /* The value's last part and the icon never split across lines. */
  .tail {
    white-space: nowrap;
  }
  .value {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    user-select: all;
    min-inline-size: 0;
  }
</style>
