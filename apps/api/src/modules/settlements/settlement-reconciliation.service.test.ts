import { describe, expect, it } from "vitest";
import { Types } from "mongoose";
import { BankStatementLine } from "../../models/bank-statement-line.model.js";
import { SettlementBatchLine } from "../../models/settlement-batch-line.model.js";
import { matchStatementToSettlementSchema } from "./settlement-reconciliation.schemas.js";
import { classifyReconciliationCandidates, isWithinSettlementDateWindow } from "./settlement-reconciliation.service.js";

const date = new Date("2026-12-14T12:00:00.000Z");
const candidate = {
  settlementId: new Types.ObjectId().toString(), batchNumber: "SET-001",
  bankDebitMinor: 10000, bankCurrency: "USD", bankValueDate: date,
  bankReference: "REF-001", referenceMatch: true, dateDifferenceDays: 0,
};

describe("statement-to-settlement reconciliation", () => {
  it("classifies missing, exact and ambiguous candidate sets", () => {
    expect(classifyReconciliationCandidates([])).toBe("no_candidate");
    expect(classifyReconciliationCandidates([candidate])).toBe("exact_candidate");
    expect(classifyReconciliationCandidates([{ ...candidate, referenceMatch: false }])).toBe("candidate_needs_review");
    expect(classifyReconciliationCandidates([candidate, { ...candidate, settlementId: new Types.ObjectId().toString() }])).toBe("ambiguous");
  });

  it("accepts settlement value dates within three days and rejects wider gaps", () => {
    expect(isWithinSettlementDateWindow(date, new Date(date.getTime() + 3 * 86_400_000))).toBe(true);
    expect(isWithinSettlementDateWindow(date, new Date(date.getTime() + 3 * 86_400_000 + 1))).toBe(false);
  });

  it("requires a tenant-scoped settlement identifier and rejects unknown fields", () => {
    expect(matchStatementToSettlementSchema.safeParse({ settlementBatchId: candidate.settlementId }).success).toBe(true);
    expect(matchStatementToSettlementSchema.safeParse({ settlementBatchId: "not-an-id" }).success).toBe(false);
    expect(matchStatementToSettlementSchema.safeParse({ settlementBatchId: candidate.settlementId, organizationId: "client-supplied" }).success).toBe(false);
    expect(matchStatementToSettlementSchema.safeParse({ settlementBatchId: candidate.settlementId, note: "too short" }).success).toBe(false);
  });

  it("stores settlement matching as a tenant-scoped unique link", () => {
    const indexes = SettlementBatchLine.schema.indexes();
    expect(indexes).toContainEqual([
      { organizationId: 1, bankStatementLineId: 1 }, expect.objectContaining({ unique: true }),
    ]);
    expect(indexes).toContainEqual([
      { organizationId: 1, settlementBatchId: 1 }, expect.objectContaining({ unique: true }),
    ]);
    const valid = new SettlementBatchLine({
      organizationId: new Types.ObjectId(), settlementBatchId: new Types.ObjectId(),
      bankStatementLineId: new Types.ObjectId(), direction: "debit", amountMinor: 100,
      createdBy: new Types.ObjectId(), matchNote: "Reference was verified with bank statement.",
    });
    expect(valid.validateSync()).toBeUndefined();
  });

  it("supports debit/credit and settlement links without removing legacy payment matching", () => {
    expect(BankStatementLine.schema.path("direction")?.options.default).toBe("debit");
    expect(BankStatementLine.schema.path("matchedPaymentId")).toBeDefined();
    expect(BankStatementLine.schema.path("matchedSettlementBatchId")).toBeDefined();
  });
});
