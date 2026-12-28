import { Request, Response } from "express";
import { QueryTypes } from "sequelize";
import moment from "moment-timezone";
import { secondarySequelize } from "../sequelize";
import { completeGateMessagesForEntry } from "../services/security/gateMessages";
import {
  ENTRY_IMAGE_BUCKET,
  cleanEntryImageKey,
  linkEntryImages,
  listEntryImages,
  sanitizeEntryImages,
  signedImageUrl,
} from "./securityEntryImageController";
import { sendSystemMessage } from "./messageV2Controller";

export async function getEntryFormData(
  req: Request,
  res: Response
): Promise<any> {
  try {
    // Latest entry / sheet row per vehicle is found in one grouped pass. A
    // per-row "SELECT MAX(id) … WHERE truck_id = t.id" scanned the whole table
    // for every vehicle (no index on truck_id/trailer_id): ~3 s vs ~15 ms.
    // Matches VehicleEntryTimeController::dashboard() exactly:
    // Truck::where('status','1') — Truck uses SoftDeletes, so Eloquent implicitly
    // adds deleted_at IS NULL too; we filter it explicitly since this is raw SQL.
    const trucks = await secondarySequelize.query<any>(
      `SELECT t.id, t.number, t.license_plate_number AS licensePlateNumber,
              e.status AS latestEntryStatus
       FROM trucks t
       LEFT JOIN (SELECT truck_id, MAX(id) AS max_id
                  FROM daily_vehicle_entries GROUP BY truck_id) le
         ON le.truck_id = t.id
       LEFT JOIN daily_vehicle_entries e ON e.id = le.max_id
       WHERE t.status = '1' AND t.deleted_at IS NULL
       ORDER BY CAST(t.number AS UNSIGNED) ASC`,
      { type: QueryTypes.SELECT }
    );

    // Matches Trailer::where('company_id',null)->where('deleted_at',null)->where('is_active','1')
    const trailers = await secondarySequelize.query<any>(
      `SELECT tr.id, tr.number, tr.license_plate_number AS licensePlateNumber,
              tr.license_plate_image AS plateImage, tr.license_plate_image_bucket AS plateImageBucket,
              e.status AS latestEntryStatus, s.ready_status AS latestReadyStatus
       FROM trailers tr
       LEFT JOIN (SELECT trailer_id, MAX(id) AS max_id
                  FROM daily_vehicle_entries GROUP BY trailer_id) le
         ON le.trailer_id = tr.id
       LEFT JOIN daily_vehicle_entries e ON e.id = le.max_id
       LEFT JOIN (SELECT vehicle_id, MAX(id) AS max_id
                  FROM daily_vehicle_sheet_news WHERE vehicle_type = 'trailer'
                  GROUP BY vehicle_id) ls
         ON ls.vehicle_id = tr.id
       LEFT JOIN daily_vehicle_sheet_news s ON s.id = ls.max_id
       WHERE tr.is_active = '1' AND tr.company_id IS NULL AND tr.deleted_at IS NULL
       ORDER BY CAST(tr.number AS UNSIGNED) ASC`,
      { type: QueryTypes.SELECT }
    );

    // Current trailer license plate photo, so the guard can check "is it the same?".
    // Signing is local (no S3 call per trailer).
    await Promise.all(
      trailers.map(async (t: any) => {
        t.licensePlatePhotoUrl = t.plateImage
          ? await signedImageUrl(t.plateImageBucket || YARD_S3_BUCKET, t.plateImage, PLATE_URL_SECONDS)
          : null;
        delete t.plateImage;
        delete t.plateImageBucket;
      })
    );

    const drivers = await secondarySequelize.query<any>(
      `SELECT id, name, driver_number AS driverNumber, phone_number AS phoneNumber,
              licenseNumber
       FROM drivers WHERE status = '1' AND deleted_at IS NULL ORDER BY name ASC`,
      { type: QueryTypes.SELECT }
    );

    return res.status(200).json({
      status: true,
      message: "Get Entry Form Data Successfully.",
      data: { trucks, trailers, drivers },
    });
  } catch (err: any) {
    return res
      .status(400)
      .json({ status: false, message: err.message || "Internal Server Error" });
  }
}

// Truck-level checklist — shown/required once a truck is selected, regardless
// of whether a trailer is attached (moved out of the trailer-gated group).
const TRUCK_CHECKLIST_FIELDS = [
  "truckKeyAttached",
  "truckMatt",
  "logBookStand",
  "securityGuardInspect",
];

const YES_NO_FIELDS_WITH_TRAILER = [
  "spareTyre",
  "fireExt",
  "warningTriangles",
  "damage",
];

/// Bucket of Yard-M's default "s3" disk (trailers.license_plate_image_bucket NULL = this one).
const YARD_S3_BUCKET = process.env.YARD_S3_BUCKET || "msyard";
/// Form data is cached by the app for a while, so plate URLs live longer than entry photos.
const PLATE_URL_SECONDS = 12 * 60 * 60;

function isBlank(v: any): boolean {
  return v === undefined || v === null || v === "";
}

/// The app tags each entry with a uuid (clientRef) so a re-send after a dropped
/// connection returns the entry already saved instead of creating a second one.
function cleanClientRef(v: unknown): string | null {
  return typeof v === "string" && /^[A-Za-z0-9-]{8,64}$/.test(v) ? v : null;
}

async function findEntryByClientRef(clientRef: string): Promise<any | null> {
  const rows: any[] = await secondarySequelize.query(
    `SELECT id, date, status FROM daily_vehicle_entries WHERE client_ref = :clientRef LIMIT 1`,
    { replacements: { clientRef }, type: QueryTypes.SELECT }
  );
  return rows[0] ?? null;
}

function duplicateResponse(res: Response, existing: any) {
  return res.status(200).json({
    status: true,
    message: "Vehicle entry already saved.",
    data: { id: existing.id, date: existing.date, status: existing.status, duplicate: true },
  });
}

/**
 * A loaded (Dry or Refer) trailer was logged from the app, which has no Delivery
 * Schedule section: send a System Message asking staff to add it on the web.
 * Returns the message body when one was sent.
 */
