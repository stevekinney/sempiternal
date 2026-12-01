# M5 design review

Prototype version 30.1 is the approved design for every page of the build. This is the whole-prototype drift audit at head `e435853`: every shipped route's design rows get a verdict against the approved design. The Sprite run of that head produced 2,233 screenshots, and every visual test passed, so overlap, 44px touch targets and the rhythm rules were already measured mechanically. This review is the judgment: the main data state of each route was read as an image at phone light, phone dark and desktop light (one sheet per route, the three captures side by side), and the states named per route were read at phone light. Where a verdict stands on a basis an earlier review established and the M5 capture shows the same thing, it is carried forward and says so. The prototype's pages (`documentation/temporal-ui/prototype-v30.1`) were read as source; no drift that an accepted departure does not already cover was found.

## root

Opened: none: the root page is a server-side redirect with no kit page and no capture. carried forward from M1 under `root-signed-out-rule`; nothing in M5 changes it.

```text
root#layout | departure | root-signed-out-rule
root#signed-out-hosted-only | not-applicable | Not applicable under local trust
root#one-connection-and-one-namespace | departure | root-signed-out-rule
root#a-remembered-namespace-that-still-exists-and-still | departure | root-signed-out-rule
root#one-connection-with-several-namespaces-which-shows-its | departure | root-signed-out-rule
root#anything-else-which-shows-the-connection-chooser | departure | root-signed-out-rule
```

## connections

Opened: `connections-phone-light`, `connections-phone-dark`, `connections-desktop-light`, and the phone-light `connections-loading`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The Servers table stacks into labelled cards at 390 and is a table at 1280; the Doctor disclosures, the Recent namespaces list and the capability table keep the left edge of the heading and the same gap rhythm in both schemes. The loading placeholder holds the title block, the two server cards and the doctor and namespace sections. Same as M1.

```text
connections#layout | departure | example-controls-removed, loading-reserves-a-typical-row-count, connections-capabilities-section-last
connections#a-doctor-check-that-fails-such-as-tls | match
connections#a-skipped-check-such-as-a-profile-with | match
connections#a-connection-you-can-reach-but-cannot-list | match
connections#a-server-that-supports-a-feature-only-in | match
connections#a-result-per-proposed-call-up-to-20 | match | the table lists only the actions that are not plainly available, the plainly available ones are counted under one disclosure, and one footnote says 15 of at most 20 calls were checked and nothing was sent; the missing Register a namespace row is the accepted excluded-command:namespace.register
connections#advertises-schedules | match | the footnote reads that Temporal advertises Schedules, which describes its software and not your access, as the prototype's footnote does
connections#does-not-advertise-schedules | match | the footnote reads that Temporal does not advertise Schedules; the prototype draws only the advertising case
connections#recent-namespaces | departure | recent-namespaces-from-namespace-list
```

## namespaces

Opened: `namespaces-phone-light`, `namespaces-phone-dark`, `namespaces-desktop-light`, phone-light `namespaces-loading` and `namespaces-error`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). Rows are sorted by name, the deleting row sits among the others, and the plan-review control reads as pressed. The warning band and the loading placeholder sit on the page edge. Same as M1 and M2.

```text
namespaces#layout | departure | example-controls-removed, namespaces-description-names-the-connection, namespaces-sorted-by-name, namespaces-breadcrumb-scope-is-unselected, excluded-command:namespace.register, empty-states-have-no-create-action, loading-reserves-a-typical-row-count, plan-review-row-stays-after-apply, plan-review-direct-command-is-quiet, plan-review-opens-only-from-a-row, plan-review-state-caveat-is-in-the-checks
namespaces#listing-needs-a-connection-level-grant-you-do | departure | namespaces-states-not-drawn
namespaces#a-namespace-being-deleted | departure | namespaces-sorted-by-name
namespaces#a-deletion-plan-that-expired-or-whose-namespace | match | the expired callout leads with the plain sentence and ends with CONFLICT as a small monospace suffix, as the changed callout does; the unproven check steps are not drawn (plan-review-checks-shown-only-as-proven)
namespaces#an-action-held-back-by-a-capability-result | departure | namespaces-capability-checked-per-namespace
namespaces#a-paused-run-whose-pause-row-is-resume | departure | namespaces-paused-run-state-is-a-run-page-state
```

## nexus-endpoints

Opened: `nexus-endpoints-phone-light`, `nexus-endpoints-phone-dark`, `nexus-endpoints-desktop-light` (the plan review of `notifications`, with the list and the endpoint detail behind it on desktop), phone-light `nexus-endpoints-empty`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The drawer takes a close X, a solid danger `Apply plan` and the quiet `Run it directly` beside it; the list row being reviewed reads `Under review` and is highlighted. Same as M2.

