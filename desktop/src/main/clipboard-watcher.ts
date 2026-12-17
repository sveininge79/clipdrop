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
 * - Uses Electron's built-in clipboard.readImage() directly (no availableFormats() gate,
 *   because Windows Snipping Tool writes CF_DIB/CF_DIBV5 formats that may not appear as "image/*").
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
  }

  /** Updates last seen hashes after a manual "Send Clipboard" action so it won't re-trigger. */
  markCurrentAsSeen(img: NativeImage, pngHash: string): void {
    try {
      this.lastBitmapHash = sha256Buffer(img.getBitmap());
      this.lastPngHash = pngHash;
    } catch {
      // ignore
    }
  }

  private seedCurrentClipboard(): void {
    try {
      const img = clipboard.readImage();
      if (img.isEmpty()) {
        this.lastBitmapHash = null;
        this.lastPngHash = null;
        return;
      }
      this.lastBitmapHash = sha256Buffer(img.getBitmap());
      this.lastPngHash = sha256Buffer(img.toPNG());
    } catch {
      // Ignore transient clipboard lock on Windows
    }
  }

  private poll(): void {
    if (this.suspended) return;

    try {
      const img = clipboard.readImage();
      if (img.isEmpty()) {
        this.lastBitmapHash = null;
        return;
      }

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