export async function notifyDeliveryScheduleNeeded(
  b: any,
  entryId: number | string,
  now: Date | string = new Date()
): Promise<string | null> {
  const hasTrailer = b?.trailerId !== undefined && b?.trailerId !== null && String(b.trailerId).trim() !== "";
  const loadType = String(b?.loadType ?? "").toLowerCase();
  if (!hasTrailer || b?.emptyLoaded !== "loaded" || (loadType !== "dry" && loadType !== "refer")) {
    return null;
  }

  const numberOf = async (table: "trucks" | "trailers", id: any): Promise<string | null> => {
    if (id === undefined || id === null || id === "") return null;
    const rows = await secondarySequelize.query<{ number: string }>(
      `SELECT number FROM ${table} WHERE id = :id LIMIT 1`,
      { replacements: { id }, type: QueryTypes.SELECT }
    );
    return rows[0]?.number != null ? String(rows[0].number) : null;
  };
  const trailerNumber = (await numberOf("trailers", b.trailerId)) ?? `#${b.trailerId}`;
  const truckNumber = await numberOf("trucks", b.truckId);

  const action = b.status === "depart" ? "Exit" : "Entry";
  // createEntry's `now` is already Pacific wall time ("YYYY-MM-DD HH:mm:ss", no zone).
  const at = (typeof now === "string"
    ? moment.tz(now, "YYYY-MM-DD HH:mm:ss", "America/Los_Angeles")
    : moment(now).tz("America/Los_Angeles")
  ).format("MM/DD/YYYY hh:mm A");
  const webUrl = (process.env.YARD_WEB_URL || "").replace(/\/+$/, "");

  const body =
    `Delivery Schedule needed — Security logged a LOADED trailer from the app.\n` +
    `Trailer: ${trailerNumber}` +
    (truckNumber ? ` · Truck: ${truckNumber}` : "") +
    ` · Load: ${loadType === "refer" ? "Refer" : "Dry"} · ${action} at ${at} PT\n` +
    `Entry #${entryId}. Please update the DELIVERY SCHEDULE for this entry on the web ` +
    `(Security → Daily Vehicle Entry → Edit).` +
    (webUrl ? `\n${webUrl}/security/daily/vehicle/entry/depart/edit?vehicle=${entryId}` : "");

  await sendSystemMessage(body);
  return body;
}

async function trailerHasPlate(trailerId: unknown): Promise<boolean> {
  const rows: any[] = await secondarySequelize.query(
    `SELECT license_plate_image AS image FROM trailers WHERE id = :id LIMIT 1`,
    { replacements: { id: trailerId }, type: QueryTypes.SELECT }
  );
  return !isBlank(rows[0]?.image);
}

/// Mirrors Yard-M Trailer::setLicensePlatePhoto(): current photo on the trailer + a history row.
export async function setTrailerPlatePhoto(
  trailerId: unknown,
  key: string,
  entryId: number,
  userId: unknown,
  securityName: unknown,
  now: string
): Promise<void> {
  await secondarySequelize.query(
    `UPDATE trailers SET license_plate_image = :key, license_plate_image_bucket = :bucket,
            updated_at = :now WHERE id = :id`,
    { replacements: { key, bucket: ENTRY_IMAGE_BUCKET, now, id: trailerId }, type: QueryTypes.UPDATE }
  );
  const uid = Number(userId);
  await secondarySequelize.query(
    `INSERT INTO trailer_license_plate_photos
      (trailer_id, image, disk_bucket, source, daily_vehicle_entry_id,
       uploaded_by_type, uploaded_by_id, uploaded_by_name, created_at, updated_at)
     VALUES
      (:trailerId, :key, :bucket, 'security_app', :entryId,
       'app_user', :uid, :name, :now, :now)`,
    {
      replacements: {
        trailerId,
        key,
        bucket: ENTRY_IMAGE_BUCKET,
        entryId,
        uid: Number.isFinite(uid) && uid > 0 ? uid : null,
        name: typeof securityName === "string" ? securityName.slice(0, 255) : null,
        now,
      },
      type: QueryTypes.INSERT,
    }
  );
}

/// Mirrors Yard-M DailyVehicleEntryController::notifyLoadedTrailerWithoutBol().
export async function notifyLoadedTrailerWithoutBol(b: any): Promise<string> {
  const numberOf = async (table: "trucks" | "trailers", id: any): Promise<string | null> => {
    if (isBlank(id)) return null;
    const rows = await secondarySequelize.query<{ number: string }>(
      `SELECT number FROM ${table} WHERE id = :id LIMIT 1`,
      { replacements: { id }, type: QueryTypes.SELECT }
    );
    return rows[0]?.number != null ? String(rows[0].number) : null;
  };
  const trailerNumber = (await numberOf("trailers", b.trailerId)) ?? String(b.trailerId);
  const truckNumber = await numberOf("trucks", b.truckId);
  const actionText = b.status === "depart" ? "departed from" : "entered";
  const body =
    `Hello Dispatch Team,\n\nTrailer number: ${trailerNumber}` +
    (truckNumber ? ` (Truck number: ${truckNumber})` : "") +
    ` has ${actionText} the yard LOADED but this trailer does not have paperwork (no BOL). Please take the necessary action.`;
  await sendSystemMessage(body);
  return body;
}

/// Mirrors the chat part of Yard-M DailyVehicleEntryController::notifyTrailerWithoutLoadLock()
/// (same text, sent as the system001 System Message). The web's SMS/email copies of this alert
/// use Yard-M-only providers and are not sent from here.
export async function notifyTrailerWithoutLoadLock(b: any): Promise<string> {
  let trailerNumber = String(b.trailerId);
  if (!isBlank(b.trailerId)) {
    const rows = await secondarySequelize.query<{ number: string }>(
      `SELECT number FROM trailers WHERE id = :id LIMIT 1`,
      { replacements: { id: b.trailerId }, type: QueryTypes.SELECT }
    );
    if (rows[0]?.number != null) trailerNumber = String(rows[0].number);
  }
  const actionText = b.status === "entry" ? "entered" : "departed";
  const body = `Trailer (${trailerNumber}) has ${actionText} without a load lock. Kindly inspect and take the necessary action.`;
  await sendSystemMessage(body);
  return body;
}

