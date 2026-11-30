# Supplier credit notes & debit adjustments

This milestone adds tenant-scoped supplier invoice adjustments.

- `POST /supplier-adjustments` applies a supplier credit note or debit adjustment to an approved invoice. Requests require `finance:approve` and step-up verification.
- `GET /supplier-adjustments` lists the current tenant's adjustment records (`finance:read`).
- Amounts are integer minor currency units; the invoice currency is inherited and cannot be changed by the client.
- A credit note reduces the approved invoice payable; a debit adjustment increases it. Each adjustment requires a unique tenant-scoped adjustment number and an auditable reason.
- Applying an adjustment, updating the invoice total, incrementing its allocation version and writing the audit event happen in one MongoDB transaction.
- An adjustment is rejected if it would reduce the invoice below paid or scheduled payment allocations. Invoice allocation versioning serializes adjustment and payment-allocation writes.
- This API records financial adjustments; it does not initiate supplier refunds, bank transfers, tax filings or general-ledger postings. Evidence files are not uploaded by this endpoint.
