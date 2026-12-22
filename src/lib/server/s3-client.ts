/**
 * Minimal zero-dependency S3 client using AWS Signature Version 4 over native
 * fetch + node:crypto. Supports path-style PUT, GET, and DELETE against Garage
 * S3 (or any S3-compatible object store).
 */

import { createHash, createHmac } from "node:crypto";

export interface S3ClientConfig {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function encodeRfc3986(segment: string): string {
  return encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function canonicalObjectPath(bucket: string, key: string): string {
  const segments = [bucket, ...key.split("/").filter((s) => s.length > 0)];
  return `/${segments.map(encodeRfc3986).join("/")}`;
}

function formatAmzDate(now: Date): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

export function buildSignedS3Request(params: {
  config: S3ClientConfig;
  method: "GET" | "PUT" | "DELETE";
  key: string;
  body?: Uint8Array;
  contentType?: string;
  cacheControl?: string;
  now?: Date;
}): { url: string; headers: Record<string, string> } {
  const { config, method, key, body, contentType, cacheControl, now = new Date() } = params;
  const baseUrl = new URL(config.endpoint);
  const basePath = baseUrl.pathname.replace(/\/+$/, "");
  const objectPath = `${basePath}${canonicalObjectPath(config.bucket, key)}`;
  const url = `${baseUrl.origin}${objectPath}`;

  const { amzDate, dateStamp } = formatAmzDate(now);
  const payloadHash = sha256Hex(body ?? "");

  const headerPairs: Array<[string, string]> = [
    ["host", baseUrl.host],
    ["x-amz-content-sha256", payloadHash],
    ["x-amz-date", amzDate],
  ];
  if (contentType) headerPairs.push(["content-type", contentType]);
  if (cacheControl) headerPairs.push(["cache-control", cacheControl]);
  headerPairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const canonicalHeaders = headerPairs.map(([k, v]) => `${k}:${v.trim()}\n`).join("");
  const signedHeaders = headerPairs.map(([k]) => k).join(";");

  const canonicalRequest = [
    method,
    objectPath,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, config.region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");

  const headers: Record<string, string> = {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (contentType) headers["content-type"] = contentType;
  if (cacheControl) headers["cache-control"] = cacheControl;

  return { url, headers };
}

export async function s3PutObject(
  config: S3ClientConfig,
  key: string,
  body: Uint8Array,
  options: { contentType: string; cacheControl?: string },
): Promise<void> {
  const req = buildSignedS3Request({
    config,
    method: "PUT",
    key,
    body,
    contentType: options.contentType,
    cacheControl: options.cacheControl,
  });
  const res = await fetch(req.url, {
    method: "PUT",
    headers: req.headers,
    body: Buffer.from(body),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(`S3 PUT ${key} failed (${res.status}): ${detail}`);
  }
}

export async function s3GetObject(
  config: S3ClientConfig,
  key: string,
): Promise<Uint8Array | null> {
  const req = buildSignedS3Request({ config, method: "GET", key });
  const res = await fetch(req.url, { method: "GET", headers: req.headers });
  if (res.status === 404) return null;
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(`S3 GET ${key} failed (${res.status}): ${detail}`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

export async function s3DeleteObject(config: S3ClientConfig, key: string): Promise<void> {
  const req = buildSignedS3Request({ config, method: "DELETE", key });
  const res = await fetch(req.url, { method: "DELETE", headers: req.headers });
  if (res.status === 404) return;
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(`S3 DELETE ${key} failed (${res.status}): ${detail}`);
  }
}
