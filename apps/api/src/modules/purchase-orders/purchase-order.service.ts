import { randomBytes } from "node:crypto";
import mongoose, { Types } from "mongoose";
import { AuditEvent } from "../../models/audit-event.model.js";
import { PurchaseOrder } from "../../models/purchase-order.model.js";
import { Quotation } from "../../models/quotation.model.js";
import { Requisition } from "../../models/requisition.model.js";
import { Rfq } from "../../models/rfq.model.js";
import { Supplier } from "../../models/supplier.model.js";
import type { CreatePurchaseOrderInput, ReceiveGoodsInput } from "./purchase-order.schemas.js";
type Meta = { ipAddress?: string; userAgent?: string };
export class PurchaseOrderError extends Error { constructor(message: string, readonly statusCode = 400) { super(message); this.name = "PurchaseOrderError"; } }
const validId = (id: string) => Types.ObjectId.isValid(id);
async function audit(org: string, actor: string, action: string, type: string, id: string, metadata: Record<string, unknown>, meta: Meta, session?: mongoose.ClientSession) {
  const event = { organizationId: org, actorUserId: actor, action, targetType: type, targetId: id, metadata, ...(meta.ipAddress ? { ipAddress: meta.ipAddress } : {}), ...(meta.userAgent ? { userAgent: meta.userAgent } : {}) };
  if (session) await AuditEvent.create([event], { session });
  else await AuditEvent.create(event);
}
const poNumber = () => "PO-" + new Date().toISOString().slice(0, 10).replaceAll("-", "") + "-" + randomBytes(3).toString("hex").toUpperCase();
const receiptNumber = () => "GRN-" + new Date().toISOString().slice(0, 10).replaceAll("-", "") + "-" + randomBytes(3).toString("hex").toUpperCase();
export async function listPurchaseOrders(org: string) {
  return PurchaseOrder.find({ organizationId: org }).sort({ createdAt: -1 }).limit(200).populate("supplierId", "displayName email country").populate("rfqId", "rfqNumber title").lean();
}
export async function createPurchaseOrderFromAward(org: string, actor: string, input: CreatePurchaseOrderInput, meta: Meta) {
  if (!validId(input.rfqId) || !validId(input.quotationId)) {
    throw new PurchaseOrderError("Invalid RFQ or quotation identifier", 400);
  }

  const session = await mongoose.startSession();
  let created: InstanceType<typeof PurchaseOrder> | undefined;
  try {
    await session.withTransaction(async () => {
      const rfq = await Rfq.findOne({
        _id: input.rfqId, organizationId: org, status: "awarded",
      }).session(session);
      if (!rfq) throw new PurchaseOrderError("Only an awarded RFQ can generate a purchase order", 409);

      const quote = await Quotation.findOne({
        _id: input.quotationId, organizationId: org, rfqId: rfq._id, status: "awarded",
      }).session(session);
      if (!quote) throw new PurchaseOrderError("The selected quotation is not the awarded quotation for this RFQ", 409);
      if (quote.currency !== rfq.currency) throw new PurchaseOrderError("Quotation currency does not match the RFQ currency", 409);

      const supplier = await Supplier.findOne({
        _id: quote.supplierId, organizationId: org, status: "approved",
      }).select("_id").session(session);
      if (!supplier) throw new PurchaseOrderError("Awarded supplier is no longer approved in this organization", 409);

      if (rfq.requisitionId && !await Requisition.exists({
        _id: rfq.requisitionId, organizationId: org, status: "approved",
      }).session(session)) {
        throw new PurchaseOrderError("Linked requisition is not approved in this organization", 409);
      }

      const existing = await PurchaseOrder.findOne({
        organizationId: org, quotationId: quote._id,
      }).session(session);
      if (existing) {
        created = existing;
        return;
      }

      const rfqItems = new Map(rfq.items.map((item) => [item._id.toString(), item]));
      const items = quote.items.map((line) => {
        const source = rfqItems.get(line.rfqItemId.toString());
        if (!source) throw new PurchaseOrderError("Awarded quotation contains an item outside the RFQ", 409);
        return {
          rfqItemId: source._id,
          description: source.description,
          quantity: source.quantity,
          unit: source.unit,
          unitPriceMinor: line.unitPriceMinor,
          receivedQuantity: 0,
        };
      });
      const totalMinor = items.reduce((sum, item) => sum + item.quantity * item.unitPriceMinor, 0);
      if (!Number.isSafeInteger(totalMinor) || totalMinor !== quote.totalMinor) {
        throw new PurchaseOrderError("Awarded quotation total failed server verification", 409);
      }

      const [order] = await PurchaseOrder.create([{
        organizationId: org,
        poNumber: poNumber(),
        supplierId: supplier._id,
        rfqId: rfq._id,
        quotationId: quote._id,
        requisitionId: rfq.requisitionId ?? null,
        currency: rfq.currency,
        items,
        totalMinor,
        status: "pending_approval",
        createdBy: actor,
      }], { session });
      if (!order) throw new Error("Purchase order creation returned no document");

      await audit(org, actor, "purchase_order.created_from_award", "purchase_order", order.id, {
        poNumber: order.poNumber,
        rfqId: rfq.id,
        quotationId: quote.id,
        totalMinor,
      }, meta, session);
      created = order;
    });
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === 11000)) throw error;
  } finally {
    await session.endSession();
  }

  if (created) return created;
  const duplicate = await PurchaseOrder.findOne({
    organizationId: org, quotationId: new Types.ObjectId(input.quotationId),
  });
  if (duplicate) return duplicate;
  throw new PurchaseOrderError("Purchase order could not be created from the awarded quotation", 409);
}

