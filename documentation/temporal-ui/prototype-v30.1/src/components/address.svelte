<script lang="ts">
  // An identifier or address: monospace, one click selects all of it, and a copy control. Long
  // values break only after a dot, colon, slash, or hyphen, never mid-word or inside a scheme's //. Cinder's CopyableValue
  // cannot take line-break hints and does not select as a unit yet, so the prototype composes its
  // own from Cinder's CopyButton.
  import { CopyButton } from '@lostgradient/cinder';
  let { value, label = 'Copy', nowrap = false, slashOnly = false }: { value: string; label?: string; /** Breaks only after a slash, so a host is never split. */ slashOnly?: boolean; /** Keeps the whole value on one line, for a cell that must stay one line tall. */ nowrap?: boolean } = $props();
  // Split after each break point; <wbr> adds no text, so selecting and copying give the exact value.
  const parts = $derived(value.split(slashOnly ? /(?<=[^/]\/(?!\/))/ : /(?<=[.\-@]|:(?!\/)|\/(?!\/))/));
</script>

<span class="address" class:nowrap>
  <code class="value">{#each parts.slice(0, -1) as part, index (index)}{part}<wbr />{/each}<span class="tail">{parts.at(-1)}<CopyButton {value} label={`${label} ${value}`} copiedLabel={`${value} copied`} /></span></code>
</span>

<style>
  /* The copy control's quiet, text-sized face is set once in app.svelte for every copy button. */
  .address { display: inline; min-inline-size: 0; }
  /* The value's last part and the icon never split across lines. */
  @media (min-width: 640px) { .nowrap { white-space: nowrap; } }
  .tail { white-space: nowrap; }
  .value { font-family: var(--cinder-font-mono); font-size: 0.95em; user-select: all; min-inline-size: 0; }
</style>
