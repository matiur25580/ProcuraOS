import mongoose, { Types } from "mongoose";
import { AuditEvent } from "../../models/audit-event.model.js";
import { FxQuoteSnapshot } from "../../models/fx-quote-snapshot.model.js";
import { SettlementAllocation } from "../../models/settlement-allocation.model.js";
import { SettlementBatch } from "../../models/settlement-batch.model.js";
import { SettlementFeeComponent } from "../../models/settlement-fee-component.model.js";
import { SupplierPayment } from "../../models/supplier-payment.model.js";
import { convertMinorUnits, sumMinorAmounts } from "../../services/money.js";
import { calculateTotals, SettlementError } from "./settlement.service.js";

type Meta = { ipAddress?: string; userAgent?: string };
const validId = (id: string) => Types.ObjectId.isValid(id);

export function assertSettlementSeparation(actor: string, creator: string, proposer?: string | null) {
  if (actor === creator || (proposer && actor === proposer)) {
    throw new SettlementError("Settlement approval requires a different user from the creator and proposer", 403);
  }
}

function assertReversalSeparation(actor: string, creator: string, confirmer: string) {
  if (actor === creator || actor === confirmer) {
    throw new SettlementError("Settlement reversal requires a user different from both the creator and confirmer", 403);
  }
}

async function audit(org: string, actor: string, action: string, batchId: string, metadata: Record<string, unknown>, meta: Meta, session: mongoose.ClientSession) {
  await AuditEvent.create([{
    organizationId: org, actorUserId: actor, action, targetType: "settlement_batch", targetId: batchId, metadata,
    ...(meta.ipAddress ? { ipAddress: meta.ipAddress } : {}),
    ...(meta.userAgent ? { userAgent: meta.userAgent } : {}),
  }], { session });
}

async function loadBalancedSnapshot(org: string, batchId: Types.ObjectId, session: mongoose.ClientSession) {
  const batch = await SettlementBatch.findOne({ _id: batchId, organizationId: org }).session(session);
  if (!batch) throw new SettlementError("Settlement batch was not found", 404);
  const [allocations, fees] = await Promise.all([
    SettlementAllocation.find({ organizationId: org, settlementBatchId: batchId }).session(session).lean(),
    SettlementFeeComponent.find({ organizationId: org, settlementBatchId: batchId }).session(session).lean(),
  ]);
  if (!allocations.length) throw new SettlementError("A settlement must contain at least one allocation", 409);
  const quoteIds = allocations.flatMap(item => item.fxQuoteSnapshotId ? [item.fxQuoteSnapshotId] : []);
  const quotes = quoteIds.length ? await FxQuoteSnapshot.find({ organizationId: org, _id: { $in: quoteIds } }).session(session).lean() : [];
  const quoteById = new Map(quotes.map(item => [String(item._id), item]));
  const converted = allocations.map(item => {
    if (item.paymentCurrency === item.bankCurrency) {
      if (item.fxQuoteSnapshotId) throw new SettlementError("Same-currency allocation cannot use an FX quote", 409);
      return { paymentPrincipalMinor: item.paymentPrincipalMinor, bankPrincipalMinor: item.bankPrincipalMinor };
    }
    const quote = item.fxQuoteSnapshotId ? quoteById.get(String(item.fxQuoteSnapshotId)) : undefined;
    if (!quote || quote.baseCurrency !== item.paymentCurrency || quote.quoteCurrency !== item.bankCurrency ||
      quote.quotedAt.getTime() > batch.bankValueDate.getTime() || quote.validUntil.getTime() < batch.bankValueDate.getTime()) {
      throw new SettlementError("An allocation has a missing, mismatched or expired FX snapshot", 409);
    }
    return {
      paymentPrincipalMinor: convertMinorUnits({
        amountMinor: item.paymentPrincipalMinor,
        baseCurrency: item.paymentCurrency,
        quoteCurrency: item.bankCurrency,
        rateNumerator: quote.rateNumerator,
        rateDenominator: quote.rateDenominator,
        roundingMode: quote.roundingMode,
      }),
      bankPrincipalMinor: item.bankPrincipalMinor,
    };
  });
  const totals = calculateTotals(converted, fees.map(item => ({ amountMinor: item.amountMinor, payer: item.payer })), batch.bankDebitMinor);
  if (!totals.balanced) throw new SettlementError("Settlement no longer balances and cannot advance", 409);
  return { batch, allocations, fees, totals };
}

