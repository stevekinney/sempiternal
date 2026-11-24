# M1 design review

Each verdict comes from a side-by-side comparison of the shipped page, captured from the merged head, with the prototype at the same width and colour scheme (1280 light and 390 dark), plus the reviewers' per-route comparisons. Rows with no verdict were not compared in any capture and are left open on purpose.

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
```
