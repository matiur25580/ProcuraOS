import mongoose, { Types } from "mongoose";
import { AuditEvent } from "../../models/audit-event.model.js";
import { Budget } from "../../models/budget.model.js";
import { Membership } from "../../models/membership.model.js";
import { Requisition } from "../../models/requisition.model.js";
import { User } from "../../models/user.model.js";
import type { CreateRequisitionInput, UpdateRequisitionInput } from "./requisition.schemas.js";

export class RequisitionError extends Error {
  constructor(message: string, readonly statusCode = 400) {
    super(message);
    this.name = "RequisitionError";
  }
}

type AuditMeta = { ipAddress?: string; userAgent?: string };
const validId = (id: string) => Types.ObjectId.isValid(id);

async function audit(organizationId: string, actorUserId: string, action: string, targetId: string, metadata: Record<string, unknown> = {}, meta: AuditMeta = {}, session?: mongoose.ClientSession) {
  const event = {
    organizationId, actorUserId, action, targetType: "requisition", targetId, metadata,
    ...(meta.ipAddress ? { ipAddress: meta.ipAddress } : {}),
    ...(meta.userAgent ? { userAgent: meta.userAgent } : {}),
  };
  if (session) await AuditEvent.create([event], { session });
  else await AuditEvent.create(event);
}

function calculateTotal(items: CreateRequisitionInput["items"]) {
  const total = items.reduce((sum, item) => sum + item.quantity * item.unitPriceMinor, 0);
  if (!Number.isSafeInteger(total) || total > 1000000000000) throw new RequisitionError("Requisition total exceeds the supported limit", 400);
  return total;
}

async function validateApprovers(organizationId: string, requesterId: string, approverIds: string[], session?: mongoose.ClientSession) {
  const unique = [...new Set(approverIds)];
  if (unique.length !== approverIds.length) throw new RequisitionError("Approval chain cannot contain duplicate approvers", 400);
  if (unique.includes(requesterId)) throw new RequisitionError("Requester cannot approve their own requisition", 400);

  const membershipQuery = Membership.find({
    organizationId, userId: { $in: unique }, status: "active",
  }).select("userId role");
  if (session) membershipQuery.session(session);
  const memberships = await membershipQuery.lean();

  if (memberships.length !== unique.length) throw new RequisitionError("Every approver must be an active member of this organization", 400);
  if (memberships.some((member) => !["owner", "admin", "procurement_manager", "finance_manager"].includes(member.role))) {
    throw new RequisitionError("Approval steps must be assigned to an organization owner, administrator, procurement manager or finance manager", 400);
  }

  const userQuery = User.find({ _id: { $in: unique }, status: "active" }).select("_id");
  if (session) userQuery.session(session);
  const users = await userQuery.lean();
  if (users.length !== unique.length) throw new RequisitionError("An approver account is unavailable", 400);
}

function normalizeInput(input: CreateRequisitionInput) {
  return {
    title: input.title,
    department: input.department,
    costCenter: input.costCenter,
    justification: input.justification,
    neededBy: new Date(input.neededBy),
    currency: input.currency.toUpperCase(),
    items: input.items,
    approverIds: input.approverIds,
  };
}

export async function createRequisition(organizationId: string, requesterId: string, input: CreateRequisitionInput, meta: AuditMeta) {
  const normalized = normalizeInput(input);
  const totalMinor = calculateTotal(input.items);
  const session = await mongoose.startSession();
  let requisitionId: string | undefined;
  try {
    await session.withTransaction(async () => {
      await validateApprovers(organizationId, requesterId, input.approverIds, session);
      const [requisition] = await Requisition.create([{
        organizationId,
        requesterId,
        ...normalized,
        totalMinor,
        status: "draft",
      }], { session });
      if (!requisition) throw new Error("Requisition creation returned no document");
      await audit(
        organizationId,
        requesterId,
        "requisition.created",
        requisition.id,
        { totalMinor: requisition.totalMinor, currency: requisition.currency },
        meta,
        session,
      );
      requisitionId = requisition.id;
    });
  } finally {
    await session.endSession();
  }
  if (!requisitionId) throw new Error("Requisition transaction completed without a record");
  return getRequisition(organizationId, requisitionId);
}

