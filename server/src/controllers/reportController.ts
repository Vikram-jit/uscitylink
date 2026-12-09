import { Request, Response } from "express";
import { driverChatReport, Granularity, ReportError } from "../services/reports/driverChatReport";

const GRANULARITIES: Granularity[] = ["day", "week", "month"];

// GET /reports/driver-chat?from=YYYY-MM-DD&to=YYYY-MM-DD&granularity=day|week|month[&userId=<staff profile id>]
export async function getDriverChatReport(req: Request, res: Response): Promise<any> {
  try {
    const { from, to, granularity, userId } = req.query as Record<string, string | undefined>;
    const g = (granularity || "day") as Granularity;
    if (!GRANULARITIES.includes(g)) throw new ReportError(400, "granularity must be day, week or month.");
    const data = await driverChatReport({ from: from ?? "", to: to ?? "", granularity: g, userId: userId || undefined });
    return res.status(200).json({ status: true, message: "Driver chat report", data });
  } catch (err: any) {
    if (err instanceof ReportError) return res.status(err.status).json({ status: false, message: err.message });
    console.error("[reports] driver chat report failed", err);
    return res.status(500).json({ status: false, message: "Couldn't build the driver chat report. Try again in a minute." });
  }
}
