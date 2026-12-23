import { clipboard, nativeImage, type NativeImage } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { RelayedDropStartMessage } from "./protocol";
import type { AppConfig, DropHistoryItem } from "./store";

// Pure-JS/WASM HEIC decoder (loaded lazily so startup stays fast)
// eslint-disable-next-line @typescript-eslint/no-require-imports
type HeicConvertFn = (options: {
  buffer: Buffer;
  format: "PNG" | "JPEG";
  quality?: number;
}) => Promise<Buffer>;

let cachedHeicConvert: HeicConvertFn | null = null;

function getHeicConvert(): HeicConvertFn {
  if (!cachedHeicConvert) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedHeicConvert = require("heic-convert") as HeicConvertFn;
  }
  return cachedHeicConvert;
}

/**
 * Tracks hashes of images recently written to the Windows clipboard by ClipDrop
 * so the clipboard watcher (Phase 4) never triggers a sync loop.
 */
export class ClipboardHashGuard {
  private readonly hashes = new Map<string, number>();
  private readonly ttlMs = 15_000;

  remember(sha256: string): void {
    this.prune();
    this.hashes.set(sha256, Date.now() + this.ttlMs);
  }

  has(sha256: string): boolean {
    this.prune();
    return this.hashes.has(sha256);
  }

  private prune(): void {
    const now = Date.now();
    for (const [hash, expiresAt] of this.hashes) {
      if (expiresAt <= now) {
        this.hashes.delete(hash);
      }
    }
  }
}

export function sha256Buffer(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

export function isHeicImage(buf: Buffer, mimeType?: string, filename?: string): boolean {
  const mt = (mimeType || "").toLowerCase();
  if (mt.includes("heic") || mt.includes("heif")) return true;

  const fn = (filename || "").toLowerCase();
  if (fn.endsWith(".heic") || fn.endsWith(".heif")) return true;

  // Check ISOBMFF ftyp box brands (offset 4..12)
  if (buf.byteLength >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buf.subarray(8, 12).toString("ascii").toLowerCase();
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand)) {
      return true;
    }
  }
  return false;
}

export interface ProcessIncomingDropResult {
  historyItem: DropHistoryItem;
  copiedToClipboard: boolean;
}

export type DropCategory = "Photos" | "Screenshots" | "Files";

export function detectImageCategory(meta: RelayedDropStartMessage): "Photos" | "Screenshots" {
  if (meta.source === "desktop") return "Screenshots";
  const fn = (meta.filename || "").toLowerCase();
  if (/screenshot|snip|screen[\s_-]?shot|cleanshot|capture/.test(fn)) {
    return "Screenshots";
  }
  return "Photos";
}

function resolveCategoryFolder(
  config: AppConfig,
  category: DropCategory,
  timestamp: number,
): string {
  const customBase =
    category === "Photos"
      ? config.customPhotosFolder?.trim()
      : category === "Screenshots"
        ? config.customScreenshotsFolder?.trim()
        : config.customFilesFolder?.trim();

  const categoryBase = customBase || path.join(config.saveFolderPath, category);
  const grouping = config.saveDateGrouping || "month";

  const d = new Date(timestamp || Date.now());
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");

  if (grouping === "day") {
    return path.join(categoryBase, `${yyyy}-${mm}-${dd}`);
  }
  if (grouping === "month") {
    return path.join(categoryBase, `${yyyy}-${mm}`);
  }
  return categoryBase;
}

function buildTimestampedFilename(
  timestamp: number,
  fromDeviceName: string,
  ext: string,
): string {
  const d = new Date(timestamp || Date.now());
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  const tag = (fromDeviceName || "phone")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 20) || "phone";
  const cleanExt = ext.startsWith(".") ? ext : `.${ext}`;
  return `${yyyy}-${mm}-${dd}_${hh}-${min}-${ss}_${tag}${cleanExt}`;
}