export async function createEntry(req: Request, res: Response): Promise<any> {
  const clientRef = cleanClientRef(req.body?.clientRef);
  try {
    const b = req.body || {};
    const errors: string[] = [];

    if (clientRef) {
      const existing = await findEntryByClientRef(clientRef);
      if (existing) return duplicateResponse(res, existing);
    }

    if (isBlank(b.truckId)) errors.push("The truck field is required.");
    if (isBlank(b.status)) errors.push("The status field is required.");
    if (isBlank(b.truckFuel)) errors.push("The truck fuel field is required.");
    if (isBlank(b.truckLicensePlate))
      errors.push("The truck license plate field is required.");
    if (isBlank(b.security)) errors.push("The security field is required.");

    for (const field of TRUCK_CHECKLIST_FIELDS) {
      if (isBlank(b[field])) errors.push(`The ${field} field is required.`);
    }

    // App builds that send formVersion >= 2 follow the same trailer rules as the web
    // security dashboard (empty add-ons, BOL, seal/temp/alarm photos). Older builds keep
    // the old rules so their saved/queued entries still go through.
    const v2 = Number(b.formVersion) >= 2;
    const hasTrailer = !isBlank(b.trailerId);
    const isLoaded = b.emptyLoaded === "loaded";
    const isEmpty = b.emptyLoaded === "empty";
    const sealedLoaded = v2 && hasTrailer && isLoaded && b.seal === "yes";
    const images = sanitizeEntryImages(b.images);
    const hasPhoto = (category: string) => images.some((i) => i.category === category);

    if (hasTrailer) {
      if (isBlank(b.trailerFuel)) errors.push("The trailer fuel field is required.");
      if (isBlank(b.trailerLicensePlate))
        errors.push("The trailer license plate field is required.");
      if (isBlank(b.emptyLoaded)) errors.push("The empty/loaded field is required.");
      const yesNoFields = v2
        ? ["fireExt", "warningTriangles", ...(isEmpty ? ["spareTyre", "registration", "damage"] : [])]
        : YES_NO_FIELDS_WITH_TRAILER;
      for (const field of yesNoFields) {
        if (isBlank(b[field])) errors.push(`The ${field} field is required.`);
      }
    }

    // Truck Inspection: Pre Pass and truck Paperwork (same as the web).
    if (v2) {
      if (!["yes", "no"].includes(b.prePass)) errors.push("Answer Pre Pass in the Truck Inspection.");
      if (!["yes", "no"].includes(b.truckPaperwork))
        errors.push("Answer Paperwork in the Truck Inspection.");
      if (!["yes", "no"].includes(b.truckLogBook)) errors.push("Answer Log Book in the Truck Inspection.");
      if (!["yes", "no"].includes(b.truckAlarm)) errors.push("Answer Any Alarm in the Truck Inspection.");
      if (b.truckAlarm === "yes") {
        if (isBlank(b.truckAlarmDescription)) errors.push("Enter the truck alarm details.");
        if (!hasPhoto("truck_alarm")) errors.push("Upload a photo of the truck alarm.");
      }
    }

    if (v2 && hasTrailer) {
      if (!["yes", "no"].includes(b.anualInspection)) errors.push("Answer Log Book for the trailer.");
      // Trailer Any Alarm: asked whenever a trailer is picked.
      if (!["yes", "no"].includes(b.alartm)) errors.push("Answer Any Alarm for the trailer.");
      if (b.alartm === "yes") {
        if (isBlank(b.alarmDescription)) errors.push("Enter the alarm details.");
        if (!hasPhoto("alarm")) errors.push("Upload a photo of the alarm.");
      }
      if (isLoaded) {
        if (!["yes", "no"].includes(b.bol)) errors.push('Answer "Do you have BOL?" for the loaded trailer.');
        if (!["yes", "no"].includes(b.scale)) errors.push("Answer Scale for the loaded trailer.");
        if (b.seal === "yes" && !hasPhoto("seal")) errors.push("Upload a photo of the trailer seal.");
        if (b.loadType === "refer" && !hasPhoto("temp")) errors.push("Upload a photo of the set / running temp.");
      }
      if (isEmpty) {
        if (b.registration === "yes" && !hasPhoto("paperwork"))
          errors.push("Upload a photo of the trailer side where the registration is attached.");
        if (b.damage === "yes" && !hasPhoto("damage")) errors.push("Upload a photo of the damage.");
      }
      if (isEmpty || sealedLoaded) {
        const allowed = sealedLoaded ? ["yes", "no", "sealed"] : ["yes", "no"];
        if (isBlank(b.loadLocks)) errors.push("The load locks field is required.");
        else if (!allowed.includes(b.loadLocks)) errors.push("The load locks answer is not valid.");
        if (b.loadLocks === "yes") {
          const n = Number(b.loadLockCount);
          if (!Number.isInteger(n) || n < 1 || n > 50)
            errors.push("Enter how many load locks are on the trailer.");
        }
      }
    }

    if (hasTrailer && isLoaded) {
      if (isBlank(b.loadType)) errors.push("The load type field is required.");
      if (isBlank(b.seal)) errors.push("The seal field is required.");
      if (isBlank(b.alartm)) errors.push("The alarm field is required.");
      // Delivery Schedule is filled on the web dashboard only; the app no longer sends it.
      // If an (older) app still sends Deliver At, it must not be in the past.
      if (!isBlank(b.deliverAt)) {
        const deliverAt = moment.tz(b.deliverAt, "America/Los_Angeles");
        if (deliverAt.isValid() && deliverAt.isBefore(moment.tz("America/Los_Angeles"))) {
          errors.push("The deliver at time cannot be in the past.");
        }
      }
      if (b.loadType === "refer") {
        if (isBlank(b.setTemp)) errors.push("The set temp field is required.");
        if (isBlank(b.runningTemp)) errors.push("The running temp field is required.");
      }
    }

    if (!v2 && hasTrailer && isEmpty) {
      if (isBlank(b.loadLocks)) errors.push("The load locks field is required.");
    }

    // Trailer license plate check. Only apps that know about it send trailerPlateMatch;
    // older builds skip the check entirely.
    //  - trailer has a photo on file: "yes" (same) or "no" (changed → new photo required)
    //  - no photo on file: the guard may add one (optional)
    const plateCheck = hasTrailer && Object.prototype.hasOwnProperty.call(b, "trailerPlateMatch");
    const plateMatchRaw = isBlank(b.trailerPlateMatch) ? null : String(b.trailerPlateMatch);
    const platePhotoKey = plateCheck ? cleanEntryImageKey(b.trailerPlatePhoto) : null;
    let trailerHasPlatePhoto = false;
    if (plateCheck) {
      trailerHasPlatePhoto = await trailerHasPlate(b.trailerId);
      if (plateMatchRaw !== null && !["yes", "no"].includes(plateMatchRaw)) {
        errors.push("The trailer plate match field must be yes or no.");
      }
      if (plateMatchRaw === "no" && !platePhotoKey) {
        errors.push("Please upload a new photo of the trailer license plate.");
      }
      if (!isBlank(b.trailerPlatePhoto) && !platePhotoKey) {
        errors.push("The trailer license plate photo is invalid. Please upload it again.");
      }
    }

    if (errors.length > 0) {
      return res.status(400).json({ status: false, message: errors[0], errors });
    }

    // What is saved on the entry: yes / no, or "new" when the first photo was added.
    // A photo with no answer (the app's cached form had no photo on file) counts as a change.
    let trailerPlateMatch: string | null = null;
    if (plateCheck) {
      if (plateMatchRaw) trailerPlateMatch = plateMatchRaw;
      else if (platePhotoKey) trailerPlateMatch = trailerHasPlatePhoto ? "no" : "new";
    }
    const replacePlatePhoto = !!platePhotoKey && trailerPlateMatch !== "yes";

    const now = moment.tz("America/Los_Angeles").format("YYYY-MM-DD HH:mm:ss");
    const today = moment.tz("America/Los_Angeles").format("YYYY-MM-DD");

    const driverId: string | null =
      Array.isArray(b.driverIds) && b.driverIds.length > 0
        ? b.driverIds.join(",")
        : null;

    const keepTemp = hasTrailer && isLoaded && b.loadType === "refer";
    const keepSeal = hasTrailer && isLoaded;
    const keepLoadLocks = hasTrailer && (isEmpty || sealedLoaded);
    // v2: spare tire / paperwork / damage are asked only for an empty trailer.
    const keepEmptyAddons = hasTrailer && (!v2 || isEmpty);

    const insertResult: any = await secondarySequelize.query(
      `INSERT INTO daily_vehicle_entries
        (client_ref, date, truck_id, truck_license_plate, driver_id, trailer_id, empty_loaded, load_type,
         truck_fuel, trailer_fuel, alartm, alarm_description, spare_tyre, registration, bol, scale, load_lock_count,
         anual_inspection, truck_log_book, truck_log_book_remark, truck_alarm, truck_alarm_description,
         truck_key_attached, truck_matt, log_book_stand, pre_pass, truck_paperwork, security_guard_inspect, log_book_remark,
         load_locak, seal, fire_ext, warning_triangles, fuel_card, fuel_card_remark,
         damage, damage_description, trailer_license_plate, trailer_plate_match, set_temp, running_temp,
         status, description, security, created_at, updated_at)
       VALUES
        (:clientRef, :date, :truckId, :truckLicensePlate, :driverId, :trailerId, :emptyLoaded, :loadType,
         :truckFuel, :trailerFuel, :alartm, :alarmDescription, :spareTyre, :registration, :bol, :scale, :loadLockCount,
         :anualInspection, :truckLogBook, :truckLogBookRemark, :truckAlarm, :truckAlarmDescription,
         :truckKeyAttached, :truckMatt, :logBookStand, :prePass, :truckPaperwork, :securityGuardInspect, :logBookRemark,
         :loadLocks, :seal, :fireExt, :warningTriangles, :fuelCard, :fuelCardRemark,
         :damage, :damageDescription, :trailerLicensePlate, :trailerPlateMatch, :setTemp, :runningTemp,
         :status, :description, :security, :createdAt, :updatedAt)`,
      {
        replacements: {
          clientRef,
          date: today,
          truckId: b.truckId ?? null,
          truckLicensePlate: b.truckLicensePlate ?? null,
          driverId,
          trailerId: hasTrailer ? b.trailerId : null,
          emptyLoaded: hasTrailer ? b.emptyLoaded ?? null : null,
          loadType: hasTrailer && isLoaded ? b.loadType ?? null : null,
          truckFuel: b.truckFuel ?? null,
          trailerFuel: hasTrailer ? b.trailerFuel ?? null : null,
          // v2: the trailer alarm is asked for Empty and Loaded trailers.
          alartm: (v2 ? hasTrailer : keepSeal) ? b.alartm ?? null : null,
          alarmDescription:
            v2 && hasTrailer && b.alartm === "yes" ? String(b.alarmDescription ?? "").slice(0, 2000) || null : null,
          scale: v2 && hasTrailer && isLoaded ? b.scale ?? null : null,
          anualInspection: v2 && hasTrailer ? b.anualInspection ?? null : null,
          truckLogBook: v2 ? b.truckLogBook ?? null : null,
          truckLogBookRemark: v2 && b.truckLogBook === "no" ? b.truckLogBookRemark ?? null : null,
          truckAlarm: v2 ? b.truckAlarm ?? null : null,
          truckAlarmDescription:
            v2 && b.truckAlarm === "yes" ? String(b.truckAlarmDescription ?? "").slice(0, 2000) || null : null,
          spareTyre: keepEmptyAddons ? b.spareTyre ?? null : null,
          registration: v2 && hasTrailer && isEmpty ? b.registration ?? null : null,
          bol: v2 && hasTrailer && isLoaded ? b.bol ?? null : null,
          loadLockCount: v2 && keepLoadLocks && b.loadLocks === "yes" ? Number(b.loadLockCount) : null,
          truckKeyAttached: b.truckKeyAttached ?? null,
          truckMatt: b.truckMatt ?? null,
          logBookStand: b.logBookStand ?? null,
          prePass: v2 ? b.prePass ?? null : null,
          truckPaperwork: v2 ? b.truckPaperwork ?? null : null,
          securityGuardInspect: b.securityGuardInspect ?? null,
          logBookRemark: v2 ? (b.anualInspection === "no" ? b.logBookRemark ?? null : null) : b.logBookRemark ?? null,
          loadLocks: keepLoadLocks ? b.loadLocks ?? null : null,
          seal: keepSeal ? b.seal ?? null : null,
          fireExt: hasTrailer ? b.fireExt ?? null : null,
          warningTriangles: hasTrailer ? b.warningTriangles ?? null : null,
          fuelCard: b.fuelCard ?? null,
          fuelCardRemark: b.fuelCardRemark ?? null,
          damage: keepEmptyAddons ? b.damage ?? null : null,
          damageDescription: keepEmptyAddons && b.damage === "yes" ? b.damageDescription ?? null : null,
          trailerLicensePlate: hasTrailer ? b.trailerLicensePlate ?? null : null,
          trailerPlateMatch,
          setTemp: keepTemp ? b.setTemp ?? null : null,
          runningTemp: keepTemp ? b.runningTemp ?? null : null,
          status: b.status,
          description: b.description ?? null,
          security: b.security ?? null,
          createdAt: now,
          updatedAt: now,
        },
        type: QueryTypes.INSERT,
      }
    );

    const entryId = insertResult?.[0];

    let delivery: any = null;
    const hasDeliveryData =
      !isBlank(b.deliveryAddress) || !isBlank(b.deliverAt) || !isBlank(b.departureAt);

    if (hasTrailer && isLoaded && hasDeliveryData) {
      await secondarySequelize.query(
        `INSERT INTO daily_vehicle_entry_deliveries
          (daily_vehicle_entry_id, deliver_at, departure_at, address, city, state, zipcode,
           country, lat, lng, distance_miles, duration_minutes, created_at, updated_at)
         VALUES
          (:entryId, :deliverAt, :departureAt, :address, :city, :state, :zipcode,
           :country, :lat, :lng, :distanceMiles, :durationMinutes, :createdAt, :updatedAt)`,
        {
          replacements: {
            entryId,
            deliverAt: b.deliverAt ?? null,
            departureAt: b.departureAt ?? null,
            address: b.deliveryAddress ?? null,
            city: b.deliveryCity ?? null,
            state: b.deliveryState ?? null,
            zipcode: b.deliveryZipcode ?? null,
            country: b.deliveryCountry ?? null,
            lat: b.deliveryLat ?? null,
            lng: b.deliveryLng ?? null,
            distanceMiles: b.deliveryDistanceMiles ?? null,
            durationMinutes: b.deliveryDurationMinutes ?? null,
            createdAt: now,
            updatedAt: now,
          },
          type: QueryTypes.INSERT,
        }
      );
      delivery = {
        deliverAt: b.deliverAt ?? null,
        departureAt: b.departureAt ?? null,
        address: b.deliveryAddress ?? null,
      };
    }

    // Gate photos are optional and already uploaded; a linking failure must not undo the entry.
    let imageCount = 0;
    try {
      imageCount = await linkEntryImages(entryId, b.images, req.user?.id, now);
    } catch (imageErr: any) {
      console.error("Entry image link error:", imageErr?.message || imageErr);
    }

    // New trailer plate photo becomes the trailer's current one; the old one stays in history.
    if (replacePlatePhoto && platePhotoKey) {
      try {
        await setTrailerPlatePhoto(b.trailerId, platePhotoKey, entryId, req.user?.id, b.security, now);
      } catch (plateErr: any) {
        console.error("Trailer plate photo error:", plateErr?.message || plateErr);
      }
    }

    // Loaded trailer without a BOL: alert dispatch as a System Message (same text as the web).
    if (v2 && hasTrailer && isLoaded && b.bol === "no") {
      try {
        await notifyLoadedTrailerWithoutBol(b);
      } catch (bolErr: any) {
        console.error("BOL system message error:", bolErr?.message || bolErr);
      }
    }

    // Empty trailer without a load lock: same alert as the web store().
    if (hasTrailer && isEmpty && b.loadLocks === "no") {
      try {
        await notifyTrailerWithoutLoadLock(b);
      } catch (lockErr: any) {
        console.error("Load lock system message error:", lockErr?.message || lockErr);
      }
    }

    // Side effects (trailer sheet tracking + gate-message completion) mirror the web's
    // DailyVehicleEntryController::store() exactly, but are isolated here so a failure in
    // either (e.g. no matching message) can't block the core entry from having been saved.
    try {
      await applyGateSideEffects(b, entryId, today, now, req.user?.id);
    } catch (sideEffectErr: any) {
      console.error("Entry side-effect error:", sideEffectErr?.message || sideEffectErr);
    }

    // The app doesn't collect the Delivery Schedule (web only): ask staff to add it.
    try {
      await notifyDeliveryScheduleNeeded(b, entryId, now);
    } catch (alertErr: any) {
      console.error("Delivery schedule alert error:", alertErr?.message || alertErr);
    }

    return res.status(200).json({
      status: true,
      message: "Vehicle entry saved successfully.",
      data: { id: entryId, date: today, status: b.status, delivery, imageCount },
    });
  } catch (err: any) {
    // Two sends of the same entry at once: the unique index stops the second insert.
    if (clientRef && /Duplicate entry|ER_DUP_ENTRY|SequelizeUniqueConstraintError/i.test(
      `${err?.name} ${err?.message} ${err?.original?.code}`)) {
      try {
        const existing = await findEntryByClientRef(clientRef);
        if (existing) return duplicateResponse(res, existing);
      } catch {}
    }
    return res
      .status(400)
      .json({ status: false, message: err.message || "Internal Server Error" });
  }
}

