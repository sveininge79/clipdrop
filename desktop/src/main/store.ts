import { app } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type SaveDateGrouping = "month" | "day" | "flat";

export interface AppConfig {
  roomId: string;
  token: string;
  deviceId: string;
  deviceName: string;
  /** Optional Cloudflare Worker URL (empty string = Local Wi-Fi Only mode) */
  relayUrl: string;
  /** Optional TLS LAN URL (e.g. Tailscale Serve / mkcert / local reverse proxy) advertised ahead of plain http://<ip>:47821 */
  localHttpsUrl: string;
  /** False on brand-new installs to show the First-Run Setup Wizard */
  setupCompleted: boolean;
  paused: boolean;
  /** Opt-in background Windows clipboard capture (OFF by default) */
  autoSyncClipboard: boolean;
  /** One-time migration flag resetting pre-v0.1.30 installs to autoSyncClipboard:false */
  autoSyncClipboardDefaultOffMigrated?: boolean;
  shareSnips: boolean;
  autoStart: boolean;
  startMinimized: boolean;
  autoCopyReceived: boolean;
  autoResize1080p: boolean;
  /** One-time migration flag so pre-v0.1.27 installs reset stale autoResize1080p:true -> false */
  fullResDefaultMigrated?: boolean;
  notifications: boolean;
  saveToFolder: boolean;
  saveFolderPath: string;
  customPhotosFolder: string;
  customFilesFolder: string;
  customScreenshotsFolder: string;
  saveDateGrouping: SaveDateGrouping;
  alwaysOnTop: boolean;
  lowRamTrayMode: boolean;
  editorFullWindowMode: boolean;
  lastWindowX?: number;
  lastWindowY?: number;
  lastWindowWidth?: number;
  lastWindowHeight?: number;
  lastWindowMaximized?: boolean;
}

export interface DropHistoryItem {
  id: string;
  transferId?: string;
  kind?: "image" | "text" | "file";
  category?: "Photos" | "Screenshots" | "Files";
  textContent?: string;
  filename: string;
  mimeType: string;
  width: number;
  height: number;
  byteLength: number;
  sha256: string;
  fromDeviceName: string;
  source: "mobile" | "desktop" | "shortcut";
  transport?: "local" | "cloud";
  transportNote?: string;
  wasResized?: boolean;
  originalByteLength?: number;
  pinned?: boolean;
  createdAt: number;
  savedPath?: string;
  /** Local PNG path inside userData/history for instant one-click re-copy */
  localFilePath: string;
  /** Small JPEG/PNG data URL for crisp thumbnail rendering in the tray popover */
  thumbnailDataUrl: string;
}

const DEFAULT_RELAY_URL = "";
const MAX_HISTORY_ITEMS = 40;

export class ClipDropStore {
  private readonly userDataDir: string;
  private readonly configPath: string;
  private readonly historyIndexPath: string;
  private readonly historyImagesDir: string;
  private config: AppConfig;
  private history: DropHistoryItem[];

  constructor() {
    this.userDataDir = app.getPath("userData");
    this.configPath = path.join(this.userDataDir, "config.json");
    this.historyIndexPath = path.join(this.userDataDir, "history.json");
    this.historyImagesDir = path.join(this.userDataDir, "history-images");

    fs.mkdirSync(this.userDataDir, { recursive: true });
    fs.mkdirSync(this.historyImagesDir, { recursive: true });

    this.config = this.loadOrCreateConfig();
    this.history = this.loadHistory();
  }

  getConfig(): AppConfig {
    return { ...this.config };
  }

  updateConfig(patch: Partial<AppConfig>): AppConfig {
    this.config = {
      ...this.config,
      ...patch,
    };
    this.saveConfig();
    return this.getConfig();
  }

  getHistory(): DropHistoryItem[] {
    return [...this.history];
  }

  getHistoryImagesDir(): string {
    return this.historyImagesDir;
  }

  findHistoryByTransferId(transferId: string): DropHistoryItem | undefined {
    if (!transferId) return undefined;
    return this.history.find((h) => h.transferId === transferId || h.id === transferId);
  }

  replaceHistoryItemByTransferId(transferId: string, replacement: DropHistoryItem): DropHistoryItem[] {
    const existing = this.findHistoryByTransferId(transferId);
    if (existing) {
      // Remove smaller/superseded cached & saved files if different from the replacement
      try {
        if (
          existing.localFilePath &&
          existing.localFilePath !== replacement.localFilePath &&
          fs.existsSync(existing.localFilePath)
        ) {
          fs.unlinkSync(existing.localFilePath);
        }
      } catch {
        // ignore
      }
      try {
        if (
          existing.savedPath &&
          existing.savedPath !== replacement.savedPath &&
          fs.existsSync(existing.savedPath)
        ) {
          fs.unlinkSync(existing.savedPath);
        }
      } catch {
        // ignore
      }
      this.history = [
        replacement,
        ...this.history.filter((h) => h.id !== existing.id && h.id !== replacement.id && h.transferId !== transferId),
      ];
      this.saveHistory();
      return this.getHistory();
    }
    return this.addHistoryItem(replacement);
  }

  addHistoryItem(item: DropHistoryItem): DropHistoryItem[] {
    // Remove duplicate id if any
    this.history = [item, ...this.history.filter((h) => h.id !== item.id)];

    // Trim beyond MAX_HISTORY_ITEMS and delete evicted local cache files
    if (this.history.length > MAX_HISTORY_ITEMS) {
      const evicted = this.history.slice(MAX_HISTORY_ITEMS);
      this.history = this.history.slice(0, MAX_HISTORY_ITEMS);
      for (const old of evicted) {
        try {
          if (old.localFilePath && fs.existsSync(old.localFilePath)) {
            fs.unlinkSync(old.localFilePath);
          }
        } catch {
          // ignore cleanup errors
        }
      }
    }

    this.saveHistory();
    return this.getHistory();
  }

