import { Request, Response } from "express";
import Anthropic from "@anthropic-ai/sdk";
import { QueryTypes } from "sequelize";
import { secondarySequelize } from "../sequelize";
import { MAX_TRANSCRIPT_CHARS, VOICE_STEPS, stepParts, VoiceCandidates, VoiceStep, voiceFill } from "../services/security/voiceFill";

async function loadCandidates(step: VoiceStep, guardsRaw: unknown): Promise<VoiceCandidates> {
  const c: VoiceCandidates = { trucks: [], trailers: [], drivers: [], guards: [] };
  const parts = stepParts(step);
  if (parts.includes("truck")) {
    c.trucks = await secondarySequelize.query<any>(
      `SELECT id, number FROM trucks WHERE status = '1' AND deleted_at IS NULL`,
      { type: QueryTypes.SELECT }
    );
  }
  if (parts.includes("trailer")) {
    c.trailers = await secondarySequelize.query<any>(
      `SELECT id, number FROM trailers
       WHERE is_active = '1' AND company_id IS NULL AND deleted_at IS NULL`,
      { type: QueryTypes.SELECT }
    );
  }
  if (parts.includes("driver")) {
    c.drivers = await secondarySequelize.query<any>(
      `SELECT id, name FROM drivers WHERE status = '1' AND deleted_at IS NULL`,
      { type: QueryTypes.SELECT }
    );
  }
  if (parts.includes("guard")) {
    let list: unknown = guardsRaw;
    if (typeof list === "string") {
      try {
        list = JSON.parse(list);
      } catch {
        list = [];
      }
    }
    c.guards = Array.isArray(list)
      ? list.filter((g): g is string => typeof g === "string" && g.length > 0 && g.length <= 80).slice(0, 50)
      : [];
  }
  c.trucks = c.trucks.map((t: any) => ({ id: Number(t.id), number: String(t.number) }));
  c.trailers = c.trailers.map((t: any) => ({ id: Number(t.id), number: String(t.number) }));
  c.drivers = c.drivers.map((d: any) => ({ id: Number(d.id), name: String(d.name) }));
  return c;
}

export async function voiceFillEntryStep(req: Request, res: Response): Promise<any> {
  const step = req.body?.step as VoiceStep;
  const transcript = typeof req.body?.transcript === "string" ? req.body.transcript.trim() : "";
  if (!VOICE_STEPS.includes(step)) {
    return res.status(400).json({ status: false, message: "Unknown form step." });
  }
  if (!transcript) {
    return res.status(400).json({ status: false, message: "Nothing was heard. Please try again." });
  }
  if (transcript.length > MAX_TRANSCRIPT_CHARS) {
    return res.status(400).json({ status: false, message: "Please speak a shorter answer." });
  }
  try {
    const candidates = await loadCandidates(step, req.body?.guards);
    const result = await voiceFill(step, transcript, candidates);
    return res.status(200).json({
      status: true,
      message: "Understood.",
      data: result,
    });
  } catch (err: any) {
    // Log the kind of failure only — never what was said.
    if (err instanceof Anthropic.RateLimitError) console.error("Voice fill: Claude rate limited");
    else if (err instanceof Anthropic.APIError) console.error(`Voice fill: Claude API error ${err.status}`);
    else console.error("Voice fill error:", err?.message);
    return res
      .status(502)
      .json({ status: false, message: "Could not understand right now. Please try again or tap the answers." });
  }
}