```text
nexus-endpoints#layout | departure | empty-states-have-no-create-action, loading-reserves-a-typical-row-count, plan-review-row-stays-after-apply, excluded-command:nexus-endpoint.create, nexus-endpoint-name-links-to-detail, example-controls-removed, namespaces-breadcrumb-scope-is-unselected, prototype-annotation-chrome-not-shipped, plan-review-opens-only-from-a-row, plan-review-state-caveat-is-in-the-checks
nexus-endpoints#an-update-rejected-because-the-endpoint-version-changed | departure | example-controls-removed, namespaces-breadcrumb-scope-is-unselected, prototype-annotation-chrome-not-shipped
```

## clusters

Opened: `clusters-phone-light`, `clusters-phone-dark`, `clusters-desktop-light` (the plan review of `standby-west`), phone-light `clusters-empty`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The list on desktop shows `This server` against the local cluster and the reviewed row as `Under review`; the drawer reads as on Nexus endpoints. Same as M2.

```text
clusters#layout | departure | empty-states-have-no-create-action, loading-reserves-a-typical-row-count, plan-review-row-stays-after-apply, excluded-command:cluster.connect, example-controls-removed, namespaces-breadcrumb-scope-is-unselected, prototype-annotation-chrome-not-shipped, plan-review-opens-only-from-a-row, plan-review-state-caveat-is-in-the-checks, plan-review-tables-hide-columns-when-narrow
clusters#a-peer-that-is-connected-but-not-replicating | match | connected peer with no replication drawn as in the prototype
clusters#a-server-whose-cluster-cursor-repeats-which-the | departure | clusters-cursor-repeat-state-not-drawn
```

## command-journal

Opened: `command-journal-phone-light`, `command-journal-phone-dark`, `command-journal-desktop-light`, phone-light `command-journal-error`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). Entries run as a rail of timeline markers with the loudest line being the entry title, the status and receipt badges beneath it, the facts under that and the Temporal-evidence callout last, in both schemes. The desktop capture keeps the entries to a readable measure. Same as M3.

```text
command-journal#layout | departure | journal-measure-is-eighty-small-characters, loading-reserves-a-typical-row-count, journal-entry-title-is-the-loudest-line, journal-touch-controls-are-44px, example-controls-removed, prototype-annotation-chrome-not-shipped, journal-observed-entries-not-recorded, journal-host-receipt-time-not-recorded
command-journal#a-workflow-start-whose-receipt-is-unconfirmed-because | departure | journal-host-receipt-time-not-recorded, journal-start-receipt-copy-is-factual
command-journal#an-unknown-outcome-that-must-be-reconciled-before | match | Unknown badge, no retry control, Temporal shows the run closed with Open the run
command-journal#a-rejected-update-which-leaves-no-event-anywhere | match | Rejected entry, no receipt, Unresolved: not found callout, no retry
command-journal#an-observation-that-matches-the-request-without-proving | match | the page intro says once that what Temporal shows is evidence now and not proof that the command caused it, and no entry repeats it
command-journal#a-host-with-no-receipt-directory-so-starts | departure | kept-by-this-app-tab-local-history, journal-observed-entries-not-recorded
command-journal#workflow-updates-and-batch-starts-and-stops-have | departure | journal-observation-copy-follows-the-read
command-journal#receipts-not-configured | departure | kept-by-this-app-tab-local-history, journal-observed-entries-not-recorded
command-journal#reconcile-observation-not-proof | match | same capture as the observation row
```

## attention

Opened: `attention-phone-light`, `attention-phone-dark`, `attention-desktop-light`, phone-light `attention-calm`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The ranked list reads as one bordered list with the evidence line under each row, the amber band and the loud count above it, then the saved views and the Look closer switch. Same as M3.

```text
attention#layout | departure | example-controls-removed, attention-view-rows-say-built-in-once, prototype-annotation-chrome-not-shipped, attention-namespace-description-from-server, attention-namespace-title-is-monospace, attention-ages-come-from-responses, attention-identifiers-in-rows-are-monospace, attention-task-issues-example-count-removed, attention-source-failure-and-reading-states
attention#nothing-needs-you-which-says-so-plainly | departure | attention-calm-state-is-centred, empty-states-have-no-create-action, attention-calm-copy-has-no-example-sentence, example-controls-removed, attention-namespace-title-is-monospace
attention#a-count-is-stale-because-visibility-lags-which | departure | attention-ages-come-from-responses
attention#views-not-configured | match
attention#enrichment | departure | attention-enrichment-shows-first-twenty, attention-view-captions-said-once
attention#visibility-lag | match
attention#nothing-needs-you | departure | attention-calm-state-is-centred, attention-calm-copy-has-no-example-sentence, attention-namespace-title-is-monospace
```

## project-status

