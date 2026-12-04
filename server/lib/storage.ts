import crypto from "node:crypto";
import fs from "fs";
import path from "path";
import { getSecretKey } from "./auth.ts";
import { HIDDEN_STORAGE_DIR } from "../../shared/trackBackgrounds.ts";
import { DATA_DIR } from "./dataStore.ts";

export const STORAGE_DIR = path.join(process.cwd(), "uploads");
const LEGACY_DATASETS_STORAGE_DIR = path.join(process.cwd(), "Data", "datasets");
export const DATASETS_STORAGE_DIR = path.join(DATA_DIR, "datasets");
export const MAX_USER_QUOTA = 500 * 1024 * 1024; // 500 MB

/**
 * Copy datasets created before the data directory was configurable into the
 * configured data directory. A marker prevents deleted datasets from being
 * resurrected from the legacy location on later startups.
 */
export function migrateLegacyDatasetsStorage(): void {
  const legacyDir = path.resolve(LEGACY_DATASETS_STORAGE_DIR);
  const targetDir = path.resolve(DATASETS_STORAGE_DIR);
  if (legacyDir === targetDir || !fs.existsSync(legacyDir)) return;

  const markerPath = path.join(targetDir, ".legacy-datasets-migrated");
  if (fs.existsSync(markerPath)) return;

  fs.mkdirSync(targetDir, { recursive: true });
  fs.cpSync(legacyDir, targetDir, {
    recursive: true,
    force: false,
    errorOnExist: false,
  });
  fs.writeFileSync(markerPath, new Date().toISOString(), "utf-8");
}

migrateLegacyDatasetsStorage();

/**
 * Returns true if a (sanitized) storage path points into a user's hidden
 * folder. Hidden files are managed exclusively by dedicated endpoints.
 */
export function isHiddenStoragePath(filePath: string): boolean {
  if (!filePath) return false;
  return filePath
    .replace(/\\/g, "/")
    .split("/")
    .some((seg) => seg === HIDDEN_STORAGE_DIR);
}

const MIME_MAP: Record<string, string> = {
  // Images
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  jxl: "image/jxl",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
  // Fonts
  otf: "font/otf",
  ttf: "font/ttf",
  woff: "font/woff",
  woff2: "font/woff2",
  eot: "application/vnd.ms-fontobject",
  // Audio
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  webm: "audio/webm",
  opus: "audio/opus",
  wma: "audio/x-ms-wma",
  // Video
  mp4: "video/mp4",
  ogv: "video/ogg",
  mov: "video/quicktime",
  // Documents & Data
  json: "application/json",
  jsonl: "application/x-ndjson",
  parquet: "application/octet-stream",
  txt: "text/plain",
  csv: "text/csv",
  pdf: "application/pdf",
  md: "text/markdown",
  html: "text/html",
  css: "text/css",
  js: "application/javascript",
  ts: "text/typescript",
  zip: "application/zip",
  tar: "application/x-tar",
  gz: "application/gzip",
};

export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase().replace(/^\./, "");
  return MIME_MAP[ext] || "application/octet-stream";
}

export function assertSafeStoragePath(baseDir: string, ...segments: string[]): string {
  const root = path.resolve(baseDir);
  const baseDrive = root.slice(0, 2).toLowerCase();

  for (const seg of segments) {
    if (!seg) continue;
    if (/^[a-zA-Z]:/.test(seg)) {
      const drive = seg.slice(0, 2).toLowerCase();
      if (drive !== baseDrive) {
        throw new Error("Invalid path: path traversal detected");
      }
    }
  }

  const normalizedSegments = segments.map((s) => s.replace(/[/\\]/g, path.sep));
  const resolved = path.resolve(root, ...normalizedSegments);
  const relative = path.relative(root, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Invalid path: path traversal detected");
  }
  return resolved;
}

export function sanitizePath(rawPath: string): string {
  if (!rawPath) return "";
  let clean = decodeURIComponent(rawPath);
  clean = clean.replace(/\\/g, "/");
  clean = clean.replace(/^\/+/, "");
  // Disallow directory traversal, null bytes, and Windows drive letters
  if (
    clean.includes("..") ||
    clean.startsWith("/") ||
    clean.includes("\0") ||
    /^[a-zA-Z]:/.test(clean)
  ) {
    throw new Error("Invalid path");
  }
  return clean;
}