export async function processIncomingDrop(
  rawBytes: Buffer,
  meta: RelayedDropStartMessage,
  config: AppConfig,
  historyImagesDir: string,
  hashGuard: ClipboardHashGuard,
  fromCloudRelay = true,
): Promise<ProcessIncomingDropResult> {
  let workingBuffer = rawBytes;

  if (isHeicImage(rawBytes, meta.mimeType, meta.filename)) {
    const convert = getHeicConvert();
    workingBuffer = Buffer.from(
      await convert({
        buffer: rawBytes,
        format: "PNG",
      }),
    );
  }

  let img: NativeImage = nativeImage.createFromBuffer(workingBuffer);
  if (img.isEmpty()) {
    throw new Error("Could not decode image data");
  }

  const category = detectImageCategory(meta);

  // Local-only v0.2.0: NEVER resize or re-encode incoming photos — always preserve untouched original bytes
  const finalSize = img.getSize();
  const finalPng = img.toPNG();
  const sha256 = sha256Buffer(rawBytes);

  // Record hash BEFORE writing to clipboard, and read back Windows' re-encoded PNG bytes
  // immediately AFTER writing so ClipboardWatcher never echoes incoming drops as PC snips.
  let copiedToClipboard = false;
  if (config.autoCopyReceived !== false) {
    hashGuard.remember(sha256Buffer(finalPng));
    clipboard.writeImage(img);
    copiedToClipboard = true;
    try {
      const readBack = clipboard.readImage();
      if (!readBack.isEmpty()) {
        hashGuard.remember(sha256Buffer(readBack.toPNG()));
      }
    } catch {
      // ignore transient clipboard lock
    }
  }

  // Save untouched original bytes (preserve extension)
  const rawExt = path.extname(meta.filename || "").replace(/[^a-zA-Z0-9.]/g, "").slice(0, 10) || ".png";
  const safeId = meta.dropId.replace(/[^a-zA-Z0-9_-]/g, "");
  let savedPath: string | undefined;
  let localFilePath = path.join(historyImagesDir, `${safeId}${rawExt}`);
  if (config.saveToFolder && config.saveFolderPath) {
    const targetDir = resolveCategoryFolder(config, category, meta.createdAt);
    fs.mkdirSync(targetDir, { recursive: true });
    const fileName =
      meta.filename?.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 90) ||
      buildTimestampedFilename(meta.createdAt, meta.fromDeviceName || "phone", rawExt);
    const candidate = ensureUniquePath(path.join(targetDir, fileName));
    fs.writeFileSync(candidate, rawBytes);
    savedPath = candidate;
    localFilePath = candidate;
  } else {
    fs.writeFileSync(localFilePath, rawBytes);
  }

  // Build lightweight thumbnail data URL for the feed
  const thumbWidth = Math.min(260, Math.max(1, finalSize.width));
  const thumbImg = finalSize.width > thumbWidth ? img.resize({ width: thumbWidth }) : img;
  const thumbnailDataUrl = `data:image/jpeg;base64,${thumbImg.toJPEG(82).toString("base64")}`;

  const historyItem: DropHistoryItem = {
    id: meta.dropId,
    transferId: meta.transferId,
    kind: "image",
    category,
    filename: meta.filename || buildTimestampedFilename(meta.createdAt, meta.fromDeviceName || "phone", rawExt),
    mimeType: meta.mimeType || "image/png",
    width: finalSize.width,
    height: finalSize.height,
    byteLength: rawBytes.byteLength,
    sha256,
    fromDeviceName: meta.fromDeviceName || "Mobile Device",
    source: meta.source,
    createdAt: meta.createdAt || Date.now(),
    savedPath,
    localFilePath,
    thumbnailDataUrl,
  };

  return {
    historyItem,
    copiedToClipboard,
  };
}

function moveFileSafe(srcPath: string, destPath: string): void {
  try {
    fs.renameSync(srcPath, destPath);
  } catch {
    fs.copyFileSync(srcPath, destPath);
    try {
      fs.unlinkSync(srcPath);
    } catch {
      // ignore temp cleanup
    }
  }
}

