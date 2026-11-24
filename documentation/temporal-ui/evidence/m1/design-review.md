# M1 design review

Each verdict comes from a side-by-side comparison of the shipped page, captured from the merged head, with the prototype at the same width and colour scheme (1280 light and 390 dark), plus the reviewers' per-route comparisons. The eleven rows that had no verdict were captured from the stubbed app at HEAD (390x844 touch and 1280x800, light and dark) beside the prototype build and read side by side. The capture is under the coordinator's scratchpad `ui-build/m1-evidence/` (`sheets/` holds the app and prototype pair for each row).

The Namespaces, Nexus endpoints, Clusters and Command journal rows were re-verified at 4653e14 against prototype v23 (390 touch and 1280, light and dark) and replace the earlier verdicts. A defect is not a verdict the checker accepts, so the three rows listed under Open defects are left without a line and the check fails on them until the page is fixed. The Root and Connections rows keep their earlier verdicts, because their re-verification report was not available.

```text
root#layout | departure | root-signed-out-rule
root#signed-out-hosted-only | not-applicable | Not applicable under local trust
root#one-connection-and-one-namespace | departure | root-signed-out-rule
root#a-remembered-namespace-that-still-exists-and-still | departure | root-signed-out-rule
root#anything-else-which-shows-the-connection-chooser | departure | root-signed-out-rule
connections#layout | departure | example-controls-removed
connections#a-doctor-check-that-fails-such-as-tls | match
connections#a-skipped-check-such-as-a-profile-with | match
connections#a-connection-you-can-reach-but-cannot-list | match
connections#a-server-that-supports-a-feature-only-in | match
connections#recent-namespaces | departure | recent-namespaces-from-namespace-list
namespaces#layout | departure | example-controls-removed, namespaces-description-names-the-connection, namespaces-sorted-by-name, namespaces-review-delete-label-is-short, namespaces-breadcrumb-scope-is-unselected, excluded-command:namespace.register
namespaces#listing-needs-a-connection-level-grant-you-do | departure | namespaces-states-not-drawn
namespaces#a-namespace-being-deleted | departure | namespaces-sorted-by-name
nexus-endpoints#layout | departure | excluded-command:nexus-endpoint.create, row-action-label-is-short, nexus-endpoint-name-links-to-detail, example-controls-removed, namespaces-breadcrumb-scope-is-unselected, prototype-annotation-chrome-not-shipped
clusters#layout | departure | example-controls-removed, namespaces-breadcrumb-scope-is-unselected, prototype-annotation-chrome-not-shipped
clusters#a-peer-that-is-connected-but-not-replicating | match | connected peer with no replication drawn as in the prototype
command-journal#a-workflow-start-whose-receipt-is-unconfirmed-because | departure | journal-host-receipt-time-not-recorded, journal-start-receipt-copy-is-factual
command-journal#an-unknown-outcome-that-must-be-reconciled-before | match | Unknown badge, no retry control, Temporal shows the run closed with Open the run
command-journal#a-rejected-update-which-leaves-no-event-anywhere | match | Rejected entry, no receipt, Unresolved: not found callout, no retry
connections#a-result-per-proposed-call-up-to-20 | match | 15 of at most 20 calls with the nothing-was-sent caption; the missing Register a namespace row is the accepted excluded-command:namespace.register
connections#advertises-schedules | match | Schedules rows read Advertises Schedules in the server column
connections#does-not-advertise-schedules | match | Schedules rows read Does not advertise Schedules; the prototype draws only the advertising case
namespaces#a-deletion-plan-that-expired-or-whose-namespace | match | expired callout now prints CONFLICT before Nothing was sent, as the changed callout does; the unproven check steps are not drawn (plan-review-checks-shown-only-as-proven)
nexus-endpoints#an-update-rejected-because-the-endpoint-version-changed | departure | plan-review-endpoint-evidence, example-controls-removed, namespaces-breadcrumb-scope-is-unselected, prototype-annotation-chrome-not-shipped
clusters#a-server-whose-cluster-cursor-repeats-which-the | departure | clusters-cursor-repeat-state-not-drawn
command-journal#an-observation-that-matches-the-request-without-proving | match | the Temporal shows now callout says it does not prove this request caused it
command-journal#a-host-with-no-receipt-directory-so-starts | departure | kept-by-this-app-tab-local-history, journal-observed-entries-not-recorded
command-journal#receipts-not-configured | departure | kept-by-this-app-tab-local-history, journal-observed-entries-not-recorded
command-journal#reconcile-observation-not-proof | match | same capture as the observation row
```

## Open defects

- `command-journal#layout`: entry title larger and bolder at 1280, time above the title at 390, 44px stacked controls at 390, Rejected dot tone and a Namespace default meta item differ from the prototype; no accepted departure covers them
- `command-journal#workflow-updates-and-batch-starts-and-stops-have`: after Check the update observation has no Open the run link and the batch-stop observation lacks the separator and the already-finished sentence
- `namespaces#an-action-held-back-by-a-capability-result`: the app adds Applies to: orders. and checked 8:00 AM, and holds only the named namespace where the prototype holds every row; no accepted departure covers it
