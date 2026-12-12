<script lang="ts">
  // The page's body: what sits above the composer, then the composer. The loaded page and its
  // placeholder both draw this, so the placeholder is the loaded page's own markup, held in its own
  // metrics with a skeleton laid over each block, and nothing moves when the reads arrive.
  import { Skeleton } from '@lostgradient/cinder';
  import type { WorkerPresence } from 'sempiternal-web';
  import type { WorkflowExecution } from 'sempiternal-web';
  import '../../../page-layout.css';
  import type { Composer } from '../composer.svelte.js';
  import type { FormSource } from '../lib/source.js';
  import ComposerView from './composer.svelte';
  import Intro from './intro.svelte';

  let {
    composer,
    execution,
    presence,
    workers,
    closed,
    source,
    queue,
    manifestFailure,
    domainViewHref = undefined,
    journalHref,
    historyHref,
    covered = false,
  }: {
    composer: Composer;
    execution: WorkflowExecution;
    presence: WorkerPresence | undefined;
    workers: 'polling' | 'none' | 'unknown';
    closed: boolean;
    source: FormSource;
    queue: string | undefined;
    manifestFailure: { code: string; message: string } | undefined;
    /** Where the run's workflow type has a domain view, when it registers a contract. */
    domainViewHref?: string | undefined;
    journalHref: string | undefined;
    historyHref: string | undefined;
    /** Draw each block held and inert, with a skeleton over it: the loading state. */
    covered?: boolean;
  } = $props();
</script>

<div
  class="page-layout"
  data-run-messages={covered ? undefined : ''}
  data-messages-covered={covered || undefined}
>
  <div class="block" data-shape-block="intro">
    <div
      class:held={covered}
      inert={covered}
      aria-hidden={covered || undefined}
    >
      <Intro
        {presence}
        {closed}
        {source}
        {queue}
        {manifestFailure}
        {domainViewHref}
      />
    </div>
    {#if covered}<div class="cover">
        <Skeleton height="100%" width="100%" />
      </div>{/if}
  </div>
  <div class="block page-layout-sections" data-shape-block="send">
    <div
      class:held={covered}
      inert={covered}
      aria-hidden={covered || undefined}
    >
      <ComposerView
        {composer}
        {execution}
        {workers}
        {journalHref}
        {historyHref}
        {closed}
      />
    </div>
    {#if covered}<div class="cover">
        <Skeleton height="100%" width="100%" />
      </div>{/if}
  </div>
</div>

<style>
  .block {
    position: relative;
    min-inline-size: 0;
  }
  .held {
    visibility: hidden;
  }
  .cover {
    position: absolute;
    inset: 0;
  }
</style>
