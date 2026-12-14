# Bank statement matching and settlement reconciliation

All endpoints use the configured API prefix (default `/api/v1`) and require an authenticated active organization membership. Organization and actor IDs are always derived from the verified session.

## Endpoints

- `GET /settlements/reconciliation/summary` — tenant-scoped counts for imported, matched and unmatched statement lines and confirmed settlements.
- `GET /settlements/reconciliation/lines?status=unmatched&page=1&limit=50` — paginated statement lines with suggested confirmed-settlement candidates.
- `POST /settlements/reconciliation/lines/:lineId/match` — requires `finance:approve` and a fresh single-use step-up token. Body: `{ "settlementBatchId": "...", "note": "..." }`.

## Candidate rules

Suggestions are read-only and never auto-match. Candidates must be confirmed settlements in the same organization and must match the statement account name, debit amount, currency, and a value-date window of plus or minus three days. Reference matches are ranked as exact candidates; candidates with differing references are flagged for review. Multiple candidates are explicitly classified as ambiguous.

A manual match rechecks every condition inside a MongoDB transaction. If a settlement has a bank reference and the statement reference/transaction ID differs, a 10–500 character explanation is mandatory. Credit statement lines are not eligible for outgoing settlement matching. A statement line already reconciled to a supplier payment cannot also be matched to a settlement.

## Integrity and audit

A unique tenant-scoped link prevents one statement line from being attached to multiple settlement batches. The statement line stores the linked settlement ID and match actor/time; the immutable `SettlementBatchLine` stores the matched debit and optional explanation. Audit events are written in the same transaction. Existing payment-to-statement matching remains available and unchanged.

## Scope boundaries

This milestone provides manual, explainable candidate suggestions and controlled matching; it does not automatically confirm bank transfers, import bank files, connect to bank APIs, alter settlement/payment status, or change historical statement lines. Unmatched/ambiguous items remain visible for finance review.
