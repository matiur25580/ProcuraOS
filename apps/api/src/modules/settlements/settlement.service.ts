import mongoose, { Types } from "mongoose";
import { AuditEvent } from "../../models/audit-event.model.js";
import { BankAccount } from "../../models/bank-account.model.js";
import { BankStatementLine } from "../../models/bank-statement-line.model.js";
import { FxQuoteSnapshot } from "../../models/fx-quote-snapshot.model.js";
import { SettlementAllocation } from "../../models/settlement-allocation.model.js";
import { SettlementBatch } from "../../models/settlement-batch.model.js";
import { SettlementFeeComponent } from "../../models/settlement-fee-component.model.js";
import { SupplierPayment } from "../../models/supplier-payment.model.js";
import { convertMinorUnits, getCurrencyExponent, sumMinorAmounts } from "../../services/money.js";
import type { CreateSettlementDraftInput } from "./settlement.schemas.js";

type RequestMeta = { ipAddress?: string; userAgent?: string };
type AllocationInput = CreateSettlementDraftInput["allocations"][number];
type FeeInput = CreateSettlementDraftInput["fees"][number];

export class SettlementError extends Error {
  constructor(message: string, readonly statusCode = 400) {
    super(message);
    this.name = "SettlementError";
  }
}

const validId = (value: string) => Types.ObjectId.isValid(value);

function calculateAllocation(input: AllocationInput, paymentCurrency: string, bankCurrency: string, quote?: {
  baseCurrency: string; quoteCurrency: string; rateNumerator: number; rateDenominator: number; roundingMode: "down" | "up" | "half_up" | "half_even";
}) {
  if (paymentCurrency === bankCurrency) {
    if (input.fxQuoteSnapshotId) throw new SettlementError("Same-currency allocations must not reference an FX quote");
    if (input.paymentPrincipalMinor !== input.bankPrincipalMinor) {
      throw new SettlementError("Same-currency payment and bank principal amounts must match exactly");
    }
    return input.bankPrincipalMinor;
  }
  if (!quote) throw new SettlementError("A tenant-owned FX quote snapshot is required for cross-currency allocations");
  if (quote.baseCurrency !== paymentCurrency || quote.quoteCurrency !== bankCurrency) {
    throw new SettlementError("FX quote currency pair does not match the payment and bank currencies");
  }
  const converted = convertMinorUnits({
    amountMinor: input.paymentPrincipalMinor,
    baseCurrency: paymentCurrency,
    quoteCurrency: bankCurrency,
    rateNumerator: quote.rateNumerator,
    rateDenominator: quote.rateDenominator,
    roundingMode: quote.roundingMode,
  });
  if (converted !== input.bankPrincipalMinor) {
    throw new SettlementError("Bank principal does not equal the exact FX conversion from the stored quote snapshot");
  }
  return converted;
}

export function calculateTotals(
  allocations: Array<{ paymentPrincipalMinor: number; bankPrincipalMinor: number }>,
  fees: Array<{ amountMinor: number; payer: "buyer" | "supplier" }>,
  bankDebitMinor: number,
) {
  const convertedGrossMinor = sumMinorAmounts(allocations.map(item => item.paymentPrincipalMinor));
  const bankPrincipalMinor = sumMinorAmounts(allocations.map(item => item.bankPrincipalMinor));
  const buyerFeesMinor = sumMinorAmounts(fees.filter(item => item.payer === "buyer").map(item => item.amountMinor));
  const supplierFeesMinor = sumMinorAmounts(fees.filter(item => item.payer === "supplier").map(item => item.amountMinor));
  const totalFeesMinor = sumMinorAmounts(fees.map(item => item.amountMinor));
  if (supplierFeesMinor > convertedGrossMinor) {
    throw new SettlementError("Supplier-paid fees exceed the gross converted payment principal");
  }
  const expectedBankPrincipalMinor = convertedGrossMinor - supplierFeesMinor;
  const expectedBankDebitMinor = sumMinorAmounts([bankPrincipalMinor, buyerFeesMinor]);
  const principalBalanced = bankPrincipalMinor === expectedBankPrincipalMinor;
  const debitBalanced = bankDebitMinor === expectedBankDebitMinor;
  return {
    convertedGrossMinor,
    bankPrincipalMinor,
    buyerFeesMinor,
    supplierFeesMinor,
    totalFeesMinor,
    expectedBankPrincipalMinor,
    expectedBankDebitMinor,
    varianceMinor: bankDebitMinor - expectedBankDebitMinor,
    principalBalanced,
    debitBalanced,
    balanced: principalBalanced && debitBalanced,
  };
}