/// Mirrors DailyVehicleEntryController::store()'s two post-save side effects on the web:
/// trailer "sheet" tracking (daily_vehicle_sheet_news + 2 log tables), and completing the
/// matching driver-app gate message. See app/Http/Controllers/web/Security/
/// DailyVehicleEntryController.php:420-527 (entry), 530-587 (depart), 604-623 (message).
async function applyGateSideEffects(
  b: any,
  entryId: number,
  today: string,
  now: string,
  staffId?: string
): Promise<void> {
  const hasTrailer = !isBlank(b.trailerId);

  if (b.status === "entry" && hasTrailer) {
    const oldSheetRows = await secondarySequelize.query<any>(
      `SELECT * FROM daily_vehicle_sheet_news
       WHERE vehicle_id = :trailerId AND vehicle_type = 'trailer' AND date = :today
       ORDER BY created_at DESC LIMIT 1`,
      { replacements: { trailerId: b.trailerId, today }, type: QueryTypes.SELECT }
    );

    let previousData: any = null;
    if (oldSheetRows.length > 0) {
      const oldSheet = oldSheetRows[0];
      previousData = {
        ready_status: oldSheet.ready_status,
        empty_loaded: oldSheet.empty_loaded,
        location: oldSheet.location,
        added_by: oldSheet.added_by,
        flag: oldSheet.flag,
        moved: oldSheet.moved,
      };
      await secondarySequelize.query(`DELETE FROM daily_vehicle_sheet_news WHERE id = :id`, {
        replacements: { id: oldSheet.id },
        type: QueryTypes.DELETE,
      });
    }

    // Safety net for any other duplicate rows the same day (matches Laravel's duplicateSheetExists check).
    await secondarySequelize.query(
      `DELETE FROM daily_vehicle_sheet_news
       WHERE vehicle_id = :trailerId AND vehicle_type = 'trailer' AND date = :today`,
      { replacements: { trailerId: b.trailerId, today }, type: QueryTypes.DELETE }
    );

    const sheetInsert: any = await secondarySequelize.query(
      `INSERT INTO daily_vehicle_sheet_news
        (date, vehicle_id, vehicle_type, empty_loaded, departure_date, ready_status, location,
         normal_inspection, note, added_by, problem, flag, previous_sheet_data,
         daily_vehicle_entry_id, created_at, updated_at)
       VALUES
        (:today, :trailerId, 'trailer', :emptyLoaded, :departureAt, 'not-ready', 'in_yard',
         '1', :note, 'Security', 'no', 'automatic', :previousSheetData,
         :entryId, :createdAt, :updatedAt)`,
      {
        replacements: {
          today,
          trailerId: b.trailerId,
          emptyLoaded: b.emptyLoaded ?? null,
          departureAt: b.departureAt ?? null,
          note: b.description ?? null,
          previousSheetData: previousData ? JSON.stringify(previousData) : null,
          entryId,
          createdAt: now,
          updatedAt: now,
        },
        type: QueryTypes.INSERT,
      }
    );
    const sheetId = sheetInsert?.[0];

    // Note: Laravel's own log_news insert omits empty_loaded even though the column exists —
    // ported faithfully (left null) rather than "fixing" it, per "same functionality" request.
    await secondarySequelize.query(
      `INSERT INTO daily_vehicle_sheet_log_news
        (daily_vehicle_sheets_id, vehicle_id, vehicle_type, departure_date, ready_status, created_at, updated_at)
       VALUES
        (:sheetId, :trailerId, 'trailer', :departureAt, 'not-ready', :createdAt, :updatedAt)`,
      {
        replacements: {
          sheetId,
          trailerId: b.trailerId,
          departureAt: b.departureAt ?? null,
          createdAt: now,
          updatedAt: now,
        },
        type: QueryTypes.INSERT,
      }
    );

    await secondarySequelize.query(
      `INSERT INTO daily_vehicle_status_log_news
        (daily_vehicle_sheets_id, vehicle_id, vehicle_type, ready_status, departure_date, empty_loaded, created_at, updated_at)
       VALUES
        (:sheetId, :trailerId, 'trailer', 'not-ready', :departureAt, :emptyLoaded, :createdAt, :updatedAt)`,
      {
        replacements: {
          sheetId,
          trailerId: b.trailerId,
          departureAt: b.departureAt ?? null,
          emptyLoaded: b.emptyLoaded ?? null,
          createdAt: now,
          updatedAt: now,
        },
        type: QueryTypes.INSERT,
      }
    );
  }

  if (b.status === "depart") {
    if (hasTrailer) {
      const trailerSheetRows = await secondarySequelize.query<any>(
        `SELECT id FROM daily_vehicle_sheet_news
         WHERE vehicle_id = :trailerId AND vehicle_type = 'trailer'
           AND location = 'in_yard' AND isDeparted IS NULL
         ORDER BY date DESC, created_at DESC LIMIT 1`,
        { replacements: { trailerId: b.trailerId }, type: QueryTypes.SELECT }
      );
      if (trailerSheetRows.length > 0) {
        await secondarySequelize.query(
          `UPDATE daily_vehicle_sheet_news
           SET location = 'Departed', isDeparted = :now, departed_truck_id = :truckId, updated_at = :now
           WHERE id = :id`,
          {
            replacements: { now, truckId: b.truckId ?? null, id: trailerSheetRows[0].id },
            type: QueryTypes.UPDATE,
          }
        );
      }
    }

    // Nothing in this port's scope currently creates truck sheet rows, so this is typically
    // a no-op — ported for parity regardless, matching the Laravel behavior exactly.
    const truckSheetRows = await secondarySequelize.query<any>(
      `SELECT id FROM daily_vehicle_sheet_news
       WHERE vehicle_type = 'truck' AND vehicle_id = :truckId AND DATE(departure_date) = :today
       LIMIT 1`,
      { replacements: { truckId: b.truckId, today }, type: QueryTypes.SELECT }
    );
    if (truckSheetRows.length > 0) {
      await secondarySequelize.query(
        `UPDATE daily_vehicle_sheet_news
         SET location = 'Departed', isDeparted = :now, updated_at = :now
         WHERE id = :id`,
        { replacements: { now, id: truckSheetRows[0].id }, type: QueryTypes.UPDATE }
      );
    }
  }

  // Close the "Truck #N has arrived/departed … please log the gate entry"
  // system messages for the truck that was just logged.
  const truckRows = await secondarySequelize.query<{ number: string }>(
    `SELECT number FROM trucks WHERE id = :truckId LIMIT 1`,
    { replacements: { truckId: b.truckId }, type: QueryTypes.SELECT }
  );
  const truckNumber = truckRows[0]?.number;
  if (truckNumber && (b.status === "entry" || b.status === "depart")) {
    await completeGateMessagesForEntry({
      truckNumber: String(truckNumber),
      status: b.status,
      entryId,
      staffId,
    });
  }
}