/**
 * Processes a streamed multi-MB upload directly from a temp file on disk with ZERO
 * re-encoding or full-res downscaling. Moves the exact original bytes into the
 * configured Save Folder (`Photos/`, `Screenshots/`, `Files/`) and builds a thumbnail.
 */
export async function processStreamedFileDrop(
  tempFilePath: string,
  sha256: string,
  byteLength: number,
  meta: RelayedDropStartMessage,
  config: AppConfig,
  historyImagesDir: string,
  hashGuard: ClipboardHashGuard,
): Promise<ProcessIncomingDropResult> {
  const mime = (meta.mimeType || "application/octet-stream").toLowerCase();
  const isImage =
    mime.startsWith("image/") ||
    /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i.test(meta.filename || "");

  const category: "Photos" | "Screenshots" | "Files" = isImage
    ? detectImageCategory(meta)
    : "Files";

  const fallbackExt = isImage
    ? mime.includes("jpeg") || mime.includes("jpg")
      ? ".jpg"
      : mime.includes("webp")
        ? ".webp"
        : mime.includes("heic")
          ? ".heic"
          : ".png"
    : ".bin";
  const rawExt =
    path.extname(meta.filename || "").replace(/[^a-zA-Z0-9.]/g, "").slice(0, 12) || fallbackExt;
  const cleanName =
    meta.filename?.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 96) ||
    buildTimestampedFilename(meta.createdAt, meta.fromDeviceName || "phone", rawExt);

  const safeId = meta.dropId.replace(/[^a-zA-Z0-9_-]/g, "");
  let savedPath: string | undefined;
  let finalPath: string;

  if (config.saveToFolder && config.saveFolderPath) {
    const targetDir = resolveCategoryFolder(config, category, meta.createdAt);
    fs.mkdirSync(targetDir, { recursive: true });
    finalPath = ensureUniquePath(path.join(targetDir, cleanName));
    moveFileSafe(tempFilePath, finalPath);
    savedPath = finalPath;
  } else {
    fs.mkdirSync(historyImagesDir, { recursive: true });
    finalPath = ensureUniquePath(path.join(historyImagesDir, `${safeId}${rawExt}`));
    moveFileSafe(tempFilePath, finalPath);
  }

  let width = 0;
  let height = 0;
  let thumbnailDataUrl = "";
  let copiedToClipboard = false;

  if (isImage) {
    try {
      let decodeBuf: Buffer | null = null;
      if (isHeicImage(Buffer.alloc(0), mime, cleanName) || /\.(heic|heif)$/i.test(cleanName)) {
        const raw = fs.readFileSync(finalPath);
        const convert = getHeicConvert();
        decodeBuf = Buffer.from(await convert({ buffer: raw, format: "PNG" }));
      }
      const img = decodeBuf
        ? nativeImage.createFromBuffer(decodeBuf)
        : nativeImage.createFromPath(finalPath);
      if (!img.isEmpty()) {
        const sz = img.getSize();
        width = sz.width;
        height = sz.height;
        const thumbWidth = Math.min(260, Math.max(1, sz.width));
        const thumbImg = sz.width > thumbWidth ? img.resize({ width: thumbWidth }) : img;
        thumbnailDataUrl = `data:image/jpeg;base64,${thumbImg.toJPEG(82).toString("base64")}`;

        if (config.autoCopyReceived !== false && byteLength <= 40 * 1024 * 1024) {
          hashGuard.remember(sha256Buffer(img.toPNG()));
          clipboard.writeImage(img);
          copiedToClipboard = true;
          try {
            const readBack = clipboard.readImage();
            if (!readBack.isEmpty()) {
              hashGuard.remember(sha256Buffer(readBack.toPNG()));
            }
          } catch {
            // ignore transient clipboard lock
          }
        }
      }
    } catch {
      // Non-fatal: exact full-res file is still safely saved on disk
    }
  }

  const historyItem: DropHistoryItem = {
    id: meta.dropId,
    transferId: meta.transferId,
    kind: isImage ? "image" : "file",
    category,
    filename: cleanName,
    mimeType: meta.mimeType || (isImage ? "image/jpeg" : "application/octet-stream"),
    width,
    height,
    byteLength,
    sha256,
    fromDeviceName: meta.fromDeviceName || "Mobile Device",
    source: meta.source,
    createdAt: meta.createdAt || Date.now(),
    savedPath,
    localFilePath: finalPath,
    thumbnailDataUrl,
  };

  return { historyItem, copiedToClipboard };
}

