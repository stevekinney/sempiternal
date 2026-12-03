<script lang="ts">
  // The steps of a command, drawn by the page. Cinder's `Steps` draws a spinner on the first step
  // that is not done and has no mark for a step that will not finish, so a command whose outcome is
  // unknown (or a change this page cannot see yet) could not end on a neutral mark. The list is the
  // `Steps` status variant's own size, colours and spacing, with that one mark added, and it is used
  // in every state so nothing changes shape when the last step stops.
  import type { PipelineStep } from '../resources/pipeline.svelte.js';

  let {
    steps,
    label,
    phase,
  }: {
    steps: PipelineStep[];
    /** What the list is, for a person who hears it: `Pause progress`. */
    label: string;
    /** The pipeline's phase, kept on the element for the specs and the review. */
    phase: string;
  } = $props();

  /** A step's words with an identifier set between backticks in monospace: ``reports `workflow.pause` as``. */
  const parts = (text: string) =>
    text
      .split(/`([^`]+)`/)
      .map((part, index) => ({ part, code: index % 2 === 1 }));

  const marks: Record<PipelineStep['state'], string> = {
    done: 'Done',
    active: 'In progress',
    pending: 'Pending',
    unknown: 'Unknown',
    waiting: 'Waiting',
  };
</script>

<div
  class="pipeline"
  role="status"
  aria-label={label}
  data-pipeline-phase={phase}
>
  <ol>
    {#each steps as step (step.id)}
      <li data-step-state={step.state} data-step={step.id}>
        <span class="marker" aria-hidden="true">
          {#if step.state === 'done'}
            <svg
              viewBox="0 0 24 24"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              stroke-width="2.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M20 6 9 17l-5-5" />
            </svg>
          {:else if step.state === 'active'}
            <span class="spinner" data-busy></span>
          {:else if step.state === 'pending'}
            <span class="ring"></span>
          {:else}
            <span class="ring stopped"></span>
          {/if}
        </span>
        <span class="body">
          <span class="visually-hidden">{marks[step.state]}. </span>
          <span class="step-label">{step.label}</span>
          {#if step.description}
            <span class="description">
              {#each parts(step.description) as { part, code }, index (index)}{#if code}<code>
                    {part}
                  </code>{:else}{part}{/if}{/each}
            </span>
          {/if}
        </span>
      </li>
    {/each}
  </ol>
</div>

<style>
  .pipeline {
    min-inline-size: 0;
  }
  ol {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--cinder-space-2);
  }
  li {
    display: flex;
    align-items: flex-start;
    gap: var(--cinder-space-2-5);
  }
  .marker {
    display: flex;
    align-items: center;
    justify-content: center;
    inline-size: 1rem;
    block-size: var(--cinder-leading-normal);
    flex: none;
    color: var(--cinder-text-muted);
  }
  [data-step-state='done'] .marker {
    color: var(--cinder-status-success-text);
  }
  [data-step-state='active'] .marker {
    color: var(--cinder-accent-text);
  }
  .body {
    display: grid;
    min-inline-size: 0;
  }
  .step-label {
    font-size: var(--cinder-text-base);
    line-height: var(--cinder-leading-normal);
    color: var(--cinder-text-subtle);
  }
  [data-step-state='done'] .step-label {
    color: var(--cinder-text-muted);
  }
  [data-step-state='active'] .step-label,
  [data-step-state='unknown'] .step-label,
  [data-step-state='waiting'] .step-label {
    color: var(--cinder-text-default);
  }
  .description {
    font-size: var(--cinder-text-xs);
    line-height: var(--cinder-leading-normal);
    color: var(--cinder-text-muted);
  }
  .spinner,
  .ring {
    inline-size: 0.875rem;
    block-size: 0.875rem;
    box-sizing: border-box;
    border-radius: var(--cinder-radius-full);
  }
  .spinner {
    border: 2px solid currentColor;
    border-inline-end-color: transparent;
    animation: pipeline-spin var(--cinder-duration-spin) linear infinite;
  }
  .ring {
    border: 1.5px solid currentColor;
  }
  /* A step that will not finish: a ring with a dash across it, not turning. */
  .ring.stopped {
    border-style: dashed;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  @keyframes pipeline-spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation-duration: calc(var(--cinder-duration-spin) * 4);
    }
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
