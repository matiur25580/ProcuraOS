import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { AuditEvent } from "../../models/audit-event.model.js";
import { Budget } from "../../models/budget.model.js";
import { Membership } from "../../models/membership.model.js";
import { Organization } from "../../models/organization.model.js";
import { Requisition } from "../../models/requisition.model.js";
import { User } from "../../models/user.model.js";
import { cancelRequisition, createRequisition, decideRequisition, submitRequisition, updateRequisition } from "./requisition.service.js";

let replicaSet: MongoMemoryReplSet;
const metadata = { ipAddress: "127.0.0.1", userAgent: "ProcuraOS requisition integration test" };

async function createFixture(suffix: string) {
  const requesterId = new Types.ObjectId();
  const approverId = new Types.ObjectId();
  await User.create([
    { _id: requesterId, name: "Requester", email: `requester-${suffix}@example.test`, passwordHash: "test-only-hash" },
    { _id: approverId, name: "Finance Approver", email: `approver-${suffix}@example.test`, passwordHash: "test-only-hash" },
  ]);
  const organization = await Organization.create({
    name: `Procura Tenant ${suffix}`, slug: `procura-tenant-${suffix}`, createdBy: requesterId,
  });
  await Membership.create([
    { userId: requesterId, organizationId: organization._id, role: "procurement_officer", status: "active" },
    { userId: approverId, organizationId: organization._id, role: "finance_manager", status: "active" },
  ]);
  const budget = await Budget.create({
    organizationId: organization._id, costCenter: "ENG-OPS", fiscalYear: 2027,
    currency: "USD", limitMinor: 100000, committedMinor: 0, active: true,
  });
  const requisition = await Requisition.create({
    organizationId: organization._id, requesterId, title: "Engineering laptop replacement",
    department: "Engineering", costCenter: "ENG-OPS",
    justification: "Replace aging engineering workstations.",
    neededBy: new Date("2027-06-15T00:00:00.000Z"), currency: "USD",
    items: [{ description: "Developer laptop", quantity: 2, unit: "each", unitPriceMinor: 10000 }],
    totalMinor: 20000, status: "draft", approverIds: [approverId],
  });
  return { organization, requesterId, approverId, budget, requisition };
}

beforeAll(async () => {
  replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  await mongoose.connect(replicaSet.getUri("procuraos_requisition_budget_integration"));
  await Promise.all([User.init(), Organization.init(), Membership.init(), Budget.init(), Requisition.init(), AuditEvent.init()]);
}, 120_000);

