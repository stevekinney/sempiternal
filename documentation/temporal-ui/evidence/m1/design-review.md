# M1 design review

Prototype version 29.3 is the approved design for every page. This review was checked against v28 (and, for the first rounds, earlier versions) and remains valid, because v29.3 changed only the run pages and two shared rules: the 44px touch targets under a coarse pointer, and the one sentence for a call turned off for a connection. Both shared rules are applied app-wide, and the pages this review covers were re-captured at 390 touch and 1280, light and dark, and read after them (the captures are under the coordinator's scratchpad `ui-build/m3-shared/`).

Each verdict comes from a side-by-side comparison of the shipped page, captured from the merged head, with the prototype at the same width and colour scheme (1280 light and 390 dark), plus the reviewers' per-route comparisons. The eleven rows that had no verdict were captured from the stubbed app at HEAD (390x844 touch and 1280x800, light and dark) beside the prototype build and read side by side. The capture is under the coordinator's scratchpad `ui-build/m1-evidence/` (`sheets/` holds the app and prototype pair for each row).

The Namespaces, Nexus endpoints, Clusters and Command journal rows were re-verified at 4653e14 against prototype v23 (390 touch and 1280, light and dark). The final round (at the head of this branch) captured every row's app state again, stubbed for all rows and against the live profile for the Root redirect rows, at 390x844 touch and 1280x800 in light and dark, beside the prototype at the same sizes (the prototype rebuilt with the 390px wordmark change). The images are under the coordinator's scratchpad `ui-build/m1-final-round/` (`app-raw/` holds the app captures, `proto/` the prototype, `pairs/` the side-by-side sheets that were read).

The Namespaces, Nexus endpoints and Clusters layout rows were re-verified for the plan review drawer against prototype v28 (version 28 of the design, `preview.html` with the design notes off). The app was captured from the stubbed server with a review open at 390x844 touch, 768x1024 touch, 1000x800 and 1280x800, in light and dark, and read beside the prototype at the same sizes: the bottom sheet at 390 and 768, the panel and the folded page rail at 1000 and 1280, the marked current row and the pressed Under review opener, the title, one-line facts, 32 plus 32 digest and the footer on one line. The images are under the coordinator's scratchpad `ui-build/plan-review-app/` (`app/` holds the app captures, `proto/` the prototype). The departures this added are plan-review-opens-only-from-a-row, plan-review-state-caveat-is-in-the-checks and plan-review-tables-hide-columns-when-narrow.

The Shell has no design row. Its header, scope menus and phone drawer were compared in the same round: at 390 the wordmark steps back to the brand mark in the app and in the prototype, so the full "local / Choose a namespace" scope shows with no truncation; the drawer and the connection menu match the prototype apart from the annotation chrome (the Design group and the Design notes switch), which is the accepted prototype-annotation-chrome-not-shipped departure.

Root rows: the prototype draws the redirect as an explanatory page, and the app shows where each rule lands (the chooser, the namespace page, the only connection's namespaces when it has several, and never a sign-in path), as the root-signed-out-rule departure says. Connections rows: the app draws the same sections as the prototype (Servers, the capability table, Doctor and profiles with the failing report open, Recent namespaces), stacked on a phone, and differs by the departures named on each row.

Row notes for the three rows that were open defects. On the Command journal the time now sits beside the title on one line at 390 in every entry (the prototype wraps it above a long title), the Rejected dot is a neutral hollow dot, there is no Namespace meta item, and the update observation links Open the run while the batch-stop observation carries the separator and the already-finished sentence. On Namespaces the reason carries no checked time. It holds only the namespace the host refused and says so with Applies to, because connection.capabilities checks one named namespace.

```text
root#layout | departure | root-signed-out-rule
root#signed-out-hosted-only | not-applicable | Not applicable under local trust
root#one-connection-and-one-namespace | departure | root-signed-out-rule
root#a-remembered-namespace-that-still-exists-and-still | departure | root-signed-out-rule
root#one-connection-with-several-namespaces-which-shows-its | departure | root-signed-out-rule
root#anything-else-which-shows-the-connection-chooser | departure | root-signed-out-rule
connections#layout | departure | example-controls-removed, loading-reserves-a-typical-row-count, connections-capabilities-section-last
connections#a-doctor-check-that-fails-such-as-tls | match
connections#a-skipped-check-such-as-a-profile-with | match
connections#a-connection-you-can-reach-but-cannot-list | match
connections#a-server-that-supports-a-feature-only-in | match
connections#recent-namespaces | departure | recent-namespaces-from-namespace-list
namespaces#layout | departure | example-controls-removed, namespaces-description-names-the-connection, namespaces-sorted-by-name, namespaces-breadcrumb-scope-is-unselected, excluded-command:namespace.register, empty-states-have-no-create-action, loading-reserves-a-typical-row-count, plan-review-row-stays-after-apply, plan-review-direct-command-is-quiet, plan-review-opens-only-from-a-row, plan-review-state-caveat-is-in-the-checks
namespaces#listing-needs-a-connection-level-grant-you-do | departure | namespaces-states-not-drawn
namespaces#a-namespace-being-deleted | departure | namespaces-sorted-by-name
nexus-endpoints#layout | departure | empty-states-have-no-create-action, loading-reserves-a-typical-row-count, plan-review-row-stays-after-apply, excluded-command:nexus-endpoint.create, nexus-endpoint-name-links-to-detail, example-controls-removed, namespaces-breadcrumb-scope-is-unselected, prototype-annotation-chrome-not-shipped, plan-review-opens-only-from-a-row, plan-review-state-caveat-is-in-the-checks
clusters#layout | departure | empty-states-have-no-create-action, loading-reserves-a-typical-row-count, plan-review-row-stays-after-apply, excluded-command:cluster.connect, example-controls-removed, namespaces-breadcrumb-scope-is-unselected, prototype-annotation-chrome-not-shipped, plan-review-opens-only-from-a-row, plan-review-state-caveat-is-in-the-checks, plan-review-tables-hide-columns-when-narrow
clusters#a-peer-that-is-connected-but-not-replicating | match | connected peer with no replication drawn as in the prototype
command-journal#a-workflow-start-whose-receipt-is-unconfirmed-because | departure | journal-host-receipt-time-not-recorded, journal-start-receipt-copy-is-factual
command-journal#an-unknown-outcome-that-must-be-reconciled-before | match | Unknown badge, no retry control, Temporal shows the run closed with Open the run
command-journal#a-rejected-update-which-leaves-no-event-anywhere | match | Rejected entry, no receipt, Unresolved: not found callout, no retry
connections#a-result-per-proposed-call-up-to-20 | match | the table lists only the actions that are not plainly available, the plainly available ones are counted under one disclosure, and one footnote says 15 of at most 20 calls were checked and nothing was sent; the missing Register a namespace row is the accepted excluded-command:namespace.register
connections#advertises-schedules | match | the footnote reads that Temporal advertises Schedules, which describes its software and not your access, as the prototype's footnote does
connections#does-not-advertise-schedules | match | the footnote reads that Temporal does not advertise Schedules; the prototype draws only the advertising case
namespaces#a-deletion-plan-that-expired-or-whose-namespace | match | the expired callout leads with the plain sentence and ends with CONFLICT as a small monospace suffix, as the changed callout does; the unproven check steps are not drawn (plan-review-checks-shown-only-as-proven)
nexus-endpoints#an-update-rejected-because-the-endpoint-version-changed | departure | example-controls-removed, namespaces-breadcrumb-scope-is-unselected, prototype-annotation-chrome-not-shipped
clusters#a-server-whose-cluster-cursor-repeats-which-the | departure | clusters-cursor-repeat-state-not-drawn
command-journal#an-observation-that-matches-the-request-without-proving | match | the page intro says once that what Temporal shows is evidence now and not proof that the command caused it, and no entry repeats it
command-journal#a-host-with-no-receipt-directory-so-starts | departure | kept-by-this-app-tab-local-history, journal-observed-entries-not-recorded
command-journal#receipts-not-configured | departure | kept-by-this-app-tab-local-history, journal-observed-entries-not-recorded
command-journal#reconcile-observation-not-proof | match | same capture as the observation row
namespaces#an-action-held-back-by-a-capability-result | departure | namespaces-capability-checked-per-namespace
namespaces#a-paused-run-whose-pause-row-is-resume | departure | namespaces-paused-run-state-is-a-run-page-state
command-journal#layout | departure | journal-measure-is-eighty-small-characters, loading-reserves-a-typical-row-count, journal-entry-title-is-the-loudest-line, journal-touch-controls-are-44px, example-controls-removed, prototype-annotation-chrome-not-shipped, journal-observed-entries-not-recorded, journal-host-receipt-time-not-recorded
command-journal#workflow-updates-and-batch-starts-and-stops-have | departure | journal-observation-copy-follows-the-read
```
