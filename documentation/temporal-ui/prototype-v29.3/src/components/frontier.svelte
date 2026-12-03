<script lang="ts">
  // A Temporal kit lens, not a Cinder component: what was open over time, one bar per item, packed
  // into as few lanes as the most items open at once. Labels sit inside bars only when they fit, and
  // nothing depends on hover: choosing a bar (a tap does) says what it is under the chart and offers
  // its event. `colorBy` says whether a bar's color is its kind (an open run) or its outcome (a
  // finished one, as the event log tints them). With `asOfMs` the chart shows only what the run had
  // reached by then, so an open run never draws work that had not happened yet.
  import { Badge, Button, Link } from '@lostgradient/cinder';
  import type { SampleRun } from '../sample';
  import { duration, seconds } from '../sample';
  import { openingEventOf } from '../run-analysis';

  type Mark = { eventId: number; label: string; at: number };
  let {
    sample,
    asOfMs = null,
    colorBy = 'kind',
    marks = [],
    eventHref,
    onOpenEvent,
  }: {
    sample: SampleRun;
    asOfMs?: number | null;
    colorBy?: 'kind' | 'outcome';
    /** Signals and markers, drawn as ticks on a row of their own. */
    marks?: Mark[];
    /** Where an item's event lives when the page has no panel for it. */
    eventHref?: (eventId: number) => string;
    onOpenEvent?: (eventId: number) => void;
  } = $props();
  let width = $state(640);
  let coarse = $state(false);
  $effect(() => {
    const media = matchMedia('(pointer: coarse)');
    const sync = () => (coarse = media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  });

  type Bar = SampleRun['items'][number] & { lane: number; open: boolean; key: string; tone: Tone };
  type Tone = 'info' | 'warning' | 'success' | 'danger';
  const outcomeTone = (type: string | null): Tone => (type && /failed|timed out/i.test(type) ? 'danger' : type && /canceled|terminated/i.test(type) ? 'warning' : 'success');
  const visible = $derived(
    sample.items
      .filter((item) => asOfMs === null || item.from <= asOfMs)
      .map((item) => {
        const open = asOfMs !== null && item.to > asOfMs;
        return { ...item, to: open ? asOfMs! : item.to, open };
      }),
  );
  const lanes = $derived.by((): Bar[] => {
    const ends: number[] = [];
    return [...visible]
      .sort((a, b) => a.from - b.from)
      .map((item) => {
        let lane = ends.findIndex((end) => end <= item.from);
        if (lane === -1) {
          lane = ends.length;
          ends.push(0);
        }
        ends[lane] = item.to;
        const kindTone: Tone = item.kind === 'timer' ? 'warning' : item.kind === 'child' ? 'success' : 'info';
        return { ...item, lane, key: `${item.kind}:${item.name}:${item.from}`, tone: colorBy === 'outcome' ? (item.open ? 'info' : outcomeTone(item.closedType)) : kindTone };
      });
  });
  const laneCount = $derived(Math.max(1, ...lanes.map((item) => item.lane + 1)));
  const pad = 8;
  // The axis starts where the first item does, so the chart does not open on empty time.
  // It starts at the earliest thing drawn, an item or a marker, rounded down to a grain that suits the run's length: a run of half a second is not given a 100 ms margin it does not need.
  const earliest = $derived(lanes.length ? Math.min(...lanes.map((item) => item.from), ...marks.map((mark) => mark.at)) : 0);
  const grain = $derived(Math.max(1, 10 ** Math.floor(Math.log10(Math.max(1, (asOfMs ?? sample.endMs) - earliest))) / 10));
  const start = $derived(lanes.length ? Math.max(0, Math.floor(earliest / grain) * grain) : 0);
  const end = $derived(Math.max(asOfMs ?? sample.endMs, start + 1));
  const x = (t: number) => pad + ((Math.max(start, Math.min(end, t)) - start) / (end - start)) * (width - pad * 2);
  const laneHeight = $derived(coarse ? 44 : 24);
  const top = $derived(asOfMs !== null ? 20 : 8);
  const markRow = $derived(marks.length ? (coarse ? 44 : 26) : 0);
  const height = $derived(top + laneCount * (laneHeight + 6) + markRow + 22);
  const label = (item: Bar) => {
    const text = item.attempt && item.attempt > 1 ? `${item.name}, attempt ${item.attempt}` : item.name;
    const room = x(item.to) - x(item.from) - 10;
    if (text.length * 6.6 <= room) return text;
    if (item.name.length * 6.6 <= room) return item.name;
    // A bar too short for its name shows the start of it; the choice line under the chart has the whole name.
    const fit = Math.floor(room / 6.6) - 1;
    return fit >= 4 ? `${item.name.slice(0, fit)}…` : '';
  };
  /** A vertical line, broken wherever it would cross a bar's label. */
  const verticalPath = (at: number, from0: number, finish: number) => {
    const gaps = lanes
      .map((item) => ({ item, text: label(item) }))
      .filter(({ text }) => text)
      .map(({ item, text }) => {
        const center = (x(item.from) + Math.max(x(item.to), x(item.from) + 2)) / 2;
        const half = (text.length * 6.6) / 2 + 3;
        const y = top + item.lane * (laneHeight + 6);
        return { from: center - half, to: center + half, y1: y + 3, y2: y + laneHeight - 3 };
      })
      .filter((gap) => at >= gap.from && at <= gap.to)
      .sort((a, b) => a.y1 - b.y1);
    let d = '';
    let from = from0;
    for (const gap of gaps) {
      if (gap.y1 > from) d += `M ${at} ${from} V ${gap.y1} `;
      from = Math.max(from, gap.y2);
    }
    return `${d}M ${at} ${from} V ${finish}`;
  };
  const ticks = $derived.by(() => {
    const span = end - start;
    const raw = span / Math.max(2, Math.floor(width / 110));
    const magnitude = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 5, 10].map((n) => n * magnitude).find((n) => n >= raw) ?? raw;
    const list: number[] = [];
    for (let t = Math.ceil(start / step) * step; t <= end + 1e-6; t += step) list.push(t);
    return list;
  });

  type Choice = { key: string; title: string; facts: string; outcome?: string; tone?: Tone; eventId?: number };
  let chosenKey = $state<string | null>(null);
  const choices = $derived.by((): Choice[] => [
    ...lanes.map((item): Choice => ({
      key: item.key,
      title: item.name,
      facts: `${item.kind === 'child' ? 'Child workflow' : item.kind === 'timer' ? 'Timer' : 'Activity'}${item.attempt && item.attempt > 1 ? `, attempt ${item.attempt}` : ''}, ${seconds(item.from)} for ${duration(item.to - item.from)}`,
      outcome: item.open ? 'Still open' : (item.closedType ?? undefined)?.replace(/^(Activity task|Child workflow execution) /, '').replace(/^./, (c) => c.toUpperCase()),
      tone: item.open ? 'info' : outcomeTone(item.closedType),
      eventId: openingEventOf(sample, item)?.id,
    })),
    ...marks.map((mark): Choice => ({ key: `mark:${mark.eventId}`, title: mark.label, facts: `Event ${mark.eventId} at ${seconds(mark.at)}`, eventId: mark.eventId })),
  ]);
  const chosen = $derived(choices.find((choice) => choice.key === chosenKey));
  const choose = (key: string) => (chosenKey = chosenKey === key ? null : key);
  const legend = $derived(
    colorBy === 'outcome'
      ? [
          { tone: 'success', text: 'Completed' },
          { tone: 'danger', text: 'Failed' },
          { tone: 'warning', text: 'Canceled' },
          { tone: 'info', text: 'Still open' },
        ].filter((entry) => lanes.some((item) => item.tone === entry.tone))
      : [
          { tone: 'info', text: 'Activity' },
          { tone: 'warning', text: 'Timer' },
          { tone: 'success', text: 'Child workflow' },
        ].filter((entry) => lanes.some((item) => item.tone === entry.tone)),
  );