beforeEach(async () => {
  vi.restoreAllMocks();
  await Promise.all([
    AuditEvent.deleteMany({}), Requisition.deleteMany({}), Budget.deleteMany({}),
    Membership.deleteMany({}), Organization.deleteMany({}), User.deleteMany({}),
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await replicaSet.stop();
});

  it("creates a requisition and its audit event in one transaction", async () => {
    const fixture = await createFixture("create-atomic-success");
    const created = await createRequisition(
      fixture.organization.id,
      fixture.requesterId.toString(),
      {
        title: "New lab equipment",
        department: "Engineering",
        costCenter: "ENG-OPS",
        justification: "Replace obsolete lab equipment.",
        neededBy: "2027-08-15T00:00:00.000Z",
        currency: "USD",
        items: [{ description: "Calibration instrument", quantity: 1, unit: "each", unitPriceMinor: 15000 }],
        approverIds: [fixture.approverId.toString()],
      },
      metadata,
    );

    expect(created.status).toBe("draft");
    expect(await AuditEvent.countDocuments({
      organizationId: fixture.organization._id,
      action: "requisition.created",
      targetId: created.id,
    })).toBe(1);
  });

  it("rolls back requisition creation when its audit write fails", async () => {
    const fixture = await createFixture("create-atomic-rollback");
    vi.spyOn(AuditEvent, "create").mockRejectedValueOnce(new Error("audit storage unavailable"));

    await expect(createRequisition(
      fixture.organization.id,
      fixture.requesterId.toString(),
      {
        title: "Audit rollback request",
        department: "Engineering",
        costCenter: "ENG-OPS",
        justification: "Verify atomic requisition creation.",
        neededBy: "2027-08-15T00:00:00.000Z",
        currency: "USD",
        items: [{ description: "Calibration instrument", quantity: 1, unit: "each", unitPriceMinor: 15000 }],
        approverIds: [fixture.approverId.toString()],
      },
      metadata,
    )).rejects.toThrow("audit storage unavailable");

    expect(await Requisition.countDocuments({
      organizationId: fixture.organization._id,
      title: "Audit rollback request",
    })).toBe(0);
    expect(await AuditEvent.countDocuments({
      organizationId: fixture.organization._id,
      action: "requisition.created",
    })).toBe(0);
  });

  it("rolls back draft edits when their audit write fails", async () => {
    const fixture = await createFixture("update-atomic-rollback");
    vi.spyOn(AuditEvent, "create").mockRejectedValueOnce(new Error("audit storage unavailable"));

    await expect(updateRequisition(
      fixture.organization.id,
      fixture.requesterId.toString(),
      fixture.requisition.id,
      { title: "Changed title" },
      metadata,
    )).rejects.toThrow("audit storage unavailable");

    expect((await Requisition.findById(fixture.requisition.id))?.title).toBe("Engineering laptop replacement");
    expect(await AuditEvent.countDocuments({
      organizationId: fixture.organization._id,
      action: "requisition.updated",
    })).toBe(0);
  });

  it("rolls back draft cancellation when its audit write fails", async () => {
    const fixture = await createFixture("cancel-atomic-rollback");
    vi.spyOn(AuditEvent, "create").mockRejectedValueOnce(new Error("audit storage unavailable"));

    await expect(cancelRequisition(
      fixture.organization.id,
      fixture.requesterId.toString(),
      fixture.requisition.id,
      metadata,
    )).rejects.toThrow("audit storage unavailable");

    expect((await Requisition.findById(fixture.requisition.id))?.status).toBe("draft");
    expect(await AuditEvent.countDocuments({
      organizationId: fixture.organization._id,
      action: "requisition.cancelled",
    })).toBe(0);
  });

describe("requisition approval and budget transaction integration", () => {
  it("reserves budget, submits the requisition and writes audit together", async () => {
    const fixture = await createFixture("submit-success");
    const submitted = await submitRequisition(
      fixture.organization.id, fixture.requesterId.toString(), fixture.requisition.id, metadata,
    );

    expect(submitted.status).toBe("pending_approval");
    expect(submitted.budgetStatus).toBe("within_budget");
    expect((await Budget.findById(fixture.budget.id))?.committedMinor).toBe(20000);
    expect(await AuditEvent.countDocuments({ organizationId: fixture.organization._id, action: "requisition.submitted" })).toBe(1);
  });

  it("rolls back the budget reservation and requisition submission when audit fails", async () => {
    const fixture = await createFixture("submit-rollback");
    vi.spyOn(AuditEvent, "create").mockRejectedValueOnce(new Error("audit storage unavailable"));

    await expect(submitRequisition(
      fixture.organization.id, fixture.requesterId.toString(), fixture.requisition.id, metadata,
    )).rejects.toThrow("audit storage unavailable");

    expect((await Requisition.findById(fixture.requisition.id))?.status).toBe("draft");
    expect((await Budget.findById(fixture.budget.id))?.committedMinor).toBe(0);
    expect(await AuditEvent.countDocuments({ organizationId: fixture.organization._id, action: "requisition.submitted" })).toBe(0);
  });

  it("allows only one concurrent submission and reserves the budget once", async () => {
    const fixture = await createFixture("submit-race");
    const results = await Promise.allSettled([
      submitRequisition(fixture.organization.id, fixture.requesterId.toString(), fixture.requisition.id, metadata),
      submitRequisition(fixture.organization.id, fixture.requesterId.toString(), fixture.requisition.id, metadata),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect((await Requisition.findById(fixture.requisition.id))?.status).toBe("pending_approval");
    expect((await Budget.findById(fixture.budget.id))?.committedMinor).toBe(20000);
    expect(await AuditEvent.countDocuments({ organizationId: fixture.organization._id, action: "requisition.submitted" })).toBe(1);
  });

  it("releases a reserved budget once when a requisition is rejected", async () => {
    const fixture = await createFixture("reject-success");
    await submitRequisition(fixture.organization.id, fixture.requesterId.toString(), fixture.requisition.id, metadata);
    const rejected = await decideRequisition(
      fixture.organization.id, fixture.approverId.toString(), fixture.requisition.id, "reject", "Budget priority changed", metadata,
    );

    expect(rejected.status).toBe("rejected");
    expect((await Budget.findById(fixture.budget.id))?.committedMinor).toBe(0);
    expect(await AuditEvent.countDocuments({ organizationId: fixture.organization._id, action: "requisition.rejected" })).toBe(1);
  });

  it("rolls back rejection and budget release when the rejection audit fails", async () => {
    const fixture = await createFixture("reject-rollback");
    await submitRequisition(fixture.organization.id, fixture.requesterId.toString(), fixture.requisition.id, metadata);
    vi.spyOn(AuditEvent, "create").mockRejectedValueOnce(new Error("audit storage unavailable"));

    await expect(decideRequisition(
      fixture.organization.id, fixture.approverId.toString(), fixture.requisition.id, "reject", "Budget priority changed", metadata,
    )).rejects.toThrow("audit storage unavailable");

    expect((await Requisition.findById(fixture.requisition.id))?.status).toBe("pending_approval");
    expect((await Budget.findById(fixture.budget.id))?.committedMinor).toBe(20000);
    expect(await AuditEvent.countDocuments({ organizationId: fixture.organization._id, action: "requisition.rejected" })).toBe(0);
  });

  it("does not release budget twice on concurrent rejection attempts", async () => {
    const fixture = await createFixture("reject-race");
    await submitRequisition(fixture.organization.id, fixture.requesterId.toString(), fixture.requisition.id, metadata);
    const results = await Promise.allSettled([
      decideRequisition(fixture.organization.id, fixture.approverId.toString(), fixture.requisition.id, "reject", "Budget priority changed", metadata),
      decideRequisition(fixture.organization.id, fixture.approverId.toString(), fixture.requisition.id, "reject", "Budget priority changed", metadata),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect((await Requisition.findById(fixture.requisition.id))?.status).toBe("rejected");
    expect((await Budget.findById(fixture.budget.id))?.committedMinor).toBe(0);
    expect(await AuditEvent.countDocuments({ organizationId: fixture.organization._id, action: "requisition.rejected" })).toBe(1);
  });
});
