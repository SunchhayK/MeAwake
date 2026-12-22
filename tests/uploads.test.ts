import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildSignedS3Request } from "@/lib/server/s3-client";
import {
  getS3Config,
  resolveUploadedPhoto,
  storageMode,
  UPLOADS_PUBLIC_PREFIX,
  uploadsDir,
} from "@/lib/server/uploads";

describe("uploads helper", () => {
  it("resolves valid uuid filenames with matching MIME types", () => {
    const id = "32a2aaea-3680-4788-95ff-afd2b31deeaf";
    expect(UPLOADS_PUBLIC_PREFIX).toBe("/api/photos");

    const webp = resolveUploadedPhoto(`${id}.webp`);
    expect(webp).toEqual({
      filePath: path.join(uploadsDir(), `${id}.webp`),
      contentType: "image/webp",
    });

    expect(resolveUploadedPhoto(`${id}.jpg`)?.contentType).toBe("image/jpeg");
    expect(resolveUploadedPhoto(`${id}.png`)?.contentType).toBe("image/png");
  });

  it("rejects traversal, unknown extensions, and non-uuid names", () => {
    expect(resolveUploadedPhoto("../.env")).toBeNull();
    expect(resolveUploadedPhoto("32a2aaea-3680-4788-95ff-afd2b31deeaf.svg")).toBeNull();
    expect(resolveUploadedPhoto("not-a-uuid.png")).toBeNull();
    expect(resolveUploadedPhoto("sub/32a2aaea-3680-4788-95ff-afd2b31deeaf.webp")).toBeNull();
  });

  it("falls back to local storage when S3 env vars are unset", () => {
    expect(getS3Config({})).toBeNull();
    expect(storageMode({})).toBe("local");
  });

  it("parses complete Garage S3 config and rejects partial config", () => {
    expect(
      getS3Config({
        S3_ENDPOINT: "http://host.docker.internal:3900",
        S3_BUCKET: "meawake-staging",
        S3_ACCESS_KEY_ID: "GK123",
        S3_SECRET_ACCESS_KEY: "secret",
        S3_KEY_PREFIX: "/photos/",
      }),
    ).toEqual({
      endpoint: "http://host.docker.internal:3900",
      bucket: "meawake-staging",
      region: "garage",
      accessKeyId: "GK123",
      secretAccessKey: "secret",
      keyPrefix: "photos/",
    });

    expect(() =>
      getS3Config({
        S3_ENDPOINT: "http://host.docker.internal:3900",
        S3_BUCKET: "meawake-staging",
      }),
    ).toThrow(/Incomplete S3 configuration/);
  });

  it("signs path-style S3 requests with deterministic AWS SigV4 headers", () => {
    const req = buildSignedS3Request({
      config: {
        endpoint: "http://host.docker.internal:3900",
        bucket: "meawake-prod",
        region: "garage",
        accessKeyId: "GKTESTKEY",
        secretAccessKey: "test-secret-key",
      },
      method: "PUT",
      key: "32a2aaea-3680-4788-95ff-afd2b31deeaf.webp",
      body: Buffer.from("hello"),
      contentType: "image/webp",
      cacheControl: "private, max-age=31536000, immutable",
      now: new Date("2026-12-22T05:00:00.000Z"),
    });

    expect(req.url).toBe("http://host.docker.internal:3900/meawake-prod/32a2aaea-3680-4788-95ff-afd2b31deeaf.webp");
    expect(req.headers["x-amz-date"]).toBe("20261222T050000Z");
    expect(req.headers["x-amz-content-sha256"]).toBe(
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
    );
    expect(req.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=GKTESTKEY\/20261222\/garage\/s3\/aws4_request, SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
  });
});
