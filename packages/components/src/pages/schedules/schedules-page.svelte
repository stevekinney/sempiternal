<script lang="ts">
  // The schedules of a namespace and, when a link names one, that schedule. The list and a schedule
  // are two pages: a schedule has its own address, a breadcrumb back to the list, and the actions
  // that apply to it. Creating and updating a schedule are not here, because the design draws no
  // form for either.
  import ScheduleDetail from './components/schedule-detail.svelte';
  import ScheduleList from './components/schedule-list.svelte';

  // Absent, or empty, selects the list the design draws; a value opens that schedule.
  let { scheduleId }: { scheduleId?: string } = $props();
  const selected = $derived(
    scheduleId === undefined || scheduleId === '' ? undefined : scheduleId,
  );
</script>

{#if selected === undefined}
  <ScheduleList />
{:else}
  {#key selected}<ScheduleDetail scheduleId={selected} />{/key}
{/if}
