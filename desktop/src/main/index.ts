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
  nativeImage,
  powerMonitor,
  protocol,
  screen,
  shell,
} from "electron";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ClipboardWatcher, type CapturedClipboardSnip } from "./clipboard-watcher";
import {
  isExplorerContextMenuEnabled,
  registerExplorerContextMenu,
  unregisterExplorerContextMenu,
} from "./context-menu-reg";
import { HubClient, type HubRemoteItem, type HubSyncPayload } from "./hub-client";
import {
  ClipboardHashGuard,
  createLocalTextDrop,
  processIncomingTextDrop,
  processLocalClipboardSnip,
  processStreamedFileDrop,
  recopyHistoryItemToClipboard,
} from "./image-pipeline";
import { LocalLanServer } from "./local-server";
import { MdnsResponder, getCleanMdnsHostname } from "./mdns-responder";
import { generatePairingInfo, normalizeBaseUrl, type PairingInfo } from "./pairing";
import type { DeviceInfo, RelayedDropStartMessage } from "./protocol";
import { ClipDropStore, type AppConfig, type DropHistoryItem } from "./store";
import { createTrayIcon, resolveAppIconPath } from "./tray-icon";
import { ClipDropUpdater, type UpdateState } from "./updater";

const POPOVER_WIDTH = 1280;
const POPOVER_HEIGHT = 820;
const POPOVER_MIN_WIDTH = 480;
const POPOVER_MIN_HEIGHT = 600;
const TOAST_WIDTH = 372;
const TOAST_HEIGHT = 140;

if (process.platform === "win32") {
  app.setAppUserModelId("ClipDrop");
}

// Memory optimization: eliminate Chromium's dedicated GPU process on Windows
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-direct-composition");

