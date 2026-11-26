<script lang="ts">
  // The frame of a run: its header and tabs, kept mounted while a person moves among the tabs.
  import type { Snippet } from 'svelte';
  import { page } from '$app/state';
  import { RunFrame } from '@temporal-toolkit/components';

  let { children }: { children: Snippet } = $props();

  // The tab is the route's last segment: the run's own address is Now.
  const tabs = {
    history: 'history',
    failure: 'failure',
    messages: 'messages',
    payloads: 'payloads',
    actions: 'actions',
  } as const;
  const tab = $derived(
    tabs[(page.route.id?.split('/').at(-1) ?? '') as keyof typeof tabs] ??
      'now',
  );
</script>

<RunFrame
  workflowId={page.params.workflowId ?? ''}
  runId={page.params.runId ?? ''}
  {tab}
>
  {@render children()}
</RunFrame>
