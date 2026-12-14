import { describe, expect, it } from "vitest";
import { createSettlementDraftSchema } from "./settlement.schemas.js";
import { calculateTotals } from "./settlement.service.js";

const baseInput = {
  batchNumber: "SET-2026-001",
  bankAccountId: "64b000000000000000000001",
  bankCurrency: "USD",
  bankValueDate: "2026-12-14T10:00:00.000Z",
  bankDebitMinor: 10_100,
  allocations: [{
    supplierPaymentId: "64b000000000000000000002",
    paymentPrincipalMinor: 10_000,
    bankPrincipalMinor: 10_000,
    idempotencyKey: "allocation-key-001",
  }],
  fees: [{ feeType: "bank_fee" as const, amountMinor: 100, payer: "buyer" as const }],
};

describe("settlement draft request schema", () => {
  it("accepts a well-formed same-currency draft request", () => {
    expect(createSettlementDraftSchema.safeParse(baseInput).success).toBe(true);
  });

  it("rejects unknown fields so clients cannot set tenant or lifecycle fields", () => {
    expect(createSettlementDraftSchema.safeParse({ ...baseInput, organizationId: "64b000000000000000000099" }).success).toBe(false);
    expect(createSettlementDraftSchema.safeParse({ ...baseInput, status: "confirmed" }).success).toBe(false);
  });

  it("rejects duplicate allocation idempotency keys", () => {
    const duplicate = {
      ...baseInput,
      allocations: [
        ...baseInput.allocations,
        { ...baseInput.allocations[0]!, supplierPaymentId: "64b000000000000000000003" },
      ],
    };
    expect(createSettlementDraftSchema.safeParse(duplicate).success).toBe(false);
  });

  it("rejects fractional or unsafe minor-unit values", () => {
    expect(createSettlementDraftSchema.safeParse({
      ...baseInput,
      bankDebitMinor: 10_100.5,
    }).success).toBe(false);
    expect(createSettlementDraftSchema.safeParse({
      ...baseInput,
      bankDebitMinor: Number.MAX_SAFE_INTEGER + 1,
    }).success).toBe(false);
  });
});

describe("settlement exact reconciliation totals", () => {
  it("balances buyer-paid fees on top of supplier principal", () => {
    const totals = calculateTotals(
      [{ paymentPrincipalMinor: 10_000, bankPrincipalMinor: 10_000 }],
      [{ amountMinor: 100, payer: "buyer" }],
      10_100,
    );
    expect(totals.balanced).toBe(true);
    expect(totals.expectedBankDebitMinor).toBe(10_100);
    expect(totals.varianceMinor).toBe(0);
  });

  it("deducts supplier-paid fees from the gross converted principal", () => {
    const totals = calculateTotals(
      [{ paymentPrincipalMinor: 10_000, bankPrincipalMinor: 9_900 }],
      [{ amountMinor: 100, payer: "supplier" }],
      9_900,
    );
    expect(totals.balanced).toBe(true);
    expect(totals.expectedBankPrincipalMinor).toBe(9_900);
  });

  it("reports a mismatch rather than silently rounding a bank debit", () => {
    const totals = calculateTotals(
      [{ paymentPrincipalMinor: 10_000, bankPrincipalMinor: 10_000 }],
      [{ amountMinor: 100, payer: "buyer" }],
      10_099,
    );
    expect(totals.balanced).toBe(false);
    expect(totals.varianceMinor).toBe(-1);
  });

  it("rejects unsafe aggregate monetary totals", () => {
    expect(() => calculateTotals(
      [
        { paymentPrincipalMinor: Number.MAX_SAFE_INTEGER, bankPrincipalMinor: 1 },
        { paymentPrincipalMinor: 1, bankPrincipalMinor: 1 },
      ],
      [],
      2,
    )).toThrow();
  });
});
