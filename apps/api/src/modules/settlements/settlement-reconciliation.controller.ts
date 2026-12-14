import type { Request, Response } from "express";
import { getSettlementReconciliationSummary, listSettlementReconciliation, matchStatementLineToSettlement } from "./settlement-reconciliation.service.js";

function meta(req: Request) {
  return {
    ...(req.ip ? { ipAddress: req.ip } : {}),
    ...(req.get("user-agent") ? { userAgent: req.get("user-agent")! } : {}),
  };
}

function pagination(req: Request) {
  const rawPage = Number(req.query.page ?? 1);
  const rawLimit = Number(req.query.limit ?? 50);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? Math.min(rawPage, 100_000) : 1;
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 50;
  const rawStatus = String(req.query.status ?? "unmatched");
  const status = rawStatus === "all" || rawStatus === "matched" ? rawStatus : "unmatched";
  return { page, limit, status: status as "all" | "matched" | "unmatched" };
}

export async function settlementReconciliationListController(req: Request, res: Response) {
  res.status(200).json({ success: true, data: await listSettlementReconciliation(req.auth!.organizationId, pagination(req)) });
}

export async function settlementReconciliationSummaryController(req: Request, res: Response) {
  res.status(200).json({ success: true, data: { summary: await getSettlementReconciliationSummary(req.auth!.organizationId) } });
}

export async function matchStatementToSettlementController(req: Request, res: Response) {
  const result = await matchStatementLineToSettlement(
    req.auth!.organizationId, req.auth!.userId, String(req.params.lineId ?? ""),
    req.body.settlementBatchId, req.body.note, meta(req),
  );
  res.status(200).json({ success: true, data: result });
}