  clearHistory(): DropHistoryItem[] {
    const kept: DropHistoryItem[] = [];
    for (const item of this.history) {
      if (item.pinned) {
        kept.push(item);
        continue;
      }
      try {
        if (item.localFilePath && item.localFilePath !== item.savedPath && fs.existsSync(item.localFilePath)) {
          fs.unlinkSync(item.localFilePath);
        }
      } catch {
        // ignore
      }
    }
    this.history = kept;
    this.saveHistory();
    return this.getHistory();
  }

  togglePinHistoryItem(id: string): DropHistoryItem[] {
    this.history = this.history.map((h) => (h.id === id ? { ...h, pinned: !h.pinned } : h));
    this.saveHistory();
    return this.getHistory();
  }

  findHistoryItem(id: string): DropHistoryItem | undefined {
    return this.history.find((h) => h.id === id);
  }

  deleteHistoryItem(id: string): DropHistoryItem[] {
    return this.deleteHistoryItems([id]);
  }

  deleteHistoryItems(ids: string[]): DropHistoryItem[] {
    if (!Array.isArray(ids) || ids.length === 0) return this.getHistory();
    const idSet = new Set(ids);
    for (const item of this.history) {
      if (!idSet.has(item.id)) continue;
      if (item.localFilePath && item.localFilePath !== item.savedPath) {
        try {
          if (fs.existsSync(item.localFilePath)) {
            fs.unlinkSync(item.localFilePath);
          }
        } catch {
          // ignore
        }
      }
    }
    this.history = this.history.filter((h) => !idSet.has(h.id));
    this.saveHistory();
    return this.getHistory();
  }

  private loadOrCreateConfig(): AppConfig {
    const defaultSaveDir = path.join(app.getPath("pictures"), "ClipDrop");
    const defaults: AppConfig = {
      roomId: `room_${crypto.randomBytes(8).toString("hex")}`,
      token: crypto.randomBytes(24).toString("base64url"),
      deviceId: `pc_${crypto.randomBytes(6).toString("hex")}`,
      deviceName: sanitizeHostname(os.hostname()),
      relayUrl: DEFAULT_RELAY_URL,
      localHttpsUrl: "",
      setupCompleted: false,
      paused: false,
      autoSyncClipboard: false,
      autoSyncClipboardDefaultOffMigrated: true,
      shareSnips: false,
      autoStart: false,
      startMinimized: true,
      autoCopyReceived: true,
      autoResize1080p: false,
      fullResDefaultMigrated: true,
      notifications: true,
      saveToFolder: true,
      saveFolderPath: defaultSaveDir,
      customPhotosFolder: "",
      customFilesFolder: "",
      customScreenshotsFolder: "",
      saveDateGrouping: "month",
      alwaysOnTop: false,
      lowRamTrayMode: true,
      editorFullWindowMode: false,
    };

    if (!fs.existsSync(this.configPath)) {
      this.writeJsonAtomic(this.configPath, defaults);
      return defaults;
    }

    try {
      const raw = JSON.parse(fs.readFileSync(this.configPath, "utf8")) as Partial<AppConfig>;
      // Preserve existing installs: if a Cloudflare relay URL was already saved, skip the First-Run Wizard
      const hasExistingRelay =
        typeof raw.relayUrl === "string" &&
        raw.relayUrl.trim().length > 0 &&
        raw.relayUrl.trim() !== "http://127.0.0.1:8787";
      const migratedAutoSync = raw.autoSyncClipboardDefaultOffMigrated
        ? Boolean(raw.autoSyncClipboard)
        : false;
      const merged: AppConfig = {
        ...defaults,
        ...raw,
        relayUrl:
          raw.relayUrl === "http://127.0.0.1:8787" ? "" : (raw.relayUrl ?? defaults.relayUrl),
        localHttpsUrl: typeof raw.localHttpsUrl === "string" ? raw.localHttpsUrl.trim() : "",
        // One-time migration for existing installs so stale pre-v0.1.27 autoResize1080p:true resets to full-res default
        autoResize1080p: raw.fullResDefaultMigrated ? Boolean(raw.autoResize1080p) : false,
        fullResDefaultMigrated: true,
        // One-time migration for existing installs so background Windows clipboard capture defaults OFF
        autoSyncClipboard: migratedAutoSync,
        autoSyncClipboardDefaultOffMigrated: true,
        shareSnips: migratedAutoSync,
        setupCompleted:
          typeof raw.setupCompleted === "boolean" ? raw.setupCompleted : hasExistingRelay,
      };
      this.writeJsonAtomic(this.configPath, merged);
      return merged;
    } catch {
      this.writeJsonAtomic(this.configPath, defaults);
      return defaults;
    }
  }

  private saveConfig(): void {
    this.writeJsonAtomic(this.configPath, this.config);
  }

  private loadHistory(): DropHistoryItem[] {
    if (!fs.existsSync(this.historyIndexPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.historyIndexPath, "utf8")) as DropHistoryItem[];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item) =>
          item &&
          typeof item.id === "string" &&
          (item.kind === "text" ||
            item.kind === "file" ||
            (item.localFilePath && fs.existsSync(item.localFilePath))),
      );
    } catch {
      return [];
    }
  }

  private saveHistory(): void {
    this.writeJsonAtomic(this.historyIndexPath, this.history);
  }

  private writeJsonAtomic(filePath: string, data: unknown): void {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);
  }
}

function sanitizeHostname(hostname: string): string {
  const cleaned = hostname.replace(/\.local$/i, "").trim();
  return (cleaned || "Windows PC").slice(0, 48);
}
