<script lang="ts">
  // An identifier or address: monospace, one click selects all of it, and a copy control. Long
  // values break only after a dot, colon, slash or hyphen, never mid-word or inside a scheme's //.
  import { CopyButton } from '@lostgradient/cinder';

  let {
    value,
    label = 'Copy',
    nowrap = false,
    path = false,
  }: {
    value: string;
    label?: string;
    /** Keeps the whole value on one line, for a cell that must stay one line tall. */
    nowrap?: boolean;
    /** A file path: it breaks only after a slash, so a segment is never split. */
    path?: boolean;
  } = $props();
  // Split after each break point; <wbr> adds no text, so selecting and copying give the exact value.
  const parts = $derived(
    path ? value.split(/(?<=\/)/) : value.split(/(?<=[.\-@]|:(?!\/)|\/(?!\/))/),
  );
</script>

<span class="address" class:nowrap>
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
  /* Where the table is a table, not stacked, a value that must stay one line keeps it. */
  @media (min-width: 640px) {
    .nowrap {
      white-space: nowrap;
    }
    /* <wbr> is a break opportunity that nowrap does not suppress, so a nowrap value drops them. */
    .nowrap wbr {
      display: none;
    }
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