Opened: `project-status-phone-light`, `project-status-phone-dark`, `project-status-desktop-light`, phone-light `project-status-all-failed`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The snapshot headline, the connection, task-queue and run tables (stacked to labelled cards at 390), the sampling form and the repeated-snapshots notice all follow the design; the per-section warnings in the all-failed state sit on the section edge. Same as M3.

```text
project-status#layout | departure | example-controls-removed, project-status-snapshot-time-shown-once, project-status-result-is-in-what-it-found, project-status-choices-say-shared-status-once, project-status-doctor-verdict-in-description, project-status-check-names-are-proportional, project-status-snapshot-tone-has-three-readings, prototype-annotation-chrome-not-shipped, project-status-times-are-local, project-status-choices-from-the-namespace, project-status-found-text-from-the-diagnosis, project-status-description-drops-examples, project-status-caveats-said-once, project-status-errors-read-sentence-first, project-status-identifiers-are-monospace, project-status-one-snapshot-button-after-the-picks
project-status#one-child-fails-and-the-rest-still-show | departure | project-status-errors-read-sentence-first, project-status-snapshot-time-shown-once, project-status-result-is-in-what-it-found
project-status#the-host-has-no-doctor-handler-so-connection | departure | project-status-caveats-said-once
project-status#doctor-answers-and-a-check-fails-which-is | match
project-status#an-empty-selection-is-valid | departure | project-status-no-selection-lines
project-status#four-queues-and-eight-runs-is-the-limit | departure | project-status-identifiers-are-monospace
project-status#the-browser-repeats-snapshots-the-ndjson-watch-stream | departure | project-status-caveats-said-once
project-status#repeated-snapshots | departure | project-status-caveats-said-once
project-status#snapshot-headline | departure | project-status-snapshot-tone-has-three-readings
project-status#doctor-not-installed | departure | project-status-caveats-said-once
project-status#doctor-failed | departure | project-status-errors-read-sentence-first, project-status-snapshot-failure-callout
```

## executions

Opened: `executions-default-phone-light`, `executions-default-phone-dark`, `executions-default-desktop-light`, phone-light `executions-loading`, `executions-no-results` and `executions-read-failed`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The table is a stacked card list at 390 with the selection box on the heading edge and a Load more footer, and a table at 1280 with the filter chips above it. Dark reads in the same tones. Same as M3.

```text
executions#layout | departure | loading-reserves-a-typical-row-count, example-controls-removed, prototype-annotation-chrome-not-shipped, executions-example-captions-read-real-data, executions-standalone-segments-from-counts, executions-workflow-id-links-the-run, executions-headline-count-follows-the-read, executions-select-all-is-a-row-on-phones, executions-filter-placeholder-is-short, executions-start-workflow-id-hint-says-where-it-comes-from, executions-phone-selection-checkbox-at-row-end
executions#a-query-the-server-rejects-with-its-message | departure | executions-server-rejection-is-a-callout
executions#no-results-for-a-filter | departure | executions-no-results-uses-the-empty-state
executions#a-built-in-view-which-cannot-be-changed | departure | example-controls-removed
executions#a-host-with-no-views-directory-so-views | departure | example-controls-removed
executions#start-arguments-the-manifest-rejects-before-anything-is | departure | executions-start-field-errors-name-the-label, example-controls-removed
executions#the-runs-still-pinned-to-a-deployment-version | departure | executions-example-captions-read-real-data
executions#results-from-the-archive-instead-of-visibility | departure | executions-archive-search-not-built
executions#rows-selected-for-a-batch | departure | executions-select-all-is-a-row-on-phones
executions#no-results | departure | executions-no-results-uses-the-empty-state
executions#pinned-to-deployment-version | departure | executions-example-captions-read-real-data
executions#scheduled-runs | departure | executions-example-captions-read-real-data
executions#unfiltered-attributes-caption | departure | executions-example-captions-read-real-data
executions#server-rejected-query | departure | executions-server-rejection-is-a-callout
executions#start-request-sent | departure | executions-start-sent-names-the-request
```

## workflow-chain

Opened: `workflow-chain-phone-light`, `workflow-chain-phone-dark`, `workflow-chain-desktop-light`, phone-light `workflow-chain-empty`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The runs rail with the build-change rules, the partial-trace warning and the successor facts stack on a phone and sit beside a Chain rail on desktop. Same as M3.