export async function proposeSettlement(org: string, actor: string, id: string, meta: Meta) {
  if (!validId(id)) throw new SettlementError("Invalid settlement identifier");
  const session = await mongoose.startSession();
  let response: Record<string, unknown> | null = null;
  try {
    await session.withTransaction(async () => {
      const snapshot = await loadBalancedSnapshot(org, new Types.ObjectId(id), session);
      if (snapshot.batch.status !== "draft") throw new SettlementError("Only a draft settlement can be proposed", 409);
      snapshot.batch.status = "proposed";
      snapshot.batch.proposedBy = new Types.ObjectId(actor);
      snapshot.batch.proposedAt = new Date();
      snapshot.batch.version += 1;
      await snapshot.batch.save({ session });
      await audit(org, actor, "settlement_batch.proposed", id, {
        batchNumber: snapshot.batch.batchNumber, bankDebitMinor: snapshot.batch.bankDebitMinor,
        bankCurrency: snapshot.batch.bankCurrency, allocationCount: snapshot.allocations.length,
        feeCount: snapshot.fees.length, balanced: true,
      }, meta, session);
      response = { settlementId: id, status: "proposed", proposedAt: snapshot.batch.proposedAt };
    });
  } finally { await session.endSession(); }
  if (!response) throw new SettlementError("Settlement proposal did not complete", 409);
  return response;
}

export async function confirmSettlement(org: string, actor: string, id: string, meta: Meta) {
  if (!validId(id)) throw new SettlementError("Invalid settlement identifier");
  const session = await mongoose.startSession();
  let response: Record<string, unknown> | null = null;
  try {
    await session.withTransaction(async () => {
      const snapshot = await loadBalancedSnapshot(org, new Types.ObjectId(id), session);
      if (snapshot.batch.status !== "proposed") throw new SettlementError("Only a proposed settlement can be confirmed", 409);
      assertSettlementSeparation(actor, String(snapshot.batch.createdBy), snapshot.batch.proposedBy ? String(snapshot.batch.proposedBy) : null);
      const paymentIds = [...new Set(snapshot.allocations.map(item => String(item.supplierPaymentId)))];
      const paidPaymentIds: string[] = [];
      for (const paymentId of paymentIds) {
        const payment = await SupplierPayment.findOneAndUpdate(
          { _id: paymentId, organizationId: org, status: "scheduled" },
          { $inc: { settlementReservationVersion: 1 } },
          { new: true, session, runValidators: true },
        );
        if (!payment) throw new SettlementError("A supplier payment is no longer scheduled; confirmation was aborted", 409);
        const paymentAllocations = await SettlementAllocation.find({ organizationId: org, supplierPaymentId: payment._id }).session(session).lean();
        const batchIds = [...new Set(paymentAllocations.map(item => String(item.settlementBatchId)))];
        const activeBatches = await SettlementBatch.find({
          _id: { $in: batchIds.map(value => new Types.ObjectId(value)) }, organizationId: org,
          status: { $in: ["confirmed", "proposed"] },
        }).select("_id status").session(session).lean();
        const activeIds = new Set(activeBatches.map(item => String(item._id)));
        const committed = sumMinorAmounts(paymentAllocations
          .filter(item => activeIds.has(String(item.settlementBatchId)))
          .map(item => item.paymentPrincipalMinor));
        if (committed > payment.amountMinor) throw new SettlementError("Confirmed and proposed allocations exceed a supplier payment amount", 409);
        // Other proposed batches reserve capacity, but only this confirmation
        // and already-confirmed batches count toward paid status.
        const confirmedIds = new Set(activeBatches
          .filter(item => item.status === "confirmed" || String(item._id) === id)
          .map(item => String(item._id)));
        const confirmedCommitted = sumMinorAmounts(paymentAllocations
          .filter(item => confirmedIds.has(String(item.settlementBatchId)))
          .map(item => item.paymentPrincipalMinor));
        if (confirmedCommitted === payment.amountMinor) {
          payment.status = "paid";
          payment.externalReference = `settlement:${snapshot.batch.batchNumber}`;
          payment.paidAt = snapshot.batch.bankValueDate;
          payment.settledBy = new Types.ObjectId(actor);
          await payment.save({ session });
          paidPaymentIds.push(payment.id);
        }
      }
      snapshot.batch.status = "confirmed";
      snapshot.batch.confirmedBy = new Types.ObjectId(actor);
      snapshot.batch.confirmedAt = new Date();
      snapshot.batch.version += 1;
      await snapshot.batch.save({ session });
      await audit(org, actor, "settlement_batch.confirmed", id, {
        batchNumber: snapshot.batch.batchNumber, bankDebitMinor: snapshot.batch.bankDebitMinor,
        bankCurrency: snapshot.batch.bankCurrency, allocationCount: snapshot.allocations.length,
        supplierPaymentsMarkedPaid: paidPaymentIds,
        note: "Confirmation records settlement completion; it does not initiate a bank transfer.",
      }, meta, session);
      response = { settlementId: id, status: "confirmed", confirmedAt: snapshot.batch.confirmedAt, supplierPaymentsMarkedPaid: paidPaymentIds };
    });
  } finally { await session.endSession(); }
  if (!response) throw new SettlementError("Settlement confirmation did not complete", 409);
  return response;
}