export function processIncomingFileDrop(
  rawBytes: Buffer,
  meta: RelayedDropStartMessage,
  config: AppConfig,
  historyImagesDir: string,
): DropHistoryItem {
  const sha256 = sha256Buffer(rawBytes);
  const rawExt = path.extname(meta.filename || "") || ".bin";
  const safeExt = rawExt.replace(/[^a-zA-Z0-9.]/g, "").slice(0, 12) || ".bin";
  const fileName =
    meta.filename?.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) ||
    buildTimestampedFilename(meta.createdAt, meta.fromDeviceName || "phone", safeExt);

  const targetDir = config.saveFolderPath
    ? resolveCategoryFolder(config, "Files", meta.createdAt)
    : historyImagesDir;
  fs.mkdirSync(targetDir, { recursive: true });
  const savedPath = ensureUniquePath(path.join(targetDir, fileName));
  fs.writeFileSync(savedPath, rawBytes);

  return {
    id: meta.dropId,
    kind: "file",
    category: "Files",
    filename: fileName,
    mimeType: meta.mimeType || "application/octet-stream",
    width: 0,
    height: 0,
    byteLength: rawBytes.byteLength,
    sha256,
    fromDeviceName: meta.fromDeviceName || "iPhone",
    source: meta.source,
    createdAt: meta.createdAt || Date.now(),
    savedPath,
    localFilePath: savedPath,
    thumbnailDataUrl: "",
  };
}

export function processIncomingTextDrop(
  rawBytes: Buffer,
  meta: RelayedDropStartMessage,
  hashGuard: ClipboardHashGuard,
): DropHistoryItem {
  const textContent = rawBytes.toString("utf8");
  const sha256 = sha256Buffer(rawBytes);
  hashGuard.remember(sha256);
  clipboard.writeText(textContent);

  return {
    id: meta.dropId,
    kind: "text",
    textContent,
    filename: meta.filename || "clip.txt",
    mimeType: "text/plain; charset=utf-8",
    width: 0,
    height: 0,
    byteLength: rawBytes.byteLength,
    sha256,
    fromDeviceName: meta.fromDeviceName || "iPhone",
    source: meta.source,
    createdAt: meta.createdAt || Date.now(),
    localFilePath: "",
    thumbnailDataUrl: "",
  };
}

export function createLocalTextDrop(
  textContent: string,
  config: AppConfig,
): { dropId: string; utf8Buffer: Buffer; sha256: string; historyItem: DropHistoryItem } {
  const utf8Buffer = Buffer.from(textContent, "utf8");
  const sha256 = sha256Buffer(utf8Buffer);
  const dropId = crypto.randomUUID();
  const createdAt = Date.now();

  const historyItem: DropHistoryItem = {
    id: dropId,
    kind: "text",
    textContent,
    filename: "clip.txt",
    mimeType: "text/plain; charset=utf-8",
    width: 0,
    height: 0,
    byteLength: utf8Buffer.byteLength,
    sha256,
    fromDeviceName: config.deviceName,
    source: "desktop",
    createdAt,
    localFilePath: "",
    thumbnailDataUrl: "",
  };

  return { dropId, utf8Buffer, sha256, historyItem };
}

