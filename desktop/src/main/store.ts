import { app } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type SaveDateGrouping = "month" | "day" | "flat";
export type ConnectionMode = "local-server" | "client";

export interface AppConfig {
  /** Dual-mode selector: "local-server" (embedded LAN server, default) or "client" (connect to Unraid/Docker or another PC hub) */
  connectionMode: ConnectionMode;
  remoteServerUrl: string;
  remoteDeviceToken: string;
  remoteDeviceId: string;
  remoteRoomId: string;
  /** Last acknowledged workspace seq from the connected Hub server */
  hubLastSeq: number;
  roomId: string;
  token: string;
  deviceId: string;
  deviceName: string;
  /** Built-in local HTTP/WS server port (default 47821) */
  serverPort: number;
  /** Use zero-config mDNS (.local) hostname by default so pairing survives DHCP IP changes */
  useMdnsHostname: boolean;
  /** Optional custom share/QR base URL override (e.g. http://my-pc.local:47821 or custom LAN proxy) */
  customShareUrl: string;
  /** Maximum upload size in MiB for streamed local uploads (default 250) */
  maxUploadMb: number;
  /** False on brand-new installs to show the First-Run Setup Wizard */
  setupCompleted: boolean;
  paused: boolean;
  /** Opt-in background Windows clipboard capture (OFF by default) */
  autoSyncClipboard: boolean;
  /** One-time migration flag resetting pre-v0.1.30 installs to autoSyncClipboard:false */
  autoSyncClipboardDefaultOffMigrated?: boolean;
  autoStart: boolean;
  startMinimized: boolean;
  autoCopyReceived: boolean;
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
  targetDeviceIds?: string[] | null;
  targetDeviceNames?: string[];
  pinned?: boolean;
  createdAt: number;
  savedPath?: string;
  /** Local file path inside userData/history-images (or savedPath) for instant re-copy & download */
  localFilePath: string;
  /** Small JPEG data URL for crisp thumbnail rendering in the feed */
  thumbnailDataUrl: string;
}

export interface KnownDeviceRecord {
  deviceId: string;
  deviceName: string;
  role: "desktop" | "mobile";
  platform?: string;
  firstPairedAt: number;
  lastSeenAt: number;
}

const MAX_HISTORY_ITEMS = 100;

export class ClipDropStore {
  private readonly userDataDir: string;
  private readonly configPath: string;
  private readonly historyIndexPath: string;
  private readonly knownDevicesPath: string;
  private readonly historyImagesDir: string;
  private config: AppConfig;
  private history: DropHistoryItem[];
  private knownDevices: KnownDeviceRecord[];

