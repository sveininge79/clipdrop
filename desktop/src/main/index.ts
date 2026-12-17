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
import path from "node:path";
import { ClipboardWatcher, type CapturedClipboardSnip } from "./clipboard-watcher";
import {
  ClipboardHashGuard,
  createLocalTextDrop,
  processIncomingDrop,
  processIncomingTextDrop,
  processLocalClipboardSnip,
  recopyHistoryItemToClipboard,
} from "./image-pipeline";
import {
  generatePairingInfo,
  normalizeRelayUrl,
  parsePairingInput,
  type PairingInfo,
} from "./pairing";
import type { DeviceInfo, RelayedDropStartMessage } from "./protocol";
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
  lastTransferError?: string;
  devices: DeviceInfo[];
  lastActiveDesktopId: string | null;
  history: DropHistoryItem[];
  pairing: PairingInfo;
  update: UpdateState;
  appVersion: string;
}

let tray: Tray | null = null;
let popoverWindow: BrowserWindow | null = null;
let store: ClipDropStore;
let relay: RelayClient;
let clipboardWatcher: ClipboardWatcher;
let updater: ClipDropUpdater;
const hashGuard = new ClipboardHashGuard();
let lastTransferError: string | undefined;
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

    relay.start();
    clipboardWatcher.start();
    updater.start();
    updateTrayVisuals();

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
  const { state, devices } = relay.getState();

  if (cfg.paused) {
    tray.setImage(createTrayIcon("paused"));
    tray.setToolTip("ClipDrop — Sync Paused");
  } else if (state === "connected") {
    tray.setImage(createTrayIcon("online"));
    tray.setToolTip(`ClipDrop — Connected (${devices.length} device${devices.length === 1 ? "" : "s"})`);
  } else {
    tray.setImage(createTrayIcon("offline"));
    tray.setToolTip(`ClipDrop — ${state === "connecting" ? "Connecting…" : "Offline"}`);
  }
}

function wireRelayEvents(): void {
  relay.on("state", () => {
    updateTrayVisuals();
    void broadcastSnapshot();
  });

  relay.on("presence", () => {
    updateTrayVisuals();
    void broadcastSnapshot();
  });

  relay.on("drop", (meta: RelayedDropStartMessage, bytes: Buffer) => {
    void handleIncomingDrop(meta, bytes);
  });
}

async function handleIncomingDrop(meta: RelayedDropStartMessage, bytes: Buffer): Promise<void> {
  const cfg = store.getConfig();
  if (cfg.paused) {
    relay.sendAck(meta.dropId, "error", "Receiver is paused");
    return;
  }

  try {
    const isText = (meta.mimeType || "").toLowerCase().startsWith("text/");
    if (isText) {
      const historyItem = processIncomingTextDrop(bytes, meta, hashGuard);
      lastTransferError = undefined;
      store.addHistoryItem(historyItem);
      relay.sendAck(meta.dropId, "copied");
      showDropNotification(cfg, historyItem.fromDeviceName, true);
      void broadcastSnapshot();
      return;
    }

    const result = await processIncomingDrop(
      bytes,
      meta,
      cfg,
      store.getHistoryImagesDir(),
      hashGuard,
    );
    lastTransferError = undefined;
    store.addHistoryItem(result.historyItem);
    relay.sendAck(meta.dropId, "copied");
    showDropNotification(cfg, result.historyItem.fromDeviceName, false);
    void broadcastSnapshot();
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to process drop";
    lastTransferError = `Incoming drop failed: ${message}`;
    relay.sendAck(meta.dropId, "error", message);
    void broadcastSnapshot();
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
      const sent = relay.sendDrop(processed.uploadPng, {
        dropId: processed.dropId,
        mimeType: "image/png",
        sha256: processed.sha256,
        filename: processed.historyItem.filename,
        targetDeviceId: "all",
        source: "desktop",
      });
      if (!sent) {
        lastTransferError = "Captured snip locally, but relay is disconnected";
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
  const pairing = await generatePairingInfo(config);
  return {
    config,
    connectionState: relayState.state,
    connectionError: relayState.error,
    lastTransferError,
    devices: relayState.devices,
    lastActiveDesktopId: relayState.lastActiveDesktopId,
    history: store.getHistory(),
    pairing,
    update: updater ? updater.getState() : { status: "idle" },
    appVersion: app.getVersion(),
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
  ipcMain.handle("clipdrop:get-state", async () => {
    return buildSnapshot();
  });

  ipcMain.handle("clipdrop:update-config", async (_event, patch: Partial<AppConfig>) => {
    const sanitizedPatch: Partial<AppConfig> = { ...patch };

    if (typeof sanitizedPatch.relayUrl === "string") {
      sanitizedPatch.relayUrl = normalizeRelayUrl(sanitizedPatch.relayUrl);
    }
    if (typeof sanitizedPatch.deviceName === "string") {
      sanitizedPatch.deviceName = sanitizedPatch.deviceName.trim().slice(0, 48) || "Windows PC";
    }

    const updated = store.updateConfig(sanitizedPatch);
    if (typeof sanitizedPatch.autoStart === "boolean") {
      applyAutoStart(updated.autoStart);
    }

    relay.updateConfig(updated);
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
    });
    lastTransferError = undefined;
    relay.forceReconnect(updated);
    updateTrayVisuals();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle("clipdrop:generate-pin", async () => {
    const cfg = store.getConfig();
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
    return { ok: true, pin: data.pin, expiresAt: data.expiresAt };
  });

  ipcMain.handle("clipdrop:send-clipboard", async () => {
    const cfg = store.getConfig();
    const img = clipboard.readImage();
    if (!img.isEmpty()) {
      try {
        const processed = processLocalClipboardSnip(img, cfg, store.getHistoryImagesDir());
        clipboardWatcher.markCurrentAsSeen(img, processed.sha256);
        store.addHistoryItem(processed.historyItem);
        const sent = relay.sendDrop(processed.uploadPng, {
          dropId: processed.dropId,
          mimeType: "image/png",
          sha256: processed.sha256,
          filename: processed.historyItem.filename,
          targetDeviceId: "all",
          source: "desktop",
        });
        lastTransferError = sent ? undefined : "Saved to History, but relay is offline";
        void broadcastSnapshot();
        return sent
          ? { ok: true, kind: "image" }
          : { ok: false, error: "Saved to History, but relay is not connected" };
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
      const sent = relay.sendDrop(processed.utf8Buffer, {
        dropId: processed.dropId,
        mimeType: "text/plain; charset=utf-8",
        sha256: processed.sha256,
        filename: "clip.txt",
        targetDeviceId: "all",
        source: "desktop",
      });
      lastTransferError = sent ? undefined : "Saved to History, but relay is offline";
      void broadcastSnapshot();
      return sent
        ? { ok: true, kind: "text" }
        : { ok: false, error: "Saved to History, but relay is not connected" };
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

  ipcMain.handle("clipdrop:clear-history", async () => {
    store.clearHistory();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle("clipdrop:pick-save-folder", async () => {
    const result = await dialog.showOpenDialog({
      title: "Select ClipDrop Save Folder",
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

  ipcMain.handle("clipdrop:quit", () => {
    isQuitting = true;
    app.quit();
  });
}
