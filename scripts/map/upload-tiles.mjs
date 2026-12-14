#!/usr/bin/env node

/**
 * Upload the 1936 campus map's deep-zoom tiles to R2, under map/tiles/, where
 * the /map page reads them when IMAGE_BASE_URL is set.
 *
 *   npm run map:tiles:upload -- --dry-run   # count what would go up
 *   npm run map:tiles:upload                # upload what R2 doesn't have yet
 *
 * Reads public/map-tiles/restored_files/, sheet_files/ and edges_files/ (git-ignored; copied from
 * the map app's public/tiles/). Tiles already in the bucket are skipped, so a
 * rerun only sends what is missing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

const PREFIX = "map/tiles/";
const SETS = ["restored_files", "sheet_files", "edges_files"];
const CONCURRENCY = 16;
const CONTENT_TYPES = { ".jpeg": "image/jpeg", ".jpg": "image/jpeg", ".png": "image/png" };

const { values } = parseArgs({
  options: { "dry-run": { type: "boolean", default: false } },
  strict: true,
});
const dryRun = values["dry-run"];
const rootDir = resolve(import.meta.dirname, "../..");
const tilesDir = join(rootDir, "public/map-tiles");

function loadEnvLocal() {
  const envPath = join(rootDir, ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const splitAt = trimmed.indexOf("=");
    if (splitAt < 1) continue;
    const key = trimmed.slice(0, splitAt);
    const value = trimmed.slice(splitAt + 1).replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = value;
  }
}

function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

const files = SETS.flatMap((set) => {
  const dir = join(tilesDir, set);
  if (!existsSync(dir)) {
    console.error(`ERROR: ${dir} not found. Copy the map app's public/tiles/ there first.`);
    process.exit(1);
  }
  return listFiles(dir);
}).filter((path) => CONTENT_TYPES[path.slice(path.lastIndexOf("."))]);

const totalBytes = files.reduce((sum, path) => sum + statSync(path).size, 0);
console.log(`Tiles: ${files.length} files, ${(totalBytes / 1024 / 1024).toFixed(0)} MB.`);

loadEnvLocal();
const required = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME"];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`ERROR: Missing R2 configuration: ${missing.join(", ")}`);
  process.exit(2);
}

const sdk = await import("@aws-sdk/client-s3");
const s3 = new sdk.S3Client({
  region: "auto",
  endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
  },
});
const Bucket = process.env.R2_BUCKET_NAME;

const existing = new Set();
let ContinuationToken;
do {
  const page = await s3.send(
    new sdk.ListObjectsV2Command({ Bucket, Prefix: PREFIX, ContinuationToken })
  );
  for (const object of page.Contents ?? []) existing.add(object.Key);
  ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
} while (ContinuationToken);

const todo = files
  .map((path) => ({ path, key: PREFIX + relative(tilesDir, path).split("\\").join("/") }))
  .filter(({ key }) => !existing.has(key));
console.log(`In the bucket already: ${existing.size}. To upload: ${todo.length}.`);
if (dryRun || todo.length === 0) process.exit(0);

let done = 0;
let next = 0;
async function worker() {
  while (next < todo.length) {
    const { path, key } = todo[next++];
    await s3.send(
      new sdk.PutObjectCommand({
        Bucket,
        Key: key,
        Body: readFileSync(path),
        ContentType: CONTENT_TYPES[path.slice(path.lastIndexOf("."))],
        CacheControl: "public, max-age=31536000, immutable",
      })
    );
    done++;
    if (done % 500 === 0) console.log(`  ${done} of ${todo.length}`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
console.log(`Uploaded ${done} tiles to ${Bucket}/${PREFIX}.`);
