# Supplier invoice dispute & resolution

Tenant-scoped API endpoints:

- `GET /supplier-invoice-disputes` lists disputes for the authenticated organization (`finance:read`).
- `POST /supplier-invoice-disputes` opens a dispute against a matched or approved invoice (`finance:approve` + step-up verification).
- `POST /supplier-invoice-disputes/:disputeId/supplier-response` records a supplier response (`procurement:write`).
- `POST /supplier-invoice-disputes/:disputeId/resolve` records a final `upheld` or `dismissed` decision (`finance:approve` + step-up verification).

Lifecycle: `open -> supplier_responded -> resolved`; a reviewer may also resolve an open dispute when no response has been received. Terminal disputes cannot be reopened or modified through these endpoints. Each transition appends a timeline event and an audit event in the same MongoDB transaction.

Evidence fields are references and metadata only. This API does not accept file bytes, create public URLs, or implement uploads. Dispute resolution records a decision only; it does not automatically alter invoice totals, issue credit notes, schedule payments, or post ledger entries. Those remain separate controlled workflows.
