import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { BankAccount } from "./bank-account.model.js";
import { BankStatementLine } from "./bank-statement-line.model.js";
import { FxQuoteSnapshot } from "./fx-quote-snapshot.model.js";
import { SettlementAllocation } from "./settlement-allocation.model.js";
import { SettlementBatch } from "./settlement-batch.model.js";
import { SettlementBatchLine } from "./settlement-batch-line.model.js";
import { SettlementFeeComponent } from "./settlement-fee-component.model.js";

const org = new Types.ObjectId();
const actor = new Types.ObjectId();
const account = new Types.ObjectId();
const batch = new Types.ObjectId();
const payment = new Types.ObjectId();
const statementLine = new Types.ObjectId();
const quote = new Types.ObjectId();

function indexNames(model: { schema: { indexes: () => Array<[unknown, unknown]> } }) {
  return model.schema.indexes();
}

describe("settlement finance models", () => {
  it("requires tenant ownership and creator for a bank account", () => {
    const invalid = new BankAccount({ name: "Operating", currency: "USD" });
    expect(invalid.validateSync()?.errors.organizationId).toBeDefined();
    expect(invalid.validateSync()?.errors.createdBy).toBeDefined();

    const valid = new BankAccount({ organizationId: org, createdBy: actor, name: "Operating", currency: "USD" });
    expect(valid.validateSync()).toBeUndefined();
  });

  it("rejects invalid batch amounts and requires a tenant-owned bank account reference", () => {
    const invalid = new SettlementBatch({
      organizationId: org, batchNumber: "SET-001", bankCurrency: "USD",
      bankValueDate: new Date(), bankDebitMinor: 0, createdBy: actor,
    });
    const errors = invalid.validateSync()?.errors;
    expect(errors?.bankAccountId).toBeDefined();
    expect(errors?.bankDebitMinor).toBeDefined();

    const valid = new SettlementBatch({
      organizationId: org, batchNumber: "SET-001", bankAccountId: account,
      bankCurrency: "USD", bankValueDate: new Date(), bankDebitMinor: 10_000,
      bankFeeMinor: 100, createdBy: actor,
    });
    expect(valid.validateSync()).toBeUndefined();
  });

  it("keeps draft batch details editable while protecting its tenant identity", () => {
    expect(SettlementBatch.schema.path("bankDebitMinor")?.options.immutable).not.toBe(true);
    expect(SettlementBatch.schema.path("bankAccountId")?.options.immutable).not.toBe(true);
    expect(SettlementBatch.schema.path("organizationId")?.options.immutable).toBe(true);
  });

  it("requires a distinct currency pair and a valid FX quote window", () => {
    const sameCurrency = new FxQuoteSnapshot({
      organizationId: org, baseCurrency: "USD", quoteCurrency: "USD",
      rateNumerator: 1, rateDenominator: 1, baseMinor: 100, quoteMinor: 100,
      roundingMode: "half_even", rateSource: "manual", quotedAt: new Date("2026-01-01"),
      validUntil: new Date("2026-01-02"), capturedBy: actor,
    });
    expect(sameCurrency.validateSync()?.errors.quoteCurrency).toBeDefined();

    const expiredWindow = new FxQuoteSnapshot({
      organizationId: org, baseCurrency: "USD", quoteCurrency: "INR",
      rateNumerator: 83, rateDenominator: 1, baseMinor: 100, quoteMinor: 8_300,
      roundingMode: "half_even", rateSource: "manual", quotedAt: new Date("2026-01-02"),
      validUntil: new Date("2026-01-01"), capturedBy: actor,
    });
    expect(expiredWindow.validateSync()?.errors.validUntil).toBeDefined();
  });

  it("requires FX evidence only for cross-currency allocations", () => {
    const sameCurrency = new SettlementAllocation({
      organizationId: org, settlementBatchId: batch, supplierPaymentId: payment,
      paymentCurrency: "USD", paymentPrincipalMinor: 1000, bankCurrency: "USD",
      bankPrincipalMinor: 1000, allocationSequence: 1, idempotencyKey: "settle-key-001",
      createdBy: actor,
    });
    expect(sameCurrency.validateSync()).toBeUndefined();

    const crossCurrency = new SettlementAllocation({
      organizationId: org, settlementBatchId: batch, supplierPaymentId: payment,
      paymentCurrency: "USD", paymentPrincipalMinor: 1000, bankCurrency: "INR",
      bankPrincipalMinor: 83000, allocationSequence: 2, idempotencyKey: "settle-key-002",
      createdBy: actor,
    });
    expect(crossCurrency.validateSync()?.errors.fxQuoteSnapshotId).toBeDefined();

    crossCurrency.fxQuoteSnapshotId = quote;
    expect(crossCurrency.validateSync()).toBeUndefined();
  });

  it("requires explicit fee payer and positive integer amounts", () => {
    const invalid = new SettlementFeeComponent({
      organizationId: org, settlementBatchId: batch, feeType: "bank_fee",
      currency: "USD", amountMinor: 0, payer: "unspecified", recordedBy: actor,
    });
    const errors = invalid.validateSync()?.errors;
    expect(errors?.amountMinor).toBeDefined();
    expect(errors?.payer).toBeDefined();

    const valid = new SettlementFeeComponent({
      organizationId: org, settlementBatchId: batch, feeType: "bank_fee",
      currency: "USD", amountMinor: 125, payer: "buyer", recordedBy: actor,
    });
    expect(valid.validateSync()).toBeUndefined();
  });

  it("prevents a statement line from being attached to multiple batches by unique tenant index", () => {
    const indexes = indexNames(SettlementBatchLine);
    expect(indexes).toContainEqual([
      { organizationId: 1, bankStatementLineId: 1 },
      expect.objectContaining({ unique: true }),
    ]);
    const valid = new SettlementBatchLine({
      organizationId: org, settlementBatchId: batch, bankStatementLineId: statementLine,
      direction: "debit", amountMinor: 1000, createdBy: actor,
    });
    expect(valid.validateSync()).toBeUndefined();
  });


  it("supports statement direction and tenant-unique settlement matching", () => {
    const line = new BankStatementLine({
      organizationId: org, bankAccountLabel: "Operating", transactionId: "TX-001",
      transactionDate: new Date(), amountMinor: 1000, currency: "USD",
      reference: "REF-001", importedBy: actor,
    });
    expect(line.direction).toBe("debit");
    expect(line.validateSync()).toBeUndefined();
    const indexes = indexNames(BankStatementLine);
    expect(indexes).toContainEqual([
      { organizationId: 1, matchedSettlementBatchId: 1 },
      expect.objectContaining({ unique: true, partialFilterExpression: { matchedSettlementBatchId: { $type: "objectId" } } }),
    ]);
    const credit = new BankStatementLine({
      organizationId: org, bankAccountLabel: "Operating", transactionId: "TX-002",
      transactionDate: new Date(), direction: "credit", amountMinor: 1000,
      currency: "USD", reference: "REF-002", importedBy: actor,
    });
    expect(credit.validateSync()).toBeUndefined();
  });

  it("uses tenant-scoped uniqueness for batch numbers and allocation idempotency", () => {
    expect(indexNames(SettlementBatch)).toContainEqual([
      { organizationId: 1, batchNumber: 1 },
      expect.objectContaining({ unique: true }),
    ]);
    expect(indexNames(SettlementAllocation)).toContainEqual([
      { organizationId: 1, idempotencyKey: 1 },
      expect.objectContaining({ unique: true }),
    ]);
  });

  it("keeps FX snapshot and financial allocation fields immutable", () => {
    expect(FxQuoteSnapshot.schema.path("rateNumerator")?.options.immutable).toBe(true);
    expect(SettlementAllocation.schema.path("paymentPrincipalMinor")?.options.immutable).toBe(true);
    expect(SettlementFeeComponent.schema.path("amountMinor")?.options.immutable).toBe(true);
  });
});
