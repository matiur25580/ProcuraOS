import type { Request, Response } from "express";
import { createSettlementDraft, getSettlementPreview } from "./settlement.service.js";

function meta(req: Request) {
  return {
    ...(req.ip ? { ipAddress: req.ip } : {}),
    ...(req.get("user-agent") ? { userAgent: req.get("user-agent")! } : {}),
  };
}

export async function createSettlementDraftController(req: Request, res: Response) {
  const result = await createSettlementDraft(req.auth!.organizationId, req.auth!.userId, req.body, meta(req));
  res.status(201).json({ success: true, data: result });
}

export async function settlementPreviewController(req: Request, res: Response) {
  const preview = await getSettlementPreview(req.auth!.organizationId, String(req.params.settlementId ?? ""));
  res.status(200).json({ success: true, data: { preview } });
}