</script>

<div class="frontier">
  <div class="chart" bind:clientWidth={width}>
    <svg {width} {height} viewBox={`0 0 ${width} ${height}`} role="group" aria-label={`Timeline of ${lanes.length} activities, timers, and child workflows`}>
      {#each ticks as t (t)}
        <path d={verticalPath(x(t), top - 4, height - 20)} class="grid" />
        <text x={Math.min(Math.max(x(t), 28), width - 28)} y={height - 6} class="tick" text-anchor="middle">{seconds(t).replace('.000', '')}</text>
      {/each}
      {#each lanes as item (item.key)}
        {@const y = top + item.lane * (laneHeight + 6)}
        {@const x1 = x(item.from)}
        {@const x2 = Math.max(x(item.to), x1 + 2)}
        <g
          class={`bar ${item.tone} ${item.kind}`}
          class:open={item.open}
          class:chosen={chosenKey === item.key}
          role="button"
          tabindex="0"
          aria-pressed={chosenKey === item.key}
          aria-label={`${item.kind} ${item.name}, ${seconds(item.from)} to ${item.open ? 'now' : seconds(item.to)}`}
          onclick={() => choose(item.key)}
          onkeydown={(event) => (event.key === 'Enter' || event.key === ' ') && (event.preventDefault(), choose(item.key))}
        >
          {#if item.startedAt && item.startedAt > item.from}
            <rect x={x1} y={y} width={Math.max(1, x(item.startedAt) - x1)} height={laneHeight} class="waiting" />
            <rect x={x(item.startedAt)} y={y} width={Math.max(1, x2 - x(item.startedAt))} height={laneHeight} class="running" />
          {:else}
            <rect x={x1} y={y} width={x2 - x1} height={laneHeight} class="running" />
          {/if}
          <rect x={x1} y={y} width={x2 - x1} height={laneHeight} rx="3" class="outline" />
          {#if label(item)}
            <text x={(x1 + x2) / 2} y={y + laneHeight / 2 + 4} text-anchor="middle" class="label">{label(item)}</text>
          {/if}
        </g>
      {/each}
      {#each marks as mark (mark.eventId)}
        {@const my = top + laneCount * (laneHeight + 6) + 4}
        <g class="mark" class:chosen={chosenKey === `mark:${mark.eventId}`} role="button" tabindex="0" aria-pressed={chosenKey === `mark:${mark.eventId}`} aria-label={`${mark.label}, event ${mark.eventId}`} onclick={() => choose(`mark:${mark.eventId}`)} onkeydown={(event) => (event.key === 'Enter' || event.key === ' ') && (event.preventDefault(), choose(`mark:${mark.eventId}`))}>
          <rect x={x(mark.at) - 22} y={my - 4} width="44" height={coarse ? 44 : 26} fill="transparent" />
          <path d={`M ${x(mark.at)} ${my} l 7 7 l -7 7 l -7 -7 z`} />
        </g>
      {/each}
      {#if asOfMs !== null}
        <path d={verticalPath(x(asOfMs), top - 6, height - 20)} class="now" />
        <text x={Math.min(x(asOfMs), width - 18)} y="12" text-anchor="end" class="nowlabel">Now</text>
      {/if}
    </svg>
  </div>
  <ul class="legend" aria-label="Legend">
    {#if marks.length}<li><svg class="diamond" viewBox="0 0 14 14" width="12" height="12" aria-hidden="true"><path d="M 7 0 l 7 7 l -7 7 l -7 -7 z" /></svg>Signals and markers</li>{/if}
    {#each legend as entry (entry.text)}<li><span class={`swatch ${entry.tone}`} aria-hidden="true"></span>{entry.text}</li>{/each}
    {#if colorBy === 'outcome' && lanes.some((item) => item.kind === 'timer')}<li><span class="swatch dashed" aria-hidden="true"></span>Timer</li>{/if}
    {#if lanes.some((item) => item.startedAt && x(item.startedAt) - x(item.from) >= 3)}<li><span class="swatch faint" aria-hidden="true"></span>Waiting for a worker</li>{/if}
  </ul>
  {#if coarse && !chosen && lanes.some((item) => !label(item) || label(item).endsWith('…'))}<p class="hint">Tap a bar for its name and event.</p>{/if}
  <div class="detail" aria-live="polite">
    {#if chosen}
      <div class="line">
        <code>{chosen.title}</code>
        {#if chosen.outcome}<Badge size="sm" variant={chosen.tone ?? 'neutral'}>{chosen.outcome}</Badge>{/if}
        <span class="facts">{chosen.facts}</span>
        {#if chosen.eventId !== undefined}
          {#if onOpenEvent}
            <Button variant="secondary" size="sm" label={`Open event #${chosen.eventId}`} onclick={() => onOpenEvent(chosen.eventId!)} />
          {:else if eventHref}
            <Link href={eventHref(chosen.eventId)}>Open event <code>#{chosen.eventId}</code></Link>
          {/if}
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .frontier { min-inline-size: 0; display: grid; gap: var(--cinder-space-3); }
  .chart { min-inline-size: 0; }
  svg { display: block; }
  .tick { font-size: 11px; font-family: var(--cinder-font-mono); fill: var(--cinder-text-subtle); }
  .diamond { display: block; fill: var(--cinder-accent-solid); }
  .legend .diamond { inline-size: 12px; block-size: 12px; }
  .grid { fill: none; stroke: var(--cinder-border-faint); stroke-width: 1; }
  .now { fill: none; stroke: var(--cinder-accent-solid); stroke-width: 2; }
  .nowlabel { font-size: 11px; font-weight: 600; fill: var(--cinder-accent-text); }
  .label { font-size: 11px; fill: var(--cinder-text-default); pointer-events: none; }
  .bar { cursor: pointer; }
  .bar:focus-visible { outline: none; }
  .bar:focus-visible .outline, .bar.chosen .outline { stroke-width: 2.5; }
  .outline { fill: none; stroke-width: 1; }
  .running { fill-opacity: 0.45; }
  .waiting { fill-opacity: 0.14; }
  .open .running { fill-opacity: 0.3; }
  .info .running, .info .waiting { fill: var(--cinder-status-info-solid); }
  .info .outline { stroke: var(--cinder-status-info-solid); }
  .warning .running, .warning .waiting { fill: var(--cinder-status-warning-solid); }
  .warning .outline { stroke: var(--cinder-status-warning-solid); }
  .success .running, .success .waiting { fill: var(--cinder-status-success-solid); }
  .success .outline { stroke: var(--cinder-status-success-solid); }
  .danger .running, .danger .waiting { fill: var(--cinder-status-danger-solid); }
  .danger .outline { stroke: var(--cinder-status-danger-solid); }
  /* A timer is drawn with a dashed edge when color says the outcome, so the kinds stay apart. */
  .timer .outline { stroke-dasharray: 4 3; }
  .mark { cursor: pointer; }
  .mark path { fill: var(--cinder-accent-solid); }
  .mark:focus-visible { outline: none; }
  .mark:focus-visible path, .mark.chosen path { stroke: var(--cinder-text-default); stroke-width: 2; }
  .legend { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--cinder-space-2) var(--cinder-space-4); font-size: var(--cinder-text-sm); color: var(--cinder-text-muted); }
  .legend li { display: inline-flex; align-items: center; gap: var(--cinder-space-2); }
  .swatch { inline-size: 14px; block-size: 10px; border-radius: 2px; border: 1px solid; }
  .swatch.info { background: color-mix(in srgb, var(--cinder-status-info-solid) 45%, transparent); border-color: var(--cinder-status-info-solid); }
  .swatch.warning { background: color-mix(in srgb, var(--cinder-status-warning-solid) 45%, transparent); border-color: var(--cinder-status-warning-solid); }
  .swatch.success { background: color-mix(in srgb, var(--cinder-status-success-solid) 45%, transparent); border-color: var(--cinder-status-success-solid); }
  .swatch.danger { background: color-mix(in srgb, var(--cinder-status-danger-solid) 45%, transparent); border-color: var(--cinder-status-danger-solid); }
  .swatch.faint { background: color-mix(in srgb, var(--cinder-status-info-solid) 14%, transparent); border-color: var(--cinder-status-info-solid); }
  .swatch.dashed { background: transparent; border-style: dashed; border-color: var(--cinder-text-muted); }
  /* Until a bar is chosen the live region holds nothing and takes no room, gap included. */
  .detail:not(:has(.line)) { margin-block-start: calc(-1 * var(--cinder-space-3)); }
  .hint { margin: 0; color: var(--cinder-text-muted); font-size: var(--cinder-text-sm); }
  .line { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2) var(--cinder-space-3); align-items: center; }
  .facts { color: var(--cinder-text-muted); font-size: var(--cinder-text-sm); }
  code { font-family: var(--cinder-font-mono); }
</style>