/** Used before an administrator publishes a user-submitted private file. */
export function isOwnedStoragePath(rawPath: unknown, userId: unknown): boolean {
  if (typeof rawPath !== "string" || !userId) return false;
  try {
    const clean = sanitizePath(rawPath);
    return clean === rawPath && clean.startsWith(`${userId}/`) && !isHiddenStoragePath(clean);
  } catch { return false; }
}

export function getFolderSize(folderPath: string): number {
  let size = 0;
  if (!fs.existsSync(folderPath)) return 0;
  try {
    const files = fs.readdirSync(folderPath, { withFileTypes: true });
    for (const file of files) {
      const base = path.resolve(folderPath);
      const filePath = path.resolve(base, file.name);
      const relative = path.relative(base, filePath);
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        continue;
      }
      if (file.isDirectory()) {
        size += getFolderSize(filePath);
      } else {
        size += fs.statSync(filePath).size;
      }
    }
  } catch {
    return 0;
  }
  return size;
}

export function getUserDatasetsSize(userId: string): number {
  if (!userId) return 0;
  const baseDatasets = path.resolve(DATASETS_STORAGE_DIR);
  const rawTarget = path.resolve(baseDatasets, String(userId));
  const rawRel = path.relative(baseDatasets, rawTarget);
  if (rawRel.startsWith("..") || path.isAbsolute(rawRel)) {
    throw new Error("Invalid user ID");
  }
  const safeUser = String(userId).replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!safeUser) return 0;
  const targetDatasets = path.resolve(baseDatasets, safeUser);
  const relativeDatasets = path.relative(baseDatasets, targetDatasets);
  if (relativeDatasets.startsWith("..") || path.isAbsolute(relativeDatasets)) {
    throw new Error("Invalid user ID");
  }
  return getFolderSize(targetDatasets);
}

export function getUserTotalSize(userId: string): number {
  if (!userId) return 0;
  const baseStorage = path.resolve(STORAGE_DIR, "Storage");
  const targetStorage = path.resolve(baseStorage, userId);
  const relativeStorage = path.relative(baseStorage, targetStorage);
  if (relativeStorage.startsWith('..') || path.isAbsolute(relativeStorage)) {
    throw new Error('Invalid user ID');
  }
  const basePublic = path.resolve(STORAGE_DIR, "public-assets");
  const targetPublic = path.resolve(basePublic, userId);
  const relativePublic = path.relative(basePublic, targetPublic);
  if (relativePublic.startsWith('..') || path.isAbsolute(relativePublic)) {
    throw new Error('Invalid user ID');
  }
  const sizeStorage = getFolderSize(targetStorage);
  const sizePublic = getFolderSize(targetPublic);
  const sizeDatasets = getUserDatasetsSize(userId);
  return sizeStorage + sizePublic + sizeDatasets;
}

export interface StorageListItem {
  id: string | null;
  name: string;
  metadata: {
    size: number;
    mimetype: string;
  };
  created_at: string;
  updated_at: string;
}