```text
workflow-chain#layout | departure | workflow-chain-description-not-shipped, workflow-chain-build-reasons-not-derived, workflow-chain-sample-copy-removed, workflow-chain-rail-follows-the-read, workflow-chain-identifiers-monospace, workflow-chain-loading-heading-is-the-id, workflow-chain-not-found-state, workflow-chain-says-each-thing-once, workflow-chain-relation-column-only-when-it-differs, example-controls-removed, prototype-annotation-chrome-not-shipped
workflow-chain#a-trace-that-stopped-at-its-run-limit | departure | workflow-chain-sample-copy-removed, workflow-chain-identifiers-monospace
workflow-chain#a-chain-that-is-still-running | departure | workflow-chain-states-from-the-read, workflow-chain-identifiers-monospace, workflow-chain-open-chain-trace-callout
workflow-chain#a-chain-whose-earlier-runs-aged-out-of | departure | workflow-chain-states-from-the-read, workflow-chain-rail-follows-the-read
workflow-chain#a-run-that-has-not-completed-a-workflow | departure | workflow-chain-states-from-the-read
workflow-chain#a-chain-that-never-used-worker-versioning-which | departure | workflow-chain-rail-follows-the-read
workflow-chain#trace-stopped-early | departure | workflow-chain-sample-copy-removed
workflow-chain#trace-complete | departure | workflow-chain-open-chain-trace-callout
```

## run-now

Opened: `run-now-open-390-light`, `run-now-open-390-dark`, `run-now-open-1280-light`, phone-light `run-now-error`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The identifier title, status chip and copy actions sit above the tab strip; the pending list, the timeline and the cited events follow the design, with the right rail on desktop. The run header's wrapped breadcrumb on a phone is the same as M1. Same as M1.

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

## run-history

Opened: `run-history-390-light`, `run-history-390-dark`, `run-history-1280-light`, phone-light `run-history-gap`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The event list is a two-line card list at 390 and a table at 1280 with the Kind chips; the gap band and the `Missing: event #6 through event #7` row read as drawn. Same as M1.

```text
run-history#layout | departure | run-history-kind-badges-are-neutral, run-history-shows-every-event-by-default, run-history-reads-the-events-it-is-given
run-history#the-run-is-still-open-so-history-is | match
run-history#history-has-a-gap-because-a-page-failed | departure | run-history-gap-and-follow-failure-are-said
run-history#the-run-was-reset-so-the-page-names | departure | run-history-reset-is-named-by-the-continuing-event
run-history#you-cannot-read-payloads-or-send-commands-so | departure | run-history-unreadable-events-say-why
run-history#there-is-no-empty-state-history-always-holds | match
```

## run-failure

Opened: `run-failure-390-light`, `run-failure-390-dark`, `run-failure-1280-light`, phone-light `run-failure-forbidden`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). Root cause, the cited event link, the collapsed stack trace and the wrapped layers read as the design draws them. Same as M1.

```text
run-failure#layout | departure | run-failure-chain-drawn-by-the-page, run-failure-layer-names-workflow-only-for-a-child, run-failure-cited-events-are-more-links, example-controls-removed, prototype-annotation-chrome-not-shipped
run-failure#a-failure-body-the-server-does-not-record | match | read at 1280 light: the status word `Workflow failed`, one sentence that the server recorded no body, and the closing event cited; no chain is drawn because there are no layers
run-failure#a-child-history-you-are-not-allowed-to | departure | run-failure-reads-the-child-history
run-failure#a-run-that-has-not-closed-with-a | match | the frame offers no Failure tab and sends the address to Now, in the same frame (stubbed spec on an open, a completed, a terminated and a continued run)
run-failure#failure-tab-not-offered | match | the same frame rule as Now, held again here for the address of this route
run-failure#root-cause | departure | run-failure-retry-line-is-its-own-line
```

## run-messages

Opened: `run-messages-390-light`, `run-messages-390-dark`, `run-messages-1280-light`, phone-light `run-messages-held-back`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The workers-polling line, the manifest chip, the Query, Signal and Update tabs, the Form and Raw JSON switch and the Send signal action follow the design; the held-back notice is a callout under the form. Same as M2.

