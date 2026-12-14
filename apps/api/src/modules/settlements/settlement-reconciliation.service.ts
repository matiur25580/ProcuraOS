import mongoose, { Types } from "mongoose";
import { AuditEvent } from "../../models/audit-event.model.js";
import { BankAccount } from "../../models/bank-account.model.js";
import { BankStatementLine } from "../../models/bank-statement-line.model.js";
import { SettlementBatch } from "../../models/settlement-batch.model.js";
import { SettlementBatchLine } from "../../models/settlement-batch-line.model.js";
import { SettlementError } from "./settlement.service.js";

type Meta = { ipAddress?: string; userAgent?: string };
const DAY_MS = 86_400_000;
const DATE_WINDOW_DAYS = 3;
const validId = (value: string) => Types.ObjectId.isValid(value);

type Candidate = {
  settlementId: string;
  batchNumber: string;
  bankDebitMinor: number;
  bankCurrency: string;
  bankValueDate: Date;
  bankReference: string;
  referenceMatch: boolean;
  dateDifferenceDays: number;
};

export function isWithinSettlementDateWindow(statementDate: Date, settlementDate: Date) {
  return Math.abs(statementDate.getTime() - settlementDate.getTime()) <= DATE_WINDOW_DAYS * DAY_MS;
}

export function classifyReconciliationCandidates(candidates: Candidate[]) {
  if (candidates.length === 0) return "no_candidate" as const;
  if (candidates.length > 1) return "ambiguous" as const;
  return candidates[0]!.referenceMatch ? "exact_candidate" as const : "candidate_needs_review" as const;
}

function referenceMatches(reference: string, transactionId: string, batchReference: string) {
  const expected = batchReference.trim().toLocaleLowerCase();
  return expected.length > 0 && (expected === reference.trim().toLocaleLowerCase() ||
    expected === transactionId.trim().toLocaleLowerCase());
}

async function audit(org: string, actor: string, action: string, lineId: string, metadata: Record<string, unknown>, meta: Meta, session: mongoose.ClientSession) {
  await AuditEvent.create([{
    organizationId: org, actorUserId: actor, action, targetType: "bank_statement_line",
    targetId: lineId, metadata,
    ...(meta.ipAddress ? { ipAddress: meta.ipAddress } : {}),
    ...(meta.userAgent ? { userAgent: meta.userAgent } : {}),
  }], { session });
}

async function candidatesForLine(org: string, line: {
  bankAccountLabel: string; transactionDate: Date; amountMinor: number; currency: string;
  reference: string; transactionId: string; direction?: string;
}): Promise<Candidate[]> {
  if (line.direction && line.direction !== "debit") return [];
  const account = await BankAccount.findOne({
    organizationId: org, name: line.bankAccountLabel, currency: line.currency,
  }).select("_id").lean();
  if (!account) return [];
  const start = new Date(line.transactionDate.getTime() - DATE_WINDOW_DAYS * DAY_MS);
  const end = new Date(line.transactionDate.getTime() + DATE_WINDOW_DAYS * DAY_MS);
  const batches = await SettlementBatch.find({
    organizationId: org, bankAccountId: account._id, status: "confirmed",
    bankCurrency: line.currency, bankDebitMinor: line.amountMinor,
    bankValueDate: { $gte: start, $lte: end },
  }).select("_id batchNumber bankDebitMinor bankCurrency bankValueDate bankReference").sort({ bankValueDate: -1 }).limit(20).lean();
  const linkedIds = batches.length ? await SettlementBatchLine.distinct("settlementBatchId", {
    organizationId: org, settlementBatchId: { $in: batches.map(batch => batch._id) },
  }) : [];
  const linked = new Set(linkedIds.map(value => String(value)));
  return batches.filter(batch => !linked.has(String(batch._id))).map(batch => ({
    settlementId: String(batch._id), batchNumber: batch.batchNumber,
    bankDebitMinor: batch.bankDebitMinor, bankCurrency: batch.bankCurrency,
    bankValueDate: batch.bankValueDate, bankReference: batch.bankReference,
    referenceMatch: referenceMatches(line.reference, line.transactionId, batch.bankReference),
    dateDifferenceDays: Math.round(Math.abs(line.transactionDate.getTime() - batch.bankValueDate.getTime()) / DAY_MS),
  }));
}

export async function listSettlementReconciliation(org: string, options: { page: number; limit: number; status: "all" | "matched" | "unmatched" }) {
  const filter: Record<string, unknown> = { organizationId: org };
  if (options.status !== "all") filter.status = options.status;
  const [total, lines] = await Promise.all([
    BankStatementLine.countDocuments(filter),
    BankStatementLine.find(filter).sort({ transactionDate: -1, _id: -1 })
      .skip((options.page - 1) * options.limit).limit(options.limit).lean(),
  ]);
  const rows = await Promise.all(lines.map(async line => {
    const candidates = line.status === "unmatched" ? await candidatesForLine(org, line) : [];
    return {
      statementLine: {
        id: String(line._id), transactionId: line.transactionId, transactionDate: line.transactionDate,
        bankAccountLabel: line.bankAccountLabel, direction: line.direction ?? "debit",
        amountMinor: line.amountMinor, currency: line.currency, reference: line.reference,
        description: line.description, status: line.status,
        matchedSettlementBatchId: line.matchedSettlementBatchId ? String(line.matchedSettlementBatchId) : null,
        matchedPaymentId: line.matchedPaymentId ? String(line.matchedPaymentId) : null,
      },
      candidates,
      classification: line.status === "matched" ? "matched" : classifyReconciliationCandidates(candidates),
    };
  }));
  return { page: options.page, limit: options.limit, total, totalPages: Math.ceil(total / options.limit), items: rows };
}

