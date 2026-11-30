# M4 design review

Prototype version 30.1 is the approved design for every page of this milestone.

## Schedules and batches (M4-A)

The Schedules and Batches pages (`packages/components/src/pages/schedules`, `packages/components/src/pages/batches`) were captured from the stubbed app at 390 touch, 768 touch and 1280, in light and dark, in 33 states: the schedules list (rows, empty, loading), a failing, a healthy, a paused and a never-run schedule, the schedule's loading placeholder, the backfill form, the backfill review, the delete review, a plan-required host's trigger review, a held-back and an unsupported host and a failed read, and the batches list (rows, empty, loading), a running, a finished and a finished-with-failures batch, the batch's loading placeholder, the start form, the start review, runs selected in Executions, a query too large to freeze, a query that selects no runs, a live review, the Add filter panel with a number attribute, the stop review, the stop review with a receipt that already exists, the open write receipt and a held-back host. Captures read as images: schedule detail (failing) at 390 light, 768 dark and 1280 dark; the backfill form at 390 light; the delete review at 1280 dark; the schedule placeholder at 390 light; the paused schedule at 768 light; the batch page (running) at 768 dark; the batches list at 390 light; the start review at 1280 light; the stop review with a receipt at 390 dark; and the query-too-large state at 390 light, which showed the notice collapsed to a column of letters and was fixed before this review (a width on the notice) and measured again. The dark and the 768 captures of schedule detail and of the batch page were read, as the milestone requires. The rest of the 198 captures were measured by the visual project (no overlap, every control 44px at 390 and 768 touch, the rhythm rules R1 to R9) and not opened one by one. Verdicts compare each capture with the prototype's `pages/schedules.svelte` and `pages/batches.svelte` and with `documentation/temporal-ui/design-rules.md`.

```text
schedules#layout | departure | schedule-and-batch-titles-name-their-kind, schedules-list-says-failing-as-its-page-does, schedules-detail-badge-says-failing, schedules-paused-change-time-is-said-once, schedules-recent-runs-are-a-list-on-the-heading-edge, schedules-when-reads-the-spec-temporal-returns, schedules-direct-commands-say-what-they-did, pause-resume-and-stop-carry-a-fixed-note
schedules#an-update-rejected-because-the-conflict-token-is | departure | schedules-update-conflict-is-the-stale-plan-conflict
schedules#a-backfill-plan-whose-action-times-are-an | departure | schedules-backfill-takes-three-days-at-most
schedules#a-backfill-still-applying | departure | schedules-backfill-progress-counts-listed-runs
schedules#an-action-held-back-by-a-capability-result | match
schedules#failing-schedule | match
schedules#schedule-next-run | departure | schedules-next-run-is-said-once-in-one-sentence
schedules#deleted-schedule | match
batches#layout | departure | schedule-and-batch-titles-name-their-kind, batches-operation-is-said-once, batches-finished-meter-label-carries-the-failed-count, batches-stacked-progress-tracks-are-one-length, batches-list-describes-each-job, batches-start-opener-is-left-out-of-an-empty-list, batches-write-receipt-sits-under-the-facts, batches-rate-is-fixed
batches#a-query-too-large-to-freeze-which-must | match
batches#a-frozen-query-that-selected-no-runs | match
batches#targets-the-server-omits-from-the-description | match
batches#a-stop-that-is-acknowledged-but-not-yet | departure | batches-stopping-is-this-tabs-memory
batches#a-repeated-write-is-refused-until-it-is | match
batches#no-receipt-store | match
batches#receipts-not-configured | match
batches#repeated-request-refused | match
batches#query-too-large-to-freeze | match
```