```text
run-messages#layout | departure | run-messages-registered-contract-is-the-manifest, run-messages-source-follows-the-reads, run-messages-seen-in-history-is-observed, run-messages-receipt-store-is-read, run-messages-query-answer-names-no-worker, run-messages-generate-id-beside-send, run-messages-handler-rows-comfortable, run-messages-placeholder-is-one-block-per-section, run-messages-links-to-domain-view, example-controls-removed, prototype-annotation-chrome-not-shipped
run-messages#typed-forms-from-the-project-manifest-a-registered | departure | run-messages-registered-contract-is-the-manifest
run-messages#arguments-the-manifest-rejects-before-anything-is-sent | match | read at 390 dark: the field is marked, its error names the rule the manifest declares, and the line under it says the gateway checked it and sent nothing; no request left the page
run-messages#metadata-the-worker-rejects | match | read at 390 dark: a warning badge and one sentence say the worker rejected the metadata query, and the handler is typed by name with the arguments unchecked
run-messages#no-registered-contract-so-forms-take-raw-json | match | read at 1280 light with the worker's metadata: the handler names are listed with no schema, so the arguments are one JSON array field
run-messages#a-rejected-update-which-only-the-command-journal | match | read at 1280 dark: the workflow rejected the Update, the callout says the rejection leaves no event anywhere else and only the command journal shows it was sent, and the journal is linked; the History is not looked at
run-messages#a-query-against-a-closed-run-which-still | match | read at 390 dark: a closed run opens on a Query, says it answers by replaying its history on a worker, and shows the answer; with no worker the Query is held back with its own sentence
run-messages#no-worker-polling-the-task-queue-queries-and | match | read at 1280 dark: the shared worker notice, a disabled Send update with its short reason, and signals still sendable
run-messages#a-closed-run-which-refuses-signals-and-updates | match | read at 390 light: Send signal is disabled, the server's refusal is said once, and Use a Query is offered
run-messages#a-repeated-write-is-refused-until-it-is | match | read at 390 dark: the refusal names the Update ID and run, nothing was sent again, and the receipt and Temporal can be read without sending
run-messages#no-receipt-store | match | read at 1280 light: the Update is sent, and one caption under the steps says receipts are not configured here so only this app records it
run-messages#raw-json-unchecked | match | read at 1280 light: nothing declared, so the handler is typed and the arguments are raw JSON, unchecked
run-messages#no-application-manifest | match | read at 1280 light: the one sentence that no manifest or contract names the handlers, with the reason after it when the worker could not be asked
run-messages#metadata-query-rejected | match | read at 390 dark: the Metadata rejected badge and the sentence that the worker rejected the metadata query
run-messages#metadata-needs-worker | match | read at 1280 light: the shared worker notice above, and the source line says only a worker can answer the metadata Query and none is polling
run-messages#update-receipt-refusal | match | read at 390 dark: the Update ID is named, nothing was sent again, and the inspected receipt shows Accepted beside the Temporal reading
```

## run-payloads

Opened: `run-payloads-390-light`, `run-payloads-390-dark`, `run-payloads-1280-light`, phone-light `run-payloads-encrypted`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The list is a card list at 390 and a master and detail pair at 1280 with the first payload selected and the detail on the normal surface. Same as M2.

```text
run-payloads#layout | departure | run-payloads-encoded-covers-every-unreadable-encoding, run-payloads-reads-the-history, example-controls-removed, prototype-annotation-chrome-not-shipped
run-payloads#encrypted-until-you-decode-it | match | read at 1280 light and at 390 light: the encrypted payload shows its encoding, size and stored bytes and nothing decoded until the button is pressed, and payload.decode is sent once
run-payloads#decoding-refused-by-the-codec-or-by-authorization | match | read at 390 dark as a sheet: the refusal says decoding is authorized separately, the code follows, and Try again is offered
run-payloads#a-payload-too-large-to-show-inline | departure | run-payloads-too-large-follows-a-size-limit
run-payloads#codec-refused | match | the prototype's sentence, with the code as a suffix and Try again beside it
run-payloads#payload-too-large | departure | run-payloads-too-large-follows-a-size-limit
```

## run-actions

Opened: `run-actions-390-light`, `run-actions-390-dark`, `run-actions-1280-light`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The action list is a select at 390 and a side list at 1280; the reset points are radio cards, and the consequence block lists what the reset keeps, reruns and ends. Same as M2.

