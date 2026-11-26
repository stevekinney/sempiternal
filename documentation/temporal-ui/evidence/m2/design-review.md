# M2 design review

Standalone activity and standalone Nexus operation (workstream M2-D). Each verdict compares the page captured from the stubbed app by the visual project (390x844 touch and 1280x800, light and dark, in the loaded and every state) with prototype version 25 at the same sizes, and the rules in `documentation/temporal-ui/design-rules.md`. The other M2 workstreams add their own rows to this file.

```text
standalone-activity#layout | departure | standalone-delete-offered-only-when-closed, standalone-attempts-list-last-failure-only, standalone-run-id-row-added, standalone-states-beyond-the-drawn-ones, standalone-touch-action-rows-sit-44px-apart, standalone-history-title-is-the-loudest-line, standalone-loading-reserves-the-measured-page, standalone-empty-list-is-an-empty-state, standalone-identifiers-are-monospace, standalone-review-effects-name-what-temporal-does, standalone-plan-only-note-names-the-call-in-monospace
standalone-activity#the-server-does-not-enable-standalone-activities-so | departure | standalone-gate-states-not-drawn
standalone-activity#activity-retrying | departure | standalone-next-attempt-shown-as-a-time, standalone-attempts-list-last-failure-only, standalone-started-names-its-day, standalone-identifiers-are-monospace
standalone-nexus#layout | departure | standalone-run-id-row-added, standalone-nexus-handler-start-not-recorded, standalone-nexus-task-queue-not-reported, standalone-nexus-endpoint-links-to-the-list, standalone-states-beyond-the-drawn-ones, standalone-touch-action-rows-sit-44px-apart, standalone-history-title-is-the-loudest-line, standalone-loading-reserves-the-measured-page, standalone-empty-list-is-an-empty-state, standalone-identifiers-are-monospace, standalone-review-effects-name-what-temporal-does, standalone-plan-only-note-names-the-call-in-monospace, standalone-nexus-closed-actions-keep-their-review-labels
standalone-nexus#standalone-nexus-is-gated-separately-and-may-be | departure | standalone-gate-states-not-drawn
standalone-nexus#nexus-completed | departure | standalone-nexus-handler-start-not-recorded, standalone-nexus-task-queue-not-reported, standalone-nexus-endpoint-links-to-the-list, standalone-run-id-row-added, standalone-identifiers-are-monospace, standalone-nexus-closed-actions-keep-their-review-labels
```
