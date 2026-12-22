import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { s3DeleteObject, s3GetObject, s3PutObject, type S3ClientConfig } from "./s3-client";

/**
 * Photos are served through `/api/photos/<filename>` rather than `/public` so
 * runtime uploads work in standalone/Docker builds and stay behind partner auth.
 * When S3_* env vars are set (Garage on homeserver), objects are stored in S3;
 * otherwise they fall back to local disk for zero-config development.
 */
export const UPLOADS_PUBLIC_PREFIX = "/api/photos";

const PHOTO_FILENAME_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|png)$/i;

const MIME_BY_EXT: Record<string, string> = {
  webp: "image/webp",
  jpg: "image/jpeg",
  png: "image/png",
};

export interface S3UploadConfig extends S3ClientConfig {
  keyPrefix: string;
}

/** Returns S3 config when enabled, null when unset, or throws if partially configured. */
export function getS3Config(env: Record<string, string | undefined> = process.env): S3UploadConfig | null {
  const endpoint = env.S3_ENDPOINT?.trim() || "";
  const bucket = env.S3_BUCKET?.trim() || "";
  const accessKeyId = env.S3_ACCESS_KEY_ID?.trim() || "";
  const secretAccessKey = env.S3_SECRET_ACCESS_KEY?.trim() || "";

  const anySet = Boolean(endpoint || bucket || accessKeyId || secretAccessKey);
  if (!anySet) return null;

  const missing: string[] = [];
  if (!endpoint) missing.push("S3_ENDPOINT");
  if (!bucket) missing.push("S3_BUCKET");
  if (!accessKeyId) missing.push("S3_ACCESS_KEY_ID");
  if (!secretAccessKey) missing.push("S3_SECRET_ACCESS_KEY");
  if (missing.length > 0) {
    throw new Error(`Incomplete S3 configuration. Missing: ${missing.join(", ")}.`);
  }

  const rawPrefix = env.S3_KEY_PREFIX?.trim().replace(/^\/+|\/+$/g, "") || "";
  return {
    endpoint,
    bucket,
    region: env.S3_REGION?.trim() || "garage",
    accessKeyId,
    secretAccessKey,
    keyPrefix: rawPrefix ? `${rawPrefix}/` : "",
  };
}

export function storageMode(env: Record<string, string | undefined> = process.env): "s3" | "local" {
  return getS3Config(env) ? "s3" : "local";
}

export function uploadsDir(): string {
  const configured = process.env.UPLOADS_DIR?.trim();
  if (configured) return path.resolve(/*turbopackIgnore: true*/ configured);
  return path.join(/*turbopackIgnore: true*/ process.cwd(), "public", "uploads");
}

export function validatePhotoFilename(filename: string): { filename: string; contentType: string } | null {
  const match = PHOTO_FILENAME_RE.exec(filename);
  if (!match || !match[1]) return null;
  const contentType = MIME_BY_EXT[match[1].toLowerCase()];
  if (!contentType) return null;
  return { filename, contentType };
}

/** Validates a stored photo filename and returns its absolute local path and MIME type, or null. */
export function resolveUploadedPhoto(filename: string): { filePath: string; contentType: string } | null {
  const validated = validatePhotoFilename(filename);
  if (!validated) return null;
  const dir = uploadsDir();
  const filePath = path.resolve(/*turbopackIgnore: true*/ dir, filename);
  if (!filePath.startsWith(`${dir}${path.sep}`)) return null;
  return { filePath, contentType: validated.contentType };
}

export async function saveUploadedPhoto(photo: {
  bytes: Buffer;
  ext: "webp" | "jpg" | "png";
  mime: "image/webp" | "image/jpeg" | "image/png";
}): Promise<{ photoKey: string; filename: string }> {
  const filename = `${randomUUID()}.${photo.ext}`;
  const s3 = getS3Config();

  if (s3) {
    await s3PutObject(s3, `${s3.keyPrefix}${filename}`, photo.bytes, {
      contentType: photo.mime,
      cacheControl: "private, max-age=31536000, immutable",
    });
  } else {
    const dir = uploadsDir();
    await mkdir(dir, { recursive: true });
    const filePath = path.join(/*turbopackIgnore: true*/ dir, filename);
    await writeFile(filePath, photo.bytes, { flag: "wx" });
  }

  return { photoKey: `${UPLOADS_PUBLIC_PREFIX}/${filename}`, filename };
}

export async function readUploadedPhoto(
  filename: string,
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const validated = validatePhotoFilename(filename);
  if (!validated) return null;

  const s3 = getS3Config();
  if (s3) {
    const bytes = await s3GetObject(s3, `${s3.keyPrefix}${filename}`);
    if (!bytes) return null;
    return { bytes, contentType: validated.contentType };
  }

  const resolved = resolveUploadedPhoto(filename);
  if (!resolved) return null;
  try {
    const bytes = await readFile(resolved.filePath);
    return { bytes: new Uint8Array(bytes), contentType: resolved.contentType };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function deleteUploadedPhoto(filename: string): Promise<void> {
  if (!validatePhotoFilename(filename)) return;
  const s3 = getS3Config();
  if (s3) {
    await s3DeleteObject(s3, `${s3.keyPrefix}${filename}`);
    return;
  }
  const resolved = resolveUploadedPhoto(filename);
  if (!resolved) return;
  await unlink(resolved.filePath);
}
