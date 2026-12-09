import { Router } from "express";
import { authMiddleware } from "../middleware/authMiddleware";
import { requireRole } from "../middleware/requireRole";
import { getDriverChatReport } from "../controllers/reportController";

// Admin → Reports (staff performance), admin only like App versions
const router = Router();
const adminOnly = [authMiddleware, requireRole("admin")];

router.get("/driver-chat", ...adminOnly, getDriverChatReport);

export default router;