async function audit(org: string, actor: string, batchId: string, metadata: Record<string, unknown>, meta: RequestMeta, session: mongoose.ClientSession) {
  await AuditEvent.create([{
    organizationId: org,
    actorUserId: actor,
    action: "settlement_batch.draft_created",
    targetType: "settlement_batch",
    targetId: batchId,
    metadata,
    ...(meta.ipAddress ? { ipAddress: meta.ipAddress } : {}),
    ...(meta.userAgent ? { userAgent: meta.userAgent } : {}),
  }], { session });
}

export async function createSettlementDraft(org: string, actor: string, input: CreateSettlementDraftInput, meta: RequestMeta) {
  if (!validId(input.bankAccountId)) throw new SettlementError("Invalid bank account identifier");
  try {
    getCurrencyExponent(input.bankCurrency);
  } catch (error) {
    throw new SettlementError(error instanceof Error ? error.message : "Unsupported bank currency");
  }
  const paymentIds = input.allocations.map(item => item.supplierPaymentId);
  if (new Set(paymentIds).size !== paymentIds.length) {
    throw new SettlementError("A supplier payment may appear only once in a settlement draft");
  }
  const quoteIds = input.allocations.flatMap(item => item.fxQuoteSnapshotId ? [item.fxQuoteSnapshotId] : []);

  const session = await mongoose.startSession();
  let result: { batchId: string; preview: Record<string, unknown> } | null = null;
  try {
    await session.withTransaction(async () => {
      const bankAccount = await BankAccount.findOne({
        _id: input.bankAccountId, organizationId: org, status: "active",
      }).session(session);
      if (!bankAccount) throw new SettlementError("Active bank account was not found in this organization", 404);
      if (bankAccount.currency !== input.bankCurrency) {
        throw new SettlementError("Settlement currency must match the selected bank account currency");
      }

      const paymentObjectIds = paymentIds.map(id => new Types.ObjectId(id));
      const payments = await SupplierPayment.find({
        _id: { $in: paymentObjectIds }, organizationId: org, status: "scheduled",
      }).session(session);
      if (payments.length !== paymentIds.length) {
        throw new SettlementError("Every allocation must reference a scheduled supplier payment in this organization", 409);
      }
      // Touch each payment document inside the transaction. Concurrent drafts
      // for the same payment now conflict instead of over-reserving its balance.
      const lockedPayments = [];
      for (const payment of payments) {
        const locked = await SupplierPayment.findOneAndUpdate(
          { _id: payment._id, organizationId: org, status: "scheduled" },
          { $inc: { settlementReservationVersion: 1 } },
          { new: true, session, runValidators: true },
        );
        if (!locked) throw new SettlementError("Supplier payment changed while the settlement draft was being prepared", 409);
        lockedPayments.push(locked);
      }
      const paymentById = new Map(lockedPayments.map(payment => [payment.id, payment]));
      const quoteObjectIds = [...new Set(quoteIds)].map(id => new Types.ObjectId(id));
      const quotes = quoteIds.length ? await FxQuoteSnapshot.find({
        _id: { $in: quoteObjectIds }, organizationId: org,
      }).session(session) : [];
      if (quotes.length !== new Set(quoteIds).size) {
        throw new SettlementError("One or more FX quote snapshots do not belong to this organization", 404);
      }
      const quoteById = new Map(quotes.map(quote => [quote.id, quote]));
      const valueDate = new Date(input.bankValueDate);

      const priorAllocations = await SettlementAllocation.find({
        organizationId: org, supplierPaymentId: { $in: paymentObjectIds },
      }).session(session).lean();
      const priorBatchIds = [...new Set(priorAllocations.map(item => String(item.settlementBatchId)))];
      const priorBatches = priorBatchIds.length ? await SettlementBatch.find({
        _id: { $in: priorBatchIds.map(id => new Types.ObjectId(id)) },
        organizationId: org, status: { $in: ["draft", "proposed", "confirmed"] },
      }).select("_id").session(session).lean() : [];
      const activeBatchIds = new Set(priorBatches.map(item => String(item._id)));
      const reservedByPayment = new Map<string, number>();
      for (const allocation of priorAllocations) {
        if (!activeBatchIds.has(String(allocation.settlementBatchId))) continue;
        const key = String(allocation.supplierPaymentId);
        const previous = reservedByPayment.get(key) ?? 0;
        reservedByPayment.set(key, sumMinorAmounts([previous, allocation.paymentPrincipalMinor]));
      }

      const convertedAllocations: Array<{ paymentPrincipalMinor: number; bankPrincipalMinor: number }> = [];
      const allocationDocs: Array<Record<string, unknown>> = [];
      for (let index = 0; index < input.allocations.length; index++) {
        const allocation = input.allocations[index]!;
        const payment = paymentById.get(allocation.supplierPaymentId);
        if (!payment) throw new SettlementError("Supplier payment could not be resolved", 404);
        const alreadyReserved = reservedByPayment.get(payment.id) ?? 0;
        const remaining = payment.amountMinor - alreadyReserved;
        if (allocation.paymentPrincipalMinor > remaining) {
          throw new SettlementError(`Allocation exceeds the remaining unreserved amount for payment ${payment.id}`, 409);
        }
        const quote = allocation.fxQuoteSnapshotId ? quoteById.get(allocation.fxQuoteSnapshotId) : undefined;
        if (payment.currency !== input.bankCurrency && !quote) {
          throw new SettlementError("Cross-currency allocation requires an FX quote snapshot");
        }
        if (quote && (quote.quotedAt.getTime() > valueDate.getTime() || quote.validUntil.getTime() < valueDate.getTime())) {
          throw new SettlementError("FX quote snapshot must be valid on the settlement value date");
        }
        const bankPrincipalMinor = calculateAllocation(
          allocation,
          payment.currency,
          input.bankCurrency,
          quote ? {
            baseCurrency: quote.baseCurrency,
            quoteCurrency: quote.quoteCurrency,
            rateNumerator: quote.rateNumerator,
            rateDenominator: quote.rateDenominator,
            roundingMode: quote.roundingMode,
          } : undefined,
        );
        convertedAllocations.push({
          paymentPrincipalMinor: payment.currency === input.bankCurrency ? allocation.paymentPrincipalMinor : bankPrincipalMinor,
          bankPrincipalMinor,
        });
        allocationDocs.push({
          organizationId: org,
          settlementBatchId: new Types.ObjectId(),
          supplierPaymentId: payment._id,
          paymentCurrency: payment.currency,
          paymentPrincipalMinor: allocation.paymentPrincipalMinor,
          bankCurrency: input.bankCurrency,
          bankPrincipalMinor,
          ...(quote ? { fxQuoteSnapshotId: quote._id } : {}),
          allocationSequence: index + 1,
          idempotencyKey: allocation.idempotencyKey,
          createdBy: actor,
        });
      }

      const sourceLineIds = input.fees.flatMap(fee => fee.sourceStatementLineId ? [fee.sourceStatementLineId] : []);
      if (new Set(sourceLineIds).size !== sourceLineIds.length) {
        throw new SettlementError("A statement line can be referenced by only one fee component in a batch");
      }
      if (sourceLineIds.length) {
        const sourceLines = await BankStatementLine.find({
          _id: { $in: sourceLineIds.map(id => new Types.ObjectId(id)) }, organizationId: org,
        }).session(session);
        if (sourceLines.length !== sourceLineIds.length) {
          throw new SettlementError("One or more fee evidence statement lines were not found in this organization", 404);
        }
      }
      const feeDocs = input.fees.map((fee: FeeInput) => ({
        organizationId: org,
        feeType: fee.feeType,
        currency: input.bankCurrency,
        amountMinor: fee.amountMinor,
        payer: fee.payer,
        ...(fee.sourceStatementLineId ? { sourceStatementLineId: new Types.ObjectId(fee.sourceStatementLineId) } : {}),
        ...(fee.reference ? { reference: fee.reference } : {}),
        ...(fee.evidenceReference ? { evidenceReference: fee.evidenceReference } : {}),
        recordedBy: actor,
      }));
      const feeTotals = calculateTotals(
        convertedAllocations,
        input.fees,
        input.bankDebitMinor,
      );
      if (!feeTotals.balanced) {
        throw new SettlementError("Settlement draft does not balance: converted principal, supplier-paid fees and bank debit must reconcile exactly", 409);
      }

      const [batch] = await SettlementBatch.create([{
        organizationId: org,
        batchNumber: input.batchNumber,
        bankAccountId: bankAccount._id,
        bankCurrency: input.bankCurrency,
        bankValueDate: valueDate,
        bankReference: input.bankReference ?? "",
        bankDebitMinor: input.bankDebitMinor,
        bankFeeMinor: feeTotals.totalFeesMinor,
        status: "draft",
        source: "manual",
        createdBy: actor,
      }], { session });
      if (!batch) throw new Error("Settlement draft creation returned no batch");
      const finalAllocationDocs = allocationDocs.map(item => ({ ...item, settlementBatchId: batch._id }));
      if (finalAllocationDocs.length) await SettlementAllocation.create(finalAllocationDocs, { session });
      const finalFeeDocs = feeDocs.map(item => ({ ...item, settlementBatchId: batch._id }));
      if (finalFeeDocs.length) await SettlementFeeComponent.create(finalFeeDocs, { session });
      await audit(org, actor, batch.id, {
        batchNumber: batch.batchNumber,
        allocationCount: finalAllocationDocs.length,
        feeCount: finalFeeDocs.length,
        bankDebitMinor: input.bankDebitMinor,
        bankCurrency: input.bankCurrency,
        balanced: true,
      }, meta, session);
      result = {
        batchId: batch.id,
        preview: {
          batchNumber: batch.batchNumber,
          bankCurrency: input.bankCurrency,
          bankDebitMinor: input.bankDebitMinor,
          ...feeTotals,
          allocationCount: finalAllocationDocs.length,
          feeCount: finalFeeDocs.length,
          balanced: true,
        },
      };
    });
  } catch (error) {
    if (error instanceof SettlementError) throw error;
    if (error && typeof error === "object" && "code" in error && error.code === 11000) {
      throw new SettlementError("Batch number or allocation idempotency key is already in use within this organization", 409);
    }
    throw error;
  } finally {
    await session.endSession();
  }
  if (!result) throw new SettlementError("Settlement draft transaction did not complete", 409);
  return result;
}