/// Batch-resolves the comma-joined driver_id column into "Name, Name" strings
/// for a page of rows in ONE extra query (not N+1), mirroring the same
/// grouped-query approach used for latestEntryStatus/latestReadyStatus above.
export async function resolveDriverNames(
  rows: any[],
  driverIdKey: string
): Promise<Map<number, string>> {
  const idSet = new Set<string>();
  for (const row of rows) {
    const raw = row[driverIdKey];
    if (!raw) continue;
    for (const part of String(raw).split(",")) {
      const trimmed = part.trim();
      if (trimmed) idSet.add(trimmed);
    }
  }
  if (idSet.size === 0) return new Map();

  const drivers = await secondarySequelize.query<{ id: number; name: string }>(
    `SELECT id, name FROM drivers WHERE id IN (:ids)`,
    { replacements: { ids: Array.from(idSet) }, type: QueryTypes.SELECT }
  );
  const nameById = new Map<number, string>();
  for (const d of drivers) nameById.set(d.id, d.name);
  return nameById;
}

export function driverNamesFor(rawDriverId: string | null, nameById: Map<number, string>): string | null {
  if (!rawDriverId) return null;
  const names = String(rawDriverId)
    .split(",")
    .map((idStr) => nameById.get(Number(idStr.trim())))
    .filter((n): n is string => !!n);
  return names.length > 0 ? names.join(", ") : null;
}