export const serverStorage = {
  upload: async (
    bucket: string,
    rawFilePath: string,
    data: Buffer | Blob | Uint8Array | ArrayBuffer,
  ): Promise<{ data: { path: string } | null; error: Error | null }> => {
    try {
      const cleanBucket = sanitizePath(bucket);
      const filePath = sanitizePath(rawFilePath);
      const targetDir = assertSafeStoragePath(
        STORAGE_DIR,
        cleanBucket,
        path.dirname(filePath),
      );
      fs.mkdirSync(targetDir, { recursive: true });

      const fullPath = assertSafeStoragePath(STORAGE_DIR, cleanBucket, filePath);
      let buffer: Buffer;

      if (data instanceof Buffer) {
        buffer = data;
      } else if (typeof Blob !== "undefined" && data instanceof Blob) {
        const arrayBuf = await data.arrayBuffer();
        buffer = Buffer.from(arrayBuf);
      } else if (data instanceof Uint8Array) {
        buffer = Buffer.from(data);
      } else if (data instanceof ArrayBuffer) {
        buffer = Buffer.from(data);
      } else {
        buffer = Buffer.from(data as any);
      }

      fs.writeFileSync(fullPath, buffer);
      return { data: { path: filePath }, error: null };
    } catch (err: any) {
      return { data: null, error: err };
    }
  },

  download: async (
    bucket: string,
    rawFilePath: string,
  ): Promise<{ data: Buffer | null; error: Error | null }> => {
    try {
      const cleanBucket = sanitizePath(bucket);
      const filePath = sanitizePath(rawFilePath);
      const fullPath = assertSafeStoragePath(STORAGE_DIR, cleanBucket, filePath);

      if (!fs.existsSync(fullPath)) {
        // Fallback: check if filePath contains a duplicated/nested user directory
        // e.g. "1/3cb76293-8c6c-49b9-b431-1ff5fce471ee/testsong.mp3"
        // SECURITY: only allow fallbacks that preserve the leading owner segment.
        // Dropping the first segment (e.g. "<attackerId>/<victimId>/<file>") would
        // let any authenticated user read any other user's file (IDOR), since the
        // route-level canReadPath check only validates the requested path prefix.
        const parts = filePath.split("/");
        if (parts.length > 2) {
          // Try removing middle UUID/segment: "1/uuid/file.mp3" -> "1/file.mp3"
          const withoutMiddle = [parts[0], ...parts.slice(2)].join("/");
          const tryPath1 = assertSafeStoragePath(STORAGE_DIR, cleanBucket, withoutMiddle);
          if (fs.existsSync(tryPath1)) {
            const buffer = fs.readFileSync(tryPath1);
            return { data: buffer, error: null };
          }
        }
        return { data: null, error: new Error("File not found") };
      }
      const buffer = fs.readFileSync(fullPath);
      return { data: buffer, error: null };
    } catch (err: any) {
      return { data: null, error: err };
    }
  },

  list: async (
    bucket: string,
    rawPrefixPath: string = "",
  ): Promise<{ data: StorageListItem[]; error: Error | null }> => {
    try {
      const cleanBucket = sanitizePath(bucket);
      const prefixPath = rawPrefixPath ? sanitizePath(rawPrefixPath) : "";
      const targetDir = assertSafeStoragePath(STORAGE_DIR, cleanBucket, prefixPath);

      if (!fs.existsSync(targetDir)) {
        return { data: [], error: null };
      }

      const files = fs
        .readdirSync(targetDir, { withFileTypes: true })
        .filter((f) => f.name !== HIDDEN_STORAGE_DIR);
      const result: StorageListItem[] = files.map((f) => {
        const fullPath = assertSafeStoragePath(targetDir, f.name);
        const stats = fs.statSync(fullPath);
        return {
          id: f.isDirectory()
            ? null
            : prefixPath
              ? `${prefixPath}/${f.name}`
              : f.name,
          name: f.name,
          metadata: {
            size: stats.size,
            mimetype: getMimeType(f.name),
          },
          created_at: stats.birthtime.toISOString(),
          updated_at: stats.mtime.toISOString(),
        };
      });

      return { data: result, error: null };
    } catch (err: any) {
      return { data: [], error: err };
    }
  },

  remove: async (
    bucket: string,
    rawPaths: string[],
  ): Promise<{ data: string[]; error: Error | null }> => {
    try {
      const cleanBucket = sanitizePath(bucket);
      const removed: string[] = [];

      for (const raw of rawPaths) {
        try {
          const p = sanitizePath(raw);
          const fullPath = assertSafeStoragePath(STORAGE_DIR, cleanBucket, p);
          if (fs.existsSync(fullPath)) {
            fs.unlinkSync(fullPath);
            removed.push(p);
          }
        } catch {
          // ignore invalid path errors in batch removal
        }
      }

      return { data: removed, error: null };
    } catch (err: any) {
      return { data: [], error: err };
    }
  },

  move: async (
    fromBucket: string,
    rawFromPath: string,
    toBucket: string,
    rawToPath: string,
  ): Promise<{ data: { path: string } | null; error: Error | null }> => {
    try {
      const cleanFromBucket = sanitizePath(fromBucket);
      const fromPath = sanitizePath(rawFromPath);
      const cleanToBucket = sanitizePath(toBucket);
      const toPath = sanitizePath(rawToPath);

      const srcFullPath = assertSafeStoragePath(STORAGE_DIR, cleanFromBucket, fromPath);
      if (!fs.existsSync(srcFullPath)) {
        return { data: null, error: new Error("Source file not found") };
      }

      const destTargetDir = assertSafeStoragePath(
        STORAGE_DIR,
        cleanToBucket,
        path.dirname(toPath),
      );
      fs.mkdirSync(destTargetDir, { recursive: true });

      const destFullPath = assertSafeStoragePath(STORAGE_DIR, cleanToBucket, toPath);
      const isSamePath = cleanFromBucket === cleanToBucket && fromPath === toPath;
      const isCaseOnlyRename =
        process.platform === "win32" &&
        cleanFromBucket.toLowerCase() === cleanToBucket.toLowerCase() &&
        fromPath.toLowerCase() === toPath.toLowerCase();

      if (!isSamePath && !isCaseOnlyRename && fs.existsSync(destFullPath)) {
        return { data: null, error: new Error("Destination file already exists") };
      }

      if (isSamePath) {
        return { data: { path: toPath }, error: null };
      }

      try {
        fs.renameSync(srcFullPath, destFullPath);
      } catch {
        fs.copyFileSync(srcFullPath, destFullPath);
        fs.unlinkSync(srcFullPath);
      }

      return { data: { path: toPath }, error: null };
    } catch (err: any) {
      return { data: null, error: err };
    }
  },

  rename: async (
    bucket: string,
    rawFromPath: string,
    rawToPath: string,
  ): Promise<{ data: { path: string } | null; error: Error | null }> => {
    return serverStorage.move(bucket, rawFromPath, bucket, rawToPath);
  },

  getPublicUrl: (bucket: string, rawFilePath: string): string => {
    const cleanBucket = sanitizePath(bucket);
    const filePath = sanitizePath(rawFilePath);
    return `/api/storage/public/${cleanBucket}/${filePath}`;
  },

  /**
   * Builds a download URL carrying an independent, file-scoped, expiring HMAC
   * capability. The URL never contains the caller's session token.
   */
  createSignedUrl: (
    bucket: string,
    rawFilePath: string,
    expiresIn?: number,
  ): string => {
    const cleanBucket = sanitizePath(bucket);
    const filePath = sanitizePath(rawFilePath);
    const exp = Math.floor(Date.now() / 1000) + clampSignedUrlTtl(expiresIn);
    const sig = signStorageDownload(cleanBucket, filePath, exp);
    return `/api/storage/download/${cleanBucket}/${filePath}?exp=${exp}&sig=${sig}`;
  },
};

