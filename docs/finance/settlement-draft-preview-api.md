# Settlement draft and reconciliation preview API

The examples below use the default API prefix `/api/v1`; deployments may configure `API_PREFIX` differently. The settlement draft endpoints create an immutable allocation/fee snapshot inside a mutable draft batch. They do not move money, contact a bank, or mark supplier payments as paid.

## Create a draft

`POST /api/v1/settlements/drafts`

Requires an authenticated organization membership with `finance:pay`.

Example request:

```json
{
  "batchNumber": "SET-2026-001",
  "bankAccountId": "64b000000000000000000001",
  "bankCurrency": "USD",
  "bankValueDate": "2026-12-14T10:00:00.000Z",
  "bankReference": "BANK-REF-001",
  "bankDebitMinor": 10100,
  "allocations": [
    {
      "supplierPaymentId": "64b000000000000000000002",
      "paymentPrincipalMinor": 10000,
      "bankPrincipalMinor": 10000,
      "idempotencyKey": "settlement-allocation-001"
    }
  ],
  "fees": [
    { "feeType": "bank_fee", "amountMinor": 100, "payer": "buyer" }
  ]
}
```

The organization and actor are always derived from the authenticated session. Client-supplied tenant, creator, status, confirmation, or reversal fields are rejected.

All referenced bank accounts, scheduled supplier payments, FX snapshots, and fee evidence statement lines are resolved with the authenticated organization scope. Cross-currency allocations require an immutable tenant-owned quote snapshot whose currency pair matches and whose validity window covers the settlement value date.

Amounts are integer minor units. FX conversion uses the shared rational BigInt conversion primitive and its explicit rounding mode. No binary floating-point arithmetic is used.

Supplier-paid fees reduce the gross converted principal available to the bank; buyer-paid fees are added to the bank debit. Draft creation fails unless both principal and bank-debit equations balance exactly. Existing draft, proposed, and confirmed allocations reserve supplier-payment balances. Payment reservation version writes serialize concurrent draft attempts for the same payment.

The batch, allocation records, fee components, and append-only audit event are committed in one MongoDB transaction. Duplicate batch numbers or allocation idempotency keys return a conflict.

## Read the preview

`GET /api/v1/settlements/:settlementId/preview`

Requires `finance:read`. The identifier is always resolved together with the authenticated organization. The response contains the batch state, allocation-level principal/FX details, fee breakdown, expected bank principal, expected bank debit, variance, and a boolean balance result.

## Scope boundary

This slice only creates draft batches and reads deterministic previews. It does not propose, confirm, reverse, execute bank transfers, fetch live FX rates, or mutate supplier-payment paid status. Those actions require separate lifecycle/approval work and step-up authorization.