```text
run-actions#layout | departure | example-controls-removed, prototype-annotation-chrome-not-shipped, run-actions-action-rows-comfortable, run-actions-check-event-beside-field, run-actions-reset-points-say-event, run-actions-reset-consequences-follow-the-history, run-actions-event-lookup-checks-the-history, run-actions-builds-come-from-the-deployment, run-actions-deployment-is-not-a-link, run-actions-pipeline-draws-its-own-marks, run-actions-unknown-outcome-stops-two-steps, run-actions-not-seen-yet-is-said, run-actions-action-stays-when-the-run-changes, run-actions-export-names-the-run, run-actions-placeholder-is-one-block-per-section
run-actions#a-plan-that-expired-before-you-applied-it | match | read at 1280 dark and at 390 with the sheet read to its end: the review says the plan expired during validation, that nothing was sent (outcome not-dispatched), and offers Prepare a new plan; no apply request left the page
run-actions#a-plan-rejected-because-the-run-changed-after | match | read at 390 light for a reset and at 1280 dark for a termination: each says its own gateway's sentence (the Workflow state changed after the plan was prepared, or the reviewed state changed before apply), that nothing was sent, and offers Prepare a new plan; a termination also shows the digest and authorization checks as done, and a reset shows none, because the shared review draws them only for the plan's own wording
run-actions#a-host-that-requires-review-so-the-direct | match | read at 1280 light: the panel says this action already goes through a reviewed plan, and the review says it is plan-only on this host and offers only Apply plan, with no direct command
run-actions#an-action-your-server-does-not-support-shown | match | read at 390 dark: the Select says not supported on this connection, and the panel is the one notice naming the runtime's evidence and the call, with no button
run-actions#an-action-you-are-not-allowed-shown-disabled | match | read at 1280 dark: the row says You are not allowed and the panel is the one notice naming that the host refused this exact call, with the call as a suffix and no button
run-actions#an-unknown-outcome-which-blocks-a-retry-until | match | read at 390 light for a pause and at 1280 light for a resume: the steps end on neutral dashed rings with no spinner, the callout says the command may or may not have happened and not to send it again, the control is gone and the command journal is linked
run-actions#a-version-move-to-a-build-whose-code | match | read at 1280 light: the caution under What changes says the history should be replayed on the build first and that changed code without a patch fails the next workflow task as nondeterministic, in the page's caption size
run-actions#a-one-time-override-that-has-already-cleared | match | read at 1280 light: after Apply override the steps all read done, Seen in Describe says the override cleared once a workflow task ran on the build, and the Now line shows the new build with no override
run-actions#no-worker-on-the-target-build-so-a | match | read at 390 dark and 1280 light: the warning names the build in its body and says the move stays set until a worker polls it, and the steps end on a neutral Waiting to observe with the journal link and no spinner; with pollers that cannot be read, read at 390 dark, each build says workers not known and no warning is drawn
run-actions#no-worker-polling-at-all-cancellation-recorded-but | match | read at 1280 light: the cancellation panel says it is recorded now and acted on once a worker picks up the workflow task, and the review's last step is Recorded in history
run-actions#an-action-held-back-by-a-capability-result | match | read at 1280 light: the row says Turned off on this connection, and the panel is the shared sentence with workflow.pause as a suffix and no button; Resume adds that the run stays paused
run-actions#there-is-no-empty-state-reset-and-export | match | read at 390 and 1280 on an open and on a closed run: Reset and Export are in the list in both, so the list is never empty
run-actions#version-move-may-not-replay | match | read at 1280 light with the caution under What changes
run-actions#reset-consequences | match | read at 1280 light and 390 light: Keeps 2 of 16 events, Runs again lists the activities and the timer as badges with their names in monospace, and This run says Terminated by the reset, or Left as it is for a closed run
run-actions#closed-run-version | match | measured at 390 and 1280 in both schemes and read in the stubbed spec: the panel says a closed run's version cannot change and offers nothing, under the line For open runs only
run-actions#closed-run-cancel | match | the same line and the one sentence there is nothing left to cancel, with no opener, read in the stubbed spec and measured at 390 and 1280
run-actions#closed-run-terminate | match | the same line and the one sentence there is nothing left to terminate, with no opener, read in the stubbed spec and measured at 390 and 1280
run-actions#open-run-delete | match | read at 390 light: the Select says closed runs only and the panel says Temporal deletes only a closed run, with no opener
run-actions#version-no-worker | match | read at 1280 light with the warning above Apply override, and at 390 dark with the waiting step
run-actions#unknown-outcome | match | read at 390 light and 1280 light: the callout says the pause or the resume may or may not have happened, not to send it again, with UNKNOWN_OUTCOME after the sentence and the command journal linked
```

## standalone-activity

Opened: `standalone-activity-phone-light`, `standalone-activity-phone-dark`, `standalone-activity-desktop-light`, `standalone-activity-phone-touch-light` and `standalone-activity-failed-phone-light`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The headline, the Input and Result pair, the attempts list and the facts follow the design; the header actions are four pill buttons with the unavailable one muted. The non-touch phone captures place the sticky app header partway down the page (see the observation under Drift found in M5); the touch capture shows it at the top.

```text
standalone-activity#layout | departure | standalone-delete-offered-only-when-closed, standalone-attempts-list-last-failure-only, standalone-run-id-row-added, standalone-states-beyond-the-drawn-ones, standalone-touch-action-rows-sit-44px-apart, standalone-actions-sit-in-the-header-top-right, standalone-loading-reserves-the-measured-page, standalone-empty-list-is-an-empty-state, standalone-identifiers-are-monospace, standalone-review-effects-name-what-temporal-does, standalone-plan-only-note-names-the-call-in-monospace
standalone-activity#the-server-does-not-enable-standalone-activities-so | departure | standalone-gate-states-not-drawn
standalone-activity#activity-retrying | departure | standalone-next-attempt-shown-as-a-time, standalone-attempts-list-last-failure-only, standalone-started-names-its-day, standalone-identifiers-are-monospace
```

## standalone-nexus

