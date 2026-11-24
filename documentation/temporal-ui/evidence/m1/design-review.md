# M1 design review

Each verdict comes from a side-by-side comparison of the shipped page, captured from the merged head, with the prototype at the same width and colour scheme (1280 light and 390 dark), plus the reviewers' per-route comparisons. The eleven rows that had no verdict were captured from the stubbed app at HEAD (390x844 touch and 1280x800, light and dark) beside the prototype build and read side by side. The capture is under the coordinator's scratchpad `ui-build/m1-evidence/` (`sheets/` holds the app and prototype pair for each row).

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
namespaces#layout | departure | example-controls-removed
namespaces#listing-needs-a-connection-level-grant-you-do | departure | namespaces-states-not-drawn
namespaces#a-namespace-being-deleted | match
nexus-endpoints#layout | departure | example-controls-removed
clusters#layout | departure | example-controls-removed
clusters#a-peer-that-is-connected-but-not-replicating | match
command-journal#layout | departure | example-controls-removed
command-journal#a-workflow-start-whose-receipt-is-unconfirmed-because | departure | journal-host-receipt-time-not-recorded
command-journal#an-unknown-outcome-that-must-be-reconciled-before | match
command-journal#a-rejected-update-which-leaves-no-event-anywhere | match
command-journal#workflow-updates-and-batch-starts-and-stops-have | match
connections#a-result-per-proposed-call-up-to-20 | match | 15 of at most 20 calls with the nothing-was-sent caption; the missing Register a namespace row is the accepted excluded-command:namespace.register
connections#advertises-schedules | match | Schedules rows read Advertises Schedules in the server column
connections#does-not-advertise-schedules | match | Schedules rows read Does not advertise Schedules; the prototype draws only the advertising case
namespaces#a-deletion-plan-that-expired-or-whose-namespace | match | expired failure callout and Prepare a new plan match; the unproven check steps are not drawn (plan-review-checks-shown-only-as-proven)
namespaces#an-action-held-back-by-a-capability-result | match | callout gives the reason and the held Review delete is disabled; the app holds only the named namespace
nexus-endpoints#an-update-rejected-because-the-endpoint-version-changed | match | changed-state callout with CONFLICT, not-dispatched and Prepare a new plan matches
clusters#a-server-whose-cluster-cursor-repeats-which-the | match | the prototype does not draw this state; the app keeps the first page behind a warning callout in the same style as the other warnings and offers no retry
command-journal#an-observation-that-matches-the-request-without-proving | match | the Temporal shows now callout says it does not prove this request caused it
command-journal#a-host-with-no-receipt-directory-so-starts | match | receipts-not-configured callout, Kept by this app badges and no inspect control
command-journal#receipts-not-configured | match | same capture as the no receipt directory row
command-journal#reconcile-observation-not-proof | match | same capture as the observation row
```