export async function getEntries(req: Request, res: Response): Promise<any> {
  try {
    const tab = (req.query.tab as string) === "depart" ? "depart" : "entry";
    const page = parseInt(req.query.page as string) || 1;
    const pageSize = parseInt(req.query.pageSize as string) || 20;
    const search = ((req.query.search as string) || "").trim();
    const offset = (page - 1) * pageSize;

    const searchCondition = search
      ? `AND (t.number LIKE :search OR tr.number LIKE :search)`
      : "";
    const replacements: any = { tab, limit: pageSize, offset };
    if (search) replacements.search = `%${search}%`;

    const totalResult = await secondarySequelize.query<{ total: number }>(
      `SELECT COUNT(*) AS total
       FROM daily_vehicle_entries e
       LEFT JOIN trucks t ON t.id = e.truck_id
       LEFT JOIN trailers tr ON tr.id = e.trailer_id
       WHERE e.status = :tab ${searchCondition}`,
      { replacements, type: QueryTypes.SELECT }
    );
    const totalItems = Number(totalResult?.[0]?.total || 0);

    const rows = await secondarySequelize.query<any>(
      `SELECT e.id, e.date, e.created_at AS createdAt, e.status,
              e.truck_license_plate AS truckLicensePlate,
              e.trailer_license_plate AS trailerLicensePlate, e.trailer_plate_match AS trailerPlateMatch,
              e.empty_loaded AS emptyLoaded, e.load_type AS loadType,
              e.driver_id AS driverId, e.security,
              t.number AS truckNumber, tr.number AS trailerNumber
       FROM daily_vehicle_entries e
       LEFT JOIN trucks t ON t.id = e.truck_id
       LEFT JOIN trailers tr ON tr.id = e.trailer_id
       WHERE e.status = :tab ${searchCondition}
       ORDER BY e.id DESC
       LIMIT :limit OFFSET :offset`,
      { replacements, type: QueryTypes.SELECT }
    );

    const nameById = await resolveDriverNames(rows, "driverId");

    // Gate photo count per row (one grouped query for the page) so the list can
    // show a photo badge. A failure here only hides the badge.
    const photoCount = new Map<number, number>();
    if (rows.length > 0) {
      try {
        const counts = await secondarySequelize.query<{ entryId: number; n: number }>(
          `SELECT daily_vehicle_entry_id AS entryId, COUNT(*) AS n
           FROM daily_vehicle_entry_images
           WHERE daily_vehicle_entry_id IN (:ids)
           GROUP BY daily_vehicle_entry_id`,
          { replacements: { ids: rows.map((r) => r.id) }, type: QueryTypes.SELECT }
        );
        for (const c of counts) photoCount.set(Number(c.entryId), Number(c.n));
      } catch (countErr: any) {
        console.error("Entry photo count error:", countErr?.message || countErr);
      }
    }

    const entries = rows.map((row) => ({
      ...row,
      driverNames: driverNamesFor(row.driverId, nameById),
      imageCount: photoCount.get(Number(row.id)) ?? 0,
    }));

    return res.status(200).json({
      status: true,
      message: "Get Entries Successfully.",
      data: {
        entries,
        pagination: {
          currentPage: page,
          pageSize,
          totalPages: Math.ceil(totalItems / pageSize),
          totalItems,
        },
      },
    });
  } catch (err: any) {
    return res
      .status(400)
      .json({ status: false, message: err.message || "Internal Server Error" });
  }
}