export async function reverseSettlement(org: string, actor: string, id: string, reason: string, meta: Meta) {
  if (!validId(id)) throw new SettlementError("Invalid settlement identifier");
  const normalizedReason = reason.trim();
  if (normalizedReason.length < 10 || normalizedReason.length > 1000) throw new SettlementError("Reversal reason must contain 10–1000 characters");
  const session = await mongoose.startSession();
  let response: Record<string, unknown> | null = null;
  try {
    await session.withTransaction(async () => {
      const original = await SettlementBatch.findOne({ _id: id, organizationId: org }).session(session);
      if (!original) throw new SettlementError("Settlement batch was not found", 404);
      if (original.status !== "confirmed") throw new SettlementError("Only a confirmed settlement can be reversed", 409);
      assertReversalSeparation(actor, String(original.createdBy), String(original.confirmedBy));
      const allocations = await SettlementAllocation.find({ organizationId: org, settlementBatchId: original._id }).session(session).lean();
      const fees = await SettlementFeeComponent.find({ organizationId: org, settlementBatchId: original._id }).session(session).lean();
      // Mark the source as reversed inside this transaction before recalculating
      // remaining confirmed allocations, so this batch is excluded from the balance.
      original.status = "reversed";
      original.reversedBy = new Types.ObjectId(actor);
      original.reversedAt = new Date();
      original.reversalReason = normalizedReason;
      original.version += 1;
      await original.save({ session });

      const paymentIds = [...new Set(allocations.map(item => String(item.supplierPaymentId)))];
      for (const paymentId of paymentIds) {
        const payment = await SupplierPayment.findOne({
          _id: paymentId, organizationId: org, status: { $in: ["scheduled", "paid"] },
        }).session(session);
        if (!payment) continue;
        const locked = await SupplierPayment.findOneAndUpdate(
          { _id: payment._id, organizationId: org, status: payment.status },
          { $inc: { settlementReservationVersion: 1 } },
          { new: true, session, runValidators: true },
        );
        if (!locked) throw new SettlementError("A supplier payment changed during reversal; retry the operation", 409);
        const allAllocations = await SettlementAllocation.find({ organizationId: org, supplierPaymentId: payment._id }).session(session).lean();
        const relatedIds = [...new Set(allAllocations.map(item => String(item.settlementBatchId)))];
        const stillConfirmed = await SettlementBatch.find({
          _id: { $in: relatedIds.map(value => new Types.ObjectId(value)) }, organizationId: org,
          status: "confirmed",
        }).select("_id").session(session).lean();
        const confirmedIds = new Set(stillConfirmed.map(item => String(item._id)));
        const remaining = sumMinorAmounts(allAllocations.filter(item => confirmedIds.has(String(item.settlementBatchId))).map(item => item.paymentPrincipalMinor));
        if (payment.status === "paid" && payment.externalReference.startsWith("settlement:") && remaining < payment.amountMinor) {
          locked.status = "scheduled";
          locked.externalReference = "";
          locked.paidAt = null;
          locked.settledBy = null;
          await locked.save({ session });
        }
      }
      const suffix = new Types.ObjectId().toString().slice(-8).toUpperCase();
      const reversalNumber = `${original.batchNumber.slice(0, 60)}-REV-${suffix}`;
      const [reversal] = await SettlementBatch.create([{
        organizationId: org, batchNumber: reversalNumber, bankAccountId: original.bankAccountId,
        bankCurrency: original.bankCurrency, bankValueDate: original.bankValueDate,
        bankReference: original.bankReference, bankDebitMinor: original.bankDebitMinor,
        bankFeeMinor: original.bankFeeMinor, status: "reversed", source: original.source,
        createdBy: actor, reversedBy: actor, reversedAt: new Date(),
        reversalOfBatchId: original._id, reversalReason: normalizedReason,
      }], { session });
      if (!reversal) throw new SettlementError("Compensating reversal record could not be created", 409);
      await audit(org, actor, "settlement_batch.reversed", id, {
        reversalBatchId: reversal.id, reversalBatchNumber: reversalNumber,
        originalBatchNumber: original.batchNumber, reversalReason: normalizedReason,
        bankDebitMinor: original.bankDebitMinor, bankCurrency: original.bankCurrency,
        allocations: allocations.map(item => ({
          supplierPaymentId: String(item.supplierPaymentId), paymentCurrency: item.paymentCurrency,
          paymentPrincipalMinor: item.paymentPrincipalMinor, bankCurrency: item.bankCurrency,
          bankPrincipalMinor: item.bankPrincipalMinor, fxQuoteSnapshotId: item.fxQuoteSnapshotId ? String(item.fxQuoteSnapshotId) : null,
        })),
        fees: fees.map(item => ({ feeType: item.feeType, amountMinor: item.amountMinor, currency: item.currency, payer: item.payer })),
        note: "A separate compensating reversal record was created; the confirmed source snapshot remains intact.",
      }, meta, session);
      response = { settlementId: id, status: "reversed", reversalSettlementId: reversal.id, reversalBatchNumber: reversalNumber, reversedAt: reversal.reversedAt };
    });
  } finally { await session.endSession(); }
  if (!response) throw new SettlementError("Settlement reversal did not complete", 409);
  return response;
}
