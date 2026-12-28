import { Request, Response } from "express";
import multer from "multer";
import crypto from "crypto";
import path from "path";
import { QueryTypes } from "sequelize";
import moment from "moment-timezone";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { secondarySequelize } from "../sequelize";

/// Gate photos for vehicle entries / exits. The app uploads each photo on its own
/// (POST /security/entries/images) while the guard fills in the form, then sends the
/// returned keys with the entry; createEntry links them in daily_vehicle_entry_images
/// (table created by the Yard-M Laravel migration).

export const ENTRY_IMAGE_BUCKET = process.env.SECURITY_IMAGE_BUCKET || "ciity-sms";
export const ENTRY_IMAGE_PREFIX = "uscitylink/security-entries/";
export const MAX_ENTRY_IMAGES = 20;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const URL_EXPIRY_SECONDS = 60 * 60;

let s3: S3Client = new S3Client({
  region: "us-west-1",
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "",
  },
});

/// Test hook: swap the S3 client so local checks never touch the real bucket.
export function __setEntryImageS3ForTest(client: S3Client) {
  s3 = client;
}

export const entryImageUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype?.startsWith("image/")) cb(null, true);
    else cb(new Error("Only image files can be uploaded."));
  },
}).single("file");

/// Wraps the multer middleware so size/type errors come back as a normal JSON 400.
export function entryImageUpload(req: Request, res: Response, next: () => void) {
  entryImageUploadMiddleware(req, res, (err: any) => {
    if (err) {
      const message =
        err?.code === "LIMIT_FILE_SIZE"
          ? "Photo is too large (max 15 MB)."
          : err?.message || "Upload failed.";
      return res.status(400).json({ status: false, message });
    }
    next();
  });
}

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "image/webp": ".webp",
};

export async function uploadEntryImage(req: Request, res: Response): Promise<any> {
  try {
    const file = req.file;
    if (!file) {
      return res.status(400).json({ status: false, message: "No photo was uploaded." });
    }
    const ext =
      EXT_BY_MIME[file.mimetype] ||
      path.extname(file.originalname || "").toLowerCase().replace(/[^.a-z0-9]/g, "") ||
      ".jpg";
    const key = `${ENTRY_IMAGE_PREFIX}${moment().format("YYYY/MM")}/${Date.now()}-${crypto
      .randomBytes(6)
      .toString("hex")}${ext}`;

    await s3.send(
      new PutObjectCommand({
        Bucket: ENTRY_IMAGE_BUCKET,
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype,
      })
    );

    return res.status(201).json({
      status: true,
      message: "Photo uploaded.",
      data: {
        key,
        fileName: file.originalname || null,
        mimeType: file.mimetype || null,
        size: file.size ?? null,
      },
    });
  } catch (err: any) {
    console.error("Entry image upload error:", err?.message || err);
    return res
      .status(500)
      .json({ status: false, message: "Couldn't upload the photo. Please try again." });
  }
}

/// Which question a gate photo answers (same values the web saves).
export const ENTRY_IMAGE_CATEGORIES = ["seal", "temp", "alarm", "paperwork", "damage", "truck_alarm"] as const;
export type EntryImageCategory = (typeof ENTRY_IMAGE_CATEGORIES)[number];

function cleanCategory(v: unknown): EntryImageCategory | null {
  return typeof v === "string" && (ENTRY_IMAGE_CATEGORIES as readonly string[]).includes(v)
    ? (v as EntryImageCategory)
    : null;
}

export interface EntryImageInput {
  key?: unknown;
  category?: unknown;
  fileName?: unknown;
  mimeType?: unknown;
  size?: unknown;
}

/// Keeps only keys our upload endpoint could have produced, de-duplicated, capped.
export interface CleanEntryImage {
  key: string;
  fileName: string | null;
  mimeType: string | null;
  size: number | null;
  category: EntryImageCategory | null;
}

export function sanitizeEntryImages(input: unknown): CleanEntryImage[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: CleanEntryImage[] = [];
  for (const raw of input as EntryImageInput[]) {
    const key = typeof raw === "string" ? raw : raw?.key;
    if (typeof key !== "string") continue;
    if (!key.startsWith(ENTRY_IMAGE_PREFIX) || key.includes("..") || key.length > 255) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    const r = (typeof raw === "string" ? {} : raw) as EntryImageInput;
    const size = Number(r.size);
    out.push({
      key,
      fileName: typeof r.fileName === "string" ? r.fileName.slice(0, 255) : null,
      mimeType: typeof r.mimeType === "string" ? r.mimeType.slice(0, 100) : null,
      size: Number.isFinite(size) && size >= 0 ? Math.round(size) : null,
      category: cleanCategory(r.category),
    });
    if (out.length >= MAX_ENTRY_IMAGES) break;
  }
  return out;
}

export async function linkEntryImages(
  entryId: number,
  images: unknown,
  uploadedBy: unknown,
  now: string
): Promise<number> {
  const clean = sanitizeEntryImages(images);
  const userId = Number(uploadedBy);
  for (let i = 0; i < clean.length; i++) {
    const img = clean[i];
    await secondarySequelize.query(
      `INSERT INTO daily_vehicle_entry_images
        (daily_vehicle_entry_id, category, image, disk_bucket, file_name, mime_type, size, sort_order,
         uploaded_by, created_at, updated_at)
       VALUES
        (:entryId, :category, :image, :bucket, :fileName, :mimeType, :size, :sortOrder,
         :uploadedBy, :now, :now)`,
      {
        replacements: {
          entryId,
          category: img.category,
          image: img.key,
          bucket: ENTRY_IMAGE_BUCKET,
          fileName: img.fileName,
          mimeType: img.mimeType,
          size: img.size,
          sortOrder: i,
          uploadedBy: Number.isFinite(userId) ? userId : null,
          now,
        },
        type: QueryTypes.INSERT,
      }
    );
  }
  return clean.length;
}

/// Short-lived signed GET URL for any object our S3 client can read (null on failure).
export async function signedImageUrl(
  bucket: string,
  key: string,
  expiresIn: number = URL_EXPIRY_SECONDS
): Promise<string | null> {
  try {
    return await getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), {
      expiresIn,
    });
  } catch {
    return null;
  }
}

/// A single key our upload endpoint could have produced, or null.
export function cleanEntryImageKey(input: unknown): string | null {
  return sanitizeEntryImages([input])[0]?.key ?? null;
}

/// Photos of one entry with short-lived signed URLs (the bucket is private).
export async function listEntryImages(entryId: number): Promise<any[]> {
  const rows: any[] = await secondarySequelize.query(
    `SELECT id, category, image, disk_bucket AS bucket, file_name AS fileName, mime_type AS mimeType,
            size, created_at AS createdAt
     FROM daily_vehicle_entry_images
     WHERE daily_vehicle_entry_id = :entryId
     ORDER BY sort_order, id`,
    { replacements: { entryId }, type: QueryTypes.SELECT }
  );
  return Promise.all(
    rows.map(async (r) => {
      let url: string | null = null;
      try {
        url = await getSignedUrl(
          s3,
          new GetObjectCommand({ Bucket: r.bucket || ENTRY_IMAGE_BUCKET, Key: r.image }),
          { expiresIn: URL_EXPIRY_SECONDS }
        );
      } catch {
        url = null;
      }
      return {
        id: r.id,
        category: r.category ?? null,
        key: r.image,
        url,
        fileName: r.fileName,
        mimeType: r.mimeType,
        size: r.size,
        createdAt: r.createdAt,
      };
    })
  );
}
