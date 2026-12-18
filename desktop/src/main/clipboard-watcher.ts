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
 * - Uses Electron's built-in clipboard.readImage() directly (no availableFormats() gate).
 * - Seeds lastSeenHash on startup so pre-existing clipboard images are never uploaded.
 * - Supports temporary suppression during programmatic clipboard writes AND read-back
 *   hash registration so incoming iPhone images NEVER echo back as duplicate PC snips.
 */
export class ClipboardWatcher {
  private readonly hashGuard: ClipboardHashGuard;
  private readonly onCapture: (snip: CapturedClipboardSnip) => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private suspended = false;
  private suppressedUntil = 0;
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

  /** Briefly suppresses watcher ticks during programmatic clipboard writes (e.g. 1500ms). */
  suppressFor(durationMs = 1500): void {
    this.suppressedUntil = Math.max(this.suppressedUntil, Date.now() + durationMs);
  }

  /**
   * Reads back the exact bytes Windows placed on the clipboard after a programmatic write,
   * hashes both bitmap and re-encoded PNG, and records them so the watcher never echoes.
   */
  syncAfterProgrammaticWrite(durationMs = 1500): void {
    this.suppressFor(durationMs);
    try {
      const readBack = clipboard.readImage();
      if (readBack.isEmpty()) return;
      const bitmapHash = sha256Buffer(readBack.getBitmap());
      const pngHash = sha256Buffer(readBack.toPNG());
      this.lastBitmapHash = bitmapHash;
      this.lastPngHash = pngHash;
      this.hashGuard.remember(pngHash);
    } catch {
      // ignore transient clipboard lock
    }
  }

  /** Updates last seen hashes after a manual "Send Clipboard" action so it won't re-trigger. */
  markCurrentAsSeen(img: NativeImage, pngHash: string): void {
    try {
      this.lastBitmapHash = sha256Buffer(img.getBitmap());
      this.lastPngHash = pngHash;
      this.hashGuard.remember(pngHash);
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
    if (this.suspended || Date.now() < this.suppressedUntil) return;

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