export async function getEntryById(req: Request, res: Response): Promise<any> {
  try {
    const id = req.params.id;

    const rows = await secondarySequelize.query<any>(
      `SELECT e.id, e.date, e.created_at AS createdAt, e.updated_at AS updatedAt, e.status,
              e.truck_id AS truckId, e.truck_fuel AS truckFuel,
              e.truck_license_plate AS truckLicensePlate,
              e.trailer_id AS trailerId, e.trailer_fuel AS trailerFuel,
              e.trailer_license_plate AS trailerLicensePlate, e.trailer_plate_match AS trailerPlateMatch,
              e.driver_id AS driverId, e.empty_loaded AS emptyLoaded, e.load_type AS loadType,
              e.truck_key_attached AS truckKeyAttached, e.truck_matt AS truckMatt,
              e.log_book_stand AS logBookStand, e.pre_pass AS prePass, e.truck_paperwork AS truckPaperwork, e.security_guard_inspect AS securityGuardInspect,
              e.spare_tyre AS spareTyre, e.anual_inspection AS anualInspection,
              e.registration, e.damage, e.damage_description AS damageDescription,
              e.fire_ext AS fireExt, e.warning_triangles AS warningTriangles,
              e.seal, e.alartm, e.load_locak AS loadLocks, e.load_lock_count AS loadLockCount,
              e.bol, e.scale, e.alarm_description AS alarmDescription,
              e.truck_log_book AS truckLogBook, e.truck_log_book_remark AS truckLogBookRemark,
              e.truck_alarm AS truckAlarm, e.truck_alarm_description AS truckAlarmDescription,
              e.set_temp AS setTemp, e.running_temp AS runningTemp,
              e.log_book_remark AS logBookRemark, e.fuel_card AS fuelCard,
              e.fuel_card_remark AS fuelCardRemark, e.description, e.security,
              t.number AS truckNumber, tr.number AS trailerNumber,
              d.deliver_at AS deliverAt, d.departure_at AS departureAt,
              d.address AS deliveryAddress, d.city AS deliveryCity, d.state AS deliveryState,
              d.zipcode AS deliveryZipcode, d.country AS deliveryCountry,
              d.lat AS deliveryLat, d.lng AS deliveryLng,
              d.distance_miles AS deliveryDistanceMiles, d.duration_minutes AS deliveryDurationMinutes
       FROM daily_vehicle_entries e
       LEFT JOIN trucks t ON t.id = e.truck_id
       LEFT JOIN trailers tr ON tr.id = e.trailer_id
       LEFT JOIN daily_vehicle_entry_deliveries d ON d.daily_vehicle_entry_id = e.id
       WHERE e.id = :id
       LIMIT 1`,
      { replacements: { id }, type: QueryTypes.SELECT }
    );

    const entry = rows?.[0];
    if (!entry) {
      return res.status(400).json({ status: false, message: "Entry not found." });
    }

    const nameById = await resolveDriverNames([entry], "driverId");
    entry.driverNames = driverNamesFor(entry.driverId, nameById);

    if (entry.deliverAt || entry.deliveryAddress) {
      entry.delivery = {
        deliverAt: entry.deliverAt,
        departureAt: entry.departureAt,
        address: entry.deliveryAddress,
        city: entry.deliveryCity,
        state: entry.deliveryState,
        zipcode: entry.deliveryZipcode,
        country: entry.deliveryCountry,
        lat: entry.deliveryLat,
        lng: entry.deliveryLng,
        distanceMiles: entry.deliveryDistanceMiles,
        durationMinutes: entry.deliveryDurationMinutes,
      };
    } else {
      entry.delivery = null;
    }

    try {
      entry.images = await listEntryImages(entry.id ?? id);
    } catch (imageErr: any) {
      console.error("Entry image list error:", imageErr?.message || imageErr);
      entry.images = [];
    }

    return res.status(200).json({
      status: true,
      message: "Get Entry Successfully.",
      data: entry,
    });
  } catch (err: any) {
    return res
      .status(400)
      .json({ status: false, message: err.message || "Internal Server Error" });
  }
}