  constructor(customUserDataDir?: string) {
    this.userDataDir = customUserDataDir || app.getPath("userData");
    this.configPath = path.join(this.userDataDir, "config.json");
    this.historyIndexPath = path.join(this.userDataDir, "history.json");
    this.knownDevicesPath = path.join(this.userDataDir, "known-devices.json");
    this.historyImagesDir = path.join(this.userDataDir, "history-images");

    fs.mkdirSync(this.userDataDir, { recursive: true });
    fs.mkdirSync(this.historyImagesDir, { recursive: true });

    this.config = this.loadOrCreateConfig();
    this.history = this.loadHistory();
    this.knownDevices = this.loadKnownDevices();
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

  getKnownDevices(): KnownDeviceRecord[] {
    return [...this.knownDevices].sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
  }

  upsertKnownDevice(device: {
    deviceId: string;
    deviceName: string;
    role: "desktop" | "mobile";
    platform?: string;
    lastSeenAt?: number;
  }): KnownDeviceRecord[] {
    const id = (device.deviceId || "").trim();
    if (!id || id === this.config.deviceId || id === "local-mobile") {
      return this.getKnownDevices();
    }
    const now = device.lastSeenAt || Date.now();
    const existing = this.knownDevices.find((d) => d.deviceId === id);
    if (existing) {
      existing.deviceName = (device.deviceName || existing.deviceName || "Mobile Device").slice(0, 48);
      existing.role = device.role || existing.role;
      if (device.platform) existing.platform = device.platform.slice(0, 32);
      existing.lastSeenAt = now;
    } else {
      this.knownDevices.push({
        deviceId: id,
        deviceName: (device.deviceName || "Mobile Device").slice(0, 48),
        role: device.role === "desktop" ? "desktop" : "mobile",
        platform: (device.platform || "mobile").slice(0, 32),
        firstPairedAt: now,
        lastSeenAt: now,
      });
    }
    this.knownDevices = this.knownDevices
      .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0))
      .slice(0, 30);
    this.saveKnownDevices();
    return this.getKnownDevices();
  }

  forgetKnownDevice(deviceId: string): KnownDeviceRecord[] {
    this.knownDevices = this.knownDevices.filter((d) => d.deviceId !== deviceId);
    this.saveKnownDevices();
    return this.getKnownDevices();
  }

  clearKnownDevices(): void {
    this.knownDevices = [];
    this.saveKnownDevices();
  }

  findHistoryByTransferId(transferId: string): DropHistoryItem | undefined {
    if (!transferId) return undefined;
    return this.history.find((h) => h.transferId === transferId || h.id === transferId);
  }

  addHistoryItem(item: DropHistoryItem): DropHistoryItem[] {
    this.history = [
      item,
      ...this.history.filter(
        (h) => h.id !== item.id && (!item.transferId || h.transferId !== item.transferId),
      ),
    ];

    if (this.history.length > MAX_HISTORY_ITEMS) {
      const kept: DropHistoryItem[] = [];
      const evicted: DropHistoryItem[] = [];
      for (const h of this.history) {
        if (kept.length < MAX_HISTORY_ITEMS || h.pinned) {
          kept.push(h);
        } else {
          evicted.push(h);
        }
      }
      this.history = kept;
      for (const old of evicted) {
        try {
          if (
            old.localFilePath &&
            old.localFilePath !== old.savedPath &&
            fs.existsSync(old.localFilePath)
          ) {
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
        if (
          item.localFilePath &&
          item.localFilePath !== item.savedPath &&
          fs.existsSync(item.localFilePath)
        ) {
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

  /**
   * Removes any local history items whose ID is not in `activeIds` (used when reconciling
   * Client Mode against the connected Hub's authoritative workspace history).
   */
  pruneHistoryNotIn(activeIds: Set<string>): boolean {
    let changed = false;
    const kept: DropHistoryItem[] = [];
    for (const item of this.history) {
      if (activeIds.has(item.id)) {
        kept.push(item);
      } else {
        changed = true;
        if (item.localFilePath && item.localFilePath !== item.savedPath) {
          try {
            if (fs.existsSync(item.localFilePath)) fs.unlinkSync(item.localFilePath);
          } catch {
            // ignore
          }
        }
      }
    }
    if (changed) {
      this.history = kept;
      this.saveHistory();
    }
    return changed;
  }

  private loadOrCreateConfig(): AppConfig {
    let defaultSaveDir = path.join(os.homedir(), "Pictures", "ClipDrop");
    try {
      defaultSaveDir = path.join(app.getPath("pictures"), "ClipDrop");
    } catch {
      // fallback when running outside Electron (e.g. smoke tests)
    }

    const defaults: AppConfig = {
      connectionMode: "local-server",
      remoteServerUrl: "",
      remoteDeviceToken: "",
      remoteDeviceId: "",
      remoteRoomId: "",
      hubLastSeq: 0,
      roomId: `room_${crypto.randomBytes(8).toString("hex")}`,
      token: crypto.randomBytes(24).toString("base64url"),
      deviceId: `pc_${crypto.randomBytes(6).toString("hex")}`,
      deviceName: sanitizeHostname(os.hostname()),
      serverPort: 47821,
      useMdnsHostname: true,
      customShareUrl: "",
      maxUploadMb: 250,
      setupCompleted: false,
      paused: false,
      autoSyncClipboard: false,
      autoSyncClipboardDefaultOffMigrated: true,
      autoStart: false,
      startMinimized: true,
      autoCopyReceived: true,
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
      const migratedAutoSync = raw.autoSyncClipboardDefaultOffMigrated
        ? Boolean(raw.autoSyncClipboard)
        : false;
      const portNum = Number(raw.serverPort);
      const maxMb = Number(raw.maxUploadMb);

      const merged: AppConfig = {
        ...defaults,
        ...raw,
        connectionMode: raw.connectionMode === "client" ? "client" : "local-server",
        remoteServerUrl: typeof raw.remoteServerUrl === "string" ? raw.remoteServerUrl.trim().replace(/\/+$/, "") : "",
        remoteDeviceToken: typeof raw.remoteDeviceToken === "string" ? raw.remoteDeviceToken.trim() : "",
        remoteDeviceId: typeof raw.remoteDeviceId === "string" ? raw.remoteDeviceId.trim() : "",
        remoteRoomId: typeof raw.remoteRoomId === "string" ? raw.remoteRoomId.trim() : "",
        hubLastSeq:
          typeof raw.hubLastSeq === "number" && Number.isFinite(raw.hubLastSeq) && raw.hubLastSeq >= 0
            ? Math.floor(raw.hubLastSeq)
            : 0,
        serverPort:
          Number.isInteger(portNum) && portNum >= 1024 && portNum <= 65535
            ? portNum
            : defaults.serverPort,
        useMdnsHostname: typeof raw.useMdnsHostname === "boolean" ? raw.useMdnsHostname : true,
        customShareUrl: typeof raw.customShareUrl === "string" ? raw.customShareUrl.trim() : "",
        maxUploadMb:
          Number.isFinite(maxMb) && maxMb >= 10 && maxMb <= 2048
            ? Math.round(maxMb)
            : defaults.maxUploadMb,
        autoSyncClipboard: migratedAutoSync,
        autoSyncClipboardDefaultOffMigrated: true,
        setupCompleted: typeof raw.setupCompleted === "boolean" ? raw.setupCompleted : true,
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
      const parsed = JSON.parse(fs.readFileSync(this.historyIndexPath, "utf8")) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item): item is DropHistoryItem =>
          Boolean(item) &&
          typeof item.id === "string" &&
          (item.kind === "text" ||
            item.kind === "file" ||
            typeof item.thumbnailDataUrl === "string"),
      );
    } catch {
      return [];
    }
  }

  private saveHistory(): void {
    this.writeJsonAtomic(this.historyIndexPath, this.history);
  }

  private loadKnownDevices(): KnownDeviceRecord[] {
    if (!fs.existsSync(this.knownDevicesPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.knownDevicesPath, "utf8")) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (d): d is KnownDeviceRecord =>
          Boolean(d) && typeof d.deviceId === "string" && typeof d.deviceName === "string",
      );
    } catch {
      return [];
    }
  }

  private saveKnownDevices(): void {
    this.writeJsonAtomic(this.knownDevicesPath, this.knownDevices);
  }

  private writeJsonAtomic(filePath: string, data: unknown): void {
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);
  }
}

function sanitizeHostname(hostname: string): string {
  const cleaned = hostname.replace(/\.local$/i, "").trim();
  return cleaned.slice(0, 32) || "Windows PC";
}
