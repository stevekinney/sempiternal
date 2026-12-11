# Milestone 2 coordinator decisions

These were decided at the close of milestone 2 and are recorded, not reopened.

- Ratified: the M2-A envelope change in `packages/sempiternal-web/src/protocol.ts` and `operator-receipts.ts`. The gateway returns the receipt beside the result and the strict schema rejected it, so both envelope schemas accept an optional `receipt`. The exported `OperationEnvelope` type now carries it (`packages/sempiternal-web/test/protocol.unit.test.ts` covers an envelope with a receipt and one with an unknown extra key, which is rejected).
- Ratified: the M2-A optional shapes on the shared state gate (`selectable`, `align`, `widths`, `footer`). They serve the real-loading-states rule and are documented in the gate's header comment and in `design-rules.md`.
- Not a defect: the spotlight value taking the heading colour. It is prototype v28's own global override, listed by plan.md among its four prototype overrides, and now has its entry in `cinder-changes.md`.
- Parity: Clusters hides Address and Replication while a review is open at 1280, as v28 does.
- Pending in Cinder: a left-aligned in-content `EmptyState` is in flight in the Cinder session. The application does not work around it.
- For the owner's reviewer: the M2-B per-child time departure is left as it is.
