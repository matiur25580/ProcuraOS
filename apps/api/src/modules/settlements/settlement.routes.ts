import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { requirePermission } from "../../middleware/authorize.js";
import { validateBody } from "../../middleware/validate.js";
import { createSettlementDraftController, settlementPreviewController } from "./settlement.controller.js";
import { createSettlementDraftSchema } from "./settlement.schemas.js";

export const settlementRouter = Router();
settlementRouter.use(authenticate);
settlementRouter.post("/drafts", requirePermission("finance:pay"), validateBody(createSettlementDraftSchema), createSettlementDraftController);
settlementRouter.get("/:settlementId/preview", requirePermission("finance:read"), settlementPreviewController);
