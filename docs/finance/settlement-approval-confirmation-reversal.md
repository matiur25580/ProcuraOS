# Settlement approval, confirmation and reversal

All paths use the configured API prefix (default `/api/v1`). Every request requires an authenticated active organization membership; tenant and actor IDs are derived from the verified session.

## Lifecycle

- `POST /settlements/:settlementId/propose` — requires `finance:pay`. Only a balanced draft may be proposed. The proposer and timestamp are recorded.
- `POST /settlements/:settlementId/confirm` — requires `finance:approve` and a fresh, single-use `x-step-up-token`. The confirmer must differ from both the batch creator and proposer. The service revalidates exact principal/fee/debit balancing and FX snapshot ownership, currency pair and value-date validity inside a MongoDB transaction.
- `POST /settlements/:settlementId/reverse` — requires `finance:approve`, a fresh single-use step-up token, and a 10–1000 character reason. Only a confirmed batch can be reversed. The actor must differ from both creator and confirmer.

## Confirmation semantics

Confirmation records that the settlement has been externally completed; it does **not** initiate a bank transfer or call a bank. Supplier payments are marked paid only when confirmed allocations across active confirmed/proposed batches cover the entire scheduled payment amount. Partial allocations remain scheduled and reserved. Payment reservation-version writes serialize concurrent confirmations.

## Reversal semantics

The original batch is transitioned to `reversed` with actor, timestamp and reason. A separate reversal batch is created and linked through `reversalOfBatchId`; its immutable audit snapshot records the original allocations, FX references, fee breakdown and bank debit. Original allocation and fee documents are never rewritten or deleted. Supplier payments previously marked paid by this settlement workflow are returned to scheduled only when the remaining confirmed allocations no longer cover the full payment amount. Manual payment records are not silently undone.

## Security and transaction boundaries

Every lookup is organization-scoped. Confirmation and reversal are step-up protected, role-gated and separation-of-duties enforced. Batch state, payment transitions, compensating record and audit event are committed atomically. Duplicate reversal attempts conflict through the tenant-scoped unique `reversalOfBatchId` index. No live FX fetch, bank credential storage, or transfer execution is introduced.