export async function approvePurchaseOrder(org: string, actor: string, id: string, meta: Meta) {
  if (!validId(id)) throw new PurchaseOrderError("Invalid purchase order identifier", 400);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const approved = await PurchaseOrder.findOneAndUpdate(
        { _id: id, organizationId: org, status: "pending_approval" },
        { $set: { status: "approved", approvedBy: actor, approvedAt: new Date() } },
        { new: true, runValidators: true, session },
      );
      if (!approved) throw new PurchaseOrderError("Pending purchase order was not found or has already been decided", 409);
      await audit(org, actor, "purchase_order.approved", "purchase_order", approved.id, { poNumber: approved.poNumber, totalMinor: approved.totalMinor }, meta, session);
    });
    return await PurchaseOrder.findOne({ _id: id, organizationId: org });
  } finally { await session.endSession(); }
}
export async function issuePurchaseOrder(org: string, actor: string, id: string, meta: Meta) {
  if (!validId(id)) throw new PurchaseOrderError("Invalid purchase order identifier", 400);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const issued = await PurchaseOrder.findOneAndUpdate(
        { _id: id, organizationId: org, status: "approved" },
        { $set: { status: "issued", issuedBy: actor, issuedAt: new Date() } },
        { new: true, runValidators: true, session },
      );
      if (!issued) throw new PurchaseOrderError("Only an approved purchase order can be issued", 409);
      await audit(org, actor, "purchase_order.issued", "purchase_order", issued.id, { poNumber: issued.poNumber }, meta, session);
    });
    return await PurchaseOrder.findOne({ _id: id, organizationId: org });
  } finally { await session.endSession(); }
}
export async function receiveGoods(org: string, actor: string, id: string, input: ReceiveGoodsInput, meta: Meta) {
  if (!validId(id)) throw new PurchaseOrderError("Invalid purchase order identifier", 400);
  const session = await mongoose.startSession();
  const newReceiptNumber = receiptNumber();
  try {
    await session.withTransaction(async () => {
      const order = await PurchaseOrder.findOne({ _id: id, organizationId: org, status: { $in: ["issued", "partially_received"] } }).session(session);
      if (!order) throw new PurchaseOrderError("Goods can only be received against an issued, outstanding purchase order", 409);
      const seen = new Set<string>();
      for (const received of input.items) {
        if (seen.has(received.orderItemId)) throw new PurchaseOrderError("Receipt contains duplicate purchase order lines", 400);
        seen.add(received.orderItemId);
        const line = order.items.id(received.orderItemId);
        if (!line) throw new PurchaseOrderError("Receipt references a line outside this purchase order", 400);
        if (line.receivedQuantity + received.quantity > line.quantity) throw new PurchaseOrderError("Receipt quantity exceeds the outstanding ordered quantity for " + line.description, 409);
      }
      for (const received of input.items) order.items.id(received.orderItemId)!.receivedQuantity += received.quantity;
      order.receipts.push({ receiptNumber: newReceiptNumber, items: input.items, receivedBy: actor, receivedAt: new Date(), notes: input.notes } as never);
      order.status = order.items.every((line) => line.receivedQuantity === line.quantity) ? "received" : "partially_received";
      await order.save({ session });
      await audit(org, actor, "goods_receipt.recorded", "purchase_order", order.id, { poNumber: order.poNumber, receiptNumber: newReceiptNumber, status: order.status, items: input.items.map((item) => ({ orderItemId: item.orderItemId, quantity: item.quantity })) }, meta, session);
    });
    const order = await PurchaseOrder.findOne({ _id: id, organizationId: org });
    if (!order) throw new PurchaseOrderError("Purchase order disappeared after goods receipt", 500);
    const receipt = order.receipts.find((entry) => entry.receiptNumber === newReceiptNumber);
    if (!receipt) throw new PurchaseOrderError("Goods receipt was not found after commit", 500);
    return { order, receipt };
  } catch (error) {
    if (error instanceof Error && error.name === "VersionError") throw new PurchaseOrderError("Another receipt was recorded concurrently. Refresh the order and retry.", 409);
    throw error;
  } finally { await session.endSession(); }
}
export async function recordPurchaseOrderRevision(org: string, actor: string, id: string, reason: string, meta: Meta) {
  if (!validId(id)) throw new PurchaseOrderError("Invalid purchase order identifier", 400);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const order = await PurchaseOrder.findOne({ _id: id, organizationId: org, status: { $in: ["pending_approval", "approved"] } }).session(session);
      if (!order) throw new PurchaseOrderError("Only an unissued purchase order can be revised", 409);
      const revision = order.revision + 1;
      order.revisions.push({ revision, reason, changedBy: actor, changedAt: new Date(), snapshot: { status: order.status, totalMinor: order.totalMinor, currency: order.currency, items: order.items.map((item) => ({ id: item._id.toString(), description: item.description, quantity: item.quantity, unit: item.unit, unitPriceMinor: item.unitPriceMinor })) } } as never);
      order.revision = revision; order.status = "pending_approval"; order.approvedBy = null; order.approvedAt = null;
      await order.save({ session });
      await audit(org, actor, "purchase_order.revised", "purchase_order", order.id, { poNumber: order.poNumber, revision, reason }, meta, session);
    });
    return await PurchaseOrder.findOne({ _id: id, organizationId: org });
  } catch (error) {
    if (error instanceof Error && error.name === "VersionError") throw new PurchaseOrderError("Purchase order changed concurrently. Refresh and retry.", 409);
    throw error;
  } finally { await session.endSession(); }
}