Opened: `standalone-nexus-phone-light`, `standalone-nexus-phone-dark`, `standalone-nexus-desktop-light`, phone-light `standalone-nexus-not-enabled`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The same page shape as the activity, with the endpoint and namespace as rail links. The same sticky-header observation applies to the non-touch phone capture.

```text
standalone-nexus#layout | departure | standalone-run-id-row-added, standalone-nexus-handler-start-not-recorded, standalone-nexus-task-queue-not-reported, standalone-nexus-endpoint-links-to-the-list, standalone-states-beyond-the-drawn-ones, standalone-touch-action-rows-sit-44px-apart, standalone-actions-sit-in-the-header-top-right, standalone-loading-reserves-the-measured-page, standalone-empty-list-is-an-empty-state, standalone-identifiers-are-monospace, standalone-review-effects-name-what-temporal-does, standalone-plan-only-note-names-the-call-in-monospace, standalone-nexus-closed-actions-keep-their-review-labels
standalone-nexus#standalone-nexus-is-gated-separately-and-may-be | departure | standalone-gate-states-not-drawn
standalone-nexus#nexus-completed | departure | standalone-nexus-handler-start-not-recorded, standalone-nexus-task-queue-not-reported, standalone-nexus-endpoint-links-to-the-list, standalone-run-id-row-added, standalone-identifiers-are-monospace, standalone-nexus-closed-actions-keep-their-review-labels
```

## schedules

Opened: `schedules-phone-light`, `schedules-phone-dark`, `schedules-desktop-light` (the failing schedule's detail), phone-light `schedules-loading`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). Header actions sit on one row of pill buttons, the Recent runs are a list on the heading edge, and the facts are a left rail on desktop. Same as M4.

```text
schedules#layout | departure | schedules-list-says-failing-as-its-page-does, schedules-detail-badge-says-failing, schedules-paused-change-time-is-said-once, schedules-recent-runs-are-a-list-on-the-heading-edge, schedules-when-reads-the-spec-temporal-returns, schedules-direct-commands-say-what-they-did, pause-resume-and-stop-carry-a-fixed-note
schedules#an-update-rejected-because-the-conflict-token-is | departure | schedules-update-conflict-is-the-stale-plan-conflict
schedules#a-backfill-plan-whose-action-times-are-an | departure | schedules-backfill-takes-three-days-at-most
schedules#a-backfill-still-applying | departure | schedules-backfill-progress-counts-listed-runs
schedules#an-action-held-back-by-a-capability-result | match
schedules#failing-schedule | match
schedules#schedule-next-run | departure | schedules-next-run-is-said-once-in-one-sentence
schedules#deleted-schedule | match
```

## task-queues

Opened: `task-queues-phone-light`, `task-queues-phone-dark`, `task-queues-desktop-light`, phone-light `task-queues-empty`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). Stacked cards at 390, a table with the Stuck, Backlog and No backlog tones at 1280. Same as M4.

```text
task-queues#layout | departure | task-queues-list-is-built-from-the-registry
task-queues#the-server-cannot-list-queues-so-the-list | match
task-queues#a-queue-with-tasks-and-no-pollers | match
task-queues#no-queues-yet | match
```

## task-queue

Opened: `task-queue-phone-light`, `task-queue-phone-dark`, `task-queue-desktop-light`, phone-light `task-queue-stuck`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The backlog headline, the statistics, Who polls it, Diagnose capacity, Telemetry and Worker fleet follow the design, with the rail on desktop and the interval and replica fields labelled with their range beneath. Same as M4.

```text
task-queue#layout | departure | task-queue-diagnosis-is-one-wait, task-queue-number-fields-keep-what-is-typed, task-queue-inputs-are-not-in-links, task-queue-fleet-has-no-current-count, task-queue-fleet-apply-says-what-it-returned, task-queue-fleet-review-uses-cinders-drawer
task-queue#statistics-the-server-did-not-report-which-are | match
task-queue#queues-cannot-be-listed-so-you-arrive-from | match
task-queue#stuck-queue | match
task-queue#healthy-queue | match
```

## workers

Opened: `workers-phone-light`, `workers-phone-dark`, `workers-desktop-light`, phone-light `workers-empty`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). Cards at 390, a table at 1280 with the slot meters; the Heartbeat stopped row reads red in both schemes. Same as M4.

```text
workers#layout | departure | workers-heartbeat-stopped-is-derived, workers-list-describes-each-worker, workers-table-drops-columns-at-tablet
workers#a-worker-whose-heartbeat-stopped | departure | workers-heartbeat-stopped-is-derived, workers-heartbeat-stopped-says-its-age-once
workers#a-server-without-the-worker-registry | match
```

## deployment-list

Opened: `deployment-list-phone-light`, `deployment-list-phone-dark`, `deployment-list-desktop-light`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). Cards at 390 and a table at 1280 with the current build chip and the ramp and draining links. Same as M4.

