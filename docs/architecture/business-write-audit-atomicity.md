# Business Write and Audit Atomicity

## Purpose

ProcuraOS treats an audit event as part of the business mutation it describes. A successful write must not be committed without its corresponding audit event, and an audit failure must not leave the business record changed.

## Transaction coverage

The following workflows persist their domain mutation and audit event in the same MongoDB transaction:

- Requisition creation, draft update, and draft cancellation.
- Requisition submission, approval/rejection decisions, and budget reservation/release.
- Purchase-order creation from an awarded RFQ/quotation, approval, issue, goods receipt, and revision.
- Settlement draft creation and invoice-dispute lifecycle operations already use the same transaction boundary.

The transaction also includes the tenant-scoped validation reads needed to authorize the purchase-order award conversion and requisition approver assignments.

## Failure semantics

If the audit insert fails, the transaction aborts and the domain mutation is rolled back. Integration tests inject an audit-store failure and verify that no requisition or purchase order is left partially committed. Existing concurrency tests verify that requisition submission, budget reservation, goods receipt, and settlement allocation invariants are preserved under competing requests.

Purchase-order creation remains idempotent by the organization/quotation unique index. If a concurrent request wins the insert, the losing request returns the already-created tenant-owned order instead of creating a second order or audit record.

## Deployment requirement

MongoDB multi-document transactions require a replica set or sharded cluster. The integration suites use a single-node MongoMemoryReplSet; this verifies transaction semantics but does not model production failover, quorum behavior, backup/restore, or multi-region resilience. Standalone MongoDB is unsupported for transactional workflows.

## Remaining hardening

This milestone does not claim that every write path in every domain has been exhaustively converted. Budget administration, additional supplier/contract mutations, distributed rate limits, production observability, and operational recovery assurance remain separate review items.