- The batch form arriving from Executions carries its selection as a query (`batches-selection-from-executions-is-a-query`), and Signal is offered with its name field, sent through the gateway's `batch.start` (`action: signal`); neither is a design row of its own, and both are in the deferred decisions.
- Loading placeholders hold the title block, the state line and each section within the milestone's tolerances for a schedule that is healthy and has run, and for a running batch with a query; a failing, a paused and a never-run schedule, and a batch with no query, are the named exceptions for their content height, held by the stubbed specs.
- Dark and 768: no text is clipped, no control overlaps, and the status tones read in both schemes. The kind word above each identifier title sits close under the breadcrumb trail, as it does on the standalone pages.

## Task queues and workers (M4-B)

The task queue, Task queues and workers pages (`packages/components/src/pages/task-queue`, `packages/components/src/pages/task-queues`, `packages/components/src/pages/workers`) were captured from the stubbed app at 390 touch, 768 touch and 1280, in light and dark, in 26 states: a queue with a backlog and pollers, a healthy queue, a stuck queue, a queue whose statistics were not reported, the diagnosis (two samples, both task types with the observations open, a refused Activity queue, a read that failed as a whole), telemetry (reported, a time outside the window, not installed), the fleet (a plan under review, an apply that failed after dispatch, a refused prepare), the queue's loading placeholder and a failed read, the Task queues list and its empty state, the workers list (rows, a worker whose heartbeat carries nothing, empty, a server without the registry, loading), a worker, a worker whose heartbeat stopped, its loading placeholder and a worker that is not found. Captures read as images: the queue with a backlog at 768 light and dark; the stuck queue at 768 dark and at 1280 light; the diagnosis with two samples at 768 dark; the diagnosis of both task types with its observations at 390 light; the fleet plan under review at 390 dark and at 1280 light; the refused fleet prepare at 768 dark and at 1280 light, which showed the notice collapsed to a column of letters and was fixed before this review (a width on the notice) and captured again; the queue's loading placeholder at 768 dark; the workers list at 768 light and dark, which clipped its last column and wrapped the queue name mid-word and was fixed before this review (two columns leave the table at tablet width, and the queue name never wraps); a worker at 768 light; and the Task queues list at 768 dark. The dark and the 768 captures of the task queue were read, as the milestone requires. The rest of the 150 captures were measured by the visual project (no overlap, every control 44px at 390 and 768 touch, the rhythm rules R1 to R9) and not opened one by one. Verdicts compare each capture with the prototype's `pages/task-queue.svelte`, `pages/task-queues.svelte` and `pages/workers.svelte` and with `documentation/temporal-ui/design-rules.md`.

```text
task-queue#layout | departure | task-queue-and-worker-titles-name-their-kind, task-queue-diagnosis-is-one-wait, task-queue-controls-sit-under-their-fields, task-queue-number-fields-keep-what-is-typed, task-queue-inputs-are-not-in-links, task-queue-fleet-has-no-current-count, task-queue-fleet-apply-says-what-it-returned, task-queue-fleet-review-uses-cinders-drawer
task-queue#statistics-the-server-did-not-report-which-are | match
task-queue#queues-cannot-be-listed-so-you-arrive-from | match
task-queue#stuck-queue | match
task-queue#healthy-queue | match
workers#layout | departure | task-queue-and-worker-titles-name-their-kind, workers-heartbeat-stopped-is-derived, workers-list-describes-each-worker, workers-table-drops-columns-at-tablet
workers#a-worker-whose-heartbeat-stopped | departure | workers-heartbeat-stopped-is-derived, workers-heartbeat-stopped-says-its-age-once
workers#a-server-without-the-worker-registry | match
task-queues#layout | departure | task-queues-list-is-built-from-the-registry
task-queues#the-server-cannot-list-queues-so-the-list | match
task-queues#a-queue-with-tasks-and-no-pollers | match
task-queues#no-queues-yet | match
```

