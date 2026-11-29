# M4 design review

Prototype version 30.1 is the approved design for every page of this milestone.

## Schedules and batches (M4-A)

The Schedules and Batches pages (`packages/components/src/pages/schedules`, `packages/components/src/pages/batches`) were captured from the stubbed app at 390 touch, 768 touch and 1280, in light and dark, in 33 states: the schedules list (rows, empty, loading), a failing, a healthy, a paused and a never-run schedule, the schedule's loading placeholder, the backfill form, the backfill review, the delete review, a plan-required host's trigger review, a held-back and an unsupported host and a failed read, and the batches list (rows, empty, loading), a running, a finished and a finished-with-failures batch, the batch's loading placeholder, the start form, the start review, runs selected in Executions, a query too large to freeze, a query that selects no runs, a live review, the Add filter panel with a number attribute, the stop review, the stop review with a receipt that already exists, the open write receipt and a held-back host. Captures read as images: schedule detail (failing) at 390 light, 768 dark and 1280 dark; the backfill form at 390 light; the delete review at 1280 dark; the schedule placeholder at 390 light; the paused schedule at 768 light; the batch page (running) at 768 dark; the batches list at 390 light; the start review at 1280 light; the stop review with a receipt at 390 dark; and the query-too-large state at 390 light, which showed the notice collapsed to a column of letters and was fixed before this review (a width on the notice) and measured again. The dark and the 768 captures of schedule detail and of the batch page were read, as the milestone requires. The rest of the 198 captures were measured by the visual project (no overlap, every control 44px at 390 and 768 touch, the rhythm rules R1 to R9) and not opened one by one. Verdicts compare each capture with the prototype's `pages/schedules.svelte` and `pages/batches.svelte` and with `documentation/temporal-ui/design-rules.md`.

```text
schedules#layout | departure | schedule-and-batch-titles-name-their-kind, schedules-list-says-failing-as-its-page-does, schedules-recent-runs-are-a-list-on-the-heading-edge, schedules-when-reads-the-spec-temporal-returns, schedules-direct-commands-say-what-they-did, pause-resume-and-stop-carry-a-fixed-note
schedules#an-update-rejected-because-the-conflict-token-is | departure | schedules-update-conflict-is-the-stale-plan-conflict
schedules#a-backfill-plan-whose-action-times-are-an | departure | schedules-backfill-takes-three-days-at-most
schedules#a-backfill-still-applying | departure | schedules-backfill-progress-counts-listed-runs
schedules#an-action-held-back-by-a-capability-result | match
schedules#failing-schedule | match
schedules#schedule-next-run | departure | schedules-next-run-is-said-once-in-one-sentence
schedules#deleted-schedule | match
batches#layout | departure | schedule-and-batch-titles-name-their-kind, batches-operation-is-said-once, batches-stacked-progress-tracks-are-one-length, batches-list-describes-each-job, batches-start-opener-is-left-out-of-an-empty-list, batches-write-receipt-sits-under-the-facts, batches-form-descriptions-sit-under-their-labels, batches-rate-is-fixed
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
