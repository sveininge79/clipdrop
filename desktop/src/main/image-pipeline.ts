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

  // Full-resolution over Local Wi-Fi (fromCloudRelay === false) and for Screenshots;
  // only apply 1080p optimization on Cloud Relay (5G/WAN) photo transfers if explicitly enabled.
  const initialSize = img.getSize();
  let desktopResized = false;
  if (fromCloudRelay && category !== "Screenshots" && config.autoResize1080p && initialSize.width > 1080) {
    img = img.resize({ width: 1080, quality: "better" });
    desktopResized = true;
  }

  const wasResized = Boolean(meta.wasResized || desktopResized);
  const finalSize = img.getSize();
  const finalPng = img.toPNG();
  const sha256 = sha256Buffer(finalPng);

  // Record hash BEFORE writing to clipboard, and read back Windows' re-encoded PNG bytes
  // immediately AFTER writing so ClipboardWatcher never echoes incoming drops as PC snips.
  let copiedToClipboard = false;
  if (config.autoCopyReceived !== false) {
    hashGuard.remember(sha256);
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

  // Save full PNG in app history cache for one-click re-copy & lightbox
  const safeId = meta.dropId.replace(/[^a-zA-Z0-9_-]/g, "");
  const localFilePath = path.join(historyImagesDir, `${safeId}.png`);
  fs.writeFileSync(localFilePath, finalPng);

  // Categorized auto-save to user-configured storage folder
  let savedPath: string | undefined;
  if (config.saveToFolder && config.saveFolderPath) {
    const targetDir = resolveCategoryFolder(config, category, meta.createdAt);
    fs.mkdirSync(targetDir, { recursive: true });
    const fileName = buildTimestampedFilename(
      meta.createdAt,
      meta.fromDeviceName || "phone",
      ".png",
    );
    const candidate = ensureUniquePath(path.join(targetDir, fileName));
    fs.writeFileSync(candidate, finalPng);
    savedPath = candidate;
  }

  // Build lightweight thumbnail data URL for the tray history grid
  const thumbWidth = Math.min(260, Math.max(1, finalSize.width));
  const thumbImg = finalSize.width > thumbWidth ? img.resize({ width: thumbWidth }) : img;
  const thumbnailDataUrl = `data:image/jpeg;base64,${thumbImg.toJPEG(82).toString("base64")}`;

  const historyItem: DropHistoryItem = {
    id: meta.dropId,
    kind: "image",
    category,
    filename: meta.filename || buildTimestampedFilename(meta.createdAt, meta.fromDeviceName || "phone", ".png"),
    mimeType: "image/png",
    width: finalSize.width,
    height: finalSize.height,
    byteLength: rawBytes.byteLength,
    originalByteLength: meta.originalByteLength ?? rawBytes.byteLength,
    wasResized,
    sha256,
    fromDeviceName: meta.fromDeviceName || "iPhone",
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
  let img = rawImg;
  const initialSize = img.getSize();
  if (config.autoResize1080p && initialSize.width > 1080) {
    img = img.resize({ width: 1080, quality: "better" });
  }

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