- Loading placeholders hold the title block, the statistics block and each section within the milestone's tolerances (the first block within 2px and each block's height within 3%; each later block's top within 2px plus 3% of the distance between it and the first block, since the heights above it may each drift by 3%; and, from 1100px, each of the six rail rows' top within 2px of the loaded rail's, at 390, 768, 900, 1101 and 1280, with and without a touch) for a queue with two pollers on a host that installs telemetry and a fleet. A queue with no pollers, and a host that installs neither, are the named exceptions for the content height; a worker that heartbeats is held the same way and a worker whose heartbeat stopped is its named exception. The Workers list placeholder draws the loaded table's own labels (all seven where the table is stacked, whatever the screen, and from 900px, five from 672px to 899px) and the spec holds each label's x position, and each stacked label's offset into its row, to 2px of the loaded table's.
- Dark and 768: no text is clipped, no control overlaps, and the status tones (Stuck red, Backlog amber, No backlog green, Heartbeat stopped red, Running green) read in both schemes. The interval and replica fields each carry a one-line label with their range as a description 4 to 8px under the field, as the prototype draws them, and a stubbed spec measures the label at one line and the gap at 390, 768 and 1280. The telemetry's task type and window share a row from 768 up, and stack at 390, where the prototype stacks them at every width.

Prototype captures each verdict used (from the v30.1 captures under the design scratchpad, `revise/shots-b`): the queue and its diagnosis, telemetry and fleet at 768 dark, `tq-diag-two-768-dark` (read as an image, which shows the label with its range under the field and the telemetry selects stacked); the queue's loading state at 768 dark, `tq-billing-loading-768-dark` (read as an image; the prototype draws one generic boxed placeholder for every route, so the loading verdicts rest on the plan's frame-exact rule and the stubbed specs that measure it, and not on a match with that capture); and the workers list at 768 dark, `w-detail-stopped-768-dark` (read as an image). The worker detail and the Task queues list were compared with the prototype's source (`workers.svelte` lines 99 to 126) and not with a capture, and the 390 and 1280 prototype captures were not opened. Of this build's captures, the loading placeholder at 768 dark showed a hairline under the statistics block, because the placeholder drew five figures where the loaded block draws four and the fifth wrapped into a row too short to hold its caption; it now draws four, and a spec holds the two counts equal.

## Second pass: the guards, the placeholders and the 768 dark captures (2026-11-29)

Prototype version 30.1 is still the approved design. The second pass changed no design row; it closed the open items of the first review and changed what the guards and the placeholders hold.

- The 768 dark captures of schedule detail, the batch page, the task queue and the workers list were read as images (captured at 390, 768, 900, 1101 and 1280 in light and dark): nothing clipped, nothing overlapping, the status tones read in dark, the schedule's header actions sit on one row at 768 and the batch page's content keeps its 44rem measure. `defineTouchTargetChecks` now produces the tablet in dark as well as light, so the 768 dark read is repeatable, and a harness spec holds it.
- The rhythm guard's R7 is narrowed: a table cell counts as a title only where its table is stacked (its header clipped to 1px), because Cinder writes `data-cinder-stack-title` into the server's HTML of every `fit` table, wide ones included (`table-cell.svelte` line 136, gap `gap-stack-title-on-fit-tables`). The narrowing is also in `deferred-decisions.md`. The guard's own spec holds both sides: a stacked table whose row header is a bare monospace identifier still fails R7 at 390, and a wide table whose row header is named by its column header passes at 1280.
- The R4 exemption for Cinder's `DateRangeField` row was removed, so `exemptions` is empty again. The backfill window is two `DatePicker` fields (`Start, UTC` and `End, UTC`), which pass R4 as they are in the backfill form and the backfill review. A `DatePicker`'s input is 32px tall under a touch, so the shell's one touch rule gives it the number field's minimum height (no new rule; gap `gap-field-addons-touch`). The estimate says `About 1 run, at <time>` for a window with one run.
- The loading placeholders hold at 390, 768, 900, 1101 and 1280, and not only at the first, second and last. A table placeholder asks the width of its own column, not the screen's (the sidebar takes 310px from the column at 900px and wider, and the rail takes more from 1101px), the task queue's blocks and the batch page's facts follow their column in container queries, and the stacked card and the seven-column table of the Workers list have bands. Each of these is held in pixels by a spec on both sides of the width where the loaded blocks change, in a mouse and a touch pointer. The lists' placeholders (Schedules, Batches, Workers) draw the rows the stubbed list has and are held at the five widths for their header labels, the first row, each stacked label's offset and the list's height to 2px; a list of another size, and Schedules between 640px and about 720px of column, are the named exceptions (`deferred-decisions.md`).
- Every wait for a loaded table that named a table by a word the placeholder's caption also contains (`Batches` against `Loading batches`, and the same for Schedules, Clusters, Nexus endpoints, Workers and Task queues) now matches the caption exactly. Two comparisons were vacuous under the old match and now fail against a placeholder that is wrong: the Clusters and Nexus endpoints "nothing above the rows moves" specs of `loading-states.spec.ts`.
- Apply faces are asserted from Cinder's variant class: terminate and delete take `button-variant-danger`, and cancel, trigger and backfill take `button-variant-primary`.
- The History page's connection line says `Not following new events` with Cinder's `out-of-date` state for a gap (a hollow ring), and `stale` is not drawn; a spec holds both.