export async function listRequisitions(organizationId: string, userId: string, role: string, status?: string) {
  const filter: Record<string, unknown> = { organizationId };
  if (status) filter.status = status;
  if (!["owner", "admin", "procurement_manager", "finance_manager", "auditor"].includes(role)) {
    filter.$or = [{ requesterId: userId }, { currentApproverId: userId }, { approverIds: userId }];
  }
  const records = await Requisition.find(filter).sort({ createdAt: -1 }).limit(100)
    .populate("requesterId", "name email").populate("approvals.approverId", "name email").lean();
  return records.map((record) => ({
    ...record,
    id: record._id.toString(),
    requester: record.requesterId && typeof record.requesterId === "object" && "name" in record.requesterId
      ? { id: (record.requesterId as { _id: Types.ObjectId })._id.toString(), name: (record.requesterId as { name: string }).name, email: (record.requesterId as unknown as { email: string }).email }
      : null,
    requesterId: typeof record.requesterId === "object" ? (record.requesterId as { _id: Types.ObjectId })._id.toString() : String(record.requesterId),
    approvals: record.approvals.map((step) => ({
      ...step,
      approver: step.approverId && typeof step.approverId === "object" && "name" in step.approverId
        ? { id: (step.approverId as { _id: Types.ObjectId })._id.toString(), name: (step.approverId as { name: string }).name, email: (step.approverId as unknown as { email: string }).email }
        : null,
      approverId: typeof step.approverId === "object" ? (step.approverId as { _id: Types.ObjectId })._id.toString() : String(step.approverId),
    })),
  }));
}

export async function getRequisition(organizationId: string, requisitionId: string) {
  if (!validId(requisitionId)) throw new RequisitionError("Invalid requisition identifier", 400);
  const record = await Requisition.findOne({ _id: requisitionId, organizationId })
    .populate("requesterId", "name email").populate("approvals.approverId", "name email").lean();
  if (!record) throw new RequisitionError("Requisition was not found", 404);
  return {
    ...record,
    id: record._id.toString(),
    requester: record.requesterId && typeof record.requesterId === "object" && "name" in record.requesterId
      ? { id: (record.requesterId as { _id: Types.ObjectId })._id.toString(), name: (record.requesterId as { name: string }).name, email: (record.requesterId as unknown as { email: string }).email }
      : null,
    requesterId: typeof record.requesterId === "object" ? (record.requesterId as { _id: Types.ObjectId })._id.toString() : String(record.requesterId),
    approvals: record.approvals.map((step) => ({
      ...step,
      approver: step.approverId && typeof step.approverId === "object" && "name" in step.approverId
        ? { id: (step.approverId as { _id: Types.ObjectId })._id.toString(), name: (step.approverId as { name: string }).name, email: (step.approverId as unknown as { email: string }).email }
        : null,
      approverId: typeof step.approverId === "object" ? (step.approverId as { _id: Types.ObjectId })._id.toString() : String(step.approverId),
    })),
  };
}

export async function updateRequisition(organizationId: string, requesterId: string, requisitionId: string, changes: UpdateRequisitionInput, meta: AuditMeta) {
  if (!validId(requisitionId)) throw new RequisitionError("Invalid requisition identifier", 400);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const requisition = await Requisition.findOne({
        _id: requisitionId, organizationId, requesterId,
      }).session(session);
      if (!requisition) throw new RequisitionError("Draft requisition was not found", 404);
      if (requisition.status !== "draft") throw new RequisitionError("Only draft requisitions can be edited", 409);

      const merged = {
        title: changes.title ?? requisition.title,
        department: changes.department ?? requisition.department,
        costCenter: changes.costCenter ?? requisition.costCenter,
        justification: changes.justification ?? requisition.justification,
        neededBy: changes.neededBy ? new Date(changes.neededBy) : requisition.neededBy,
        currency: changes.currency?.toUpperCase() ?? requisition.currency,
        items: changes.items ?? requisition.items.map((item) => ({
          description: item.description,
          quantity: item.quantity,
          unit: item.unit,
          unitPriceMinor: item.unitPriceMinor,
        })),
        approverIds: changes.approverIds ?? requisition.approverIds.map((id) => id.toString()),
      };
      await validateApprovers(organizationId, requesterId, merged.approverIds, session);
      requisition.set({ ...merged, totalMinor: calculateTotal(merged.items) });
      await requisition.save({ session });
      await audit(
        organizationId,
        requesterId,
        "requisition.updated",
        requisition.id,
        { totalMinor: requisition.totalMinor },
        meta,
        session,
      );
    });
  } finally {
    await session.endSession();
  }
  return getRequisition(organizationId, requisitionId);
}

