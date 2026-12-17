import { clipboard, type NativeImage } from "electron";
import { ClipboardHashGuard, sha256Buffer } from "./image-pipeline";

export interface CapturedClipboardSnip {
  image: NativeImage;
  pngBuffer: Buffer;
  sha256: string;
}

const POLL_INTERVAL_MS = 500;

/**
 * Lightweight Windows clipboard watcher for native Win+Shift+S screenshots.
 * - Uses zero native C++ addons (Electron built-in clipboard API only).
 * - Seeds lastSeenHash on startup so pre-existing clipboard images are never uploaded.
 * - Uses fast bitmap hashing so unchanged clipboard images never trigger PNG encoding.
 * - Checks ClipboardHashGuard (PNG SHA-256) to prevent sync loops on incoming drops.
 */
export class ClipboardWatcher {
  private readonly hashGuard: ClipboardHashGuard;
  private readonly onCapture: (snip: CapturedClipboardSnip) => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private suspended = false;
  private lastBitmapHash: string | null = null;
  private lastPngHash: string | null = null;

  constructor(
    hashGuard: ClipboardHashGuard,
    onCapture: (snip: CapturedClipboardSnip) => void,
  ) {
    this.hashGuard = hashGuard;
    this.onCapture = onCapture;
  }

  start(): void {
    if (this.timer) return;
    // Safeguard: seed hashes with whatever image is already on the clipboard at startup
    this.seedCurrentClipboard();
    this.suspended = false;
    this.timer = setInterval(() => this.poll(), POLL_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    if (!suspended) {
      // Re-seed if clipboard changed while locked/asleep only if needed; keep last hashes intact
      // so a snip taken right after unlock is still captured.
    }
  }

  private seedCurrentClipboard(): void {
    try {
      if (!hasClipboardImageFormat()) {
        this.lastBitmapHash = null;
        this.lastPngHash = null;
        return;
      }
      const img = clipboard.readImage();
      if (img.isEmpty()) return;
      this.lastBitmapHash = sha256Buffer(img.getBitmap());
      this.lastPngHash = sha256Buffer(img.toPNG());
    } catch {
      // Ignore transient clipboard lock on Windows
    }
  }

  private poll(): void {
    if (this.suspended) return;

    try {
      if (!hasClipboardImageFormat()) {
        this.lastBitmapHash = null;
        return;
      }

      const img = clipboard.readImage();
      if (img.isEmpty()) return;

      const size = img.getSize();
      if (size.width <= 0 || size.height <= 0) return;

      const bitmapHash = sha256Buffer(img.getBitmap());
      if (bitmapHash === this.lastBitmapHash) {
        return;
      }
      this.lastBitmapHash = bitmapHash;

      const pngBuffer = img.toPNG();
      if (pngBuffer.byteLength === 0) return;

      const pngHash = sha256Buffer(pngBuffer);
      if (pngHash === this.lastPngHash || this.hashGuard.has(pngHash)) {
        this.lastPngHash = pngHash;
        return;
      }

      this.lastPngHash = pngHash;
      this.onCapture({ image: img, pngBuffer, sha256: pngHash });
    } catch {
      // Windows clipboard can briefly be locked by Snipping Tool while writing; retry on next tick
    }
  }
}

function hasClipboardImageFormat(): boolean {
  const formats = clipboard.availableFormats();
  return formats.some((fmt) => fmt.toLowerCase().startsWith("image/"));
}