export const SIGNED_URL_DEFAULT_TTL_SECONDS = 3600;
export const SIGNED_URL_MAX_TTL_SECONDS = 7 * 24 * 60 * 60;

export function clampSignedUrlTtl(expiresIn: unknown): number {
  const n = typeof expiresIn === "number" ? expiresIn : Number(expiresIn);
  if (!Number.isFinite(n) || n <= 0) return SIGNED_URL_DEFAULT_TTL_SECONDS;
  return Math.min(Math.floor(n), SIGNED_URL_MAX_TTL_SECONDS);
}

function signStorageDownload(bucket: string, filePath: string, exp: number): string {
  // Derive a purpose-specific key so signatures cannot be confused with session tokens.
  const key = crypto
    .createHmac("sha256", getSecretKey())
    .update("storage-signed-download-v1")
    .digest();
  // codeql[js/insufficient-password-hash] HMAC-SHA256 signs a download capability; it is not password storage.
  return crypto
    .createHmac("sha256", key)
    .update(`${bucket}\n${filePath}\n${exp}`)
    .digest("base64url");
}

/**
 * Verifies a file-scoped signed download URL. Returns true only when the
 * signature matches the exact bucket and sanitized path and has not expired.
 */
export function verifySignedStorageDownload(
  bucket: string,
  rawFilePath: string,
  expParam: unknown,
  sigParam: unknown,
): boolean {
  try {
    if (typeof expParam !== "string" || typeof sigParam !== "string") return false;
    if (!/^\d{1,12}$/.test(expParam)) return false;
    const exp = Number(expParam);
    const now = Math.floor(Date.now() / 1000);
    if (exp < now || exp > now + SIGNED_URL_MAX_TTL_SECONDS) return false;
    const filePath = sanitizePath(rawFilePath);
    const expected = Buffer.from(signStorageDownload(bucket, filePath, exp));
    const given = Buffer.from(sigParam);
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  } catch {
    return false;
  }
}

export const storageService = serverStorage;