export async function submitRequisition(organizationId: string, requesterId: string, requisitionId: string, meta: AuditMeta) {
  if (!validId(requisitionId)) throw new RequisitionError("Invalid requisition identifier", 400);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const requisition = await Requisition.findOne({
        _id: requisitionId, organizationId, requesterId, status: "draft",
      }).session(session);
      if (!requisition) throw new RequisitionError("Only your own draft requisitions can be submitted", 404);

      const approverIds = requisition.approverIds.map((id) => id.toString());
      await validateApprovers(organizationId, requesterId, approverIds);

      const fiscalYear = requisition.neededBy.getUTCFullYear();
      const budget = await Budget.findOne({
        organizationId, costCenter: requisition.costCenter, fiscalYear, active: true,
      }).session(session).lean();

      let budgetStatus: "within_budget" | "unconfigured" = "unconfigured";
      let budgetId: Types.ObjectId | null = null;
      if (budget) {
        if (budget.currency !== requisition.currency) {
          throw new RequisitionError("Requisition currency does not match the configured cost-centre budget", 409);
        }
        const reservation = await Budget.findOneAndUpdate(
          {
            _id: budget._id, organizationId, active: true, currency: requisition.currency,
            $expr: { $lte: [{ $add: [{ $ifNull: ["$committedMinor", 0] }, requisition.totalMinor] }, "$limitMinor"] },
          },
          { $inc: { committedMinor: requisition.totalMinor } },
          { new: true, session },
        );
        if (!reservation) throw new RequisitionError("This requisition would exceed the configured cost-centre budget", 409);
        budgetStatus = "within_budget";
        budgetId = reservation._id;
      }

      const now = new Date();
      const result = await Requisition.updateOne(
        { _id: requisition._id, organizationId, requesterId, status: "draft" },
        { $set: {
          approvals: approverIds.map((approverId, index) => ({ approverId: new Types.ObjectId(approverId), level: index + 1, status: "pending" })),
          currentApproverId: new Types.ObjectId(approverIds[0]), status: "pending_approval",
          submittedAt: now, budgetStatus, budgetId,
        } },
        { session },
      );
      if (result.modifiedCount !== 1) {
        throw new RequisitionError("This draft was already submitted; refresh and try again", 409);
      }

      await audit(
        organizationId, requesterId, "requisition.submitted", requisition.id,
        { totalMinor: requisition.totalMinor, currency: requisition.currency, budgetStatus, approvalLevels: approverIds.length },
        meta, session,
      );
    });
  } finally {
    await session.endSession();
  }
  return getRequisition(organizationId, requisitionId);
}

