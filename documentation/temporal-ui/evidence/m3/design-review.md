# M3 design review: the run frame and Now (the vertical slice)

Prototype version 29.3 is the approved design. This review covers the run frame (header, tabs, breadcrumbs, content and rail, the Run details disclosure, the Failure tab rule, the loading placeholder) and the Now tab. The other five tabs draw the application's unbuilt placeholder inside the real frame, and their rows are reviewed with their own workstreams.

Each verdict compares the page captured from the stubbed app by the visual project (`applications/temporal-ui/tests/visual/run-now`) at 390 touch, 768 touch and 1280, in light and dark, with prototype 29.3 at the same sizes, and the rules in `documentation/temporal-ui/design-rules.md`. The states captured are an open run, an open run with no worker, a closed run that completed, one that failed, one that continued as new, the loading placeholder and a read that failed, and the frame on each placeholder tab. Each capture was judged cold before it was set beside the prototype. Captures read as images: open run at 390 light and 1280 light, open run at 768 dark beside the prototype, no worker at 390 light, closed failed at 1280 light beside the prototype, continued as new at 390 dark beside the prototype, the History placeholder tab at 390 dark beside the prototype, and the loading placeholder at 390 and 1280 light beside the prototype. The rest of the 72 captures were measured (no overlap, every control 44px at 390 and 768 touch) and not opened one by one.

```text
run-now#layout | departure | run-now-closed-rail-offers-no-version-change, run-header-phone-trail-on-two-lines, run-now-identifiers-follow-the-read, run-now-versioning-follows-the-description, example-controls-removed, prototype-annotation-chrome-not-shipped
run-now#the-run-is-still-open-so-history-is | departure | run-now-follows-live-with-a-status-line
run-now#history-has-a-gap-because-a-page-failed | match
run-now#the-run-was-reset-so-the-page-names | departure | run-now-reset-note-has-no-capture
run-now#you-cannot-read-payloads-or-send-commands-so | match
run-now#there-is-no-empty-state-a-run-always | match
run-now#versioning-rail | departure | run-now-versioning-follows-the-description, run-now-closed-rail-offers-no-version-change
run-now#frontier-now-marker | match
run-now#task-queue-backlog-unreported | match
run-now#blocker-unknown | match
run-now#blocker-explained | departure | run-now-identifiers-follow-the-read
run-now#headline-caveat | match
run-now#no-worker-polls | match
```

## History

Prototype version 29.3 is the approved design for History as well. The History tab (`packages/components/src/pages/run-history`) was captured from the stubbed app by the visual project (`applications/temporal-ui/tests/visual/run-history`) at 390 touch, 768 touch and 1280, in light and dark, in eight states: a closed run's log, an open run that is followed, the timeline lens, an event opened beside the log, a log of 200 events with a link to event 150, a log with a gap, the placeholder while the events are read, and a read that was refused. The verdicts compare those captures with the prototype's `pages/run-history.svelte` and `history-columns.ts` as source, and with the rules in `documentation/temporal-ui/design-rules.md`; the built prototype v29.3 was also rendered at 390, 768 and 1280 (light, `#run-history`, from `tmp/.../prototype-v29.3/app.js`) and set beside the closed and the open run's captures (see the comparison below). Captures read as images (each judged cold first): the closed log at 390 light, the event panel at 1280 dark and at 390 light, the timeline at 1280 light, the gap at 1280 light, the placeholder at 390 dark, the open run at 768 dark and the refusal at 390 light. The rest of the 72 captures were measured (no overlap, every control 44px at 390 and 768 touch, the rhythm rules R1 to R9) and not opened one by one.

```text
run-history#layout | departure | run-history-kind-badges-are-neutral, run-history-shows-every-event-by-default, run-history-event-title-leaves-out-its-number-in-the-log, run-history-reads-the-events-it-is-given
run-history#the-run-is-still-open-so-history-is | match
run-history#history-has-a-gap-because-a-page-failed | departure | run-history-gap-and-follow-failure-are-said
run-history#the-run-was-reset-so-the-page-names | departure | run-history-reset-is-named-by-the-continuing-event
run-history#you-cannot-read-payloads-or-send-commands-so | departure | run-history-unreadable-events-say-why
run-history#there-is-no-empty-state-history-always-holds | match
```

- A gap is said once for each fact. The callout above the log says a page of History could not be read; a break row in the log, between the events either side of it, names the missing event numbers (in the timeline lens, which has no rows, the callout names them); and the connection line says only whether new events are followed (`Not following new events` for an open run, and a closed run keeps `Closed after <duration>`). A spec counts each number, the word `following` and the word `gap` in the view and finds one of each.
- The phone list leaves the word `execution` out of an event's type, so `Child workflow completed` and `Start child workflow initiated` are not clipped to the same prefix; a spec reads every title in the list for clipping.
- The timeline's chart and legend sit in a region of a size the page owns (16rem, 24rem under a touch), the same in the placeholder and the loaded chart, so the placeholder holds the chart's height at all three widths (a spec measures the closed run, the open run and a run of 200 events, which needs more lanes than the region holds and scrolls inside it). The legend lists the states the chart draws: `Waiting for a worker` appears when a bar has a waiting part (the closed run's `reserveStock` and `chargeCard` do) and is left out when none does; a spec draws both.
- The event panel keeps Cinder's own surface and, as a sheet under 900px, Cinder's focus outline on the panel body when it opens (COR-2791); neither is overridden, because the override ceiling is a ratchet.
- Under a touch the chart's bars, which are a few pixels wide for a short activity, take a finger-wide target around their middle and are packed into rows by the room those targets take, so a run of 200 events has a target every bar can be tapped by (the 200-event captures of Now and History measure it; the first run of them found 62 bars under 44px wide).

### Comparison with the rendered prototype

- Same: the bar (lens, `Workflow tasks` switch, count, connection at the row's end), the table's columns (Event, Kind, Type, Time (s), Summary) and their order, condensed rows in a framed table, the phone list's two lines (type, then time and summary), the row's chevron, and the placement of the tabs and heading above the bar. At 768 and 1280 the two read the same rhythm: tabs, 32px step, bar, 32px step, log.
- Differs, on purpose: kind badges are neutral (the prototype tints Timer); the page lists every event by default where the prototype folds Workflow tasks (10 of 19 events). Folding by default would need the placeholder to know how many events are not tasks before the events are read, and the description gives only the total length, so History would move when its data arrives; the owner rule outranks the default (`deferred-decisions.md`). On a phone the event number is a lead column (`Event #16`) and the title leaves out `execution`, where the prototype puts `#16` at the head of the title.
- The prototype draws no gap, no follow failure and no unreadable-events state, so those rows have no render to compare.

## Notes

- The placeholder holds the loaded page's shape at all three widths, spec-measured; reading it showed no clipped block after the blocks were trimmed to fit.
- Not opened: the 768 captures other than the open run, the 1280 dark captures, and the closed completed and error captures at every width. They passed the overlap and touch-target measures.