export async function getSettlementPreview(org: string, settlementId: string) {
  if (!validId(settlementId)) throw new SettlementError("Invalid settlement identifier");
  const batch = await SettlementBatch.findOne({ _id: settlementId, organizationId: org }).lean();
  if (!batch) throw new SettlementError("Settlement batch was not found", 404);
  const [allocations, fees] = await Promise.all([
    SettlementAllocation.find({ organizationId: org, settlementBatchId: batch._id }).sort({ allocationSequence: 1 }).lean(),
    SettlementFeeComponent.find({ organizationId: org, settlementBatchId: batch._id }).sort({ createdAt: 1 }).lean(),
  ]);
  const quoteIds = allocations.flatMap(item => item.fxQuoteSnapshotId ? [item.fxQuoteSnapshotId] : []);
  const quotes = quoteIds.length ? await FxQuoteSnapshot.find({ organizationId: org, _id: { $in: quoteIds } }).lean() : [];
  const quoteById = new Map(quotes.map(item => [String(item._id), item]));
  const allocationPreview = allocations.map(item => {
    const quote = item.fxQuoteSnapshotId ? quoteById.get(String(item.fxQuoteSnapshotId)) : undefined;
    const converted = item.paymentCurrency === item.bankCurrency
      ? item.paymentPrincipalMinor
      : quote ? convertMinorUnits({
        amountMinor: item.paymentPrincipalMinor,
        baseCurrency: quote.baseCurrency,
        quoteCurrency: quote.quoteCurrency,
        rateNumerator: quote.rateNumerator,
        rateDenominator: quote.rateDenominator,
        roundingMode: quote.roundingMode,
      }) : null;
    return {
      supplierPaymentId: String(item.supplierPaymentId),
      paymentCurrency: item.paymentCurrency,
      paymentPrincipalMinor: item.paymentPrincipalMinor,
      bankCurrency: item.bankCurrency,
      bankPrincipalMinor: item.bankPrincipalMinor,
      convertedPrincipalMinor: converted,
      fxQuoteSnapshotId: item.fxQuoteSnapshotId ? String(item.fxQuoteSnapshotId) : null,
      fxQuoteAvailable: item.paymentCurrency === item.bankCurrency || Boolean(quote),
    };
  });
  const totals = calculateTotals(
    allocationPreview.map(item => ({ paymentPrincipalMinor: item.convertedPrincipalMinor ?? 0, bankPrincipalMinor: item.bankPrincipalMinor })),
    fees.map(item => ({ amountMinor: item.amountMinor, payer: item.payer })),
    batch.bankDebitMinor,
  );
  return {
    settlementId: String(batch._id),
    batchNumber: batch.batchNumber,
    status: batch.status,
    bankCurrency: batch.bankCurrency,
    bankValueDate: batch.bankValueDate,
    bankDebitMinor: batch.bankDebitMinor,
    allocations: allocationPreview,
    fees: fees.map(item => ({
      feeType: item.feeType,
      currency: item.currency,
      amountMinor: item.amountMinor,
      payer: item.payer,
      reference: item.reference,
    })),
    totals,
    balanced: totals.balanced && allocationPreview.every(item => item.fxQuoteAvailable),
  };
}
