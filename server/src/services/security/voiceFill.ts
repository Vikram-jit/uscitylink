import Anthropic from "@anthropic-ai/sdk";

/// "Speak to fill" for the security entry form: the phone turns the guard's speech into words
/// (its built-in speech recognizer, Punjabi or English), then Claude reads those words and
/// returns only that card's answers, matched against the real truck / trailer / driver lists.
/// Nothing is stored: the words live only for the request.

export type VoiceStep =
  | "guard"
  | "truck"
  | "truckFuel"
  | "truckChecks"
  | "trailer"
  | "load"
  | "trailerChecks"
  | "delivery"
  | "driver"
  // Whole wizard screens (several questions on one screen):
  | "truckCard"
  | "truckPage"
  | "trailerPage"
  | "driverPage";

type BaseStep = Exclude<VoiceStep, "truckCard" | "truckPage" | "trailerPage" | "driverPage">;

/// The single-question steps a voice step covers (a screen covers several).
const PAGE_PARTS: Record<VoiceStep, BaseStep[]> = {
  guard: ["guard"],
  truck: ["truck"],
  truckFuel: ["truckFuel"],
  truckChecks: ["truckChecks"],
  trailer: ["trailer"],
  load: ["load"],
  trailerChecks: ["trailerChecks"],
  delivery: ["delivery"],
  driver: ["driver"],
  truckCard: ["truck", "truckFuel"],
  truckPage: ["guard", "truck", "truckFuel", "truckChecks"],
  trailerPage: ["trailer", "load", "trailerChecks"],
  driverPage: ["delivery", "driver"],
};

export const stepParts = (step: VoiceStep): BaseStep[] => PAGE_PARTS[step];

export const VOICE_STEPS = Object.keys(PAGE_PARTS) as VoiceStep[];

export interface VoiceCandidates {
  trucks: { id: number; number: string }[];
  trailers: { id: number; number: string }[];
  drivers: { id: number; name: string }[];
  guards: string[];
}

const YES_NO = ["yes", "no"];
const FUEL = ["empty", "1Q", "half", "3Q", "full"];

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: "null" }] });
const yesNo = () => nullable({ type: "string", enum: YES_NO });

/// Fields each step may fill. Everything is nullable: null = "not said / not sure".
function stepProperties(step: VoiceStep, c: VoiceCandidates): Record<string, unknown> {
  // A screen = all of its questions. The guard step is left out when no guard list was sent
  // (the guard is already known on this phone).
  return Object.assign(
    {},
    ...stepParts(step)
      .filter((p) => p !== "guard" || step === "guard" || c.guards.length > 0)
      .map((p) => partProperties(p, c))
  );
}

function partProperties(step: BaseStep, c: VoiceCandidates): Record<string, unknown> {
  switch (step) {
    case "guard":
      return { security: nullable({ type: "string", enum: c.guards.length ? c.guards : [""] }) };
    case "truck":
      return { truckId: nullable({ type: "integer" }) };
    case "truckFuel":
      return { truckFuel: nullable({ type: "string", enum: FUEL }) };
    case "truckChecks":
      return {
        truckKeyAttached: yesNo(),
        truckMatt: yesNo(),
        logBookStand: yesNo(),
        securityGuardInspect: yesNo(),
      };
    case "trailer":
      return {
        hasTrailer: nullable({ type: "boolean" }),
        trailerId: nullable({ type: "integer" }),
        trailerFuel: nullable({ type: "string", enum: FUEL }),
      };
    case "load":
      return {
        emptyLoaded: nullable({ type: "string", enum: ["empty", "loaded"] }),
        loadType: nullable({ type: "string", enum: ["refer", "dry"] }),
        setTemp: nullable({ type: "number" }),
        runningTemp: nullable({ type: "number" }),
        seal: yesNo(),
        alartm: yesNo(),
        loadLocks: yesNo(),
      };
    case "trailerChecks":
      return {
        spareTyre: yesNo(),
        fireExt: yesNo(),
        warningTriangles: yesNo(),
        damage: yesNo(),
        damageDescription: nullable({ type: "string" }),
      };
    case "delivery":
      return { deliveryAddressText: nullable({ type: "string" }) };
    case "driver":
      return {
        driverIds: nullable({ type: "array", items: { type: "integer" } }),
        logBookOk: yesNo(),
        logBookRemark: nullable({ type: "string", enum: ["Not provided by driver", "Lost"] }),
        fuelCard: yesNo(),
        fuelCardRemark: nullable({ type: "string" }),
      };
  }
}