export async function getSettlementReconciliationSummary(org: string) {
  const [totalLines, unmatchedLines, matchedLines, confirmedBatches, linkedBatchIds] = await Promise.all([
    BankStatementLine.countDocuments({ organizationId: org }),
    BankStatementLine.countDocuments({ organizationId: org, status: "unmatched" }),
    BankStatementLine.countDocuments({ organizationId: org, status: "matched" }),
    SettlementBatch.countDocuments({ organizationId: org, status: "confirmed" }),
    SettlementBatchLine.distinct("settlementBatchId", { organizationId: org }),
  ]);
  const linkedConfirmed = linkedBatchIds.length ? await SettlementBatch.countDocuments({
    organizationId: org, status: "confirmed", _id: { $in: linkedBatchIds },
  }) : 0;
  const unmatchedSettlements = Math.max(0, confirmedBatches - linkedConfirmed);
  return {
    generatedAt: new Date().toISOString(),
    totalStatementLines: totalLines,
    matchedStatementLines: matchedLines,
    unmatchedStatementLines: unmatchedLines,
    confirmedSettlements: confirmedBatches,
    reconciledSettlements: linkedConfirmed,
    unmatchedConfirmedSettlements: unmatchedSettlements,
    note: "Counts are tenant-scoped. A manual match is never made automatically.",
  };
}

export async function matchStatementLineToSettlement(
  org: string, actor: string, lineId: string, settlementId: string, note: string | undefined, meta: Meta,
) {
  if (!validId(lineId) || !validId(settlementId)) throw new SettlementError("Invalid reconciliation identifier");
  const normalizedNote = note?.trim() ?? "";
  if (normalizedNote.length > 500) throw new SettlementError("Reconciliation note must be 500 characters or fewer");
  const session = await mongoose.startSession();
  let response: Record<string, unknown> | null = null;
  try {
    await session.withTransaction(async () => {
      const line = await BankStatementLine.findOne({
        _id: lineId, organizationId: org, status: "unmatched", matchedPaymentId: null,
        matchedSettlementBatchId: null,
      }).session(session);
      if (!line) throw new SettlementError("Only an unmatched statement line can be reconciled", 409);
      if ((line.direction ?? "debit") !== "debit") throw new SettlementError("Only debit statement lines can be matched to outgoing settlements", 409);
      const batch = await SettlementBatch.findOne({
        _id: settlementId, organizationId: org, status: "confirmed",
      }).session(session);
      if (!batch) throw new SettlementError("Only a confirmed settlement in this organization can be reconciled", 409);
      const account = await BankAccount.findOne({
        _id: batch.bankAccountId, organizationId: org,
      }).session(session);
      if (!account || account.name !== line.bankAccountLabel) throw new SettlementError("Statement bank account does not match the settlement bank account", 409);
      if (line.currency !== batch.bankCurrency || line.amountMinor !== batch.bankDebitMinor) {
        throw new SettlementError("Statement debit amount and currency must exactly match the confirmed settlement", 409);
      }
      if (!isWithinSettlementDateWindow(line.transactionDate, batch.bankValueDate)) {
        throw new SettlementError("Statement transaction date must be within three days of the settlement value date", 409);
      }
      const referenceMatch = referenceMatches(line.reference, line.transactionId, batch.bankReference);
      if (batch.bankReference.trim() && !referenceMatch && normalizedNote.length < 10) {
        throw new SettlementError("A 10–500 character reconciliation note is required when the bank reference differs", 400);
      }
      const [link] = await SettlementBatchLine.create([{
        organizationId: org, settlementBatchId: batch._id, bankStatementLineId: line._id,
        direction: "debit", amountMinor: line.amountMinor, createdBy: actor,
        ...(normalizedNote ? { matchNote: normalizedNote } : {}),
      }], { session });
      if (!link) throw new SettlementError("Settlement reconciliation link could not be created", 409);
      const updated = await BankStatementLine.findOneAndUpdate({
        _id: line._id, organizationId: org, status: "unmatched",
        matchedPaymentId: null, matchedSettlementBatchId: null,
      }, {
        $set: { status: "matched", matchedSettlementBatchId: batch._id, matchedSettlementBy: actor, matchedSettlementAt: new Date() },
      }, { new: true, runValidators: true, session });
      if (!updated) throw new SettlementError("Statement line changed during reconciliation; retry the operation", 409);
      await audit(org, actor, "settlement_statement_line.matched", line.id, {
        settlementBatchId: batch.id, batchNumber: batch.batchNumber,
        statementTransactionId: line.transactionId, amountMinor: line.amountMinor,
        currency: line.currency, referenceMatch, note: normalizedNote || null,
      }, meta, session);
      response = {
        statementLineId: line.id, settlementId: batch.id, batchNumber: batch.batchNumber,
        status: "matched", referenceMatch, matchedAt: updated.matchedSettlementAt,
      };
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === 11000) {
      throw new SettlementError("This statement line or settlement has already been reconciled", 409);
    }
    throw error;
  } finally {
    await session.endSession();
  }
  if (!response) throw new SettlementError("Settlement reconciliation did not complete", 409);
  return response;
}