/// Mirrors DailyVehicleEntryController::checkTrailerStatus() — blocks taking an empty
/// trailer out on Exit unless its latest daily_vehicle_sheet_news row says ready_status
/// = 'ready'. See DailyVehicleEntryController.php:962-1037.
export async function checkTrailerStatus(req: Request, res: Response): Promise<any> {
  try {
    const trailerId = req.body?.trailerId;
    if (isBlank(trailerId)) {
      return res.status(400).json({ status: false, message: "trailerId is required" });
    }

    const sheetRows = await secondarySequelize.query<any>(
      `SELECT empty_loaded, ready_status FROM daily_vehicle_sheet_news
       WHERE vehicle_id = :trailerId AND vehicle_type = 'trailer'
       ORDER BY date DESC, id DESC LIMIT 1`,
      { replacements: { trailerId }, type: QueryTypes.SELECT }
    );
    const sheet = sheetRows[0] ?? null;

    if (!sheet || sheet.ready_status === "not-ready") {
      const trailerRows = await secondarySequelize.query<{ number: string }>(
        `SELECT number FROM trailers WHERE id = :trailerId LIMIT 1`,
        { replacements: { trailerId }, type: QueryTypes.SELECT }
      );

      return res.status(200).json({
        status: true,
        message: "Trailer is not ready to depart.",
        data: {
          blocked: true,
          trailerNumber: trailerRows[0]?.number ?? null,
          emptyLoaded: sheet?.empty_loaded ?? null,
          readyStatus: sheet?.ready_status ?? null,
          readyTrailers: await getReadyTrailers(),
        },
      });
    }

    return res.status(200).json({
      status: true,
      message: "Trailer is ready.",
      data: { blocked: false },
    });
  } catch (err: any) {
    return res
      .status(400)
      .json({ status: false, message: err.message || "Internal Server Error" });
  }
}

/// Trailers whose latest daily_vehicle_sheet_news row is empty & ready, offered as
/// alternatives when the selected trailer is blocked from departing.
async function getReadyTrailers(): Promise<{ id: number; number: string }[]> {
  return secondarySequelize.query<{ id: number; number: string }>(
    `SELECT s.vehicle_id AS id, tr.number AS number
     FROM daily_vehicle_sheet_news s
     INNER JOIN (
       SELECT vehicle_id, MAX(id) AS max_id
       FROM daily_vehicle_sheet_news
       WHERE vehicle_type = 'trailer'
       GROUP BY vehicle_id
     ) latest ON latest.max_id = s.id
     INNER JOIN trailers tr ON tr.id = s.vehicle_id
     WHERE s.empty_loaded = 'empty' AND s.ready_status = 'ready'
       AND (s.location IS NULL OR s.location != 'Departed')
     ORDER BY CAST(tr.number AS UNSIGNED) ASC`,
    { type: QueryTypes.SELECT }
  );
}