## Deployments (M4-C)

Not yet reviewed. The Deployments list and the deployment page (`packages/components/src/pages/deployment-list`, `packages/components/src/pages/deployments`) were built under the 2026-11-29 fast track: no capture was taken, no check but format, lint and the type check was run, and no verdict is recorded. The M4 close captures these states at 390 touch, 768 touch and 1280, in light and dark, reads the dark and the 768 captures of the deployment page as images, and writes one verdict per row. The rows below have no verdict yet, so `node tooling/check-design-review.ts --routes deployments,deployment-list` fails with "has no verdict" until then, which is the true state. They are written as a table, not as verdict lines, so no verdict is claimed.

| Row | State |
| --- | --- |
| deployment-list#layout | not yet reviewed |
| deployment-list#a-server-without-worker-versioning | not yet reviewed |
| deployment-list#a-deployment-ramping-a-new-version | not yet reviewed |
| deployment-list#no-deployments-yet | not yet reviewed |
| deployments#layout | not yet reviewed |
| deployments#a-write-rejected-because-the-conflict-token-is | not yet reviewed |
| deployments#a-version-still-draining-which-cannot-be-deleted | not yet reviewed |
| deployments#a-deployment-managed-by-another-identity | not yet reviewed |
| deployments#a-pinned-run-count-that-lags-because-it | not yet reviewed |
| deployments#an-action-held-back-by-a-capability-result | not yet reviewed |
| deployments#version-cannot-be-deleted-yet | not yet reviewed |

## Namespace settings and domain view (M4-D)

Not yet reviewed. Namespace settings and the domain view (`packages/components/src/pages/namespace-settings`, `packages/components/src/pages/domain-view`) were built under the 2026-11-29 fast track: no capture was taken, no check but format, lint and the type check was run, and no verdict is recorded. The M4 close captures these states at 390 touch, 768 touch and 1280, in light and dark, and writes one verdict per row; the placeholder heights are the prototype's and have not been measured against these pages. The rows below have no verdict yet, so `node tooling/check-design-review.ts --routes namespace-settings,domain-view` fails with "has no verdict" until then, which is the true state. They are written as a table, not as verdict lines, so no verdict is claimed.

| Row | State |
| --- | --- |
| namespace-settings#layout | not yet reviewed |
| namespace-settings#a-search-attribute-whose-type-the-server-reports | not yet reviewed |
| namespace-settings#a-change-that-needs-an-operator-grant | not yet reviewed |
| namespace-settings#manually-triggering-a-rule-which-the-pinned-server | not yet reviewed |
| namespace-settings#an-action-held-back-by-a-capability-result | not yet reviewed |
| domain-view#layout | not yet reviewed |
| domain-view#a-decision-another-person-made-first | not yet reviewed |
| domain-view#a-workflow-type-with-no-registered-contract-which | not yet reviewed |
| domain-view#head-of-queue | not yet reviewed |
