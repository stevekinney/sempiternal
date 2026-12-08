<script lang="ts">
  // The two-press confirmation every consequential action shares: the first press arms it and says
  // what the second will do, the second sends. The primary presentation is Cinder's InlineConfirm,
  // which owns the keyboard and focus behavior. A quiet one is for an action that sits beside a
  // primary one: Cinder's two-press InlineConfirm always draws a filled button and has no variant,
  // so the quiet presentation keeps the same two-press contract (arm, three seconds to confirm,
  // Escape or a changed request disarms) on a secondary Button, which cannot out-weigh the filled
  // one. It says what the second press does in its own label, so the row keeps to one line.
  import { Button, InlineConfirm } from '@lostgradient/cinder';

  let {
    label,
    armedLabel,
    armedHint,
    requestKey,
    destructive = false,
    quiet = false,
    disabled = false,
    onConfirm,
  }: {
    label: string;
    /** What the armed control says, such as `Press again to apply`. */
    armedLabel: string;
    /** What the second press will do, shown while the control is armed. */
    armedHint: string;
    /** Changes whenever the thing being confirmed changes, which disarms the control. */
    requestKey: string;
    destructive?: boolean;
    /** A secondary button, for an action that sits beside the filled one. */
    quiet?: boolean;
    disabled?: boolean;
    onConfirm: () => void;
  } = $props();

  let armed = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  function disarm() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    armed = false;
  }

  function press() {
    if (disabled) return;
    if (!armed) {
      armed = true;
      timer = setTimeout(disarm, 3_000);
      return;
    }
    disarm();
    onConfirm();
  }

  $effect(() => {
    void requestKey;
    return disarm;
  });
  $effect(() => {
    if (disabled) disarm();
  });
</script>

{#if quiet}
  <span class="quiet">
    <span class="measure" inert aria-hidden="true">
      <Button
        variant="secondary"
        size="sm"
        label={armed ? label : armedLabel}
      />
    </span>
    <span class="action">
      <Button
        variant="secondary"
        size="sm"
        fullWidth
        {disabled}
        label={armed ? armedLabel : label}
        onclick={press}
        onkeydown={(event: KeyboardEvent) => {
          if (event.key === 'Escape' && armed) {
            event.stopPropagation();
            disarm();
          }
        }}
      />
    </span>
    {#if armed}<span class="visually-hidden" role="status">
        {armedHint}
      </span>{/if}
  </span>
{:else}
  <InlineConfirm
    presentation="two-press"
    confirmLabel={label}
    {armedLabel}
    {armedHint}
    {requestKey}
    {destructive}
    {disabled}
    {onConfirm}
  />
{/if}

<style>
  /* Reserve space for both labels so arming the action cannot move it to another row. */
  .quiet {
    display: inline-grid;
    flex: none;
    max-inline-size: 100%;
    align-items: center;
  }
  .action,
  .measure {
    grid-area: 1 / 1;
    min-inline-size: 0;
  }
  .measure {
    visibility: hidden;
  }
  .visually-hidden {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
