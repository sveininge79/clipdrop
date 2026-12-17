import {
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  app,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  powerMonitor,
  screen,
  shell,
} from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ClipboardWatcher, type CapturedClipboardSnip } from "./clipboard-watcher";
import {
  ClipboardHashGuard,
  createLocalTextDrop,
  processIncomingDrop,
  processIncomingFileDrop,
  processIncomingTextDrop,
  processLocalClipboardSnip,
  recopyHistoryItemToClipboard,
} from "./image-pipeline";
import { LocalLanServer } from "./local-server";
import {
  generatePairingInfo,
  normalizeRelayUrl,
  parsePairingInput,
  type PairingInfo,
} from "./pairing";
import type { DeviceInfo, RelayedDropStartMessage, RtcSignalMessage } from "./protocol";
import { RelayClient, type ConnectionState } from "./relay-client";
import { ClipDropStore, type AppConfig, type DropHistoryItem } from "./store";
import { createTrayIcon } from "./tray-icon";
import { ClipDropUpdater, type UpdateState } from "./updater";

const POPOVER_WIDTH = 396;
const POPOVER_HEIGHT = 590;

interface AppSnapshot {
  config: AppConfig;
  connectionState: ConnectionState;
  connectionError?: string;
  localUrl: string;
  lanPeerCount: number;
  lastTransferError?: string;
  devices: DeviceInfo[];
  lastActiveDesktopId: string | null;
  history: DropHistoryItem[];
  pairing: PairingInfo;
  update: UpdateState;
  appVersion: string;
  relayVersion?: string;
}

/** Deduplicates incoming drops by dropId across Local Wi-Fi + Cloudflare Relay (2-min TTL). */
class DropIdDeduplicator {
  private readonly seen = new Map<string, number>();
  private readonly ttlMs = 120_000;

  checkAndMark(dropId: string): boolean {
    const now = Date.now();
    for (const [id, exp] of this.seen) {
      if (exp <= now) this.seen.delete(id);
    }
    if (this.seen.has(dropId)) return true;
    this.seen.set(dropId, now + this.ttlMs);
    return false;
  }
}

let tray: Tray | null = null;
let popoverWindow: BrowserWindow | null = null;
let store: ClipDropStore;
let relay: RelayClient;
let localServer: LocalLanServer;
let clipboardWatcher: ClipboardWatcher;
let updater: ClipDropUpdater;
const hashGuard = new ClipboardHashGuard();
const dropDeduper = new DropIdDeduplicator();
const activeLanPeers = new Set<string>();
let lastTransferError: string | undefined;
let relayVersion: string | undefined;
let lastProbedClipboardUrl = "";
let isQuitting = false;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    showPopover();
  });

  app.whenReady().then(async () => {
    store = new ClipDropStore();
    relay = new RelayClient(store.getConfig());
    localServer = new LocalLanServer(
      store.getConfig(),
      async (meta, bytes) => {
        return processIncomingDropUnified(meta, bytes, false);
      },
      app.getVersion(),
    );
    localServer.on("presence", () => {
      updateTrayVisuals();
      void broadcastSnapshot();
    });
    await localServer.start();

    clipboardWatcher = new ClipboardWatcher(hashGuard, (snip) => {
      handleLocalClipboardSnip(snip);
    });
    updater = new ClipDropUpdater(() => {
      void broadcastSnapshot();
    });

    applyAutoStart(store.getConfig().autoStart);
    createPopoverWindow();
    createSystemTray();
    wireRelayEvents();
    wirePowerMonitor();
    registerIpcHandlers();

    if (store.getConfig().relayUrl) {
      relay.start();
    }
    clipboardWatcher.start();
    updater.start();
    updateTrayVisuals();

    // Open First-Run Setup Wizard automatically on brand-new installs
    if (!store.getConfig().setupCompleted) {
      setTimeout(() => showPopover(), 400);
    }

    // Global shortcut to toggle ClipDrop Recent History popover from anywhere on Windows
    try {
      globalShortcut.register("CommandOrControl+Shift+Alt+V", () => {
        togglePopover();
      });
    } catch {
      // Ignore if OS shortcut registration is unavailable
    }
  });

  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
  });

  app.on("window-all-closed", () => {
    // Keep tray app running in the background when popover is hidden/closed
  });

  app.on("before-quit", () => {
    isQuitting = true;
    updater?.stop();
    clipboardWatcher?.stop();
    localServer?.stop();
    relay?.stop();
  });
}

