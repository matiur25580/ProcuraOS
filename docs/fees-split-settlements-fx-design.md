# Fees, split settlements & FX handling — design

## Status and delivery boundary

This document defines the next ProcuraOS finance milestone. It is a design contract, not a claim that these capabilities are already implemented. Existing payment and reconciliation APIs remain unchanged until implementation is reviewed and merged.

The current system records a supplier payment allocation in the invoice currency and reconciles it to one exact bank statement line. The next milestone must extend that model without weakening tenant isolation, idempotency, integer-minor-unit arithmetic, step-up controls or auditability.

## Goals

1. Record bank-side fees separately from supplier principal so invoice liabilities are not silently reduced by bank charges.
2. Reconcile one supplier payment allocation against multiple bank statement lines and multiple payment allocations against one bank statement line, where the amounts and currencies balance exactly.
3. Support cross-currency settlement through an explicit, immutable FX quote snapshot.
4. Preserve a complete explanation of every amount: invoice currency, payment currency, bank account currency, fees, conversion rate, rounding policy and source references.
5. Make every import, match, allocation, fee adjustment and reversal tenant-scoped, permission-checked and auditable.

## Non-goals

- Initiating transfers, holding funds, connecting to a bank, or representing that ProcuraOS has moved money.
- Inferring FX rates from a live internet source or silently refreshing rates after settlement.
- Treating a fee as a discount to the supplier invoice or modifying the approved invoice total.
- Automatically reconciling on fuzzy text/reference matches.
- Supporting arbitrary multi-leg currency conversions in the first release.
- Editing or deleting finalized financial events. Corrections use reversal/adjustment records.

## Domain model

### Settlement batch

A SettlementBatch is the reconciliation aggregate for a single externally executed bank event or deliberately grouped statement event.

Required fields:
- organizationId, immutable batchNumber, status (draft, proposed, confirmed, reversed).
- Tenant-owned bankAccountId, never a client-supplied organization.
- bankCurrency (ISO 4217 uppercase code), bankValueDate, bankReference.
- bankDebitMinor (positive integer minor units), bankFeeMinor (non-negative integer minor units).
- source (manual, future statement_import), createdBy, confirmedBy and timestamps.
- Optional reversalOfBatchId and reversal reason.

A batch is single-bank-currency. A cross-currency supplier payment can be allocated to it only through an explicit FX conversion leg. Do not mix multiple bank currencies in one batch.

### Settlement allocation

A SettlementAllocation links a supplier payment allocation to a settlement batch. Multiple allocations per batch and multiple bank lines per allocation are allowed through explicit join records.

Fields:
- organizationId, settlementBatchId, supplierPaymentId.
- paymentCurrency, paymentPrincipalMinor.
- bankCurrency, bankPrincipalMinor.
- fxQuoteSnapshotId when currencies differ; null only when currencies are identical.
- allocationSequence, immutable creator and timestamps.

Uniqueness and aggregate constraints must be enforced transactionally. A payment's settled principal across confirmed batches must never exceed its scheduled amount. A confirmed allocation cannot be edited in place.

### Bank statement line and fee component

Extend the existing statement-line workflow through a separate association rather than overloading matchedPaymentId:
- Statement lines belong to a tenant-owned bank account and settlement batch.
- A line may be split across multiple allocations; an allocation may consume multiple lines.
- Each line has signed direction (debit or credit) and positive amountMinor; do not encode direction through negative values.
- Fee components identify bank_fee, intermediary_fee, lifting_fee or other, with currency, amount, payer (buyer or supplier) and source line/reference.
- A fee is not automatically considered paid by the supplier. The fee payer and accounting treatment must be explicit.
- Existing one-to-one matchedPaymentId stays available for legacy exact-match records during migration; new batch reconciliation must not write it.

### FX quote snapshot

An immutable FxQuoteSnapshot records:
- organizationId, baseCurrency, quoteCurrency.
- rateNumerator and rateDenominator as positive integers (or a precisely specified fixed decimal representation with bounded scale); avoid binary floating-point rates.
- baseMinor, quoteMinor, roundingMode, rateSource, quotedAt, validUntil, capturedBy.
- Optional provider quote ID and evidence reference.

Store the exact quote and calculated amounts used at confirmation. Historical settlements must never recalculate using today's rate. If a quote expires before confirmation, reject and request a new quote. The first release supports one conversion pair per allocation and does not chain currencies.

## Monetary invariants

- All monetary amounts are integer minor units and must pass Number.isSafeInteger (or use a decimal/integer library with explicit bounds if aggregate limits exceed JavaScript safe integers).
- Currency exponent is derived from a maintained ISO 4217 currency metadata table; never assume all currencies have two decimal places.
- Never add or compare monetary values across currencies without an explicit conversion.
- Same-currency allocation: bank principal equals payment principal.
- FX allocation: quote currencies must match payment and bank currencies; conversion result must equal the stored bank principal under the selected rounding rule.
- Batch reconciliation: sum of bank-side allocation principals plus bank fees must equal the batch bank debit exactly. Any residual is an explicit unallocated variance, not a hidden tolerance.
- A payment's confirmed supplier principal cannot exceed its scheduled amount.
- Bank fees are recorded separately from supplier principal. They must not consume invoice payable balance unless an explicit, reviewed supplier deduction model is added later.
- Fee allocation to supplier vs buyer is explicit. No implicit gross-up/netting.
- Rounding occurs once at the conversion boundary and the rounded minor-unit result is persisted. No repeated conversion of already-rounded totals.