// Register custom protocol for safe, zero-copy local media streaming in Viewer & Photo Editor
protocol.registerSchemesAsPrivileged([
  {
    scheme: "clipdrop-media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

type HistorySourceFilter = "all" | "mobile" | "pc";

interface DropToastPayload {
  id: string;
  kind: "image" | "text" | "file";
  fromDeviceName: string;
  filename: string;
  textPreview?: string;
  thumbnailDataUrl?: string;
  copiedToClipboard: boolean;
  hasSavedFile: boolean;
}

interface AppSnapshot {
  config: AppConfig;
  connectionMode: AppConfig["connectionMode"];
  hubConnected: boolean;
  hubState?: "connected" | "reconnecting" | "offline";
  hubServerName?: string;
  hubStatusMessage?: string;
  serverRunning: boolean;
  serverPort: number;
  localUrl: string;
  lanIps: string[];
  localHostnameHint: string | null;
  mdnsActive: boolean;
  mdnsHostname: string;
  popoverPinned: boolean;
  explorerContextMenuEnabled: boolean;
  lastTransferError?: string;
  devices: DeviceInfo[];
  history: DropHistoryItem[];
  pairing: PairingInfo;
  update: UpdateState;
  appVersion: string;
}

/** Deduplicates incoming drops by dropId (2-min TTL). */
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
let viewerWindow: BrowserWindow | null = null;
let toastWindow: BrowserWindow | null = null;
let toastWindowReady = false;
let pendingToastPayload: DropToastPayload | null = null;
let store: ClipDropStore;
let localServer: LocalLanServer;
let hubClient: HubClient;
let mdnsResponder: MdnsResponder | null = null;
let clipboardWatcher: ClipboardWatcher;
let updater: ClipDropUpdater;
const hashGuard = new ClipboardHashGuard();
const dropDeduper = new DropIdDeduplicator();
let lastTransferError: string | undefined;
let isPinned = false;
let isQuitting = false;
let isAppReady = false;
const pendingSecondInstanceSends: Array<{ commandLine: string[]; workingDirectory: string }> = [];

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isIgnoredExecutableOrScript(resolvedPath: string): boolean {
  const normalized = path.resolve(resolvedPath).toLowerCase();
  const exePath = path.resolve(process.execPath).toLowerCase();
  if (normalized === exePath) return true;
  if (normalized === path.resolve(__filename).toLowerCase()) return true;
  try {
    const appPath = path.resolve(app.getAppPath()).toLowerCase();
    if (normalized === appPath) return true;
  } catch {
    // ignore before ready
  }
  return false;
}

function resolveExistingFileArg(raw: string, workingDirectory?: string): string | null {
  const cleaned = stripWrappingQuotes(raw);
  if (!cleaned) return null;
  if (cleaned.startsWith("-")) return null;
  if (/^(https?|wss?|clipdrop):/i.test(cleaned)) return null;

  const candidates = [cleaned];
  if (workingDirectory && !path.isAbsolute(cleaned)) {
    candidates.push(path.resolve(workingDirectory, cleaned));
  }

  for (const candidate of candidates) {
    try {
      const resolved = path.resolve(candidate);
      if (isIgnoredExecutableOrScript(resolved)) continue;
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return resolved;
      }
    } catch {
      // ignore invalid path syntax
    }
  }
  return null;
}

/**
 * Robustly extracts file paths from `process.argv` or Electron `second-instance` `commandLine`.
 * Handles:
 *  - `"ClipDrop.exe" --send "C:\Path With Spaces\Skjermbilde 2026-12-15 134547.png"`
 *  - `--send="C:\..."`
 *  - Chromium `second-instance` flag reordering (where `--send` is grouped with `--allow-file-access-from-files`
 *    and the positional file path is moved to the end of `commandLine`)
 *  - Unquoted paths with spaces split across tokens
 *  - Norwegian/Unicode characters and bare existing file path arguments
 */
function extractSendFilePaths(argv: string[], workingDirectory?: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();

  const addResolved = (resolved: string | null): boolean => {
    if (!resolved) return false;
    const key = process.platform === "win32" ? resolved.toLowerCase() : resolved;
    if (!seen.has(key)) {
      seen.add(key);
      found.push(resolved);
    }
    return true;
  };

  // Start at index 1 to skip the ClipDrop executable itself
  const args = argv.slice(1);

  // Pass 1: Explicit `--send=...` or `--send <path>` (including joined multi-token unquoted paths)
  for (let i = 0; i < args.length; i++) {
    const raw = stripWrappingQuotes(args[i]);
    if (raw.toLowerCase().startsWith("--send=")) {
      const val = raw.slice("--send=".length);
      addResolved(resolveExistingFileArg(val, workingDirectory));
      continue;
    }

    if (raw.toLowerCase() === "--send") {
      // Collect consecutive non-flag tokens immediately after `--send`
      const nonFlags: string[] = [];
      let j = i + 1;
      while (j < args.length) {
        const nextClean = stripWrappingQuotes(args[j]);
        if (!nextClean || nextClean.startsWith("-")) break;
        nonFlags.push(nextClean);
        j += 1;
      }

      if (nonFlags.length > 0) {
        // First try the immediate token (handles properly quoted paths with spaces & Unicode)
        if (addResolved(resolveExistingFileArg(nonFlags[0], workingDirectory))) {
          // Also check any additional file arguments if multiple were passed
          for (let k = 1; k < nonFlags.length; k++) {
            addResolved(resolveExistingFileArg(nonFlags[k], workingDirectory));
          }
        } else if (nonFlags.length > 1) {
          // Fallback: join split unquoted path tokens with spaces (e.g. `Skjermbilde 2026-12-15 134547.png`)
          for (let end = nonFlags.length; end >= 2; end--) {
            const joined = nonFlags.slice(0, end).join(" ");
            if (addResolved(resolveExistingFileArg(joined, workingDirectory))) {
              break;
            }
          }
        }
        i = j - 1;
      }
    }
  }

  // Pass 2: Fallback to any bare existing file path argument anywhere in argv
  // (Crucial on Windows because Chromium's second-instance ProcessSingleton groups `--send`
  // with internal Chromium `--flags` and moves positional file paths to the end of `commandLine`.)
  if (found.length === 0) {
    const bareTokens: string[] = [];
    for (const arg of args) {
      const cleaned = stripWrappingQuotes(arg);
      if (!cleaned || cleaned.startsWith("-")) {
        // Flush any accumulated unquoted split tokens before a flag
        if (bareTokens.length > 1) {
          addResolved(resolveExistingFileArg(bareTokens.join(" "), workingDirectory));
        }
        bareTokens.length = 0;
        continue;
      }
      if (addResolved(resolveExistingFileArg(cleaned, workingDirectory))) {
        bareTokens.length = 0;
      } else {
        bareTokens.push(cleaned);
      }
    }
    if (bareTokens.length > 1) {
      addResolved(resolveExistingFileArg(bareTokens.join(" "), workingDirectory));
    }
  }

  return found;
}

function hasSendFlagInArgv(argv: string[]): boolean {
  return argv.slice(1).some((arg) => {
    const lower = stripWrappingQuotes(arg).toLowerCase();
    return lower === "--send" || lower.startsWith("--send=");
  });
}

function showWindowsNotification(title: string, body: string, force = false): void {
  const notificationsEnabled = store ? store.getConfig().notifications : true;
  if (!force && !notificationsEnabled) return;
  if (!Notification.isSupported()) return;
  try {
    const notif = new Notification({
      title,
      body,
      silent: true,
    });
    notif.on("click", () => {
      showPopover();
    });
    notif.show();
  } catch {
    // ignore notification errors
  }
}

async function handleSendInvocation(commandLine: string[], workingDirectory?: string): Promise<boolean> {
  const sendPaths = extractSendFilePaths(commandLine, workingDirectory);
  if (sendPaths.length > 0) {
    await sendFilesFromPaths(sendPaths, true);
    return true;
  }
  if (hasSendFlagInArgv(commandLine)) {
    lastTransferError = "Send to ClipDrop could not find the selected file on disk.";
    void broadcastSnapshot();
    showWindowsNotification("ClipDrop — Send Failed", lastTransferError, true);
    return true;
  }
  return false;
}

function syncClipboardWatcherState(cfg: AppConfig): void {
  if (!clipboardWatcher) return;
  if (cfg.autoSyncClipboard === true) {
    clipboardWatcher.start();
  } else {
    clipboardWatcher.stop();
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, commandLine, workingDirectory) => {
    if (!isAppReady) {
      pendingSecondInstanceSends.push({ commandLine, workingDirectory });
      return;
    }
    void handleSendInvocation(commandLine, workingDirectory).then((handled) => {
      if (!handled) {
        showPopover();
      }
    });
  });

  app.whenReady().then(async () => {
    store = new ClipDropStore();

    // Serve local history images safely via clipdrop-media://history/<dropId>
    // Avoids file:// restrictions, Windows path/Unicode quirks, and Blob URL revocation races.
    protocol.handle("clipdrop-media", (request) => {
      try {
        const parsed = new URL(request.url);
        const rawId = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
        const item = store.findHistoryItem(rawId);
        if (!item) {
          return new Response("Not Found", { status: 404 });
        }
        const candidates = [item.localFilePath, item.savedPath].filter(
          (p): p is string => Boolean(p && fs.existsSync(p)),
        );
        if (candidates.length === 0) {
          return new Response("File Not Found", { status: 404 });
        }
        const buf = fs.readFileSync(candidates[0]);
        const mimeType =
          buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
            ? "image/jpeg"
            : buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
              ? "image/png"
              : buf.length >= 12 &&
                  buf.subarray(0, 4).toString("ascii") === "RIFF" &&
                  buf.subarray(8, 12).toString("ascii") === "WEBP"
                ? "image/webp"
                : buf.length >= 6 && buf.subarray(0, 3).toString("ascii") === "GIF"
                  ? "image/gif"
                  : item.mimeType || "image/png";
        return new Response(buf, {
          status: 200,
          headers: {
            "Content-Type": mimeType,
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*",
          },
        });
      } catch {
        return new Response("Internal Error", { status: 500 });
      }
    });
    localServer = new LocalLanServer(
      store.getConfig(),
      {
        onIncomingStreamedFile: (tempFilePath, sha256, byteLength, meta) =>
          processIncomingStreamedFileUnified(tempFilePath, sha256, byteLength, meta),
        onIncomingText: (textBytes, meta) => processIncomingTextUnified(textBytes, meta),
        getHistory: () => store.getHistory(),
        findHistoryItem: (id) => store.findHistoryItem(id),
        deleteHistoryItems: async (ids) => {
          store.deleteHistoryItems(ids);
          void broadcastSnapshot();
        },
        clearUnpinnedHistory: async () => {
          const before = store.getHistory();
          const kept = store.clearHistory();
          void broadcastSnapshot();
          return {
            removedCount: Math.max(0, before.length - kept.length),
            keptPinnedCount: kept.length,
          };
        },
        togglePinHistoryItem: async (id) => {
          store.togglePinHistoryItem(id);
          void broadcastSnapshot();
          return store.findHistoryItem(id);
        },
        getKnownDevices: () =>
          store.getKnownDevices().map((k) => ({
            deviceId: k.deviceId,
            deviceName: k.deviceName,
            role: k.role,
            platform: k.platform,
            paused: false,
            connectedAt: k.firstPairedAt,
            lastSeenAt: k.lastSeenAt,
            online: false,
          })),
        onDeviceSeen: (dev) => {
          store.upsertKnownDevice({
            deviceId: dev.deviceId,
            deviceName: dev.deviceName,
            role: dev.role,
            platform: dev.platform,
            lastSeenAt: dev.lastSeenAt,
          });
        },
      },
      app.getVersion(),
    );
    localServer.on("presence", () => {
      updateTrayVisuals();
      void broadcastSnapshot();
    });

    hubClient = new HubClient();
    hubClient.on("status", () => {
      updateTrayVisuals();
      void broadcastSnapshot();
    });
    hubClient.on("presence", () => {
      updateTrayVisuals();
      void broadcastSnapshot();
    });
    hubClient.on("item_added", (remote: HubRemoteItem) => {
      void handleIncomingHubItem(remote, { notify: true, applyAutoActions: true });
    });
    hubClient.on("sync", (payload: HubSyncPayload) => {
      void handleHubSync(payload);
    });
    hubClient.on("item_deleted", (ids: string[]) => {
      if (ids.length > 0) {
        store.deleteHistoryItems(ids);
        void broadcastSnapshot();
      }
    });

    await applyConnectionMode(store.getConfig());

    clipboardWatcher = new ClipboardWatcher(hashGuard, (snip) => {
      handleLocalClipboardSnip(snip);
    });
    updater = new ClipDropUpdater(() => {
      void broadcastSnapshot();
    });

    applyAutoStart(store.getConfig().autoStart);
    createSystemTray();
    wirePowerMonitor();
    registerIpcHandlers();

    syncClipboardWatcherState(store.getConfig());
    updater.start();
    updateTrayVisuals();
    isAppReady = true;

    // Drain any second-instance sends that arrived before app.whenReady() completed
    if (pendingSecondInstanceSends.length > 0) {
      const queued = pendingSecondInstanceSends.splice(0, pendingSecondInstanceSends.length);
      void (async () => {
        for (const item of queued) {
          await handleSendInvocation(item.commandLine, item.workingDirectory);
        }
      })();
    }

    // Handle Windows Explorer "Send to ClipDrop" cold launch (--send <filepath> or bare file path)
    const coldSendPaths = extractSendFilePaths(process.argv, process.cwd());
    const hasColdSend = hasSendFlagInArgv(process.argv);
    if (coldSendPaths.length > 0 || hasColdSend) {
      void handleSendInvocation(process.argv, process.cwd());
    } else if (!store.getConfig().setupCompleted || !store.getConfig().startMinimized) {
      // Open First-Run Setup Wizard automatically on brand-new installs (or if startMinimized is OFF)
      // When startMinimized is ON, skip creating BrowserWindow at boot to keep idle RAM minimal.
      setTimeout(() => showPopover(), 300);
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
    if (toastWindow && !toastWindow.isDestroyed()) {
      toastWindow.destroy();
      toastWindow = null;
    }
    updater?.stop();
    clipboardWatcher?.stop();
    hubClient?.stop();
    mdnsResponder?.stop();
    void localServer?.stop();
  });
}

function savePopoverWindowBounds(): void {
  if (!popoverWindow || popoverWindow.isDestroyed()) return;
  try {
    const isMax = popoverWindow.isMaximized();
    const bounds = isMax ? popoverWindow.getNormalBounds() : popoverWindow.getBounds();
    store.updateConfig({
      lastWindowX: bounds.x,
      lastWindowY: bounds.y,
      lastWindowWidth: bounds.width,
      lastWindowHeight: bounds.height,
      lastWindowMaximized: isMax,
    });
  } catch {
    // ignore if window bounds unavailable
  }
}

function destroyPopoverWindow(): void {
  if (popoverWindow && !popoverWindow.isDestroyed()) {
    savePopoverWindowBounds();
    popoverWindow.destroy();
  }
  popoverWindow = null;
  updateTrayVisuals();
}

function createPopoverWindow(showWhenReady = false): void {
  if (popoverWindow && !popoverWindow.isDestroyed()) {
    if (showWhenReady) showPopover();
    return;
  }

  const cfg = store.getConfig();
  isPinned = Boolean(cfg.alwaysOnTop);
  const iconPath = resolveAppIconPath() || undefined;
  const initWidth = Math.max(POPOVER_MIN_WIDTH, cfg.lastWindowWidth || POPOVER_WIDTH);
  const initHeight = Math.max(POPOVER_MIN_HEIGHT, cfg.lastWindowHeight || POPOVER_HEIGHT);

  const win = new BrowserWindow({
    width: initWidth,
    height: initHeight,
    minWidth: POPOVER_MIN_WIDTH,
    minHeight: POPOVER_MIN_HEIGHT,
    center: true,
    show: false,
    frame: false,
    resizable: true,
    movable: true,
    minimizable: true,
    maximizable: true,
    fullscreenable: true,
    skipTaskbar: false,
    alwaysOnTop: isPinned,
    title: "ClipDrop",
    icon: iconPath,
    backgroundColor: "#0b0f17",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  popoverWindow = win;

  // Restore saved desktop bounds if visible on a connected display, otherwise center
  positionWindowInitial();

  let boundsSaveTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleBoundsSave = () => {
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(() => {
      savePopoverWindowBounds();
    }, 250);
  };
  win.on("moved", scheduleBoundsSave);
  win.on("resized", scheduleBoundsSave);
  win.on("maximize", scheduleBoundsSave);
  win.on("unmaximize", scheduleBoundsSave);

  if (showWhenReady) {
    win.once("ready-to-show", () => {
      if (!popoverWindow || popoverWindow !== win || win.isDestroyed()) return;
      if (store.getConfig().lastWindowMaximized) {
        win.maximize();
      }
      win.show();
      win.focus();
      win.moveTop();
      void broadcastSnapshot();
    });
  }

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(path.join(__dirname, "../renderer/index.html"));
  }

  // Low-RAM Tray Mode: destroy renderer window on close to reclaim Chromium RAM
  win.on("close", (e) => {
    if (!isQuitting) {
      e.preventDefault();
      if (store.getConfig().lowRamTrayMode !== false) {
        destroyPopoverWindow();
      } else {
        savePopoverWindowBounds();
        win.hide();
      }
    }
  });

  win.on("closed", () => {
    if (popoverWindow === win) {
      popoverWindow = null;
      updateTrayVisuals();
    }
  });
}

function positionWindowInitial(): void {
  if (!popoverWindow) return;
  const cfg = store.getConfig();
  const w = Math.max(POPOVER_MIN_WIDTH, cfg.lastWindowWidth || POPOVER_WIDTH);
  const h = Math.max(POPOVER_MIN_HEIGHT, cfg.lastWindowHeight || POPOVER_HEIGHT);
  if (typeof cfg.lastWindowX === "number" && typeof cfg.lastWindowY === "number") {
    const displays = screen.getAllDisplays();
    const visible = displays.some((d) => {
      const wa = d.workArea;
      return (
        cfg.lastWindowX! >= wa.x - w + 80 &&
        cfg.lastWindowX! <= wa.x + wa.width - 80 &&
        cfg.lastWindowY! >= wa.y - 20 &&
        cfg.lastWindowY! <= wa.y + wa.height - 80
      );
    });
    if (visible) {
      popoverWindow.setBounds({ x: cfg.lastWindowX, y: cfg.lastWindowY, width: w, height: h }, false);
      return;
    }
  }
  popoverWindow.center();
}

function positionToastWindow(): void {
  if (!toastWindow || toastWindow.isDestroyed()) return;
  const display = screen.getPrimaryDisplay();
  const wa = display.workArea;
  const x = Math.round(wa.x + wa.width - TOAST_WIDTH - 14);
  const y = Math.round(wa.y + wa.height - TOAST_HEIGHT - 14);
  toastWindow.setBounds({ x, y, width: TOAST_WIDTH, height: TOAST_HEIGHT }, false);
}

function showDropToast(payload: DropToastPayload): void {
  pendingToastPayload = payload;

  if (toastWindow && !toastWindow.isDestroyed()) {
    positionToastWindow();
    if (toastWindowReady) {
      toastWindow.webContents.send("clipdrop:toast-show", payload);
      toastWindow.setAlwaysOnTop(true, "screen-saver");
      toastWindow.showInactive();
    }
    return;
  }

  toastWindowReady = false;
  toastWindow = new BrowserWindow({
    width: TOAST_WIDTH,
    height: TOAST_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    focusable: false,
    skipTaskbar: true,
    title: "ClipDrop Notification",
    icon: resolveAppIconPath() || undefined,
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  positionToastWindow();

  toastWindow.webContents.once("did-finish-load", () => {
    toastWindowReady = true;
    if (!toastWindow || toastWindow.isDestroyed() || !pendingToastPayload) return;
    positionToastWindow();
    toastWindow.webContents.send("clipdrop:toast-show", pendingToastPayload);
    toastWindow.setAlwaysOnTop(true, "screen-saver");
    toastWindow.showInactive();
  });

  toastWindow.on("closed", () => {
    toastWindow = null;
    toastWindowReady = false;
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void toastWindow.loadURL(`${devServerUrl}#toast`);
  } else {
    const indexPath = path.join(__dirname, "../renderer/index.html");
    void toastWindow.loadFile(indexPath, { hash: "toast" });
  }
}

function dismissToastWindow(): void {
  pendingToastPayload = null;
  if (toastWindow && !toastWindow.isDestroyed()) {
    toastWindow.destroy();
  }
  toastWindow = null;
  toastWindowReady = false;
}

function openViewerWindow(dropId: string, filter: HistorySourceFilter = "all"): void {
  const selectPayload = { dropId, filter };
  if (viewerWindow && !viewerWindow.isDestroyed()) {
    viewerWindow.webContents.send("clipdrop:viewer-select", selectPayload);
    if (viewerWindow.isMinimized()) viewerWindow.restore();
    viewerWindow.show();
    viewerWindow.focus();
    viewerWindow.moveTop();
    return;
  }

  viewerWindow = new BrowserWindow({
    width: 980,
    height: 740,
    minWidth: 640,
    minHeight: 480,
    center: true,
    show: false,
    frame: false,
    icon: resolveAppIconPath() || undefined,
    backgroundColor: "#0a0e16",
    title: "ClipDrop Viewer",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  viewerWindow.webContents.on(
    "did-fail-load",
    (_event, errorCode, errorDescription, validatedURL) => {
      console.error("[ClipDrop Viewer] did-fail-load:", errorCode, errorDescription, validatedURL);
      lastTransferError = `Viewer failed to load (${errorCode}): ${errorDescription}`;
      void broadcastSnapshot();
    },
  );

  viewerWindow.webContents.once("did-finish-load", () => {
    if (!viewerWindow || viewerWindow.isDestroyed()) return;
    viewerWindow.webContents.send("clipdrop:viewer-select", selectPayload);
    viewerWindow.center();
    viewerWindow.show();
    viewerWindow.focus();
    viewerWindow.moveTop();
  });

  const devServerUrl = process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void viewerWindow.loadURL(
      `${devServerUrl}#viewer?id=${encodeURIComponent(dropId)}&filter=${encodeURIComponent(filter)}`,
    );
  } else {
    const indexPath = path.join(__dirname, "../renderer/index.html");
    void viewerWindow.loadFile(indexPath, { hash: "viewer" });
  }

  viewerWindow.on("closed", () => {
    viewerWindow = null;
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
        store.updateConfig({ paused: item.checked });
        updateTrayVisuals();
        void broadcastSnapshot();
      },
    },
    {
      label: "Auto-Sync Clipboard (Off by Default)",
      type: "checkbox",
      checked: Boolean(cfg.autoSyncClipboard),
      click: (item) => {
        const updated = store.updateConfig({ autoSyncClipboard: item.checked });
        syncClipboardWatcherState(updated);
        void broadcastSnapshot();
      },
    },
    { type: "separator" },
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
  if (popoverWindow && !popoverWindow.isDestroyed() && popoverWindow.isVisible()) {
    destroyPopoverWindow();
  } else {
    showPopover();
  }
}

function showPopover(): void {
  if (!popoverWindow || popoverWindow.isDestroyed()) {
    createPopoverWindow(true);
    return;
  }
  if (popoverWindow.isMinimized()) {
    popoverWindow.restore();
  }
  popoverWindow.show();
  popoverWindow.focus();
  popoverWindow.moveTop();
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
  const localUrl = localServer?.getLocalUrl();
  const onlineCount = getMergedDevices().filter((d) => d.online).length;

  if (cfg.paused) {
    tray.setImage(createTrayIcon("paused"));
    tray.setToolTip("ClipDrop — Sync Paused");
  } else if (cfg.connectionMode === "client") {
    if (hubClient?.isConnected()) {
      tray.setImage(createTrayIcon("online"));
      tray.setToolTip(`ClipDrop — Connected to Hub (${onlineCount} online)`);
    } else {
      tray.setImage(createTrayIcon("offline"));
      tray.setToolTip(`ClipDrop — Client Mode (${hubClient?.getStatusMessage() || "Not paired"})`);
    }
  } else if (localUrl) {
    tray.setImage(createTrayIcon("online"));
    tray.setToolTip(`ClipDrop — Local Server Ready (${onlineCount} online)`);
  } else {
    tray.setImage(createTrayIcon("offline"));
    tray.setToolTip("ClipDrop — Starting Local Server…");
  }
}

async function applyConnectionMode(cfg: AppConfig): Promise<void> {
  if (cfg.connectionMode === "client") {
    if (mdnsResponder) {
      mdnsResponder.stop();
      mdnsResponder = null;
    }
    await localServer.stop();
    if (cfg.remoteServerUrl && cfg.remoteDeviceToken) {
      hubClient.start(cfg.remoteServerUrl, cfg.remoteDeviceToken, cfg.hubLastSeq || 0);
    } else {
      hubClient.stop();
    }
  } else {
    hubClient.stop();
    await localServer.start(cfg.serverPort);
    if (!mdnsResponder) {
      mdnsResponder = new MdnsResponder();
      await mdnsResponder.start();
    }
  }
}

async function handleIncomingHubItem(
  remote: HubRemoteItem,
  opts?: { notify?: boolean; applyAutoActions?: boolean; isSyncHydration?: boolean },
): Promise<DropHistoryItem | undefined> {
  const cfg = store.getConfig();
  if (cfg.paused && !opts?.isSyncHydration) return undefined;
  if (
    !opts?.isSyncHydration &&
    remote.fromDeviceId &&
    cfg.remoteDeviceId &&
    remote.fromDeviceId === cfg.remoteDeviceId
  ) {
    return undefined;
  }
  const transferId = (remote.transferId || remote.id || "").trim();
  const existing = store.findHistoryItem(remote.id) || (transferId ? store.findHistoryByTransferId(transferId) : undefined);
  if (existing) return existing;

  const isFromSelf = Boolean(remote.fromDeviceId && cfg.remoteDeviceId && remote.fromDeviceId === cfg.remoteDeviceId);
  const meta: RelayedDropStartMessage = {
    type: "drop:start",
    dropId: remote.id,
    transferId: transferId || undefined,
    filename: remote.filename || "clipdrop-file",
    mimeType: remote.mimeType || "application/octet-stream",
    byteLength: remote.byteLength || 0,
    totalChunks: 1,
    sha256: remote.sha256 || "",
    fromDeviceId: remote.fromDeviceId || "hub",
    fromDeviceName: remote.fromDeviceName || "Remote Device",
    source: isFromSelf ? "desktop" : "mobile",
    createdAt: remote.createdAt || Date.now(),
  };

  const applyAutoActions = opts?.applyAutoActions !== false && !isFromSelf;
  const shouldNotify = opts?.notify !== false && !isFromSelf;

  if (remote.kind === "text") {
    if (applyAutoActions) {
      const res = await processIncomingTextUnified(Buffer.from(remote.textContent || "", "utf8"), meta);
      if (remote.seq) {
        store.updateConfig({ hubLastSeq: Math.max(cfg.hubLastSeq || 0, remote.seq) });
        void hubClient.sendAck(remote.seq, [remote.id]);
      }
      return res.item;
    }
    const item: DropHistoryItem = {
      id: remote.id,
      transferId: transferId || undefined,
      kind: "text",
      textContent: remote.textContent || "",
      filename: remote.filename || "clip.txt",
      mimeType: "text/plain; charset=utf-8",
      width: 0,
      height: 0,
      byteLength: remote.byteLength || Buffer.byteLength(remote.textContent || "", "utf8"),
      sha256: remote.sha256 || "",
      fromDeviceName: remote.fromDeviceName || "Remote Device",
      source: isFromSelf ? "desktop" : "mobile",
      targetDeviceIds: remote.targetDeviceIds || null,
      targetDeviceNames: remote.targetDeviceNames || [],
      createdAt: remote.createdAt || Date.now(),
      localFilePath: "",
      thumbnailDataUrl: "",
    };
    store.addHistoryItem(item);
    if (shouldNotify) showDropNotification(cfg, item.fromDeviceName, "text", item, false);
    void broadcastSnapshot();
    return item;
  }

  // If this is a missed item with auto-actions enabled, download full-res file & run full pipeline
  if (applyAutoActions) {
    const tmpDir = path.join(os.tmpdir(), "clipdrop-hub-dl");
    fs.mkdirSync(tmpDir, { recursive: true });
    const tmpPath = path.join(tmpDir, `hub_${crypto.randomUUID()}.tmp`);
    try {
      const ok = await hubClient.downloadFileToPath(
        remote.fileUrl || `/api/files/${encodeURIComponent(remote.id)}`,
        tmpPath,
      );
      if (!ok || !fs.existsSync(tmpPath)) return undefined;
      const stat = fs.statSync(tmpPath);
      const sha256 =
        remote.sha256 ||
        crypto.createHash("sha256").update(fs.readFileSync(tmpPath)).digest("hex");
      const res = await processIncomingStreamedFileUnified(tmpPath, sha256, stat.size, meta);
      if (remote.seq) {
        store.updateConfig({ hubLastSeq: Math.max(cfg.hubLastSeq || 0, remote.seq) });
        void hubClient.sendAck(remote.seq, [remote.id]);
      }
      return res.item;
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      return undefined;
    }
  }

  // Lightweight feed hydration: cache thumbnail & local file without overwriting clipboard or spamming notifications
  const thumbDataUrl =
    remote.kind === "image" && (remote.thumbUrl || remote.fileUrl)
      ? await hubClient.fetchThumbnailDataUrl(remote.thumbUrl || remote.fileUrl || "")
      : "";
  let localFilePath = "";
  if (remote.fileUrl) {
    const safeId = remote.id.replace(/[^a-zA-Z0-9_-]/g, "");
    const rawExt = path.extname(remote.filename || "").replace(/[^a-zA-Z0-9.]/g, "").slice(0, 10) || ".bin";
    const dest = path.join(store.getHistoryImagesDir(), `${safeId}${rawExt}`);
    if (fs.existsSync(dest)) {
      localFilePath = dest;
    } else {
      const ok = await hubClient.downloadFileToPath(remote.fileUrl, dest);
      if (ok) localFilePath = dest;
    }
  }
  const hydrated: DropHistoryItem = {
    id: remote.id,
    transferId: transferId || undefined,
    kind: remote.kind === "image" ? "image" : "file",
    category: remote.kind === "image" ? "Photos" : "Files",
    filename: remote.filename || "clipdrop-file",
    mimeType: remote.mimeType || "application/octet-stream",
    width: 0,
    height: 0,
    byteLength: remote.byteLength || 0,
    sha256: remote.sha256 || "",
    fromDeviceName: remote.fromDeviceName || "Remote Device",
    source: isFromSelf ? "desktop" : "mobile",
    targetDeviceIds: remote.targetDeviceIds || null,
    targetDeviceNames: remote.targetDeviceNames || [],
    createdAt: remote.createdAt || Date.now(),
    localFilePath,
    thumbnailDataUrl: thumbDataUrl,
  };
  store.addHistoryItem(hydrated);
  if (shouldNotify) {
    showDropNotification(cfg, hydrated.fromDeviceName, hydrated.kind === "image" ? "image" : "file", hydrated, false);
  }
  void broadcastSnapshot();
  return hydrated;
}

async function handleHubSync(payload: HubSyncPayload): Promise<void> {
  const cfg = store.getConfig();
  if (cfg.connectionMode !== "client") return;

  // 1. Reconcile deletions & clear stale Local-Server-Mode items
  const activeIds = new Set(payload.items.map((it) => it.id));
  store.pruneHistoryNotIn(activeIds);

  // 2. Hydrate any missing workspace items (oldest-first so newest lands on top)
  const missedIds = new Set(payload.missedItems.map((m) => m.id));
  const nonMissedAsc = payload.items
    .filter((it) => !missedIds.has(it.id))
    .slice()
    .reverse();
  for (const item of nonMissedAsc) {
    if (!store.findHistoryItem(item.id)) {
      await handleIncomingHubItem(item, { notify: false, applyAutoActions: false, isSyncHydration: true });
    }
  }

  // 3. Process missed items chronologically; apply auto-save/clipboard cleanly to newest missed item
  const missed = payload.missedItems || [];
  if (missed.length > 0) {
    const individualNotifications = missed.length <= 3;
    for (let i = 0; i < missed.length; i++) {
      const m = missed[i];
      const isNewest = i === missed.length - 1;
      await handleIncomingHubItem(m, {
        notify: individualNotifications,
        applyAutoActions: isNewest,
        isSyncHydration: true,
      });
    }
    if (!individualNotifications && cfg.notifications) {
      showWindowsNotification(
        "ClipDrop",
        `${missed.length} new items arrived while offline`,
      );
    }
  }

  // 4. Persist hubLastSeq & send delivery ack back to server
  const nextSeq = Math.max(cfg.hubLastSeq || 0, payload.latestSeq || 0);
  if (nextSeq > (cfg.hubLastSeq || 0)) {
    store.updateConfig({ hubLastSeq: nextSeq });
  }
  await hubClient.sendAck(nextSeq, missed.map((m) => m.id));
  void broadcastSnapshot();
}

function getMergedDevices(): DeviceInfo[] {
  const cfg = store.getConfig();
  const now = Date.now();
  const byId = new Map<string, DeviceInfo>();
  byId.set(cfg.deviceId, {
    deviceId: cfg.deviceId,
    deviceName: cfg.deviceName,
    role: "desktop",
    platform: "windows",
    paused: cfg.paused,
    connectedAt: now,
    lastSeenAt: now,
    online: true,
  });
  if (cfg.connectionMode === "client") {
    for (const d of hubClient?.getDevices() ?? []) {
      if (cfg.remoteDeviceId && d.deviceId === cfg.remoteDeviceId) continue;
      byId.set(d.deviceId, d);
    }
    return Array.from(byId.values());
  }
  for (const d of localServer?.getConnectedDevices() ?? []) {
    byId.set(d.deviceId, { ...d, online: true });
  }
  for (const k of store.getKnownDevices()) {
    if (!byId.has(k.deviceId)) {
      byId.set(k.deviceId, {
        deviceId: k.deviceId,
        deviceName: k.deviceName,
        role: k.role,
        platform: k.platform,
        paused: false,
        connectedAt: k.firstPairedAt,
        lastSeenAt: k.lastSeenAt,
        online: false,
      });
    }
  }
  return Array.from(byId.values());
}

const DUPLICATE_SIGNATURE_WINDOW_MS = 3_000;
const recentDropSignatures = new Map<string, number>();

function isDuplicateSignature(fromDeviceName: string, filename: string, byteLength: number): boolean {
  const nowMs = Date.now();
  const sigKey = `${(fromDeviceName || "").toLowerCase()}|${(filename || "").toLowerCase()}|${byteLength}`;
  for (const [k, ts] of recentDropSignatures) {
    if (nowMs - ts > DUPLICATE_SIGNATURE_WINDOW_MS) recentDropSignatures.delete(k);
  }
  const prev = recentDropSignatures.get(sigKey);
  if (prev !== undefined && nowMs - prev <= DUPLICATE_SIGNATURE_WINDOW_MS) {
    return true;
  }
  recentDropSignatures.set(sigKey, nowMs);
  return false;
}

async function processIncomingStreamedFileUnified(
  tempFilePath: string,
  sha256: string,
  byteLength: number,
  meta: RelayedDropStartMessage,
): Promise<{ ok: boolean; item?: DropHistoryItem; deduplicated?: boolean; error?: string }> {
  const cfg = store.getConfig();
  if (cfg.paused) {
    return { ok: false, error: "Receiver is paused" };
  }

  const transferId = (meta.transferId || meta.dropId || "").trim();
  const existingByTx = transferId ? store.findHistoryByTransferId(transferId) : undefined;
  if (existingByTx || dropDeduper.checkAndMark(meta.dropId)) {
    try {
      if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
    } catch {
      // ignore
    }
    return { ok: true, item: existingByTx, deduplicated: true };
  }

  if (isDuplicateSignature(meta.fromDeviceName || "", meta.filename || "", byteLength)) {
    try {
      if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
    } catch {
      // ignore
    }
    const recent = store.getHistory()[0];
    return { ok: true, item: recent, deduplicated: true };
  }

  try {
    clipboardWatcher.suppressFor(1500);
    const result = await processStreamedFileDrop(
      tempFilePath,
      sha256,
      byteLength,
      meta,
      cfg,
      store.getHistoryImagesDir(),
      hashGuard,
    );
    if (result.copiedToClipboard) {
      clipboardWatcher.syncAfterProgrammaticWrite(1500);
    }
    lastTransferError = undefined;
    store.addHistoryItem(result.historyItem);
    showDropNotification(
      cfg,
      result.historyItem.fromDeviceName,
      result.historyItem.kind === "file" ? "file" : "image",
      result.historyItem,
      result.copiedToClipboard,
    );
    void broadcastSnapshot();
    return { ok: true, item: result.historyItem };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save upload";
    lastTransferError = `Incoming upload failed: ${message}`;
    void broadcastSnapshot();
    return { ok: false, error: message };
  }
}

async function processIncomingTextUnified(
  textBytes: Buffer,
  meta: RelayedDropStartMessage,
): Promise<{ ok: boolean; item?: DropHistoryItem; deduplicated?: boolean; error?: string }> {
  const cfg = store.getConfig();
  if (cfg.paused) {
    return { ok: false, error: "Receiver is paused" };
  }

  const transferId = (meta.transferId || meta.dropId || "").trim();
  const existingByTx = transferId ? store.findHistoryByTransferId(transferId) : undefined;
  if (existingByTx || dropDeduper.checkAndMark(meta.dropId)) {
    return { ok: true, item: existingByTx, deduplicated: true };
  }

  if (isDuplicateSignature(meta.fromDeviceName || "", meta.filename || "clip.txt", textBytes.byteLength)) {
    return { ok: true, item: store.getHistory()[0], deduplicated: true };
  }

  try {
    const historyItem: DropHistoryItem = {
      ...processIncomingTextDrop(textBytes, meta, hashGuard),
      transferId: transferId || undefined,
    };
    lastTransferError = undefined;
    store.addHistoryItem(historyItem);
    showDropNotification(cfg, historyItem.fromDeviceName, "text", historyItem, true);
    void broadcastSnapshot();
    return { ok: true, item: historyItem };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to process text";
    lastTransferError = `Incoming text failed: ${message}`;
    void broadcastSnapshot();
    return { ok: false, error: message };
  }
}

function showDropNotification(
  cfg: AppConfig,
  fromDeviceName: string,
  kind: "image" | "text" | "file",
  item?: DropHistoryItem,
  copiedToClipboard = false,
): void {
  if (!cfg.notifications || !item) return;
  const targetPath =
    item.savedPath && fs.existsSync(item.savedPath) ? item.savedPath : item.localFilePath;
  showDropToast({
    id: item.id,
    kind,
    fromDeviceName,
    filename: item.filename,
    textPreview: item.textContent ? item.textContent.slice(0, 120) : undefined,
    thumbnailDataUrl: kind === "image" ? item.thumbnailDataUrl : undefined,
    copiedToClipboard,
    hasSavedFile: Boolean(targetPath && fs.existsSync(targetPath)),
  });
}

function emitTransferProgress(payload: {
  active: boolean;
  current: number;
  total: number;
  filename: string;
  percent: number;
}): void {
  if (popoverWindow && !popoverWindow.isDestroyed()) {
    popoverWindow.webContents.send("clipdrop:transfer-progress", payload);
  }
}

function guessMimeFromPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".heic": "image/heic",
    ".pdf": "application/pdf",
    ".zip": "application/zip",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/plain; charset=utf-8",
    ".json": "application/json",
  };
  return map[ext] || "application/octet-stream";
}

function resolveTargetDeviceNames(targetDeviceIds?: string[] | null): string[] {
  if (!Array.isArray(targetDeviceIds) || targetDeviceIds.length === 0) return [];
  const all = getMergedDevices();
  const byId = new Map(all.map((d) => [d.deviceId, d.deviceName]));
  const names: string[] = [];
  for (const id of targetDeviceIds) {
    const n = byId.get(id);
    if (n && !names.includes(n)) names.push(n);
  }
  return names;
}

async function sendFilesFromPaths(
  filePaths: string[],
  notifyOnComplete = false,
  targetDeviceIds?: string[] | null,
): Promise<{ ok: boolean; sentCount: number; error?: string }> {
  const validPaths = filePaths
    .map((p) => stripWrappingQuotes(p))
    .filter((p) => {
      try {
        return Boolean(p) && fs.existsSync(p) && fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });
  if (validPaths.length === 0) {
    const errMsg = "No valid files found to send";
    lastTransferError = errMsg;
    void broadcastSnapshot();
    if (notifyOnComplete) {
      showWindowsNotification("ClipDrop — Send Failed", errMsg, true);
    }
    return { ok: false, sentCount: 0, error: errMsg };
  }

  const cfg = store.getConfig();
  let sentCount = 0;
  let deliveredCount = 0;
  const errors: string[] = [];

  for (let i = 0; i < validPaths.length; i++) {
    const filePath = validPaths[i];
    const filename = path.basename(filePath);
    emitTransferProgress({
      active: true,
      current: i + 1,
      total: validPaths.length,
      filename,
      percent: Math.round((i / validPaths.length) * 100),
    });

    try {
      const rawBytes = fs.readFileSync(filePath);
      const mimeType = guessMimeFromPath(filePath);
      const dropId = crypto.randomUUID();
      const sha256 = crypto.createHash("sha256").update(rawBytes).digest("hex");

      let historyItem: DropHistoryItem | null = null;
      if (mimeType.startsWith("image/")) {
        const img = nativeImage.createFromBuffer(rawBytes);
        if (!img.isEmpty()) {
          const size = img.getSize();
          const thumbW = Math.min(260, Math.max(1, size.width));
          const thumbImg = size.width > thumbW ? img.resize({ width: thumbW }) : img;
          const safeId = dropId.replace(/[^a-zA-Z0-9_-]/g, "");
          const rawExt = path.extname(filename).replace(/[^a-zA-Z0-9.]/g, "").slice(0, 10) || ".png";
          const localFilePath = path.join(store.getHistoryImagesDir(), `${safeId}${rawExt}`);
          fs.writeFileSync(localFilePath, rawBytes);
          historyItem = {
            id: dropId,
            kind: "image",
            category: "Photos",
            filename,
            mimeType,
            width: size.width,
            height: size.height,
            byteLength: rawBytes.byteLength,
            sha256,
            fromDeviceName: cfg.deviceName,
            source: "desktop",
            createdAt: Date.now(),
            savedPath: filePath,
            localFilePath,
            thumbnailDataUrl: `data:image/jpeg;base64,${thumbImg.toJPEG(82).toString("base64")}`,
          };
        }
      }
      if (!historyItem) {
        historyItem = {
          id: dropId,
          kind: "file",
          category: "Files",
          filename,
          mimeType,
          width: 0,
          height: 0,
          byteLength: rawBytes.byteLength,
          sha256,
          fromDeviceName: cfg.deviceName,
          source: "desktop",
          createdAt: Date.now(),
          savedPath: filePath,
          localFilePath: filePath,
          thumbnailDataUrl: "",
        };
      }

      const cleanTargets =
        Array.isArray(targetDeviceIds) && targetDeviceIds.length > 0 ? targetDeviceIds : null;
      const targetNames = resolveTargetDeviceNames(cleanTargets);
      historyItem.targetDeviceIds = cleanTargets;
      historyItem.targetDeviceNames = targetNames;

      store.addHistoryItem(historyItem);
      if (cfg.connectionMode === "client") {
        const upRes = await hubClient.uploadFile(
          filePath,
          cfg.deviceName,
          mimeType,
          historyItem.id,
          cleanTargets,
        );
        if (!upRes.ok) {
          throw new Error(upRes.error || "Hub upload failed");
        }
      } else {
        localServer.broadcastItemAdded(historyItem, cleanTargets);
      }
      deliveredCount += 1;
      sentCount += 1;
      emitTransferProgress({
        active: true,
        current: i + 1,
        total: validPaths.length,
        filename,
        percent: Math.round(((i + 1) / validPaths.length) * 100),
      });
    } catch (err) {
      const msg =
        err instanceof Error ? `Failed to send ${filename}: ${err.message}` : `Failed to send ${filename}`;
      errors.push(msg);
      lastTransferError = msg;
    }
  }

  emitTransferProgress({
    active: false,
    current: validPaths.length,
    total: validPaths.length,
    filename: "",
    percent: 100,
  });

  let finalError: string | undefined;
  if (errors.length > 0 && sentCount === 0) {
    finalError = errors[0];
    lastTransferError = finalError;
  } else {
    lastTransferError = undefined;
  }

  void broadcastSnapshot();

  if (notifyOnComplete) {
    if (finalError) {
      showWindowsNotification("ClipDrop — Send Issue", finalError, true);
    } else if (deliveredCount > 0) {
      const itemLabel =
        deliveredCount === 1 ? path.basename(validPaths[0]) : `${deliveredCount} files`;
      showWindowsNotification("ClipDrop", `Added ${itemLabel} to Local Feed ✓`, true);
    }
  }

  return { ok: deliveredCount > 0, sentCount: deliveredCount, error: finalError };
}

function handleLocalClipboardSnip(snip: CapturedClipboardSnip): void {
  const cfg = store.getConfig();
  // Strict opt-in guard: never capture, record, notify, or send when autoSyncClipboard is OFF
  if (!cfg.autoSyncClipboard) return;
  try {
    const processed = processLocalClipboardSnip(snip.image, cfg, store.getHistoryImagesDir());
    lastTransferError = undefined;
    store.addHistoryItem(processed.historyItem);

    if (!cfg.paused && cfg.autoSyncClipboard) {
      localServer.broadcastItemAdded(processed.historyItem);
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
    updateTrayVisuals();
  });

  powerMonitor.on("resume", () => {
    clipboardWatcher.setSuspended(false);
    const cfg = store.getConfig();
    if (cfg.connectionMode === "client" && cfg.remoteServerUrl && cfg.remoteDeviceToken) {
      hubClient.forceReconnect();
    } else {
      mdnsResponder?.announce();
    }
    updateTrayVisuals();
    void broadcastSnapshot();
  });

  powerMonitor.on("lock-screen", () => {
    clipboardWatcher.setSuspended(true);
  });

  powerMonitor.on("unlock-screen", () => {
    clipboardWatcher.setSuspended(false);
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
  const port = localServer?.getPort() || config.serverPort || 47821;
  const localUrl = localServer?.getLocalUrl() || `http://127.0.0.1:${port}`;
  const mdnsHostname = mdnsResponder?.getHostname() || getCleanMdnsHostname();
  const mdnsUrl = `http://${mdnsHostname}:${port}`;
  const pairing = await generatePairingInfo(config, localUrl, mdnsUrl);
  return {
    config,
    connectionMode: config.connectionMode,
    hubConnected: Boolean(hubClient?.isConnected()),
    hubState: hubClient?.getConnectionState() || "offline",
    hubServerName: hubClient?.getServerName() || "",
    hubStatusMessage: hubClient?.getStatusMessage(),
    serverRunning: Boolean(localServer?.getPort()),
    serverPort: port,
    localUrl,
    lanIps: localServer ? localServer.getLanIps() : ["127.0.0.1"],
    localHostnameHint: localServer ? localServer.getLocalHostnameHint() : mdnsUrl,
    mdnsActive: Boolean(mdnsResponder?.isActive()),
    mdnsHostname,
    popoverPinned: isPinned,
    explorerContextMenuEnabled: isExplorerContextMenuEnabled(),
    lastTransferError,
    devices: getMergedDevices(),
    history: store.getHistory(),
    pairing,
    update: updater ? updater.getState() : { status: "idle" },
    appVersion: app.getVersion(),
  };
}

async function broadcastSnapshot(): Promise<void> {
  try {
    const snapshot = await buildSnapshot();
    if (popoverWindow && !popoverWindow.isDestroyed()) {
      popoverWindow.webContents.send("clipdrop:state", snapshot);
    }
    if (viewerWindow && !viewerWindow.isDestroyed()) {
      viewerWindow.webContents.send("clipdrop:state", snapshot);
    }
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
    const prevCfg = store.getConfig();
    const sanitizedPatch: Partial<AppConfig> = { ...patch };

    if (typeof sanitizedPatch.customShareUrl === "string") {
      const trimmed = sanitizedPatch.customShareUrl.trim().replace(/\/+$/, "");
      sanitizedPatch.customShareUrl = trimmed === "" ? "" : normalizeBaseUrl(trimmed);
    }
    if (typeof sanitizedPatch.serverPort === "number") {
      const p = Math.round(sanitizedPatch.serverPort);
      sanitizedPatch.serverPort = p >= 1024 && p <= 65535 ? p : prevCfg.serverPort;
    }
    if (typeof sanitizedPatch.maxUploadMb === "number") {
      const m = Math.round(sanitizedPatch.maxUploadMb);
      sanitizedPatch.maxUploadMb = Math.max(10, Math.min(2048, m));
    }
    if (typeof sanitizedPatch.deviceName === "string") {
      sanitizedPatch.deviceName = sanitizedPatch.deviceName.trim().slice(0, 48) || "Windows PC";
    }

    if (
      (typeof sanitizedPatch.remoteServerUrl === "string" &&
        sanitizedPatch.remoteServerUrl.trim() !== prevCfg.remoteServerUrl) ||
      (typeof sanitizedPatch.remoteDeviceToken === "string" &&
        sanitizedPatch.remoteDeviceToken.trim() !== prevCfg.remoteDeviceToken)
    ) {
      sanitizedPatch.hubLastSeq = 0;
    }

    const updated = store.updateConfig(sanitizedPatch);
    if (typeof sanitizedPatch.autoStart === "boolean") {
      applyAutoStart(updated.autoStart);
    }
    syncClipboardWatcherState(updated);

    localServer.updateConfig(updated);
    if (
      updated.connectionMode !== prevCfg.connectionMode ||
      updated.remoteServerUrl !== prevCfg.remoteServerUrl ||
      updated.remoteDeviceToken !== prevCfg.remoteDeviceToken
    ) {
      await applyConnectionMode(updated);
    } else if (updated.connectionMode === "local-server" && updated.serverPort !== prevCfg.serverPort) {
      await localServer.restart(updated.serverPort);
    }
    if (updated.connectionMode === "local-server") {
      localServer.broadcastPresence();
    }
    updateTrayVisuals();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle("clipdrop:generate-pin", async () => {
    const localPin = localServer.generateLocalPin();
    return { ok: true, pin: localPin.pin, expiresAt: localPin.expiresAt };
  });

  ipcMain.handle("clipdrop:pair-with-hub", async (_event, serverUrl: string, pin: string) => {
    const res = await hubClient.pairWithPin(serverUrl, pin);
    if (!res.ok || !res.token || !res.serverUrl) {
      return { ok: false, error: res.error || "Pairing failed" };
    }
    const updated = store.updateConfig({
      connectionMode: "client",
      remoteServerUrl: res.serverUrl,
      remoteDeviceToken: res.token,
      remoteDeviceId: res.deviceId || "",
      remoteRoomId: res.roomId || "",
      hubLastSeq: 0,
    });
    await applyConnectionMode(updated);
    updateTrayVisuals();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return { ok: true, snapshot };
  });

  ipcMain.handle("clipdrop:disconnect-hub", async () => {
    hubClient.stop();
    store.updateConfig({
      remoteDeviceToken: "",
      remoteDeviceId: "",
      remoteRoomId: "",
      hubLastSeq: 0,
    });
    updateTrayVisuals();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle(
    "clipdrop:add-remote-device",
    async (_event, name: string, type: "iphone" | "desktop" | "android" | "browser" | "shortcut") => {
      return hubClient.addDevice(name, type);
    },
  );

  ipcMain.handle("clipdrop:send-clipboard", async (_event, targetDeviceIds?: string[] | null) => {
    const cfg = store.getConfig();
    const cleanTargets =
      Array.isArray(targetDeviceIds) && targetDeviceIds.length > 0 ? targetDeviceIds : null;
    const targetNames = resolveTargetDeviceNames(cleanTargets);
    const img = clipboard.readImage();
    if (!img.isEmpty()) {
      try {
        const processed = processLocalClipboardSnip(img, cfg, store.getHistoryImagesDir());
        processed.historyItem.targetDeviceIds = cleanTargets;
        processed.historyItem.targetDeviceNames = targetNames;
        clipboardWatcher.markCurrentAsSeen(img, processed.sha256);
        store.addHistoryItem(processed.historyItem);
        if (cfg.connectionMode === "client") {
          void hubClient.uploadFile(
            processed.historyItem.localFilePath,
            cfg.deviceName,
            processed.historyItem.mimeType,
            processed.historyItem.id,
            cleanTargets,
          );
        } else {
          localServer.broadcastItemAdded(processed.historyItem, cleanTargets);
        }
        lastTransferError = undefined;
        void broadcastSnapshot();
        return { ok: true, kind: "image" };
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
      processed.historyItem.targetDeviceIds = cleanTargets;
      processed.historyItem.targetDeviceNames = targetNames;
      store.addHistoryItem(processed.historyItem);
      if (cfg.connectionMode === "client") {
        void hubClient.uploadText(text, cfg.deviceName, cleanTargets);
      } else {
        localServer.broadcastItemAdded(processed.historyItem, cleanTargets);
      }
      lastTransferError = undefined;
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
    store.clearKnownDevices();
    const updated = store.updateConfig({
      roomId: `room_${crypto.randomBytes(8).toString("hex")}`,
      token: crypto.randomBytes(24).toString("base64url"),
    });
    localServer.updateConfig(updated);
    updateTrayVisuals();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle("clipdrop:forget-device", async (_event, deviceId: string) => {
    store.forgetKnownDevice(deviceId);
    localServer.broadcastPresence();
    updateTrayVisuals();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle("clipdrop:recopy-history", async (_event, dropId: string) => {
    const item = store.findHistoryItem(dropId);
    if (!item) return { ok: false, error: "Item not found" };
    clipboardWatcher.suppressFor(1500);
    const ok = recopyHistoryItemToClipboard(item, hashGuard);
    if (ok && item.kind !== "text") {
      clipboardWatcher.syncAfterProgrammaticWrite(1500);
    }
    return ok ? { ok: true } : { ok: false, error: "Image file missing from local cache" };
  });

  ipcMain.handle("clipdrop:delete-history-item", async (_event, dropId: string) => {
    store.deleteHistoryItem(dropId);
    if (store.getConfig().connectionMode === "client") {
      void hubClient.deleteItems([dropId]);
    } else {
      localServer.broadcastItemsDeleted([dropId]);
    }
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle("clipdrop:delete-history-items", async (_event, dropIds: string[]) => {
    const ids = Array.isArray(dropIds) ? dropIds : [];
    store.deleteHistoryItems(ids);
    if (ids.length > 0) {
      if (store.getConfig().connectionMode === "client") {
        void hubClient.deleteItems(ids);
      } else {
        localServer.broadcastItemsDeleted(ids);
      }
    }
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle(
    "clipdrop:open-viewer",
    (_event, dropId: string, filter?: HistorySourceFilter) => {
      openViewerWindow(dropId, filter || "all");
      return { ok: true };
    },
  );

  ipcMain.handle("clipdrop:get-pending-toast", () => pendingToastPayload);

  ipcMain.handle("clipdrop:dismiss-toast", () => {
    dismissToastWindow();
    return { ok: true };
  });

  ipcMain.handle("clipdrop:set-pinned", (_event, pinned: boolean) => {
    isPinned = Boolean(pinned);
    store.updateConfig({ alwaysOnTop: isPinned });
    if (popoverWindow && !popoverWindow.isDestroyed()) {
      popoverWindow.setAlwaysOnTop(isPinned);
    }
    void broadcastSnapshot();
    return { ok: true, pinned: isPinned };
  });

  ipcMain.handle("clipdrop:hide-to-tray", () => {
    if (store.getConfig().lowRamTrayMode !== false) {
      destroyPopoverWindow();
    } else if (popoverWindow && !popoverWindow.isDestroyed()) {
      savePopoverWindowBounds();
      popoverWindow.hide();
    }
    return { ok: true };
  });

  ipcMain.handle("clipdrop:set-context-menu-enabled", async (_event, enabled: boolean) => {
    const res = enabled
      ? registerExplorerContextMenu(process.execPath)
      : unregisterExplorerContextMenu();
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return { ...res, snapshot };
  });

  ipcMain.handle(
    "clipdrop:show-history-context-menu",
    (event, dropId: string, filter?: HistorySourceFilter) => {
      const item = store.findHistoryItem(dropId);
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!item || !win) return { ok: false };

      const isText = item.kind === "text";
      const isFile = item.kind === "file";
      const isImage = !isText && !isFile;

      const template: Electron.MenuItemConstructorOptions[] = [];

      if (isImage) {
        template.push({
          label: "Open in Viewer",
          click: () => openViewerWindow(item.id, filter || "all"),
        });
      }

    if (!isFile) {
      template.push({
        label: "Copy to Clipboard",
        accelerator: "CmdOrCtrl+C",
        click: () => {
          clipboardWatcher.suppressFor(1500);
          const ok = recopyHistoryItemToClipboard(item, hashGuard);
          if (ok && isImage) clipboardWatcher.syncAfterProgrammaticWrite(1500);
        },
      });
    }

    if (!isText) {
      template.push({
        label: "Show in Folder",
        click: () => {
          const targetPath =
            item.savedPath && fs.existsSync(item.savedPath) ? item.savedPath : item.localFilePath;
          if (targetPath && fs.existsSync(targetPath)) {
            shell.showItemInFolder(targetPath);
          }
        },
      });
    }

    template.push({
      label: "Send to Phone Again",
      click: () => {
        void resendHistoryItemToPhone(item);
      },
    });

    if (!isText) {
      template.push({
        label: "Save As…",
        click: async () => {
          const sourcePath =
            item.savedPath && fs.existsSync(item.savedPath) ? item.savedPath : item.localFilePath;
          if (!sourcePath || !fs.existsSync(sourcePath)) return;
          const result = await dialog.showSaveDialog(win, {
            title: "Save As",
            defaultPath: path.join(app.getPath("pictures"), item.filename),
          });
          if (!result.canceled && result.filePath) {
            fs.copyFileSync(sourcePath, result.filePath);
          }
        },
      });
    }

    template.push({ type: "separator" });
    template.push({
      label: "Delete from History",
      click: () => {
        store.deleteHistoryItem(item.id);
        void broadcastSnapshot();
      },
    });

    const menu = Menu.buildFromTemplate(template);
    menu.popup({ window: win });
    return { ok: true };
  });

  ipcMain.handle("clipdrop:window-control", (event, action: "minimize" | "maximize" | "close") => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return { ok: false };
    if (win === popoverWindow && action === "close") {
      if (store.getConfig().lowRamTrayMode !== false) {
        destroyPopoverWindow();
      } else {
        savePopoverWindowBounds();
        win.hide();
      }
      return { ok: true };
    }
    if (action === "minimize") win.minimize();
    else if (action === "maximize") {
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    } else if (action === "close") {
      win.close();
    }
    return { ok: true };
  });

  ipcMain.handle("clipdrop:get-window-bounds-state", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return null;
    const maximized = win.isMaximized();
    const bounds = maximized ? win.getNormalBounds() : win.getBounds();
    return { maximized, bounds };
  });

  ipcMain.handle(
    "clipdrop:set-window-maximized",
    (
      event,
      maximized: boolean,
      restoreBounds?: { x: number; y: number; width: number; height: number },
    ) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) return { ok: false };
      if (maximized) {
        if (!win.isMaximized()) win.maximize();
      } else {
        if (win.isMaximized()) win.unmaximize();
        if (restoreBounds) {
          win.setBounds(restoreBounds, false);
        }
      }
      return { ok: true, maximized: win.isMaximized() };
    },
  );

  ipcMain.handle("clipdrop:toggle-pin-history", async (_event, dropId: string) => {
    store.togglePinHistoryItem(dropId);
    const updatedItem = store.findHistoryItem(dropId);
    if (updatedItem) localServer.broadcastItemUpdated(updatedItem);
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle(
    "clipdrop:pick-and-send-files",
    async (_event, kind: "photos" | "files" = "files", targetDeviceIds?: string[] | null) => {
      const filters =
        kind === "photos"
          ? [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif", "heic", "heif", "bmp"] }]
          : [{ name: "All Files", extensions: ["*"] }];
      const result = await dialog.showOpenDialog({
        title: kind === "photos" ? "Select Photos to Send" : "Select Files to Send",
        properties: ["openFile", "multiSelections"],
        filters,
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { ok: false, canceled: true, sentCount: 0 };
      }
      const res = await sendFilesFromPaths(result.filePaths, false, targetDeviceIds);
      return { ...res, canceled: false };
    },
  );

  ipcMain.handle(
    "clipdrop:send-text",
    async (_event, rawText: string, targetDeviceIds?: string[] | null) => {
      const text = (rawText || "").trim();
      if (!text) return { ok: false, error: "Enter text or a link first" };
      const cfg = store.getConfig();
      const cleanTargets =
        Array.isArray(targetDeviceIds) && targetDeviceIds.length > 0 ? targetDeviceIds : null;
      const created = createLocalTextDrop(text, cfg);
      created.historyItem.targetDeviceIds = cleanTargets;
      created.historyItem.targetDeviceNames = resolveTargetDeviceNames(cleanTargets);
      store.addHistoryItem(created.historyItem);
      if (cfg.connectionMode === "client") {
        const res = await hubClient.uploadText(text, cfg.deviceName, cleanTargets);
        if (!res.ok) return { ok: false, error: res.error };
      } else {
        localServer.broadcastItemAdded(created.historyItem, cleanTargets);
      }
      void broadcastSnapshot();
      return { ok: true };
    },
  );

  ipcMain.handle(
    "clipdrop:send-files",
    async (_event, filePaths: string[], targetDeviceIds?: string[] | null) => {
      return sendFilesFromPaths(filePaths, false, targetDeviceIds);
    },
  );

  ipcMain.handle(
    "clipdrop:pick-category-folder",
    async (_event, category: "Photos" | "Files" | "Screenshots") => {
      const cfg = store.getConfig();
      const current =
        category === "Photos"
          ? cfg.customPhotosFolder
          : category === "Files"
            ? cfg.customFilesFolder
            : cfg.customScreenshotsFolder;
      const result = await dialog.showOpenDialog({
        title: `Select Custom ${category} Folder`,
        defaultPath: current || path.join(cfg.saveFolderPath, category),
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true };
      }
      const patch: Partial<AppConfig> =
        category === "Photos"
          ? { customPhotosFolder: result.filePaths[0] }
          : category === "Files"
            ? { customFilesFolder: result.filePaths[0] }
            : { customScreenshotsFolder: result.filePaths[0] };
      store.updateConfig(patch);
      const snapshot = await buildSnapshot();
      void broadcastSnapshot();
      return { canceled: false, path: result.filePaths[0], snapshot };
    },
  );

  ipcMain.handle("clipdrop:get-history-image", async (_event, dropId: string) => {
    const item = store.findHistoryItem(dropId);
    if (!item || !item.localFilePath || !fs.existsSync(item.localFilePath)) {
      return { ok: false, error: "Image file missing" };
    }
    const base64 = fs.readFileSync(item.localFilePath).toString("base64");
    return { ok: true, dataUrl: `data:image/png;base64,${base64}` };
  });

  ipcMain.handle("clipdrop:get-history-image-bytes", async (_event, dropId: string) => {
    const item = store.findHistoryItem(dropId);
    if (!item) {
      return { ok: false, error: "History item not found" };
    }
    const candidates = [item.localFilePath, item.savedPath].filter(
      (p): p is string => Boolean(p && fs.existsSync(p)),
    );
    if (candidates.length === 0) {
      return { ok: false, error: "Image file missing on disk" };
    }
    try {
      const filePath = candidates[0];
      const buf = fs.readFileSync(filePath);
      const mimeType =
        buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
          ? "image/jpeg"
          : buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
            ? "image/png"
            : buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP"
              ? "image/webp"
              : item.mimeType || "image/png";
      return { ok: true, bytes: new Uint8Array(buf), mimeType };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Failed to read image file" };
    }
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

  ipcMain.handle("clipdrop:copy-image-data-url", async (_event, dataUrl: string) => {
    try {
      const match = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/.exec(dataUrl || "");
      if (!match) return { ok: false, error: "Invalid image data" };
      const buf = Buffer.from(match[1], "base64");
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) return { ok: false, error: "Could not decode edited image" };
      clipboardWatcher.suppressFor(1500);
      clipboard.writeImage(img);
      clipboardWatcher.syncAfterProgrammaticWrite(1500);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Copy failed" };
    }
  });

  ipcMain.handle(
    "clipdrop:save-image-data-url",
    async (_event, dataUrl: string, defaultFilename: string, format: "png" | "jpeg" | "webp" = "png") => {
      try {
        const match = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/.exec(dataUrl || "");
        if (!match) return { ok: false, error: "Invalid image data" };
        const buf = Buffer.from(match[1], "base64");
        const ext = format === "jpeg" ? "jpg" : format === "webp" ? "webp" : "png";
        const base = (defaultFilename || "edited-image").replace(/\.[^.]+$/, "");
        const suggested = `${base}-edited.${ext}`;
        const filters =
          format === "jpeg"
            ? [
                { name: "JPEG Image", extensions: ["jpg", "jpeg"] },
                { name: "PNG Image", extensions: ["png"] },
                { name: "WebP Image", extensions: ["webp"] },
              ]
            : format === "webp"
              ? [
                  { name: "WebP Image", extensions: ["webp"] },
                  { name: "PNG Image", extensions: ["png"] },
                  { name: "JPEG Image", extensions: ["jpg", "jpeg"] },
                ]
              : [
                  { name: "PNG Image", extensions: ["png"] },
                  { name: "JPEG Image", extensions: ["jpg", "jpeg"] },
                  { name: "WebP Image", extensions: ["webp"] },
                ];
        const result = await dialog.showSaveDialog({
          title: "Save Edited Image",
          defaultPath: path.join(app.getPath("pictures"), suggested),
          filters,
        });
        if (result.canceled || !result.filePath) {
          return { ok: false, canceled: true };
        }
        fs.writeFileSync(result.filePath, buf);
        return { ok: true, savedPath: result.filePath };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Save failed" };
      }
    },
  );

  ipcMain.handle(
    "clipdrop:send-image-data-url",
    async (_event, dataUrl: string, filename: string, mimeType = "image/png") => {
      try {
        const match = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/.exec(dataUrl || "");
        if (!match) return { ok: false, error: "Invalid image data" };
        const rawBytes = Buffer.from(match[1], "base64");
        const cfg = store.getConfig();
        const dropId = crypto.randomUUID();
        const sha256 = crypto.createHash("sha256").update(rawBytes).digest("hex");
        const cleanName =
          filename ||
          (mimeType === "image/jpeg"
            ? "annotated.jpg"
            : mimeType === "image/webp"
              ? "annotated.webp"
              : "annotated.png");

        const img = nativeImage.createFromBuffer(rawBytes);
        const size = img.isEmpty() ? { width: 0, height: 0 } : img.getSize();
        const thumbW = Math.min(260, Math.max(1, size.width));
        const thumbImg = !img.isEmpty() && size.width > thumbW ? img.resize({ width: thumbW }) : img;
        const safeId = dropId.replace(/[^a-zA-Z0-9_-]/g, "");
        const ext = mimeType === "image/jpeg" ? ".jpg" : mimeType === "image/webp" ? ".webp" : ".png";
        const localFilePath = path.join(store.getHistoryImagesDir(), `${safeId}${ext}`);
        fs.writeFileSync(localFilePath, rawBytes);

        const item: DropHistoryItem = {
          id: dropId,
          kind: "image",
          category: "Photos",
          filename: cleanName,
          mimeType,
          width: size.width,
          height: size.height,
          byteLength: rawBytes.byteLength,
          sha256,
          fromDeviceName: cfg.deviceName,
          source: "desktop",
          createdAt: Date.now(),
          localFilePath,
          thumbnailDataUrl: img.isEmpty()
            ? ""
            : `data:image/jpeg;base64,${thumbImg.toJPEG(82).toString("base64")}`,
        };
        store.addHistoryItem(item);
        localServer.broadcastItemAdded(item);
        void broadcastSnapshot();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Send failed" };
      }
    },
  );

  ipcMain.handle("clipdrop:clear-history", async () => {
    store.clearHistory();
    localServer.broadcastHistoryCleared();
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

  ipcMain.handle("clipdrop:allow-firewall", async () => {
    if (process.platform !== "win32") {
      return { ok: true };
    }
    const port = localServer?.getPort() || store.getConfig().serverPort || 47821;
    const portArg = port >= 47821 && port <= 47840 ? "47821-47840" : `47821-47840,${port}`;
    const psScript = [
      `Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -eq 'Public' } | Set-NetConnectionProfile -NetworkCategory Private -ErrorAction SilentlyContinue`,
      `netsh advfirewall firewall delete rule name="ClipDrop Local Server" | Out-Null`,
      `netsh advfirewall firewall add rule name="ClipDrop Local Server" dir=in action=allow protocol=TCP localport=${portArg} profile=private | Out-Null`,
      `netsh advfirewall firewall delete rule name="ClipDrop mDNS" | Out-Null`,
      `netsh advfirewall firewall add rule name="ClipDrop mDNS" dir=in action=allow protocol=UDP localport=5353 profile=private | Out-Null`,
    ].join("; ");
    const encoded = Buffer.from(psScript, "utf16le").toString("base64");

    return new Promise<{ ok: boolean; error?: string }>((resolve) => {
      execFile(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          `$p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-EncodedCommand','${encoded}'; exit $p.ExitCode`,
        ],
        { timeout: 60_000 },
        (err) => {
          if (err) {
            resolve({ ok: false, error: "Firewall prompt was canceled or denied." });
          } else {
            resolve({ ok: true });
          }
        },
      );
    });
  });

  ipcMain.handle("clipdrop:run-system-check", async () => {
    const cfg = store.getConfig();
    const port = localServer?.getPort() || cfg.serverPort || 47821;
    const localUrl = localServer?.getLocalUrl() || "";
    const lanIps = localServer ? localServer.getLanIps() : [];
    const portRange = port >= 47821 && port <= 47840 ? "47821-47840" : `${port}`;
    const firewallCommand = `New-NetFirewallRule -DisplayName "ClipDrop Local Server" -Direction Inbound -Protocol TCP -LocalPort ${portRange} -Profile Private -Action Allow`;
    const checks: Array<{
      name: string;
      status: "pass" | "warn" | "fail";
      latencyMs?: number;
      detail: string;
    }> = [];

    // 1. Local HTTP/WS Server & LAN Listening Check
    if (!localUrl) {
      checks.push({
        name: "Local Server",
        status: "fail",
        detail: `Local server is not running on port ${port}`,
      });
    } else {
      try {
        const t0 = Date.now();
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        const rttMs = Math.max(1, Date.now() - t0);
        if (res.ok) {
          checks.push({
            name: "Local Server",
            status: "pass",
            latencyMs: rttMs,
            detail: `Listening on 0.0.0.0:${port} • LAN IP(s): ${lanIps.join(", ")}`,
          });
        } else {
          checks.push({
            name: "Local Server",
            status: "fail",
            detail: `Port ${port} returned HTTP ${res.status}`,
          });
        }
      } catch (err) {
        checks.push({
          name: "Local Server",
          status: "fail",
          detail: err instanceof Error ? err.message : "Local server health check failed",
        });
      }
    }

    // 1.5. Built-in mDNS (.local) Responder Check
    const mdnsHost = mdnsResponder?.getHostname() || getCleanMdnsHostname();
    if (mdnsResponder?.isActive()) {
      checks.push({
        name: "mDNS (.local) Address",
        status: "pass",
        detail: `Active on UDP 5353 — http://${mdnsHost}:${port} resolves automatically even if your LAN IP changes`,
      });
    } else {
      checks.push({
        name: "mDNS (.local) Address",
        status: "warn",
        detail: `UDP 5353 responder inactive (${mdnsResponder?.getLastError() || "OS mDNS fallback"}). Windows 11 native mDNS may still resolve http://${mdnsHost}:${port}.`,
      });
    }

    // 2. LAN Reachability, Windows Network Profile (Private vs Public) & Firewall Check
    const connectedPhones = localServer ? localServer.getConnectedDevices().length : 0;
    const hasPrivateIp = lanIps.some((ip) => ip !== "127.0.0.1");
    let firewallRuleFound = false;
    let netCategory = "Private";
    if (process.platform === "win32") {
      firewallRuleFound = await new Promise<boolean>((resolve) => {
        execFile(
          "netsh",
          ["advfirewall", "firewall", "show", "rule", "name=ClipDrop Local Server"],
          { timeout: 5000 },
          (err, stdout) => {
            resolve(!err && /ClipDrop Local Server/i.test(stdout || ""));
          },
        );
      });
      netCategory = await new Promise<string>((resolve) => {
        execFile(
          "powershell.exe",
          [
            "-NoProfile",
            "-Command",
            "(Get-NetConnectionProfile | Select-Object -First 1 -ExpandProperty NetworkCategory)",
          ],
          { timeout: 5000 },
          (err, stdout) => {
            const val = (stdout || "").trim();
            resolve(!err && val ? val : "Unknown");
          },
        );
      });
    }
    const isPublicNet = netCategory.toLowerCase() === "public";
    checks.push({
      name: "LAN Network & Windows Firewall",
      status: hasPrivateIp && firewallRuleFound && !isPublicNet ? "pass" : "warn",
      detail: !hasPrivateIp
        ? "Only loopback 127.0.0.1 detected — connect Windows to your Wi-Fi or Ethernet LAN."
        : isPublicNet
          ? `Windows network profile is set to PUBLIC — Windows blocks phone connections & .local mDNS on Public networks! Click "Fix Network & Firewall" below to switch to Private.`
          : firewallRuleFound
            ? `Private LAN ready (${localUrl}) • Windows Firewall rule active ✓ • ${connectedPhones} connected device(s).`
            : `Windows Firewall rule for TCP ${port} not found! Phones/tablets will be blocked until you click "Fix Network & Firewall" below.`,
    });

    // 3. Storage Folders (Photos/, Screenshots/, Files/ writable)
    const folders: Array<{ label: string; dir: string }> = [
      { label: "Photos", dir: cfg.customPhotosFolder || path.join(cfg.saveFolderPath, "Photos") },
      {
        label: "Screenshots",
        dir: cfg.customScreenshotsFolder || path.join(cfg.saveFolderPath, "Screenshots"),
      },
      { label: "Files", dir: cfg.customFilesFolder || path.join(cfg.saveFolderPath, "Files") },
    ];
    const failedFolders: string[] = [];
    for (const f of folders) {
      try {
        fs.mkdirSync(f.dir, { recursive: true });
        const sentinel = path.join(f.dir, `.clipdrop-check-${Date.now()}.tmp`);
        fs.writeFileSync(sentinel, "ok", "utf8");
        fs.unlinkSync(sentinel);
      } catch {
        failedFolders.push(f.label);
      }
    }
    if (failedFolders.length === 0) {
      checks.push({
        name: "Storage Folders",
        status: "pass",
        detail: `Photos/, Screenshots/, & Files/ exist and are writable (${cfg.saveToFolder ? "Auto-save ON" : "Auto-save OFF"})`,
      });
    } else {
      checks.push({
        name: "Storage Folders",
        status: "fail",
        detail: `Cannot write to: ${failedFolders.join(", ")}`,
      });
    }

    // 4. Windows Integration (Clipboard + Explorer Context Menu)
    try {
      const formats = clipboard.availableFormats();
      const ctxEnabled = isExplorerContextMenuEnabled();
      checks.push({
        name: "Windows Integration",
        status: ctxEnabled ? "pass" : "warn",
        detail: `Clipboard OK (${formats.length} format(s)) • Auto-Sync Clipboard: ${cfg.autoSyncClipboard ? "ON" : "OFF (default)"} • Explorer "Send to ClipDrop": ${ctxEnabled ? "Registered ✓" : "Not registered"}`,
      });
    } catch (err) {
      checks.push({
        name: "Windows Integration",
        status: "fail",
        detail: err instanceof Error ? err.message : "Clipboard access check failed",
      });
    }

    const reportLines = [
      "ClipDrop Windows Desktop Diagnostic Report",
      `Version: v${app.getVersion()}`,
      `Platform: ${process.platform} (${process.arch})`,
      "Mode: Local-Only LAN Server",
      `Port: ${port}`,
      `Timestamp: ${new Date().toISOString()}`,
      "---",
      ...checks.map((c) => {
        const tag = c.status === "pass" ? "[PASS]" : c.status === "warn" ? "[WARN]" : "[FAIL]";
        const lat = c.latencyMs !== undefined ? ` (${c.latencyMs} ms)` : "";
        return `${tag} ${c.name}${lat}: ${c.detail}`;
      }),
    ];

    return {
      ok: checks.every((c) => c.status !== "fail"),
      checks,
      firewallCommand,
      redactedReport: reportLines.join("\n"),
    };
  });

  ipcMain.handle("clipdrop:open-setup-guide", async () => {
    const guidePath = resolveSetupGuidePath();
    if (!guidePath) {
      return { ok: false, error: "Setup guide file not found" };
    }
    try {
      await shell.openExternal(pathToFileURL(guidePath).toString());
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Could not open setup guide",
      };
    }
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

async function resendHistoryItemToPhone(item: DropHistoryItem): Promise<void> {
  localServer.broadcastItemAdded(item);
}

function resolveSetupGuidePath(): string | null {
  const candidates = [
    path.join(process.resourcesPath, "setup-guide.html"),
    path.join(app.getAppPath(), "resources", "setup-guide.html"),
    path.join(__dirname, "..", "resources", "setup-guide.html"),
    path.join(__dirname, "..", "..", "resources", "setup-guide.html"),
    path.join(process.cwd(), "resources", "setup-guide.html"),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // keep checking
    }
  }
  return null;
}