function createPopoverWindow(): void {
  popoverWindow = new BrowserWindow({
    width: POPOVER_WIDTH,
    height: POPOVER_HEIGHT,
    show: false,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: "#0c1018",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void popoverWindow.loadURL(devServerUrl);
  } else {
    void popoverWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }

  popoverWindow.on("blur", () => {
    if (popoverWindow && !popoverWindow.webContents.isDevToolsOpened()) {
      popoverWindow.hide();
    }
  });

  popoverWindow.on("close", (e) => {
    if (!isQuitting) {
      e.preventDefault();
      popoverWindow?.hide();
    }
  });
}

function createSystemTray(): void {
  tray = new Tray(createTrayIcon("offline"));
  tray.setToolTip("ClipDrop — Connecting…");

  tray.on("click", () => {
    togglePopover();
  });

  tray.on("right-click", () => {
    tray?.popUpContextMenu(buildTrayMenu());
  });
}

function buildTrayMenu(): Menu {
  const cfg = store.getConfig();
  return Menu.buildFromTemplate([
    {
      label: "Open ClipDrop",
      click: () => showPopover(),
    },
    { type: "separator" },
    {
      label: "Pause Sync",
      type: "checkbox",
      checked: cfg.paused,
      click: (item) => {
        const updated = store.updateConfig({ paused: item.checked });
        relay.updateConfig(updated);
        updateTrayVisuals();
        void broadcastSnapshot();
      },
    },
    {
      label: "Share PC Snips (Win+Shift+S)",
      type: "checkbox",
      checked: cfg.shareSnips,
      click: (item) => {
        const updated = store.updateConfig({ shareSnips: item.checked });
        relay.updateConfig(updated);
        void broadcastSnapshot();
      },
    },
    { type: "separator" },
    {
      label: "Reconnect Now",
      click: () => relay.forceReconnect(store.getConfig()),
    },
    {
      label: "Quit ClipDrop",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
}

function togglePopover(): void {
  if (!popoverWindow) return;
  if (popoverWindow.isVisible()) {
    popoverWindow.hide();
  } else {
    showPopover();
  }
}

function showPopover(): void {
  if (!popoverWindow) return;
  positionPopoverAboveTray();
  popoverWindow.show();
  popoverWindow.focus();
  void broadcastSnapshot();
}

function positionPopoverAboveTray(): void {
  if (!popoverWindow) return;
  const cursorPoint = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursorPoint);
  const workArea = display.workArea;

  let x = workArea.x + workArea.width - POPOVER_WIDTH - 12;
  let y = workArea.y + workArea.height - POPOVER_HEIGHT - 12;

  if (tray) {
    const trayBounds = tray.getBounds();
    if (trayBounds.width > 0 && trayBounds.height > 0) {
      x = Math.round(trayBounds.x + trayBounds.width / 2 - POPOVER_WIDTH / 2);
      y = Math.round(trayBounds.y - POPOVER_HEIGHT - 8);
    }
  }

  // Clamp cleanly inside current display work area
  x = Math.max(workArea.x + 8, Math.min(x, workArea.x + workArea.width - POPOVER_WIDTH - 8));
  y = Math.max(workArea.y + 8, Math.min(y, workArea.y + workArea.height - POPOVER_HEIGHT - 8));

  popoverWindow.setPosition(x, y, false);
}

function updateTrayVisuals(): void {
  if (!tray) return;
  const cfg = store.getConfig();
  const { state } = relay.getState();
  const mergedDevices = getMergedDevices();

  if (cfg.paused) {
    tray.setImage(createTrayIcon("paused"));
    tray.setToolTip("ClipDrop — Sync Paused");
  } else if (cfg.relayUrl && state === "connected") {
    tray.setImage(createTrayIcon("online"));
    tray.setToolTip(`ClipDrop — Hybrid Online (${mergedDevices.length} device${mergedDevices.length === 1 ? "" : "s"})`);
  } else if (!cfg.relayUrl && localServer?.getLocalUrl()) {
    tray.setImage(createTrayIcon("online"));
    tray.setToolTip(`ClipDrop — Local Wi-Fi Ready (${mergedDevices.length} device${mergedDevices.length === 1 ? "" : "s"})`);
  } else {
    tray.setImage(createTrayIcon("offline"));
    tray.setToolTip(`ClipDrop — ${state === "connecting" ? "Connecting…" : "Local Wi-Fi Ready"}`);
  }
}

function getMergedDevices(): DeviceInfo[] {
  const cfg = store.getConfig();
  const byId = new Map<string, DeviceInfo>();
  // Always include this PC
  byId.set(cfg.deviceId, {
    deviceId: cfg.deviceId,
    deviceName: cfg.deviceName,
    role: "desktop",
    paused: cfg.paused,
    shareSnips: cfg.shareSnips,
    connectedAt: Date.now(),
    lastSeenAt: Date.now(),
  });
  for (const d of relay.getState().devices) {
    byId.set(d.deviceId, d);
  }
  for (const d of localServer?.getConnectedDevices() ?? []) {
    if (!byId.has(d.deviceId)) {
      byId.set(d.deviceId, d);
    }
  }
  return Array.from(byId.values());
}

function wireRelayEvents(): void {
  relay.on("state", (state: ConnectionState) => {
    updateTrayVisuals();
    if (state === "connected" && store.getConfig().relayUrl) {
      void refreshRelayVersion(store.getConfig().relayUrl);
    } else if (state !== "connected") {
      relayVersion = undefined;
      activeLanPeers.clear();
    }
    void broadcastSnapshot();
  });

  relay.on("rtc-signal", (msg: RtcSignalMessage) => {
    if (popoverWindow && !popoverWindow.isDestroyed()) {
      popoverWindow.webContents.send("clipdrop:rtc-signal", msg);
    }
  });

  relay.on("presence", () => {
    updateTrayVisuals();
    void broadcastSnapshot();
  });

  relay.on("drop", (meta: RelayedDropStartMessage, bytes: Buffer) => {
    void processIncomingDropUnified(meta, bytes, true);
  });
}

async function processIncomingDropUnified(
  meta: RelayedDropStartMessage,
  bytes: Buffer,
  fromCloudRelay: boolean,
): Promise<{ ok: boolean; error?: string }> {
  const cfg = store.getConfig();
  if (cfg.paused) {
    if (fromCloudRelay) relay.sendAck(meta.dropId, "error", "Receiver is paused");
    return { ok: false, error: "Receiver is paused" };
  }

  // Hybrid deduplication: never paste or notify twice if delivered over both Local Wi-Fi & Cloud Relay
  if (dropDeduper.checkAndMark(meta.dropId)) {
    if (fromCloudRelay) relay.sendAck(meta.dropId, "copied");
    return { ok: true };
  }

  try {
    const mime = (meta.mimeType || "").toLowerCase();
    const isText = mime.startsWith("text/");
    if (isText) {
      const historyItem = processIncomingTextDrop(bytes, meta, hashGuard);
      lastTransferError = undefined;
      store.addHistoryItem(historyItem);
      if (fromCloudRelay) relay.sendAck(meta.dropId, "copied");
      showDropNotification(cfg, historyItem.fromDeviceName, true);
      void broadcastSnapshot();
      return { ok: true };
    }

    const isNonImageFile =
      mime.length > 0 &&
      !mime.startsWith("image/") &&
      mime !== "application/octet-stream";

    if (isNonImageFile) {
      const historyItem = processIncomingFileDrop(bytes, meta, cfg, store.getHistoryImagesDir());
      lastTransferError = undefined;
      store.addHistoryItem(historyItem);
      if (fromCloudRelay) relay.sendAck(meta.dropId, "saved");
      showDropNotification(cfg, historyItem.fromDeviceName, false);
      void broadcastSnapshot();
      return { ok: true };
    }

    const result = await processIncomingDrop(
      bytes,
      meta,
      cfg,
      store.getHistoryImagesDir(),
      hashGuard,
      fromCloudRelay,
    );
    lastTransferError = undefined;
    store.addHistoryItem(result.historyItem);
    if (fromCloudRelay) relay.sendAck(meta.dropId, "copied");
    showDropNotification(cfg, result.historyItem.fromDeviceName, false);
    void broadcastSnapshot();
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to process drop";
    lastTransferError = `Incoming drop failed: ${message}`;
    if (fromCloudRelay) relay.sendAck(meta.dropId, "error", message);
    void broadcastSnapshot();
    return { ok: false, error: message };
  }
}

function showDropNotification(cfg: AppConfig, fromDeviceName: string, isText: boolean): void {
  if (!cfg.notifications) return;
  if (!Notification.isSupported()) return;
  try {
    new Notification({
      title: "ClipDrop",
      body: isText
        ? `Text copied from ${fromDeviceName} — ready to Ctrl+V`
        : `Image copied from ${fromDeviceName} — ready to Ctrl+V`,
      silent: true,
    }).show();
  } catch {
    // Ignore OS notification failures
  }
}

function handleLocalClipboardSnip(snip: CapturedClipboardSnip): void {
  const cfg = store.getConfig();
  try {
    const processed = processLocalClipboardSnip(snip.image, cfg, store.getHistoryImagesDir());
    lastTransferError = undefined;
    store.addHistoryItem(processed.historyItem);

    if (!cfg.paused && cfg.shareSnips) {
      const dropMeta = {
        dropId: processed.dropId,
        mimeType: "image/png",
        sha256: processed.sha256,
        filename: processed.historyItem.filename,
        targetDeviceId: "all",
        source: "desktop" as const,
      };
      const localCount = localServer.broadcastDropToLocalPhones(processed.uploadPng, dropMeta);
      const cloudSent = cfg.relayUrl ? relay.sendDrop(processed.uploadPng, dropMeta) : false;
      if (cfg.relayUrl && !cloudSent && localCount === 0) {
        lastTransferError = "Captured snip locally, but cloud relay is disconnected";
      }
    }

    void broadcastSnapshot();
  } catch (err) {
    lastTransferError =
      err instanceof Error ? `Clipboard capture failed: ${err.message}` : "Clipboard capture failed";
    void broadcastSnapshot();
  }
}

function wirePowerMonitor(): void {
  powerMonitor.on("suspend", () => {
    clipboardWatcher.setSuspended(true);
    relay.suspend();
    updateTrayVisuals();
  });

  powerMonitor.on("resume", () => {
    clipboardWatcher.setSuspended(false);
    relay.forceReconnect(store.getConfig());
  });

  powerMonitor.on("lock-screen", () => {
    clipboardWatcher.setSuspended(true);
  });

  powerMonitor.on("unlock-screen", () => {
    clipboardWatcher.setSuspended(false);
    if (relay.getState().state !== "connected") {
      relay.forceReconnect(store.getConfig());
    }
  });
}

function applyAutoStart(enabled: boolean): void {
  try {
    app.setLoginItemSettings({
      openAtLogin: enabled,
      path: process.execPath,
    });
  } catch {
    // Ignore in unpackaged dev environments if OS rejects login item registration
  }
}

async function buildSnapshot(): Promise<AppSnapshot> {
  const config = store.getConfig();
  const relayState = relay.getState();
  const localUrl = localServer?.getLocalUrl() || "http://127.0.0.1:47821";
  const pairing = await generatePairingInfo(config, localUrl);
  return {
    config,
    connectionState: relayState.state,
    connectionError: relayState.error,
    localUrl,
    lanPeerCount: activeLanPeers.size,
    lastTransferError,
    devices: getMergedDevices(),
    lastActiveDesktopId: relayState.lastActiveDesktopId,
    history: store.getHistory(),
    pairing,
    update: updater ? updater.getState() : { status: "idle" },
    appVersion: app.getVersion(),
    relayVersion,
  };
}

async function broadcastSnapshot(): Promise<void> {
  if (!popoverWindow || popoverWindow.isDestroyed()) return;
  try {
    const snapshot = await buildSnapshot();
    popoverWindow.webContents.send("clipdrop:state", snapshot);
  } catch {
    // Ignore if renderer not ready yet
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle("clipdrop:get-version", () => app.getVersion());

  ipcMain.handle("clipdrop:get-state", async () => {
    return buildSnapshot();
  });

  ipcMain.handle("clipdrop:update-config", async (_event, patch: Partial<AppConfig>) => {
    const sanitizedPatch: Partial<AppConfig> = { ...patch };

    if (typeof sanitizedPatch.relayUrl === "string") {
      sanitizedPatch.relayUrl =
        sanitizedPatch.relayUrl.trim() === "" ? "" : normalizeRelayUrl(sanitizedPatch.relayUrl);
    }
    if (typeof sanitizedPatch.deviceName === "string") {
      sanitizedPatch.deviceName = sanitizedPatch.deviceName.trim().slice(0, 48) || "Windows PC";
    }

    const updated = store.updateConfig(sanitizedPatch);
    if (typeof sanitizedPatch.autoStart === "boolean") {
      applyAutoStart(updated.autoStart);
    }

    localServer.updateConfig(updated);
    if (updated.relayUrl) {
      relay.updateConfig(updated);
    } else {
      relay.stop();
    }
    updateTrayVisuals();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle("clipdrop:join-room", async (_event, pairingInput: string) => {
    const trimmed = pairingInput.trim();
    const normalizedPin = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, "");
    let bundle: { relayUrl: string; roomId: string; token: string };

    if (normalizedPin.length === 6 && /^[A-Z0-9]{6}$/.test(normalizedPin)) {
      const base = normalizeRelayUrl(store.getConfig().relayUrl);
      const res = await fetch(`${base}/api/pin/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin: normalizedPin }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        roomId?: string;
        token?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.roomId || !data.token) {
        throw new Error(data.error || "PIN invalid or expired");
      }
      bundle = { relayUrl: base, roomId: data.roomId, token: data.token };
    } else {
      bundle = parsePairingInput(trimmed);
    }

    const updated = store.updateConfig({
      relayUrl: bundle.relayUrl,
      roomId: bundle.roomId,
      token: bundle.token,
      setupCompleted: true,
    });
    lastTransferError = undefined;
    localServer.updateConfig(updated);
    relay.forceReconnect(updated);
    updateTrayVisuals();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle("clipdrop:generate-pin", async (_event, preferLocal?: boolean) => {
    const cfg = store.getConfig();
    if (preferLocal || !cfg.relayUrl) {
      const localPin = localServer.generateLocalPin();
      return { ok: true, pin: localPin.pin, expiresAt: localPin.expiresAt, mode: "local" as const };
    }
    const base = normalizeRelayUrl(cfg.relayUrl);
    const res = await fetch(`${base}/api/pin`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "X-Room-Id": cfg.roomId,
      },
    });
    const data = (await res.json()) as {
      ok?: boolean;
      pin?: string;
      expiresAt?: number;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.pin || !data.expiresAt) {
      throw new Error(data.error || `Failed to generate PIN (HTTP ${res.status})`);
    }
    return { ok: true, pin: data.pin, expiresAt: data.expiresAt, mode: "cloud" as const };
  });

  ipcMain.handle("clipdrop:verify-relay-url", async (_event, rawUrl: string) => {
    const normalized = normalizeRelayUrl(rawUrl);
    const ok = await verifyCloudflareRelayHealth(normalized);
    if (!ok) {
      return {
        ok: false,
        error: "Could not verify ClipDrop relay at that URL (expected /health -> clipdrop-relay)",
      };
    }
    const updated = store.updateConfig({ relayUrl: normalized });
    localServer.updateConfig(updated);
    relay.forceReconnect(updated);
    updateTrayVisuals();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return { ok: true, relayUrl: normalized, snapshot };
  });

  ipcMain.handle("clipdrop:probe-clipboard-relay-url", async () => {
    const text = clipboard.readText().trim();
    if (!text || text === lastProbedClipboardUrl) {
      return { found: false };
    }
    // Extract first https:// URL (e.g. https://clipdrop-relay.name.workers.dev)
    const match = /https:\/\/[a-zA-Z0-9._-]+(?::\d+)?(?:\/[^\s]*)?/i.exec(text);
    if (!match) return { found: false };
    let candidate: string;
    try {
      const parsed = new URL(match[0]);
      candidate = parsed.origin;
    } catch {
      return { found: false };
    }
    lastProbedClipboardUrl = text;
    const ok = await verifyCloudflareRelayHealth(candidate);
    if (!ok) return { found: false };

    const updated = store.updateConfig({ relayUrl: candidate });
    localServer.updateConfig(updated);
    relay.forceReconnect(updated);
    updateTrayVisuals();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return { found: true, relayUrl: candidate, snapshot };
  });

  ipcMain.handle("clipdrop:reset-clipboard-probe", () => {
    lastProbedClipboardUrl = clipboard.readText().trim();
    return { ok: true };
  });

  ipcMain.handle("clipdrop:send-clipboard", async () => {
    const cfg = store.getConfig();
    const img = clipboard.readImage();
    if (!img.isEmpty()) {
      try {
        const processed = processLocalClipboardSnip(img, cfg, store.getHistoryImagesDir());
        clipboardWatcher.markCurrentAsSeen(img, processed.sha256);
        store.addHistoryItem(processed.historyItem);
        const dropMeta = {
          dropId: processed.dropId,
          mimeType: "image/png",
          sha256: processed.sha256,
          filename: processed.historyItem.filename,
          targetDeviceId: "all",
          source: "desktop" as const,
        };
        const localCount = localServer.broadcastDropToLocalPhones(processed.uploadPng, dropMeta);
        const cloudSent = cfg.relayUrl ? relay.sendDrop(processed.uploadPng, dropMeta) : false;
        const sent = cloudSent || localCount > 0;
        lastTransferError = sent
          ? undefined
          : cfg.relayUrl
            ? "Saved to History, but cloud relay is offline"
            : undefined;
        void broadcastSnapshot();
        return sent
          ? { ok: true, kind: "image" }
          : { ok: true, kind: "image", note: "Saved to History (no phones connected yet)" };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to send clipboard image";
        lastTransferError = msg;
        void broadcastSnapshot();
        return { ok: false, error: msg };
      }
    }

    const text = clipboard.readText().trim();
    if (text.length > 0) {
      const processed = createLocalTextDrop(text, cfg);
      store.addHistoryItem(processed.historyItem);
      const dropMeta = {
        dropId: processed.dropId,
        mimeType: "text/plain; charset=utf-8",
        sha256: processed.sha256,
        filename: "clip.txt",
        targetDeviceId: "all",
        source: "desktop" as const,
      };
      const localCount = localServer.broadcastDropToLocalPhones(processed.utf8Buffer, dropMeta);
      const cloudSent = cfg.relayUrl ? relay.sendDrop(processed.utf8Buffer, dropMeta) : false;
      const sent = cloudSent || localCount > 0;
      lastTransferError = sent
        ? undefined
        : cfg.relayUrl
          ? "Saved to History, but cloud relay is offline"
          : undefined;
      void broadcastSnapshot();
      return { ok: true, kind: "text" };
    }

    return { ok: false, error: "Clipboard has no image or text" };
  });

  ipcMain.handle("clipdrop:open-external", async (_event, rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl.trim());
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return { ok: false, error: "Only http/https URLs can be opened" };
      }
      await shell.openExternal(parsed.toString());
      return { ok: true };
    } catch {
      return { ok: false, error: "Invalid URL" };
    }
  });

  ipcMain.handle("clipdrop:clear-error", () => {
    lastTransferError = undefined;
    void broadcastSnapshot();
    return { ok: true };
  });

  ipcMain.handle("clipdrop:create-new-room", async () => {
    const updated = store.updateConfig({
      roomId: `room_${crypto.randomBytes(8).toString("hex")}`,
      token: crypto.randomBytes(24).toString("base64url"),
    });
    relay.forceReconnect(updated);
    updateTrayVisuals();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle("clipdrop:recopy-history", async (_event, dropId: string) => {
    const item = store.findHistoryItem(dropId);
    if (!item) return { ok: false, error: "Item not found" };
    const ok = recopyHistoryItemToClipboard(item, hashGuard);
    return ok ? { ok: true } : { ok: false, error: "Image file missing from local cache" };
  });

  ipcMain.handle("clipdrop:get-history-image", async (_event, dropId: string) => {
    const item = store.findHistoryItem(dropId);
    if (!item || !item.localFilePath || !fs.existsSync(item.localFilePath)) {
      return { ok: false, error: "Image file missing" };
    }
    const base64 = fs.readFileSync(item.localFilePath).toString("base64");
    return { ok: true, dataUrl: `data:image/png;base64,${base64}` };
  });

  ipcMain.handle("clipdrop:save-history-image", async (_event, dropId: string) => {
    const item = store.findHistoryItem(dropId);
    if (!item || !item.localFilePath || !fs.existsSync(item.localFilePath)) {
      return { ok: false, error: "Image file missing" };
    }
    const defaultName = item.filename.endsWith(".png") ? item.filename : `${item.filename}.png`;
    const result = await dialog.showSaveDialog({
      title: "Save Image",
      defaultPath: path.join(app.getPath("pictures"), defaultName),
      filters: [{ name: "PNG Image", extensions: ["png"] }],
    });
    if (result.canceled || !result.filePath) {
      return { ok: false, canceled: true };
    }
    fs.copyFileSync(item.localFilePath, result.filePath);
    return { ok: true, savedPath: result.filePath };
  });

  ipcMain.handle("clipdrop:clear-history", async () => {
    store.clearHistory();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle("clipdrop:pick-save-folder", async () => {
    const result = await dialog.showOpenDialog({
      title: "Select ClipDrop Storage Folder",
      defaultPath: store.getConfig().saveFolderPath,
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }
    const updated = store.updateConfig({ saveFolderPath: result.filePaths[0] });
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return { canceled: false, path: updated.saveFolderPath, snapshot };
  });

  ipcMain.handle("clipdrop:open-save-folder", async () => {
    const folder = store.getConfig().saveFolderPath;
    if (!folder) return { ok: false, error: "No storage folder configured" };
    fs.mkdirSync(folder, { recursive: true });
    await shell.openPath(folder);
    return { ok: true };
  });

  ipcMain.handle("clipdrop:reset-save-folder", async () => {
    const defaultDir = path.join(app.getPath("pictures"), "ClipDrop");
    store.updateConfig({ saveFolderPath: defaultDir });
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return { ok: true, path: defaultDir, snapshot };
  });

  ipcMain.handle("clipdrop:show-in-folder", async (_event, dropId: string) => {
    const item = store.findHistoryItem(dropId);
    if (!item) return { ok: false, error: "Item not found" };
    const targetPath =
      item.savedPath && fs.existsSync(item.savedPath) ? item.savedPath : item.localFilePath;
    if (!targetPath || !fs.existsSync(targetPath)) {
      return { ok: false, error: "File not found on disk" };
    }
    shell.showItemInFolder(targetPath);
    return { ok: true };
  });

  ipcMain.handle("clipdrop:copy-text", async (_event, text: string) => {
    clipboard.writeText(text);
    return { ok: true };
  });

  ipcMain.handle("clipdrop:reconnect", async () => {
    relay.forceReconnect(store.getConfig());
    return { ok: true };
  });

  ipcMain.handle("clipdrop:install-update", () => {
    isQuitting = true;
    updater.installNow();
  });

  ipcMain.handle("clipdrop:send-rtc-signal", (_event, msg: RtcSignalMessage) => {
    relay.sendRtcSignal(msg);
    return { ok: true };
  });

  ipcMain.handle("clipdrop:set-lan-peer-status", (_event, peerId: string, open: boolean) => {
    if (open) activeLanPeers.add(peerId);
    else activeLanPeers.delete(peerId);
    updateTrayVisuals();
    void broadcastSnapshot();
    return { ok: true };
  });

  ipcMain.handle(
    "clipdrop:deliver-lan-drop",
    async (_event, meta: RelayedDropStartMessage, rawBytes: Uint8Array) => {
      return processIncomingDropUnified(meta, Buffer.from(rawBytes), false);
    },
  );

  ipcMain.handle("clipdrop:quit", () => {
    isQuitting = true;
    app.quit();
  });
}

async function verifyCloudflareRelayHealth(baseUrl: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${baseUrl}/health`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean; service?: string; version?: string };
    if (data.ok === true && data.service === "clipdrop-relay") {
      if (typeof data.version === "string" && data.version) {
        relayVersion = data.version;
      }
      return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function refreshRelayVersion(rawUrl: string): Promise<void> {
  try {
    const base = normalizeRelayUrl(rawUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(`${base}/health`, { method: "GET", signal: controller.signal });
      if (!res.ok) return;
      const data = (await res.json()) as { version?: string };
      if (typeof data.version === "string" && data.version && data.version !== relayVersion) {
        relayVersion = data.version;
        void broadcastSnapshot();
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // ignore
  }
}
