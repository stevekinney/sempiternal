<script lang="ts">
  // The two-press confirmation every consequential action shares: the first press arms it and says
  // what the second will do, the second sends. Cinder's InlineConfirm owns the keyboard and focus
  // behavior; this fixes the presentation and the wording rules in one place.
  import { InlineConfirm } from '@lostgradient/cinder';

  let {
    label,
    armedHint,
    requestKey,
    destructive = false,
    disabled = false,
    onConfirm,
  }: {
    label: string;
    /** What the second press will do, shown while the control is armed. */
    armedHint: string;
    /** Changes whenever the thing being confirmed changes, which disarms the control. */
    requestKey: string;
    destructive?: boolean;
    disabled?: boolean;
    onConfirm: () => void;
  } = $props();
</script>

<InlineConfirm
  presentation="two-press"
  confirmLabel={label}
  armedLabel="Press again to confirm"
  {armedHint}
  {requestKey}
  {destructive}
  {disabled}
  {onConfirm}
/>