export function recopyHistoryItemToClipboard(
  item: DropHistoryItem,
  hashGuard: ClipboardHashGuard,
): boolean {
  if (item.kind === "text") {
    if (typeof item.textContent !== "string") return false;
    hashGuard.remember(sha256Buffer(Buffer.from(item.textContent, "utf8")));
    clipboard.writeText(item.textContent);
    return true;
  }

  if (!item.localFilePath || !fs.existsSync(item.localFilePath)) return false;
  const pngBuffer = fs.readFileSync(item.localFilePath);
  const img = nativeImage.createFromBuffer(pngBuffer);
  if (img.isEmpty()) return false;

  const sha256 = sha256Buffer(img.toPNG());
  hashGuard.remember(sha256);
  clipboard.writeImage(img);
  try {
    const readBack = clipboard.readImage();
    if (!readBack.isEmpty()) {
      hashGuard.remember(sha256Buffer(readBack.toPNG()));
    }
  } catch {
    // ignore
  }
  return true;
}

export interface ProcessLocalSnipResult {
  dropId: string;
  uploadPng: Buffer;
  sha256: string;
  historyItem: DropHistoryItem;
}

export function processLocalClipboardSnip(
  rawImg: NativeImage,
  config: AppConfig,
  historyImagesDir: string,
): ProcessLocalSnipResult {
  const img = rawImg;
  const finalSize = img.getSize();
  const uploadPng = img.toPNG();
  const sha256 = sha256Buffer(uploadPng);
  const dropId = crypto.randomUUID();
  const createdAt = Date.now();
  const filename = `Snip_${new Date(createdAt).toISOString().replace(/[:.]/g, "-").slice(0, 19)}.png`;

  const safeId = dropId.replace(/[^a-zA-Z0-9_-]/g, "");
  const localFilePath = path.join(historyImagesDir, `${safeId}.png`);
  fs.writeFileSync(localFilePath, uploadPng);

  let savedPath: string | undefined;
  if (config.saveToFolder && config.saveFolderPath) {
    const targetDir = resolveCategoryFolder(config, "Screenshots", createdAt);
    fs.mkdirSync(targetDir, { recursive: true });
    const fileName = buildTimestampedFilename(createdAt, config.deviceName, ".png");
    const candidate = ensureUniquePath(path.join(targetDir, fileName));
    fs.writeFileSync(candidate, uploadPng);
    savedPath = candidate;
  }

  const thumbWidth = Math.min(260, Math.max(1, finalSize.width));
  const thumbImg = finalSize.width > thumbWidth ? img.resize({ width: thumbWidth }) : img;
  const thumbnailDataUrl = `data:image/jpeg;base64,${thumbImg.toJPEG(82).toString("base64")}`;

  const historyItem: DropHistoryItem = {
    id: dropId,
    kind: "image",
    category: "Screenshots",
    filename,
    mimeType: "image/png",
    width: finalSize.width,
    height: finalSize.height,
    byteLength: uploadPng.byteLength,
    sha256,
    fromDeviceName: config.deviceName,
    source: "desktop",
    createdAt,
    savedPath,
    localFilePath,
    thumbnailDataUrl,
  };

  return {
    dropId,
    uploadPng,
    sha256,
    historyItem,
  };
}

function sanitizeFilename(rawName: string | undefined, timestamp: number): string {
  const stamp = new Date(timestamp || Date.now())
    .toISOString()
    .replace(/[:.]/g, "-")
    .slice(0, 19);
  if (!rawName) return `ClipDrop_${stamp}`;
  const withoutExt = rawName.replace(/\.[^.]+$/, "");
  const cleaned = withoutExt.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 60);
  return cleaned ? `${cleaned}_${stamp}` : `ClipDrop_${stamp}`;
}

function ensureUniquePath(filePath: string): string {
  if (!fs.existsSync(filePath)) return filePath;
  const ext = path.extname(filePath);
  const base = filePath.slice(0, -ext.length);
  for (let i = 1; i < 1000; i++) {
    const candidate = `${base} (${i})${ext}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
  return `${base} (${Date.now()})${ext}`;
}