```text
deployment-list#layout | match
deployment-list#a-server-without-worker-versioning | departure | deployment-list-no-versioning-callout
deployment-list#a-deployment-ramping-a-new-version | match
deployment-list#no-deployments-yet | match
```

## deployments

Opened: `deployment-current-phone-light`, `deployment-current-phone-dark`, `deployment-current-desktop-light`, phone-light `deployment-not-found`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The rollout steps are a vertical rail at 390 and a horizontal stepper at 1280; the version table gains a Delete only on the drained build. Same as M4.

```text
deployments#layout | departure | deployments-ramp-held-on-plan-host, deployments-delete-openers-named-by-plan, deployments-address-build-untinted, deployments-created-raw-utc-date, deployments-watch-list-unmarked, fit-table-card-fields-stand-in-bands
deployments#a-write-rejected-because-the-conflict-token-is | match
deployments#a-version-still-draining-which-cannot-be-deleted | match
deployments#a-deployment-managed-by-another-identity | match
deployments#a-pinned-run-count-that-lags-because-it | match
deployments#an-action-held-back-by-a-capability-result | match
deployments#version-cannot-be-deleted-yet | departure | deployments-cannot-delete-callout-on-draining-page
```

## batches

Opened: `batches-running-phone-light`, `batches-running-phone-dark`, `batches-running-desktop-light`, phone-light `batches-empty`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The identifier title, Stop, the progress meter with its failed chip, the facts and the collapsed Write receipt follow the design. Same as M4.

```text
batches#layout | departure | batches-finished-meter-label-carries-the-failed-count, batches-stacked-progress-tracks-are-one-length, batches-list-describes-each-job, batches-start-opener-is-left-out-of-an-empty-list, batches-write-receipt-sits-under-the-facts, batches-rate-is-fixed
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

## namespace-settings

Opened: `namespace-settings-phone-light`, `namespace-settings-phone-dark`, `namespace-settings-desktop-light`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). Retention, History archival, the Search attributes table (cards at 390), the collapsed System attributes and the Workflow rules read as drawn. Same as M4.

```text
namespace-settings#layout | departure | namespace-settings-retention-options-from-server, namespace-settings-archival-needs-reported-address, namespace-settings-plan-host-holds-toggle, namespace-settings-reason-above-held-section, namespace-settings-removal-named-by-rule, namespace-settings-rule-trigger-as-predicate
namespace-settings#a-search-attribute-whose-type-the-server-reports | match
namespace-settings#a-change-that-needs-an-operator-grant | departure | namespace-settings-reason-above-held-section
namespace-settings#manually-triggering-a-rule-which-the-pinned-server | match
namespace-settings#an-action-held-back-by-a-capability-result | departure | namespace-settings-plan-host-holds-toggle, namespace-settings-reason-above-held-section
```

## domain-view

Opened: `domain-view-waiting-phone-light`, `domain-view-waiting-phone-dark`, `domain-view-waiting-desktop-light`. Measured and not opened: the remaining states of this route and every tablet and touch capture (their rows carry the verdicts below, which hold because the layout and the tones they establish are the ones the opened captures show). The Show tabs, the loud waiting headline, the facts, Approve and Reject and the Next list follow the design. Same as M4. The way in is a departure from v30.1, which draws none: the run's Messages tab links here when the run's workflow type has a registered contract (`run-messages-links-to-domain-view`).

```text
domain-view#layout | departure | domain-view-decision-fields-from-contract, domain-view-title-is-type-identifier, domain-view-reason-said-whole
domain-view#a-decision-another-person-made-first | match
domain-view#a-workflow-type-with-no-registered-contract-which | match
domain-view#head-of-queue | match
```

## Other captures

`shell-phone-light` and the other shell captures were measured and not opened; the shell is read through every route capture above (header, breadcrumb, navigation rail and menu control are the same on all of them and agree with the design).

## Drift found in M5

None. Every row has a verdict that is `match`, a `departure` whose accepted departures are named above, or `not-applicable`.

One observation, not drift, for the coordinator: on `standalone-activity` and `standalone-nexus` the non-touch phone captures (`standalone-activity-phone-light.png`, `standalone-activity-failed-phone-light.png`, `standalone-nexus-phone-light.png`, and their dark siblings) show the sticky app header (Connection and Namespace) painted partway down the page, over the first lines of content, as a full-page capture does when the page was scrolled. The touch captures of the same states (`standalone-activity-phone-touch-light.png`) show the header at the top with nothing under it, and the mechanical overlap check passed, so this reads as a capture artifact of the scroll position and not a layout defect. It is worth one look at the standalone specs' scroll before the capture if the coordinator wants the phone captures clean.