export function stepSchema(step: VoiceStep, c: VoiceCandidates) {
  const properties = stepProperties(step, c);
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const stepHint = (step: VoiceStep) => stepParts(step).map((p) => STEP_HINT[p]).join("\n");

const STEP_HINT: Record<BaseStep, string> = {
  guard: "The guard says their own name.",
  truck: "The guard says the truck number.",
  truckFuel: "The guard says how much fuel the truck has: empty, quarter (1Q), half, three quarters (3Q) or full.",
  truckChecks:
    "The guard answers yes/no for: truck key attached, truck mat, log book stand, did the security guard inspect.",
  trailer:
    "The guard says whether there is a trailer, the trailer number, and how much fuel the trailer has (empty/1Q/half/3Q/full).",
  load:
    "The guard says whether the trailer is empty or loaded; if loaded: refer (reefer) or dry, set temperature, running temperature, seal yes/no, any alarm yes/no; if empty: load locks yes/no.",
  trailerChecks:
    "The guard answers yes/no for: spare tyre, fire extinguisher, warning triangles, damage; and may describe the damage.",
  delivery: "The guard says the delivery address.",
  driver:
    "The guard says the driver name(s), whether the log book is OK (yes/no) and whether the fuel card is there (yes/no), with an optional remark.",
};

function candidateText(step: VoiceStep, c: VoiceCandidates): string {
  return stepParts(step)
    .map((p) => partCandidateText(p, c))
    .filter(Boolean)
    .join("\n\n");
}

function partCandidateText(step: BaseStep, c: VoiceCandidates): string {
  switch (step) {
    case "truck":
      return "Trucks (id: number):\n" + c.trucks.map((t) => `${t.id}: ${t.number}`).join("\n");
    case "trailer":
      return "Trailers (id: number):\n" + c.trailers.map((t) => `${t.id}: ${t.number}`).join("\n");
    case "driver":
      return "Drivers (id: name):\n" + c.drivers.map((d) => `${d.id}: ${d.name}`).join("\n");
    case "guard":
      return "Guards:\n" + c.guards.join("\n");
    default:
      return "";
  }
}

const SYSTEM_PROMPT = `You fill in a truck yard gate form from what a security guard said out loud.
The guard may speak Punjabi (Gurmukhi), Hindi, English or a mix; the speech-to-text transcript may contain spelling mistakes.
Convert spoken numbers in any of these languages into digits (for example "ਚਾਰ ਇੱਕ ਦੋ ਸੱਤ" or "four one two seven" means 4127; "ਹਾਂ"/"haan"/"ji" means yes, "ਨਹੀਂ"/"nahi" means no; "ਅੱਧਾ"/"adha" fuel means half, "ਪੂਰਾ"/"poora" means full).
Only use ids that appear in the provided lists. If the guard did not clearly say something, or a number does not match any listed vehicle, return null for that field. Never guess.
Write any free-text values (addresses, damage descriptions, remarks) in English.`;

let anthropic: Pick<Anthropic, "messages"> | null = null;
function claude(): Pick<Anthropic, "messages"> {
  if (!anthropic) anthropic = new Anthropic();
  return anthropic;
}

/// Test hook: swap Claude so local checks never reach Anthropic.
export function __setVoiceClientsForTest(opts: { claude?: Pick<Anthropic, "messages"> }) {
  if (opts.claude) anthropic = opts.claude;
}

export const VOICE_MODEL = process.env.SECURITY_VOICE_MODEL || "claude-opus-5-5";

export async function extractFields(
  step: VoiceStep,
  transcript: string,
  c: VoiceCandidates
): Promise<Record<string, unknown>> {
  const lists = candidateText(step, c);
  const response = await claude().messages.create({
    model: VOICE_MODEL,
    max_tokens: 2000,
    output_config: { effort: "low", format: { type: "json_schema", schema: stepSchema(step, c) } },
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: `${stepHint(step)}\n\n${lists ? lists + "\n\n" : ""}Transcript of what the guard said:\n"""${transcript}"""`,
      },
    ],
  });
  if (response.stop_reason === "refusal") return {};
  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    return {};
  }
  return cleanFields(step, parsed, c);
}

/// Second line of defence: keep only this step's fields, valid enum values and real ids.
export function cleanFields(
  step: VoiceStep,
  raw: Record<string, unknown>,
  c: VoiceCandidates
): Record<string, unknown> {
  const props = stepProperties(step, c);
  const out: Record<string, unknown> = {};
  const truckIds = new Set(c.trucks.map((t) => t.id));
  const trailerIds = new Set(c.trailers.map((t) => t.id));
  const driverIds = new Set(c.drivers.map((d) => d.id));
  for (const key of Object.keys(props)) {
    const v = raw?.[key];
    if (v === null || v === undefined || v === "") continue;
    const allowed: string[] | undefined = (props[key] as any)?.anyOf?.[0]?.enum;
    if (allowed && !allowed.includes(v as string)) continue;
    if (key === "truckId" && !truckIds.has(Number(v))) continue;
    if (key === "trailerId" && !trailerIds.has(Number(v))) continue;
    if (key === "driverIds") {
      const ids = Array.isArray(v) ? v.map(Number).filter((id) => driverIds.has(id)) : [];
      if (ids.length) out.driverIds = Array.from(new Set(ids));
      continue;
    }
    if ((key === "setTemp" || key === "runningTemp") && !Number.isFinite(Number(v))) continue;
    if (typeof v === "string") out[key] = v.slice(0, 500);
    else out[key] = v;
  }
  return out;
}

export const MAX_TRANSCRIPT_CHARS = 1000;

export async function voiceFill(
  step: VoiceStep,
  transcript: string,
  c: VoiceCandidates
): Promise<{ transcript: string; fields: Record<string, unknown> }> {
  const words = transcript.trim().slice(0, MAX_TRANSCRIPT_CHARS);
  if (!words) return { transcript: "", fields: {} };
  const fields = await extractFields(step, words, c);
  return { transcript: words, fields };
}