## Lifecycle and transaction boundaries

1. Draft — finance user creates a batch and adds statement-line references, allocations, fee components and FX snapshots. Nothing is treated as settled.
2. Proposed — all required references exist; service computes per-currency totals and returns a reconciliation preview with any residuals.
3. Confirmed — requires finance:pay, fresh step-up verification, a valid quote snapshot where needed, no over-allocation, exact bank-side balance and no already-confirmed duplicate links. In one MongoDB transaction: lock/version affected payment and batch records, persist immutable allocations/fees, transition affected payment records to settled as appropriate, append audit events.
4. Reversed — only through a separate compensating event with reason, actor, step-up and audit trail. Never delete or mutate confirmed financial history.

Use optimistic concurrency/version fields or a deterministic lock document to serialize concurrent confirmations for the same payment and batch. A unique index is necessary but not sufficient for aggregate sum constraints; enforce sums inside the transaction after acquiring relevant write locks.

## Permissions and tenant security

- finance:read: list and view batches, allocations, fees and FX snapshots.
- finance:pay: create drafts and propose a batch.
- finance:pay plus fresh step-up: confirm or reverse a batch.
- FX quote capture may require finance:pay; quote approval can be separated into finance:approve if the existing permission model supports it.
- Resolve organization from authenticated membership on every request. Never accept organizationId as authority from body, query or path.
- Every query, write, uniqueness check and populated reference must include tenant scope or prove the referenced record belongs to the same tenant.
- Prevent cross-tenant reference substitution for payment, bank account, statement line, fee evidence and FX snapshot IDs.

## Proposed API surface

Keep existing /payments and /reconciliation routes backwards compatible. Add a dedicated /settlement-batches router:
- POST /settlement-batches — create draft.
- GET /settlement-batches — paginated tenant-scoped list with status/date/account filters.
- GET /settlement-batches/:batchId — details and reconciliation preview.
- POST /settlement-batches/:batchId/lines — attach bank statement lines.
- POST /settlement-batches/:batchId/allocations — add payment allocation and optional FX snapshot.
- POST /settlement-batches/:batchId/fees — add explicit fee component.
- POST /settlement-batches/:batchId/propose — validate totals and lifecycle.
- POST /settlement-batches/:batchId/confirm — step-up protected atomic confirmation.
- POST /settlement-batches/:batchId/reverse — step-up protected compensating reversal.
- POST /fx-quotes — record a supplied/approved quote snapshot; no network-rate lookup in this milestone.

Use strict Zod schemas, bounded strings, valid ObjectIds, ISO currency codes, safe integer amounts and offset-aware timestamps. Add pagination consistent with existing list APIs.

## Migration and compatibility

1. Add new collections and indexes without changing existing payment and bank statement documents.
2. Keep current exact one-to-one reconciliation behavior operational during rollout.
3. Do not backfill historical FX rates or invent fee data. Legacy records remain same-currency exact matches.
4. If legacy statement lines are migrated into batches, create a clearly marked legacy_import batch with immutable provenance and verify exact amount/currency/reference before linking.
5. Ship indexes through an explicit idempotent migration. Detect and report duplicate or invalid historical data; do not silently delete records.
6. Roll out behind a feature flag or route-level availability control. Enable confirmation only after migration and test verification.

## Test matrix

- Same-currency exact settlement; single payment split across multiple statement lines.
- Multiple payments grouped into one bank debit with explicit fee.
- Fee payer buyer vs supplier; verify invoice principal remains unchanged.
- Cross-currency quote conversion for currencies with 0, 2 and 3 minor-unit exponents.
- Rounding boundaries, maximum safe integers, overflow and invalid rate denominators.
- Expired quote, mismatched currency pair and altered quote payload.
- Unbalanced batch, residual variance and fee double-counting rejected.
- Duplicate bank line, duplicate allocation, duplicate confirmation and idempotent retries.
- Concurrent confirmations cannot over-settle a payment or consume a batch twice.
- Reversal creates compensating entries and preserves original confirmed records.
- Cross-tenant IDs for payment, bank account, statement line, fee evidence and FX quote are rejected.
- RBAC and fresh step-up required for confirm/reverse; finance read cannot mutate.
- Audit event is committed atomically with every financial state transition.
- Existing payment, partial allocation and one-to-one reconciliation integration tests continue to pass.

## Delivery sequence

1. Domain schemas, models, indexes and migration.
2. Pure money/FX calculation helpers with table-driven unit tests.
3. Draft/propose APIs and reconciliation preview.
4. Atomic confirmation, idempotency and concurrency tests.
5. Reversal and audit history.
6. React finance workspace for batch composition, FX evidence, fee review and confirmation.
7. API documentation, operational runbook and staged rollout.

## Acceptance criteria

- No existing exact-match or partial-payment behavior regresses.
- All financial totals are explainable from immutable principal, fee and FX records.
- No cross-currency arithmetic occurs without a quote snapshot.
- No payment or statement line can be consumed twice.
- No confirmed batch can be edited or deleted.
- Tenant-boundary, RBAC, step-up, idempotency, concurrency and audit tests pass.
- Typecheck, full test suite and production builds pass on the exact PR head before merge.
- Documentation accurately distinguishes implemented behavior from planned integrations.
