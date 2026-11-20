<script lang="ts">
  import { onDestroy } from 'svelte';
  import { browserResponse } from './protocol';
  import type { BrowserRequest, HistoryEvent, RunResult } from './protocol';

  type Phase =
    'idle' | 'loading' | 'running' | 'complete' | 'inspecting' | 'error';
  let phase = $state<Phase>('idle');
  let run = $state.raw<RunResult>();
  let events = $state.raw<HistoryEvent[]>();
  let error = $state('');
  let engine = $state.raw<Worker>();
  let busy = $derived(
    phase === 'loading' || phase === 'running' || phase === 'inspecting',
  );

  const status: Record<Phase, string> = {
    idle: 'Ready to run',
    loading: 'Loading the Temporal engine…',
    running: 'Running the example Workflow…',
    complete: 'Workflow completed',
    inspecting: 'Reading Workflow History…',
    error: 'The playground hit an error',
  };

  function send(message: BrowserRequest) {
    engine?.postMessage(message);
  }

  function disposeEngine() {
    engine?.terminate();
    engine = undefined;
  }

  function reset() {
    disposeEngine();
    phase = 'idle';
    run = undefined;
    events = undefined;
    error = '';
  }

  function fail(message: string, fatal = false) {
    if (fatal) disposeEngine();
    phase = 'error';
    error = message;
  }

  function runExample() {
    if (busy) return;
    run = undefined;
    events = undefined;
    error = '';
    if (engine) {
      phase = 'running';
      send({ type: 'run' });
      return;
    }

    phase = 'loading';
    let source: Worker;
    try {
      source = new Worker(new URL('./temporal-worker.ts', import.meta.url));
    } catch {
      fail('The browser could not create a Worker for Temporal.');
      return;
    }
    engine = source;
    source.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (engine !== source) return;
      const response = browserResponse.safeParse(data);
      if (!response.success) {
        fail('The Temporal engine returned an invalid response.', true);
        return;
      }
      const message = response.data;
      switch (message.type) {
        case 'ready':
          phase = 'running';
          send({ type: 'run' });
          break;
        case 'run':
          run = message;
          phase = 'complete';
          break;
        case 'history':
          events = message.events;
          phase = 'complete';
          break;
        case 'error':
        case 'fatal':
          fail(message.message, message.type === 'fatal');
          break;
      }
    };
    source.onerror = () => {
      if (engine === source)
        fail('The Temporal engine could not run in this browser.', true);
    };
    send({
      type: 'boot',
      baseURL: new URL(import.meta.env.BASE_URL, document.baseURI).href,
    });
  }

  function inspectHistory() {
    if (!run || busy || !engine) return;
    error = '';
    phase = 'inspecting';
    send({ type: 'history', workflowId: run.workflowId, runId: run.runId });
  }

  const formatTime = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
  });
  const eventLabel = (event: string) =>
    event.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  onDestroy(disposeEngine);
</script>

<header class="site-header">
  <div class="brand">
    <span class="brand-icon" aria-hidden="true">T</span> Temporal Playground
  </div>
  <span class="runtime">
    <span aria-hidden="true"></span> Runs in your browser
  </span>
</header>

<main>
  <section class="intro" aria-labelledby="title">
    <h1 id="title">Run a Temporal Workflow</h1>
    <p>
      Start a local Temporal server in this tab, run an example, and see every
      event it records.
    </p>
  </section>

  <div class="workspace">
    <section class="panel" aria-labelledby="example-heading">
      <div class="panel-heading">
        <h2 id="example-heading">Example Workflow</h2>
        <button
          class="reset"
          type="button"
          onclick={reset}
          disabled={phase === 'idle'}
        >
          Reset
        </button>
      </div>
      <p class="description">
        Wait half a second, run an Activity to prepare a greeting, then return
        the result.
      </p>
      <div class="example-steps" aria-label="Workflow steps">
        <span>Timer</span><span aria-hidden="true">→</span><span>
          Activity
        </span><span aria-hidden="true">→</span><span>Result</span>
      </div>

      <div class="controls">
        <button
          class="primary"
          type="button"
          onclick={runExample}
          disabled={busy}
        >
          Run Example
        </button>
        <button
          type="button"
          onclick={inspectHistory}
          disabled={!run || busy || !engine}
        >
          Inspect History
        </button>
      </div>
      <div class="status" role="status">
        <span
          class={{ complete: phase === 'complete', active: busy }}
          aria-hidden="true"
        ></span>
        {status[phase]}
      </div>

      {#if error}<p class="error" role="alert">{error}</p>{/if}
      {#if run}
        <dl class="result">
          <dt>Result</dt>
          <dd class="greeting">{run.result}</dd>
          <dt>Workflow ID</dt>
          <dd><code>{run.workflowId}</code></dd>
          <dt>Run ID</dt>
          <dd><code>{run.runId}</code></dd>
        </dl>
      {/if}
    </section>

    <section class="panel history" aria-labelledby="history-heading">
      <div class="panel-heading">
        <h2 id="history-heading">Workflow History</h2>
        {#if events}<span class="event-count">{events.length} events</span>{/if}
      </div>
      {#if events}
        <ol class="timeline" aria-label="Workflow events">
          {#each events as event (event.id)}
            <li>
              <details>
                <summary>
                  <span class="event-id">{event.id}</span>
                  <span class="event-name">{eventLabel(event.event)}</span>
                  <time datetime={event.time}>
                    {formatTime.format(new Date(event.time))}
                  </time>
                </summary>
                <pre>{event.raw}</pre>
              </details>
            </li>
          {/each}
        </ol>
      {:else}
        <p class="description">
          {run
            ? 'Select Inspect History to load the recorded events for this run.'
            : 'Run the example to see its recorded events here.'}
        </p>
      {/if}
    </section>
  </div>
  <p class="storage-note">
    Workflow data stays in this tab and is cleared when you reset or close it.
  </p>
</main>
