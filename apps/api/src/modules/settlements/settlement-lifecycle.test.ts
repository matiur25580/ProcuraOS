import { describe, expect, it } from "vitest";
import { assertSettlementSeparation } from "./settlement-lifecycle.service.js";

describe("settlement approval separation of duties", () => {
  it("rejects the creator as confirmer", () => {
    expect(() => assertSettlementSeparation("user-a", "user-a", "user-b")).toThrow(/different user/);
  });
  it("rejects the proposer as confirmer", () => {
    expect(() => assertSettlementSeparation("user-b", "user-a", "user-b")).toThrow(/different user/);
  });
  it("allows a distinct approver", () => {
    expect(() => assertSettlementSeparation("user-c", "user-a", "user-b")).not.toThrow();
  });
});