export async function decideRequisition(organizationId: string, approverId: string, requisitionId: string, decision: "approve" | "reject", comment: string, meta: AuditMeta) {
  if (!validId(requisitionId)) throw new RequisitionError("Invalid requisition identifier", 400);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const requisition = await Requisition.findOne({
        _id: requisitionId, organizationId, status: "pending_approval", currentApproverId: approverId,
      }).session(session);
      if (!requisition) throw new RequisitionError("No pending approval assigned to this user was found", 404);

      const currentIndex = requisition.approvals.findIndex((step) => step.approverId.toString() === approverId && step.status === "pending");
      if (currentIndex < 0) throw new RequisitionError("Approval step is no longer pending", 409);

      const now = new Date();
      const nextApproverId = decision === "approve" ? requisition.approvals[currentIndex + 1]?.approverId : null;
      const update: Record<string, unknown> = {
        "approvals.$.status": decision === "approve" ? "approved" : "rejected",
        "approvals.$.comment": comment,
        "approvals.$.actedAt": now,
        ...(decision === "reject" ? { status: "rejected", decidedAt: now, currentApproverId: null, rejectionReason: comment } :
          nextApproverId ? { currentApproverId: nextApproverId } : { status: "approved", decidedAt: now, currentApproverId: null }),
      };
      const result = await Requisition.updateOne({
        _id: requisition._id, organizationId, status: "pending_approval", currentApproverId: approverId,
        approvals: { $elemMatch: { approverId: new Types.ObjectId(approverId), status: "pending" } },
      }, { $set: update }, { session });
      if (result.modifiedCount !== 1) {
        throw new RequisitionError("This approval was already processed; refresh and try again", 409);
      }

      if (decision === "reject" && requisition.budgetId && requisition.budgetStatus === "within_budget") {
        const released = await Budget.updateOne(
          { _id: requisition.budgetId, organizationId, committedMinor: { $gte: requisition.totalMinor } },
          { $inc: { committedMinor: -requisition.totalMinor } },
          { session },
        );
        if (released.modifiedCount !== 1) {
          throw new RequisitionError("The reserved budget could not be released safely; contact finance support", 409);
        }
      }

      const action = decision === "approve" ? "requisition.approved_step" : "requisition.rejected";
      await audit(
        organizationId, approverId, action, requisition.id,
        { comment, level: currentIndex + 1, final: decision === "reject" || !nextApproverId },
        meta, session,
      );
    });
  } finally {
    await session.endSession();
  }
  return getRequisition(organizationId, requisitionId);
}

export async function cancelRequisition(organizationId: string, requesterId: string, requisitionId: string, meta: AuditMeta) {
  if (!validId(requisitionId)) throw new RequisitionError("Invalid requisition identifier", 400);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const result = await Requisition.findOneAndUpdate(
        { _id: requisitionId, organizationId, requesterId, status: "draft" },
        { $set: { status: "cancelled", decidedAt: new Date() } },
        { new: true, session },
      );
      if (!result) throw new RequisitionError("Only your own draft requisitions can be cancelled", 409);
      await audit(
        organizationId,
        requesterId,
        "requisition.cancelled",
        result.id,
        {},
        meta,
        session,
      );
    });
  } finally {
    await session.endSession();
  }
  return getRequisition(organizationId, requisitionId);
}

export async function listBudgets(organizationId: string) {
  return Budget.find({ organizationId, active: true }).sort({ fiscalYear: -1, costCenter: 1 }).lean();
}

export async function upsertBudget(organizationId: string, actorUserId: string, costCenter: string, input: { fiscalYear: number; currency: string; limitMinor: number }, meta: AuditMeta) {
  if (costCenter.trim().length < 2 || costCenter.trim().length > 80) throw new RequisitionError("Cost centre must contain 2–80 characters", 400);
  const existing = await Budget.findOne({ organizationId, costCenter, fiscalYear: input.fiscalYear }).select("committedMinor").lean();
  if (existing && input.limitMinor < (existing.committedMinor ?? 0)) {
    throw new RequisitionError("Budget limit cannot be lower than already committed requisitions", 409);
  }
  const budget = await Budget.findOneAndUpdate(
    { organizationId, costCenter, fiscalYear: input.fiscalYear },
    { $set: { currency: input.currency.toUpperCase(), limitMinor: input.limitMinor, active: true } },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true },
  );
  await AuditEvent.create({
    organizationId, actorUserId, action: "budget.updated", targetType: "budget", targetId: budget.id,
    metadata: { costCenter, fiscalYear: input.fiscalYear, currency: input.currency.toUpperCase(), limitMinor: input.limitMinor },
    ...(meta.ipAddress ? { ipAddress: meta.ipAddress } : {}),
    ...(meta.userAgent ? { userAgent: meta.userAgent } : {}),
  });
  return budget;
}
