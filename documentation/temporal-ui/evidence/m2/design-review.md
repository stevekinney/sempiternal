# M2 design review

Prototype version 29.3 is the approved design for every page. This review was checked against v28 and remains valid, because v29.3 changed only the run pages and two shared rules: the 44px touch targets under a coarse pointer, and the one sentence for a call turned off for a connection. Both shared rules are applied app-wide, and the pages this review covers were re-captured at 390 touch and 1280, light and dark, and read after them (the captures are under the coordinator's scratchpad `ui-build/m3-shared/`).

Each verdict compares the page captured from the stubbed app by the visual project (390x844 touch and 1280x800, light and dark, loaded and every state) with prototype v28 at the same sizes, and the rules in `documentation/temporal-ui/design-rules.md`. The verdicts below are the record; the per-round working notes were kept outside the repository and are not part of the evidence. The captures are reproducible: `applications/temporal-ui/tests/visual` writes the app images, and the approved prototype (version 28 of the design) supplies the other side. Where a row was judged more than once across rounds, the last verdict stands.

## Executions (M2-A)

Owner-approved change to prototype v28 (cold review, item 4): the phone segment menu reads `Show: Workflows` where Cinder's `FilterBar` default reads `Status:`. The page sets `segmentsLabel="Show"`, a stubbed phone spec asserts it, and the prototype source already says `Show`.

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

## Attention and Project status (M2-B)

```text
attention#layout | departure | example-controls-removed, attention-view-rows-say-built-in-once, prototype-annotation-chrome-not-shipped, attention-namespace-description-from-server, attention-namespace-title-is-monospace, attention-ages-come-from-responses, attention-identifiers-in-rows-are-monospace, attention-task-issues-example-count-removed, attention-source-failure-and-reading-states
attention#nothing-needs-you-which-says-so-plainly | departure | attention-calm-state-is-centred, empty-states-have-no-create-action, attention-calm-copy-has-no-example-sentence, example-controls-removed, attention-namespace-title-is-monospace
attention#a-count-is-stale-because-visibility-lags-which | departure | attention-ages-come-from-responses
attention#views-not-configured | match
attention#enrichment | departure | attention-enrichment-shows-first-twenty, attention-view-captions-said-once
attention#visibility-lag | match
attention#nothing-needs-you | departure | attention-calm-state-is-centred, attention-calm-copy-has-no-example-sentence, attention-namespace-title-is-monospace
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

## Workflow chain (M2-C)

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

## Standalone activity and standalone Nexus operation (M2-D)

Standalone activity and standalone Nexus operation (workstream M2-D). Each verdict compares the page captured from the stubbed app by the visual project (390x844 touch and 1280x800, light and dark, in the loaded and every state) with prototype v28 at the same sizes, and the rules in `documentation/temporal-ui/design-rules.md`. The other M2 workstreams add their own rows to this file.

The plan review is not a separate design row in the manifest, so it is recorded here. Opening a review on either page now matches prototype v28: the action that opened it reads as a pressed `Cancel under review` (or `Delete under review` on a completed operation) through the shared `ReviewOpener`, as on namespaces, clusters and Nexus endpoints, and is not offered again as if the review were closed. A stubbed spec on each page asserts this.

Shared files this workstream changes outside its own folders, each an integration decision for the merge. `packages/components/src/components/plan-review.svelte` (the plan-only callout title and body, the monospace call, the one-sentence direct-path caveat, coarse-pointer row gap), `packages/components/src/components/state-gate.svelte` (the `section` and `spotlight` placeholder blocks), `applications/temporal-ui/src/lib/shell/cinder-overrides.css` with its budget (3 to 4) and `documentation/temporal-ui/cinder-changes.md` (a payload summary that wraps), and the `clusters` and `nexus-endpoints` plan-only specs, which now assert the callout title and the call in monospace so they keep naming the operation. Every other M2 workstream that edits these files must merge with this branch and re-run the route specs.

```text
standalone-activity#layout | departure | standalone-delete-offered-only-when-closed, standalone-attempts-list-last-failure-only, standalone-run-id-row-added, standalone-states-beyond-the-drawn-ones, standalone-touch-action-rows-sit-44px-apart, standalone-actions-sit-in-the-header-top-right, standalone-loading-reserves-the-measured-page, standalone-empty-list-is-an-empty-state, standalone-identifiers-are-monospace, standalone-review-effects-name-what-temporal-does, standalone-plan-only-note-names-the-call-in-monospace
standalone-activity#the-server-does-not-enable-standalone-activities-so | departure | standalone-gate-states-not-drawn
standalone-activity#activity-retrying | departure | standalone-next-attempt-shown-as-a-time, standalone-attempts-list-last-failure-only, standalone-started-names-its-day, standalone-identifiers-are-monospace
standalone-nexus#layout | departure | standalone-run-id-row-added, standalone-nexus-handler-start-not-recorded, standalone-nexus-task-queue-not-reported, standalone-nexus-endpoint-links-to-the-list, standalone-states-beyond-the-drawn-ones, standalone-touch-action-rows-sit-44px-apart, standalone-actions-sit-in-the-header-top-right, standalone-loading-reserves-the-measured-page, standalone-empty-list-is-an-empty-state, standalone-identifiers-are-monospace, standalone-review-effects-name-what-temporal-does, standalone-plan-only-note-names-the-call-in-monospace, standalone-nexus-closed-actions-keep-their-review-labels
standalone-nexus#standalone-nexus-is-gated-separately-and-may-be | departure | standalone-gate-states-not-drawn
standalone-nexus#nexus-completed | departure | standalone-nexus-handler-start-not-recorded, standalone-nexus-task-queue-not-reported, standalone-nexus-endpoint-links-to-the-list, standalone-run-id-row-added, standalone-identifiers-are-monospace, standalone-nexus-closed-actions-keep-their-review-labels
```
