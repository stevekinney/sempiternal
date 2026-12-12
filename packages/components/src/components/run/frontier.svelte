<script lang="ts">
  // A lens over the History, not a Cinder component: what was open over time, one bar per item,
  // packed into as few lanes as the most items open at once. Labels sit inside bars only when they
  // fit, and nothing depends on hover: choosing a bar (a tap does) says what it is under the chart
  // and offers its event. `colorBy` says whether a bar's colour is its kind (an open run) or its
  // outcome (a closed one). With `asOfMs` the chart marks "Now" across what is still open, and a
  // closed run passes none, so a closed run never draws a marker.
  import { Badge, Button, Link } from '@lostgradient/cinder';
  import { elapsed, type RunItem } from '../../lib/run/run-derivations.js';

  type Tone = 'info' | 'warning' | 'success' | 'danger';
  let {
    items,
    asOfMs = null,
    colorBy = 'kind',
    eventHref,
    marks = [],
    onOpenEvent,
    region,
  }: {
    items: readonly RunItem[];
    /** Milliseconds from the start of the run to now, for an open run. A closed run passes none. */
    asOfMs?: number | null;
    colorBy?: 'kind' | 'outcome';
    /** Where an item's opening event lives. */
    eventHref?: (eventId: string) => string | undefined;
    /** Events with no duration, such as a signal or a marker, drawn as ticks under the bars. */
    marks?: readonly { eventId: string; label: string; at: number }[];
    /** Opens an event in the page that draws the chart, in place of the link `eventHref` gives. */
    onOpenEvent?: (eventId: string) => void;
    /**
     * A block size the chart, its legend and its hint share, owned by the page that draws the chart.
     * How many lanes a run needs is only known once its events are read, so a page that draws a
     * placeholder first gives the region the same size in both and the chart scrolls inside it when
     * it needs more lanes, instead of moving what is under it when the events arrive.
     */
    region?: string;
  } = $props();

  let width = $state(640);
  // The frontier is drawn from what the run read, which arrives after hydration, so it is only ever
  // created in a browser and starts from the real pointer instead of from a guess that flips.
  const pointer =
    typeof matchMedia === 'function' ? matchMedia('(pointer: coarse)') : null;
  let coarse = $state(pointer?.matches ?? false);
  $effect(() => {
    const media = matchMedia('(pointer: coarse)');
    const sync = () => (coarse = media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  });

  type Bar = RunItem & { lane: number; tone: Tone };
  const outcomeTone = (outcome: RunItem['outcome']): Tone =>
    outcome === 'failed' || outcome === 'timed-out'
      ? 'danger'
      : outcome === 'canceled' || outcome === 'stopped'
        ? 'warning'
        : outcome === 'open'
          ? 'info'
          : 'success';
  const pad = 8;
  const earliest = $derived(
    items.length
      ? Math.min(
          ...items.map((item) => item.from),
          ...marks.map((mark) => mark.at),
        )
      : 0,
  );
  const finish = $derived(
    asOfMs ?? Math.max(1, ...items.map((item) => item.to)),
  );
  // The axis starts where the first item does, rounded down to a grain that suits the run's length.
  const grain = $derived(
    Math.max(
      1,
      10 ** Math.floor(Math.log10(Math.max(1, finish - earliest))) / 10,
    ),
  );
  const start = $derived(
    items.length ? Math.max(0, Math.floor(earliest / grain) * grain) : 0,
  );
  const end = $derived(Math.max(finish, start + 1));
  const x = (t: number) =>
    pad +
    ((Math.max(start, Math.min(end, t)) - start) / (end - start)) *
      (width - pad * 2);
  /**
   * Where a bar can be touched. A bar of a short item is a few pixels wide, so under a touch its
   * target is widened to 24px (WCAG 2.2's AA target size) around the bar's middle, and the lanes
   * below keep two bars whose targets would overlap in different rows.
   */
  const reach = (item: RunItem) => {
    const left = x(item.from);
    const right = Math.max(x(item.to), left + 2);
    if (!coarse || right - left >= 24) return { left, right };
    // A bar at the chart's end keeps its target inside the chart, a little off its middle.
    const middle = Math.min(Math.max((left + right) / 2, 12), width - 12);
    return { left: middle - 12, right: middle + 12 };
  };
  const lanes = $derived.by((): Bar[] => {
    const ends: number[] = [];
    return [...items]
      .sort((a, b) => a.from - b.from)
      .map((item) => {
        // A mouse packs bars by time; a touch packs them by the room their targets take.
        const { left, right } = reach(item);
        let lane = ends.findIndex((end) =>
          coarse ? end <= left : end <= item.from,
        );
        if (lane === -1) {
          lane = ends.length;
          ends.push(0);
        }
        ends[lane] = coarse ? right : item.to;
        const kindTone: Tone =
          item.kind === 'timer'
            ? 'warning'
            : item.kind === 'child'
              ? 'success'
              : 'info';
        return {
          ...item,
          lane,
          tone: colorBy === 'outcome' ? outcomeTone(item.outcome) : kindTone,
        };
      });
  });
  const laneCount = $derived(
    Math.max(1, ...lanes.map((item) => item.lane + 1)),
  );
  // A lane is 24px under a mouse and a finger alike.
  const laneHeight = 24;
  const top = $derived(asOfMs !== null ? 20 : 8);
  // Ticks that fall close together (a signal and the marker recorded in the same moment) take
  // separate rows, so no tick covers another and each can be tapped.
  const markSize = 26;
  // Two ticks share a row only when they stand at least this far apart, and each tick's hit region
  // is this wide, so the regions of two ticks in one row never overlap and neither takes the other's
  // press. A touch gets the 24px minimum.
  const markGap = $derived(coarse ? 24 : 18);
  const markLanes = $derived.by(() => {
    const ends: number[] = [];
    const gap = markGap;
    return [...marks]
      .sort((a, b) => a.at - b.at)
      .map((mark) => {
        const at = x(mark.at);
        let lane = ends.findIndex((end) => at - end >= gap);
        if (lane === -1) {
          lane = ends.length;
          ends.push(at);
        } else ends[lane] = at;
        return { mark, lane };
      });
  });
  const markRow = $derived(
    marks.length
      ? Math.max(1, ...markLanes.map(({ lane }) => lane + 1)) * markSize
      : 0,
  );
  const height = $derived(top + laneCount * (laneHeight + 6) + markRow + 22);
  /**
   * The longest label that fits a bar. A timer's id is often a bare number, so its label says it is
   * a timer, and when colour says the outcome a bar that did not complete says so in words too.
   */
  const fitted = (item: Bar, room: number) => {
    const base = item.kind === 'timer' ? `Timer ${item.name}` : item.name;
    const text = [
      colorBy === 'outcome' &&
      (item.outcome === 'failed' ||
        item.outcome === 'timed-out' ||
        item.outcome === 'canceled')
        ? `${base}, ${outcomeText[item.outcome].toLowerCase()}`
        : '',
      item.attempt && item.attempt > 1
        ? `${base}, attempt ${item.attempt}`
        : '',
      base,
      item.name,
    ].find((candidate) => candidate && candidate.length * 6.6 <= room);
    if (text) return text;
    // A bar too short for its name shows the start of it; the line under the chart has the whole name.
    const fit = Math.floor(room / 6.6) - 1;
    return fit >= 4 ? `${item.name.slice(0, fit)}…` : '';
  };
  /**
   * Where a bar's label sits and what it says. A bar that waited for a worker has a light fill then
   * a dark one, and a label across the seam is hard to read on both, so the label stays on the dark
   * (running) part when its name fits there, and spans the whole bar only when it does not.
   */
  const place = (item: Bar): { text: string; center: number } => {
    const x1 = x(item.from);
    const x2 = Math.max(x(item.to), x1 + 2);
    if (item.startedAt !== undefined && item.startedAt > item.from) {
      const runStart = x(item.startedAt);
      const text = fitted(item, x2 - runStart - 10);
      if (text !== '' && !text.endsWith('…'))
        return { text, center: (runStart + x2) / 2 };
    }
    return { text: fitted(item, x2 - x1 - 10), center: (x1 + x2) / 2 };
  };
  const label = (item: Bar) => place(item).text;
  /** A vertical line, broken wherever it would cross a bar's label. */
  const verticalPath = (at: number, from0: number, to: number) => {
    const gaps = lanes
      .map((item) => ({ item, ...place(item) }))
      .filter(({ text }) => text)
      .map(({ item, text, center }) => {
        const half = (text.length * 6.6) / 2 + 3;
        const y = top + item.lane * (laneHeight + 6);
        return {
          from: center - half,
          to: center + half,
          y1: y + 3,
          y2: y + laneHeight - 3,
        };
      })
      .filter((gap) => at >= gap.from && at <= gap.to)
      .sort((a, b) => a.y1 - b.y1);
    let d = '';
    let from = from0;
    for (const gap of gaps) {
      if (gap.y1 > from) d += `M ${at} ${from} V ${gap.y1} `;
      from = Math.max(from, gap.y2);
    }
    return `${d}M ${at} ${from} V ${to}`;
  };
  const ticks = $derived.by(() => {
    const span = end - start;
    const raw = span / Math.max(2, Math.floor(width / 110));
    // Steps of whole seconds, minutes and hours, so every gridline's label is exact.
    const steps = [
      1, 2, 5, 10, 20, 50, 100, 200, 500, 1e3, 2e3, 5e3, 10e3, 15e3, 30e3, 60e3,
      120e3, 300e3, 600e3, 900e3, 1800e3, 3600e3, 7200e3, 10800e3, 21600e3,
      43200e3, 86400e3,
    ];
    const step =
      steps.find((n) => n >= raw) ?? Math.ceil(raw / 86400e3) * 86400e3;
    const list: number[] = [];
    for (let t = Math.ceil(start / step) * step; t <= end + 1e-6; t += step)
      list.push(t);
    return list;
  });
  // A whole minute or hour reads `+15 min` or `+2 h`, without a trailing zero.
  const tick = (milliseconds: number) =>
    `+${elapsed(milliseconds)}`.replace(/ 0 (s|min)$/, '');

  const outcomeText: Record<RunItem['outcome'], string> = {
    open: 'Still open',
    completed: 'Completed',
    failed: 'Failed',
    'timed-out': 'Timed out',
    canceled: 'Canceled',
    stopped: 'Open when the run closed',
  };
  const kindText = {
    activity: 'Activity',
    timer: 'Timer',
    child: 'Child workflow',
  } as const;

  let chosenKey = $state<string | null>(null);
  const chosen = $derived(lanes.find((item) => item.key === chosenKey));
  const chosenMark = $derived(
    marks.find((mark) => `mark:${mark.eventId}` === chosenKey),
  );
  const choose = (key: string) => (chosenKey = chosenKey === key ? null : key);
  const legend = $derived(
    colorBy === 'outcome'
      ? [
          { tone: 'success', text: 'Completed' },
          { tone: 'danger', text: 'Failed' },
          { tone: 'warning', text: 'Canceled or still open at the end' },
          { tone: 'info', text: 'Still open' },
        ].filter((entry) => lanes.some((item) => item.tone === entry.tone))
      : [
          { tone: 'info', text: 'Activity' },
          { tone: 'warning', text: 'Timer' },
          { tone: 'success', text: 'Child workflow' },
        ].filter((entry) => lanes.some((item) => item.tone === entry.tone)),
  );
  const summary = $derived(
    `Timeline of ${lanes.length} ${lanes.length === 1 ? 'item' : 'items'}: activities, timers and child workflows${asOfMs === null ? '' : `, with a marker for now at ${elapsed(asOfMs)}`}`,
  );
</script>

<div class="frontier" class:fixed={region !== undefined} data-frontier>
  <div
    class="region"
    class:fixed={region !== undefined}
    style:--frontier-region={region}
  >
    <div class="chart" bind:clientWidth={width}>
      <svg
        {width}
        {height}
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label={summary}
      >
        <title>{summary}</title>
        {#each ticks as t (t)}
          <path d={verticalPath(x(t), top - 4, height - 20)} class="grid" />
          <text
            x={Math.min(Math.max(x(t), 28), width - 28)}
            y={height - 6}
            class="tick"
            text-anchor="middle"
          >
            {tick(t)}
          </text>
        {/each}
        {#each lanes as item (item.key)}
          {@const y = top + item.lane * (laneHeight + 6)}
          {@const x1 = x(item.from)}
          {@const x2 = Math.max(x(item.to), x1 + 2)}
          {@const hit = reach(item)}
          <g
            class={`bar ${item.tone} ${item.kind}`}
            class:open={item.outcome === 'open'}
            class:chosen={chosenKey === item.key}
            role="button"
            tabindex="0"
            aria-pressed={chosenKey === item.key}
            aria-label={`${item.kind} ${item.name}, ${outcomeText[item.outcome].toLowerCase()}, ${tick(item.from)} to ${item.outcome === 'open' ? 'now' : tick(item.to)}`}
            onclick={() => choose(item.key)}
            onkeydown={(event) =>
              (event.key === 'Enter' || event.key === ' ') &&
              (event.preventDefault(), choose(item.key))}
          >
            <!-- A bar too short for its label still names itself and its outcome under a pointer. -->
            <title>
              {`${kindText[item.kind]} ${item.name}${item.attempt && item.attempt > 1 ? `, attempt ${item.attempt}` : ''}, ${outcomeText[item.outcome].toLowerCase()}`}
            </title>
            {#if coarse}
              <rect
                x={hit.left}
                {y}
                width={hit.right - hit.left}
                height={laneHeight}
                fill="transparent"
              />
            {/if}
            {#if item.startedAt !== undefined && item.startedAt > item.from}
              <rect
                x={x1}
                {y}
                width={Math.max(1, x(item.startedAt) - x1)}
                height={laneHeight}
                class="waiting"
              />
              <rect
                x={x(item.startedAt)}
                {y}
                width={Math.max(1, x2 - x(item.startedAt))}
                height={laneHeight}
                class="running"
              />
            {:else}
              <rect
                x={x1}
                {y}
                width={x2 - x1}
                height={laneHeight}
                class="running"
              />
            {/if}
            <rect
              x={x1}
              {y}
              width={x2 - x1}
              height={laneHeight}
              rx="3"
              class="outline"
            />
            {#if place(item).text}
              <text
                x={place(item).center}
                y={y + laneHeight / 2 + 4}
                text-anchor="middle"
                class="label"
              >
                {place(item).text}
              </text>
            {/if}
          </g>
        {/each}
        {#each markLanes as { mark, lane } (mark.eventId)}
          {@const markTop =
            top + laneCount * (laneHeight + 6) + 4 + lane * markSize}
          {@const key = `mark:${mark.eventId}`}
          <g
            class="mark"
            class:chosen={chosenKey === key}
            role="button"
            tabindex="0"
            aria-pressed={chosenKey === key}
            aria-label={`${mark.label}, event ${mark.eventId}`}
            onclick={() => choose(key)}
            onkeydown={(event) =>
              (event.key === 'Enter' || event.key === ' ') &&
              (event.preventDefault(), choose(key))}
          >
            <rect
              x={x(mark.at) - markGap / 2}
              y={markTop - 4}
              width={markGap}
              height={markSize}
              fill="transparent"
            />
            <path d={`M ${x(mark.at)} ${markTop} l 7 7 l -7 7 l -7 -7 z`} />
          </g>
        {/each}
        {#if asOfMs !== null}
          <path d={verticalPath(x(asOfMs), top - 6, height - 20)} class="now" />
          <text
            x={Math.min(x(asOfMs), width - 18)}
            y="12"
            text-anchor="end"
            class="nowlabel"
          >
            Now
          </text>
        {/if}
      </svg>
    </div>
    <ul class="legend" aria-label="Legend">
      {#if marks.length}
        <li>
          <svg
            class="diamond"
            viewBox="0 0 14 14"
            width="12"
            height="12"
            aria-hidden="true"
          >
            <path d="M 7 0 l 7 7 l -7 7 l -7 -7 z" />
          </svg>Signals and markers
        </li>
      {/if}
      {#each legend as entry (entry.text)}
        <li>
          <span class={`swatch ${entry.tone}`} aria-hidden="true"
          ></span>{entry.text}
        </li>
      {/each}
      {#if colorBy === 'outcome' && lanes.some((item) => item.kind === 'timer')}
        <li>
          <span class="swatch dashed" aria-hidden="true"></span>Timer (dashed
          edge)
        </li>
      {/if}
      {#if lanes.some((item) => item.startedAt !== undefined && x(item.startedAt) - x(item.from) >= 3)}
        <li>
          <span class="swatch faint" aria-hidden="true"></span>Waiting for a
          worker
        </li>
      {/if}
    </ul>
    {#if coarse && !chosen && lanes.some((item) => !label(item) || label(item).endsWith('…'))}
      <p class="hint">Tap a bar for its name and event.</p>
    {/if}
  </div>
  <div class="detail" aria-live="polite">
    {#if chosen}
      {@const href = eventHref?.(chosen.openingEventId)}
      <div class="line" data-frontier-choice>
        <code>{chosen.name}</code>
        <Badge size="sm" variant={chosen.tone}>
          {outcomeText[chosen.outcome]}
        </Badge>
        <span class="facts">
          {kindText[chosen.kind]}{chosen.attempt && chosen.attempt > 1
            ? `, attempt ${chosen.attempt}`
            : ''}, {tick(chosen.from)} for {elapsed(chosen.to - chosen.from)}
        </span>
        {#if onOpenEvent !== undefined}
          <Button
            variant="secondary"
            size="sm"
            label={`Open event #${chosen.openingEventId}`}
            onclick={() => onOpenEvent(chosen.openingEventId)}
          />
        {:else if href !== undefined}
          <Link {href}>Open event <code>#{chosen.openingEventId}</code></Link>
        {/if}
      </div>
    {:else if chosenMark}
      <div class="line" data-frontier-choice>
        <code>{chosenMark.label}</code>
        <span class="facts">
          Event {chosenMark.eventId}, {tick(chosenMark.at)}
        </span>
        {#if onOpenEvent !== undefined}
          <Button
            variant="secondary"
            size="sm"
            label={`Open event #${chosenMark.eventId}`}
            onclick={() => onOpenEvent(chosenMark.eventId)}
          />
        {:else if eventHref?.(chosenMark.eventId) !== undefined}
          <Link href={eventHref(chosenMark.eventId) ?? ''}>
            Open event <code>#{chosenMark.eventId}</code>
          </Link>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .frontier {
    min-inline-size: 0;
    display: grid;
    gap: var(--cinder-space-3);
  }
  .region {
    min-inline-size: 0;
    display: grid;
    gap: var(--cinder-space-3);
  }
  /* A region of a size the page chose: the chart takes what the legend leaves and scrolls inside it. */
  .region.fixed {
    block-size: var(--frontier-region);
    display: flex;
    flex-direction: column;
  }
  .region.fixed .chart {
    flex: 0 1 auto;
    min-block-size: 0;
    overflow-y: auto;
  }
  .region.fixed > :not(.chart) {
    flex: none;
  }
  .chart {
    min-inline-size: 0;
  }
  svg {
    display: block;
  }
  .tick {
    font-size: 11px;
    font-family: var(--cinder-font-mono);
    fill: var(--cinder-text-subtle);
  }
  .grid {
    fill: none;
    stroke: var(--cinder-border-faint);
    stroke-width: 1;
  }
  .now {
    fill: none;
    stroke: var(--cinder-accent-solid);
    stroke-width: 2;
  }
  .nowlabel {
    font-size: 11px;
    font-weight: 600;
    fill: var(--cinder-accent-text);
  }
  .label {
    font-size: 11px;
    fill: var(--cinder-text-default);
    pointer-events: none;
  }
  .bar,
  .mark {
    cursor: pointer;
  }
  .mark path {
    fill: var(--cinder-accent-solid);
  }
  .mark:focus-visible {
    outline: none;
  }
  .mark:focus-visible path,
  .mark.chosen path {
    stroke: var(--cinder-text-default);
    stroke-width: 2;
  }
  .diamond {
    display: block;
    fill: var(--cinder-accent-solid);
  }
  .bar:focus-visible {
    outline: none;
  }
  .bar:focus-visible .outline,
  .bar.chosen .outline {
    stroke-width: 2.5;
  }
  .outline {
    fill: none;
    stroke-width: 1;
  }
  .running {
    fill-opacity: 0.5;
  }
  .waiting {
    fill-opacity: 0.28;
  }
  .open .running {
    fill-opacity: 0.36;
  }
  .open .waiting {
    fill-opacity: 0.18;
  }
  .info .running,
  .info .waiting {
    fill: var(--cinder-status-info-solid);
  }
  .info .outline {
    stroke: var(--cinder-status-info-solid);
  }
  .warning .running,
  .warning .waiting {
    fill: var(--cinder-status-warning-solid);
  }
  .warning .outline {
    stroke: var(--cinder-status-warning-solid);
  }
  .success .running,
  .success .waiting {
    fill: var(--cinder-status-success-solid);
  }
  .success .outline {
    stroke: var(--cinder-status-success-solid);
  }
  .danger .running,
  .danger .waiting {
    fill: var(--cinder-status-danger-solid);
  }
  .danger .outline {
    stroke: var(--cinder-status-danger-solid);
  }
  /* A timer is drawn with a dashed edge when colour says the outcome, so the kinds stay apart. */
  .timer .outline {
    stroke-dasharray: 4 3;
  }
  .legend {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2) var(--cinder-space-4);
    font-size: var(--cinder-text-sm);
    color: var(--cinder-text-muted);
  }
  .legend li {
    display: inline-flex;
    align-items: center;
    gap: var(--cinder-space-2);
  }
  .swatch {
    inline-size: 14px;
    block-size: 10px;
    border-radius: 2px;
    border: 1px solid;
  }
  .swatch.info {
    background: color-mix(
      in srgb,
      var(--cinder-status-info-solid) 45%,
      transparent
    );
    border-color: var(--cinder-status-info-solid);
  }
  .swatch.warning {
    background: color-mix(
      in srgb,
      var(--cinder-status-warning-solid) 45%,
      transparent
    );
    border-color: var(--cinder-status-warning-solid);
  }
  .swatch.success {
    background: color-mix(
      in srgb,
      var(--cinder-status-success-solid) 45%,
      transparent
    );
    border-color: var(--cinder-status-success-solid);
  }
  .swatch.danger {
    background: color-mix(
      in srgb,
      var(--cinder-status-danger-solid) 45%,
      transparent
    );
    border-color: var(--cinder-status-danger-solid);
  }
  /* The waiting part of a bar is a lighter shade of the bar's own colour, so its swatch is neutral. */
  .swatch.faint {
    background: color-mix(in srgb, var(--cinder-text-muted) 22%, transparent);
    border-color: var(--cinder-text-muted);
  }
  .swatch.dashed {
    background: transparent;
    border-style: dashed;
    border-color: var(--cinder-text-muted);
  }
  /* Until a bar is chosen the live region holds nothing and takes no room, gap included. */
  .detail:not(:has(.line)) {
    margin-block-start: calc(-1 * var(--cinder-space-3));
  }
  /* The negative margin leaves the empty region's row the gap tall (what Now's placeholder was
     measured against). A chart in a region its page sized has to be exactly that size, so it takes
     the gap away instead. */
  .frontier.fixed:not(:has(.line)) {
    row-gap: 0;
  }
  .frontier.fixed:not(:has(.line)) .detail {
    margin-block-start: 0;
  }
  .hint {
    margin: 0;
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-sm);
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2) var(--cinder-space-3);
    align-items: center;
  }
  .facts {
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-sm);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>
