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

## Notes

- The placeholder holds the loaded page's shape at all three widths, spec-measured; reading it showed no clipped block after the blocks were trimmed to fit.
- Not opened: the 768 captures other than the open run, the 1280 dark captures, and the closed completed and error captures at every width. They passed the overlap and touch-target measures.
