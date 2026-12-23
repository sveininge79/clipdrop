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
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ClipboardWatcher, type CapturedClipboardSnip } from "./clipboard-watcher";
import {
  isExplorerContextMenuEnabled,
  registerExplorerContextMenu,
  unregisterExplorerContextMenu,
} from "./context-menu-reg";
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
  connectionState: ConnectionState;
  connectionError?: string;
  localUrl: string;
  lanPeerCount: number;
  popoverPinned: boolean;
  explorerContextMenuEnabled: boolean;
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
let viewerWindow: BrowserWindow | null = null;
let toastWindow: BrowserWindow | null = null;
let toastWindowReady = false;
let pendingToastPayload: DropToastPayload | null = null;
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

async function waitForRelayReady(maxWaitMs = 4000): Promise<void> {
  if (!store?.getConfig().relayUrl) return;
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (relay?.getState().state === "connected") return;
    await new Promise((resolve) => setTimeout(resolve, 200));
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

function resolveAdvertisedLocalUrl(cfg: AppConfig): string | null {
  const customHttps = (cfg.localHttpsUrl || "").trim().replace(/\/+$/, "");
  if (customHttps && /^https:\/\//i.test(customHttps)) {
    return customHttps;
  }
  return localServer ? localServer.getLocalUrl() : null;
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
    relay.setLocalUrl(resolveAdvertisedLocalUrl(store.getConfig()));

    clipboardWatcher = new ClipboardWatcher(hashGuard, (snip) => {
      handleLocalClipboardSnip(snip);
    });
    updater = new ClipDropUpdater(() => {
      void broadcastSnapshot();
    });

    applyAutoStart(store.getConfig().autoStart);
    createSystemTray();
    wireRelayEvents();
    wirePowerMonitor();
    registerIpcHandlers();

    if (store.getConfig().relayUrl) {
      relay.start();
    }
    syncClipboardWatcherState(store.getConfig());
    updater.start();
    updateTrayVisuals();
    isAppReady = true;

    // Drain any second-instance sends that arrived before app.whenReady() completed
    if (pendingSecondInstanceSends.length > 0) {
      const queued = pendingSecondInstanceSends.splice(0, pendingSecondInstanceSends.length);
      void (async () => {
        await waitForRelayReady(4000);
        for (const item of queued) {
          await handleSendInvocation(item.commandLine, item.workingDirectory);
        }
      })();
    }

    // Handle Windows Explorer "Send to ClipDrop" cold launch (--send <filepath> or bare file path)
    const coldSendPaths = extractSendFilePaths(process.argv, process.cwd());
    const hasColdSend = hasSendFlagInArgv(process.argv);
    if (coldSendPaths.length > 0 || hasColdSend) {
      void (async () => {
        await waitForRelayReady(4000);
        await handleSendInvocation(process.argv, process.cwd());
      })();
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
    localServer?.stop();
    relay?.stop();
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
  activeLanPeers.clear();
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
      activeLanPeers.clear();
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
        const updated = store.updateConfig({ paused: item.checked });
        relay.updateConfig(updated);
        updateTrayVisuals();
        void broadcastSnapshot();
      },
    },
    {
      label: "Auto-Sync Clipboard (Off by Default)",
      type: "checkbox",
      checked: Boolean(cfg.autoSyncClipboard),
      click: (item) => {
        const updated = store.updateConfig({
          autoSyncClipboard: item.checked,
          shareSnips: item.checked,
        });
        syncClipboardWatcherState(updated);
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
  const { state } = relay.getState();
  const mergedDevices = getMergedDevices();
  const onlineCount = mergedDevices.filter((d) => d.online !== false).length;

  if (cfg.paused) {
    tray.setImage(createTrayIcon("paused"));
    tray.setToolTip("ClipDrop — Sync Paused");
  } else if (cfg.relayUrl && state === "connected") {
    tray.setImage(createTrayIcon("online"));
    tray.setToolTip(`ClipDrop — Hybrid Online (${onlineCount} online)`);
  } else if (!cfg.relayUrl && localServer?.getLocalUrl()) {
    tray.setImage(createTrayIcon("online"));
    tray.setToolTip(`ClipDrop — Local Wi-Fi Ready (${onlineCount} online)`);
  } else {
    tray.setImage(createTrayIcon("offline"));
    tray.setToolTip(`ClipDrop — ${state === "connecting" ? "Connecting…" : "Local Wi-Fi Ready"}`);
  }
}

const MOBILE_PRESENCE_GRACE_MS = 50_000; // 50s grace period so iOS screen locks / Photos switches don't flicker offline
const mobileOnlineGraceUntil = new Map<string, number>();
const mobileGraceTimers = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleMobileGraceExpiry(deviceId: string, delayMs: number): void {
  const existing = mobileGraceTimers.get(deviceId);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    mobileGraceTimers.delete(deviceId);
    updateTrayVisuals();
    void broadcastSnapshot();
  }, delayMs + 250);
  mobileGraceTimers.set(deviceId, timer);
}

function getMergedDevices(): DeviceInfo[] {
  const cfg = store.getConfig();
  const now = Date.now();
  const byId = new Map<string, DeviceInfo>();
  // Always include this PC as online
  byId.set(cfg.deviceId, {
    deviceId: cfg.deviceId,
    deviceName: cfg.deviceName,
    role: "desktop",
    platform: "windows",
    paused: cfg.paused,
    shareSnips: cfg.shareSnips,
    connectedAt: now,
    lastSeenAt: now,
    online: true,
  });
  for (const d of relay.getState().devices) {
    if (d.deviceId === cfg.deviceId) {
      byId.set(d.deviceId, { ...d, online: true });
    } else {
      const isOnline = d.online !== false;
      if (d.role === "mobile" && isOnline) {
        mobileOnlineGraceUntil.set(d.deviceId, now + MOBILE_PRESENCE_GRACE_MS);
      }
      const graceUntil = d.role === "mobile" ? mobileOnlineGraceUntil.get(d.deviceId) ?? 0 : 0;
      const inGrace = !isOnline && d.role === "mobile" && now < graceUntil;
      if (inGrace) {
        scheduleMobileGraceExpiry(d.deviceId, graceUntil - now);
      }
      byId.set(d.deviceId, { ...d, online: isOnline || inGrace });
    }
  }
  for (const d of localServer?.getConnectedDevices() ?? []) {
    if (d.role === "mobile") {
      mobileOnlineGraceUntil.set(d.deviceId, now + MOBILE_PRESENCE_GRACE_MS);
    }
    const existing = byId.get(d.deviceId);
    if (!existing) {
      byId.set(d.deviceId, { ...d, online: true });
    } else if (existing.online === false) {
      byId.set(d.deviceId, { ...existing, online: true });
    }
  }
  // Sort online devices first, then sleeping/offline devices
  return Array.from(byId.values()).sort((a, b) => {
    const aOn = a.online !== false ? 1 : 0;
    const bOn = b.online !== false ? 1 : 0;
    if (aOn !== bOn) return bOn - aOn;
    return (b.lastSeenAt || 0) - (a.lastSeenAt || 0);
  });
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

const DUPLICATE_SIGNATURE_WINDOW_MS = 3_000;
const recentDropSignatures = new Map<string, number>();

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

  // Hybrid deduplication by dropId, transferId, AND (sourceDevice, filename, byteLength) within 3s:
  // Blocks duplicate submissions and keeps the larger/full-res Local Wi-Fi copy when both arrive.
  const transferId = (meta.transferId || meta.dropId || "").trim();
  if (dropDeduper.checkAndMark(meta.dropId)) {
    if (fromCloudRelay) relay.sendAck(meta.dropId, "copied");
    return { ok: true };
  }
  const nowMs = Date.now();
  const sigKey = `${(meta.fromDeviceName || "").toLowerCase()}|${(meta.filename || "").toLowerCase()}|${bytes.byteLength}`;
  for (const [k, ts] of recentDropSignatures) {
    if (nowMs - ts > DUPLICATE_SIGNATURE_WINDOW_MS) recentDropSignatures.delete(k);
  }
  const prevSigTs = recentDropSignatures.get(sigKey);
  if (prevSigTs !== undefined && nowMs - prevSigTs <= DUPLICATE_SIGNATURE_WINDOW_MS) {
    if (fromCloudRelay) relay.sendAck(meta.dropId, "copied");
    return { ok: true };
  }
  recentDropSignatures.set(sigKey, nowMs);

  const existingByTransfer = transferId ? store.findHistoryByTransferId(transferId) : undefined;
  let replacingExistingTransfer = false;
  if (existingByTransfer) {
    const incomingIsBetter =
      bytes.byteLength > existingByTransfer.byteLength ||
      (!fromCloudRelay &&
        existingByTransfer.transport === "cloud" &&
        bytes.byteLength >= existingByTransfer.byteLength);
    if (!incomingIsBetter) {
      if (fromCloudRelay) relay.sendAck(meta.dropId, "copied");
      return { ok: true };
    }
    replacingExistingTransfer = true;
  }

  try {
    const mime = (meta.mimeType || "").toLowerCase();
    const isText = mime.startsWith("text/");
    const transportTag: "local" | "cloud" = fromCloudRelay ? "cloud" : "local";
    const saveItem = (item: DropHistoryItem) => {
      if (replacingExistingTransfer && transferId) {
        store.replaceHistoryItemByTransferId(transferId, item);
      } else {
        store.addHistoryItem(item);
      }
    };
    if (isText) {
      const historyItem: DropHistoryItem = {
        ...processIncomingTextDrop(bytes, meta, hashGuard),
        transferId: transferId || undefined,
        transport: transportTag,
        transportNote: meta.transportNote,
      };
      lastTransferError = undefined;
      saveItem(historyItem);
      if (fromCloudRelay) relay.sendAck(meta.dropId, "copied");
      if (!replacingExistingTransfer) {
        showDropNotification(cfg, historyItem.fromDeviceName, "text", historyItem, true);
      }
      void broadcastSnapshot();
      return { ok: true };
    }

    const isNonImageFile =
      mime.length > 0 &&
      !mime.startsWith("image/") &&
      mime !== "application/octet-stream";

    if (isNonImageFile) {
      const historyItem: DropHistoryItem = {
        ...processIncomingFileDrop(bytes, meta, cfg, store.getHistoryImagesDir()),
        transferId: transferId || undefined,
        transport: transportTag,
        transportNote: meta.transportNote,
      };
      lastTransferError = undefined;
      saveItem(historyItem);
      if (fromCloudRelay) relay.sendAck(meta.dropId, "saved");
      if (!replacingExistingTransfer) {
        showDropNotification(cfg, historyItem.fromDeviceName, "file", historyItem, false);
      }
      void broadcastSnapshot();
      return { ok: true };
    }

    // Suppress clipboard watcher before & immediately sync read-back hashes after write
    clipboardWatcher.suppressFor(1500);
    const result = await processIncomingDrop(
      bytes,
      meta,
      cfg,
      store.getHistoryImagesDir(),
      hashGuard,
      fromCloudRelay,
    );
    if (result.copiedToClipboard) {
      clipboardWatcher.syncAfterProgrammaticWrite(1500);
    }
    lastTransferError = undefined;
    const savedHistoryItem: DropHistoryItem = {
      ...result.historyItem,
      transferId: transferId || undefined,
      transport: transportTag,
      transportNote: meta.transportNote,
    };
    saveItem(savedHistoryItem);
    if (fromCloudRelay) relay.sendAck(meta.dropId, "copied");
    if (!replacingExistingTransfer) {
      showDropNotification(
        cfg,
        savedHistoryItem.fromDeviceName,
        "image",
        savedHistoryItem,
        result.copiedToClipboard,
      );
    }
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

async function sendFilesFromPaths(
  filePaths: string[],
  notifyOnComplete = false,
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

      const dropMeta = {
        dropId,
        mimeType,
        sha256,
        filename,
        targetDeviceId: "all",
        source: "desktop" as const,
      };

      const localCount = localServer.broadcastDropToLocalPhones(rawBytes, dropMeta);
      const cloudSent = cfg.relayUrl ? relay.sendDrop(rawBytes, dropMeta) : false;
      const delivered = localCount > 0 || cloudSent;
      if (delivered) {
        deliveredCount += 1;
      }

      // Record in local History (always record, even if nativeImage cannot decode exotic image formats)
      let addedImageHistory = false;
      if (mimeType.startsWith("image/")) {
        const img = nativeImage.createFromBuffer(rawBytes);
        if (!img.isEmpty()) {
          const size = img.getSize();
          const thumbW = Math.min(260, Math.max(1, size.width));
          const thumbImg = size.width > thumbW ? img.resize({ width: thumbW }) : img;
          const safeId = dropId.replace(/[^a-zA-Z0-9_-]/g, "");
          const localFilePath = path.join(store.getHistoryImagesDir(), `${safeId}.png`);
          fs.writeFileSync(localFilePath, img.toPNG());
          store.addHistoryItem({
            id: dropId,
            kind: "image",
            category: "Photos",
            filename,
            mimeType: "image/png",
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
          });
          addedImageHistory = true;
        }
      }
      if (!addedImageHistory) {
        store.addHistoryItem({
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
        });
      }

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
  } else if (sentCount > 0 && deliveredCount === 0) {
    finalError = cfg.relayUrl
      ? `Added ${path.basename(validPaths[0])} to History, but Cloud Relay is disconnected and no local phone is connected.`
      : `Added ${path.basename(validPaths[0])} to History, but no phone is connected on Local Wi-Fi.`;
    lastTransferError = finalError;
  } else {
    lastTransferError = undefined;
  }

  void broadcastSnapshot();

  if (notifyOnComplete) {
    if (finalError) {
      showWindowsNotification("ClipDrop — Send Issue", finalError, true);
    } else if (deliveredCount > 0) {
      const others = getMergedDevices().filter((d) => d.deviceId !== cfg.deviceId);
      const otherOnlineCount = others.filter((d) => d.online !== false).length;
      const sleepingNames = others.filter((d) => d.online === false).map((d) => d.deviceName);
      const itemLabel =
        deliveredCount === 1
          ? path.basename(validPaths[0])
          : `${deliveredCount} files`;
      const label =
        otherOnlineCount === 0 && sleepingNames.length > 0
          ? `Queued ${itemLabel} for ${sleepingNames.join(", ")} (Asleep — will sync on open) ✓`
          : `Sent ${itemLabel} to your devices ✓`;
      showWindowsNotification("ClipDrop", label, true);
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
    popoverPinned: isPinned,
    explorerContextMenuEnabled: isExplorerContextMenuEnabled(),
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
    const sanitizedPatch: Partial<AppConfig> = { ...patch };

    if (typeof sanitizedPatch.relayUrl === "string") {
      sanitizedPatch.relayUrl =
        sanitizedPatch.relayUrl.trim() === "" ? "" : normalizeRelayUrl(sanitizedPatch.relayUrl);
    }
    if (typeof sanitizedPatch.localHttpsUrl === "string") {
      const trimmedHttps = sanitizedPatch.localHttpsUrl.trim().replace(/\/+$/, "");
      sanitizedPatch.localHttpsUrl =
        trimmedHttps === ""
          ? ""
          : /^https:\/\//i.test(trimmedHttps)
            ? trimmedHttps
            : `https://${trimmedHttps.replace(/^http:\/\//i, "")}`;
    }
    if (typeof sanitizedPatch.autoSyncClipboard === "boolean") {
      sanitizedPatch.shareSnips = sanitizedPatch.autoSyncClipboard;
    } else if (typeof sanitizedPatch.shareSnips === "boolean") {
      sanitizedPatch.autoSyncClipboard = sanitizedPatch.shareSnips;
    }
    if (typeof sanitizedPatch.deviceName === "string") {
      sanitizedPatch.deviceName = sanitizedPatch.deviceName.trim().slice(0, 48) || "Windows PC";
    }

    const updated = store.updateConfig(sanitizedPatch);
    if (typeof sanitizedPatch.autoStart === "boolean") {
      applyAutoStart(updated.autoStart);
    }
    syncClipboardWatcherState(updated);

    localServer.updateConfig(updated);
    relay.setLocalUrl(resolveAdvertisedLocalUrl(updated));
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
      const configuredRelay = (store.getConfig().relayUrl || "").trim();
      if (!configuredRelay) {
        throw new Error(
          "Configure your Cloudflare Relay URL in Settings first, or paste a full pairing code (clipdrop:...).",
        );
      }
      const base = normalizeRelayUrl(configuredRelay);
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
    clipboardWatcher.suppressFor(1500);
    const ok = recopyHistoryItemToClipboard(item, hashGuard);
    if (ok && item.kind !== "text") {
      clipboardWatcher.syncAfterProgrammaticWrite(1500);
    }
    return ok ? { ok: true } : { ok: false, error: "Image file missing from local cache" };
  });

  ipcMain.handle("clipdrop:delete-history-item", async (_event, dropId: string) => {
    store.deleteHistoryItem(dropId);
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle("clipdrop:delete-history-items", async (_event, dropIds: string[]) => {
    store.deleteHistoryItems(Array.isArray(dropIds) ? dropIds : []);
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
    const snapshot = await buildSnapshot();
    void broadcastSnapshot();
    return snapshot;
  });

  ipcMain.handle("clipdrop:pick-and-send-files", async (_event, kind: "photos" | "files" = "files") => {
    const filters =
      kind === "photos"
        ? [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif", "heic", "bmp"] }]
        : [{ name: "All Files", extensions: ["*"] }];
    const result = await dialog.showOpenDialog({
      title: kind === "photos" ? "Select Photos to Send" : "Select Files to Send",
      properties: ["openFile", "multiSelections"],
      filters,
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, canceled: true, sentCount: 0 };
    }
    const res = await sendFilesFromPaths(result.filePaths, false);
    return { ...res, canceled: false };
  });

  ipcMain.handle("clipdrop:send-text", async (_event, rawText: string) => {
    const text = (rawText || "").trim();
    if (!text) return { ok: false, error: "Enter text or a link first" };
    const cfg = store.getConfig();
    const created = createLocalTextDrop(text, cfg);
    const meta = {
      dropId: created.dropId,
      mimeType: "text/plain; charset=utf-8",
      sha256: created.sha256,
      filename: "clip.txt",
      targetDeviceId: "all",
      source: "desktop" as const,
    };
    const localCount = localServer.broadcastDropToLocalPhones(created.utf8Buffer, meta);
    const cloudSent = cfg.relayUrl ? relay.sendDrop(created.utf8Buffer, meta) : false;
    const item = {
      ...created.historyItem,
      transport: (localCount > 0 ? "local" : "cloud") as "local" | "cloud",
    };
    store.addHistoryItem(item);
    void broadcastSnapshot();
    if (localCount > 0 || cloudSent) {
      return { ok: true };
    }
    return { ok: false, error: "Saved to history, but no Cloud Relay or Local Wi-Fi phone is connected" };
  });

  ipcMain.handle("clipdrop:send-files", async (_event, filePaths: string[]) => {
    return sendFilesFromPaths(filePaths, false);
  });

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
    async (_event, dataUrl: string, defaultFilename: string, format: "png" | "jpeg" = "png") => {
      try {
        const match = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/.exec(dataUrl || "");
        if (!match) return { ok: false, error: "Invalid image data" };
        const buf = Buffer.from(match[1], "base64");
        const ext = format === "jpeg" ? "jpg" : "png";
        const base = (defaultFilename || "edited-image").replace(/\.[^.]+$/, "");
        const suggested = `${base}-edited.${ext}`;
        const result = await dialog.showSaveDialog({
          title: "Save Edited Image",
          defaultPath: path.join(app.getPath("pictures"), suggested),
          filters:
            format === "jpeg"
              ? [
                  { name: "JPEG Image", extensions: ["jpg", "jpeg"] },
                  { name: "PNG Image", extensions: ["png"] },
                ]
              : [
                  { name: "PNG Image", extensions: ["png"] },
                  { name: "JPEG Image", extensions: ["jpg", "jpeg"] },
                ],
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
        const cleanName = filename || (mimeType === "image/jpeg" ? "annotated.jpg" : "annotated.png");

        const dropMeta = {
          dropId,
          mimeType,
          sha256,
          filename: cleanName,
          targetDeviceId: "all",
          source: "desktop" as const,
        };

        const localCount = localServer.broadcastDropToLocalPhones(rawBytes, dropMeta);
        const cloudSent = cfg.relayUrl ? relay.sendDrop(rawBytes, dropMeta) : false;

        // Also record the flattened edited image in local Desktop History
        const img = nativeImage.createFromBuffer(rawBytes);
        if (!img.isEmpty()) {
          const size = img.getSize();
          const thumbW = Math.min(260, Math.max(1, size.width));
          const thumbImg = size.width > thumbW ? img.resize({ width: thumbW }) : img;
          const safeId = dropId.replace(/[^a-zA-Z0-9_-]/g, "");
          const localFilePath = path.join(store.getHistoryImagesDir(), `${safeId}.png`);
          fs.writeFileSync(localFilePath, img.toPNG());
          store.addHistoryItem({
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
            thumbnailDataUrl: `data:image/png;base64,${thumbImg.toPNG().toString("base64")}`,
          });
          void broadcastSnapshot();
        }

        if (localCount > 0 || cloudSent) {
          return { ok: true };
        }
        return {
          ok: false,
          error: "Saved to history, but no Cloud Relay or Local Wi-Fi phone is connected",
        };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Send failed" };
      }
    },
  );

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

  ipcMain.handle("clipdrop:forget-device", async (_event, deviceId: string) => {
    const ok = relay.forgetDevice(deviceId);
    return { ok };
  });

  ipcMain.handle("clipdrop:run-system-check", async () => {
    const cfg = store.getConfig();
    const checks: Array<{
      name: string;
      status: "pass" | "warn" | "fail";
      latencyMs?: number;
      detail: string;
    }> = [];

    // 1. Cloudflare Relay GET /health
    if (!cfg.relayUrl.trim()) {
      checks.push({
        name: "Cloudflare Relay",
        status: "warn",
        detail: "Local-Only Mode (no Cloudflare Relay URL configured)",
      });
    } else {
      const t0 = Date.now();
      try {
        const base = normalizeRelayUrl(cfg.relayUrl);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const res = await fetch(`${base}/health`, { signal: controller.signal });
          const rttMs = Math.max(1, Date.now() - t0);
          const data = (await res.json()) as { ok?: boolean; version?: string; service?: string };
          if (res.ok && data.ok) {
            const verMatch = data.version === app.getVersion();
            checks.push({
              name: "Cloudflare Relay",
              status: verMatch ? "pass" : "warn",
              latencyMs: rttMs,
              detail: verMatch
                ? `Reachable • Worker v${data.version} matches Desktop`
                : `Reachable • Worker v${data.version || "?"} (Desktop v${app.getVersion()})`,
            });
          } else {
            checks.push({
              name: "Cloudflare Relay",
              status: "fail",
              latencyMs: rttMs,
              detail: `HTTP ${res.status} from /health`,
            });
          }
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        checks.push({
          name: "Cloudflare Relay",
          status: "fail",
          detail: err instanceof Error ? err.message : "Could not reach relay /health",
        });
      }
    }

    // 2. Room WebSocket & Durable Object (diag:ping -> diag:pong)
    const mergedDevices = getMergedDevices();
    const onlineCnt = mergedDevices.filter((d) => d.online !== false).length;
    const asleepCnt = mergedDevices.filter((d) => d.online === false).length;
    if (!cfg.relayUrl.trim()) {
      checks.push({
        name: "Room WebSocket & DO",
        status: "warn",
        detail: `Local-Only Mode • ${onlineCnt} local device(s)`,
      });
    } else {
      const ping = await relay.pingDiagnostics(5000);
      if (ping.ok) {
        const pushBit = ping.lastPushStatus ? ` • Last push: ${ping.lastPushStatus}` : "";
        checks.push({
          name: "Room WebSocket & DO",
          status: "pass",
          latencyMs: ping.rttMs,
          detail: `Connected • ${onlineCnt} online, ${asleepCnt} asleep • ${ping.historyCount ?? 0} cached drops • VAPID ${ping.vapidReady ? "ready" : "on-demand"}${pushBit}`,
        });
      } else {
        checks.push({
          name: "Room WebSocket & DO",
          status: "fail",
          detail: ping.error || "WebSocket ping failed",
        });
      }
    }

    // 3. Local Wi-Fi Server
    const localUrl = localServer?.getLocalUrl() || "";
    if (!localUrl) {
      checks.push({
        name: "Local Wi-Fi Server",
        status: "fail",
        detail: "Local Wi-Fi server is not running",
      });
    } else {
      try {
        const parsed = new URL(localUrl);
        const port = parsed.port || "47821";
        const t0 = Date.now();
        const res = await fetch(`http://127.0.0.1:${port}/health`);
        const rttMs = Math.max(1, Date.now() - t0);
        if (res.ok) {
          checks.push({
            name: "Local Wi-Fi Server",
            status: "pass",
            latencyMs: rttMs,
            detail: `Listening on LAN port ${port}`,
          });
        } else {
          checks.push({
            name: "Local Wi-Fi Server",
            status: "fail",
            detail: `Port ${port} returned HTTP ${res.status}`,
          });
        }
      } catch (err) {
        checks.push({
          name: "Local Wi-Fi Server",
          status: "fail",
          detail: err instanceof Error ? err.message : "Local server health check failed",
        });
      }
    }

    // 4. Storage Folders (Photos/, Screenshots/, Files/ writable)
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

    // 5. Windows Integration (Clipboard + Explorer Context Menu)
    try {
      const formats = clipboard.availableFormats();
      const ctxEnabled = isExplorerContextMenuEnabled();
      checks.push({
        name: "Windows Integration",
        status: ctxEnabled ? "pass" : "warn",
        detail: `Clipboard OK (${formats.length} format(s)) • Explorer "Send to ClipDrop": ${ctxEnabled ? "Registered ✓" : "Not registered (enable above)"}`,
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
      `Mode: ${cfg.relayUrl.trim() ? "Hybrid (Local LAN + Cloud Relay)" : "Local-Only"}`,
      "Relay URL: [REDACTED]",
      "Room / Token: [REDACTED]",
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

async function resendHistoryItemToPhone(item: DropHistoryItem): Promise<void> {
  const cfg = store.getConfig();
  const newDropId = crypto.randomUUID();
  try {
    if (item.kind === "text" && item.textContent) {
      const bytes = Buffer.from(item.textContent, "utf8");
      const meta = {
        dropId: newDropId,
        mimeType: "text/plain; charset=utf-8",
        sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
        filename: "clip.txt",
        targetDeviceId: "all",
        source: "desktop" as const,
      };
      localServer.broadcastDropToLocalPhones(bytes, meta);
      if (cfg.relayUrl) relay.sendDrop(bytes, meta);
      return;
    }

    const sourcePath =
      item.savedPath && fs.existsSync(item.savedPath) ? item.savedPath : item.localFilePath;
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      lastTransferError = "Cannot resend: file no longer exists on disk";
      void broadcastSnapshot();
      return;
    }

    const bytes = fs.readFileSync(sourcePath);
    const meta = {
      dropId: newDropId,
      mimeType: item.mimeType || guessMimeFromPath(sourcePath),
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
      filename: item.filename,
      targetDeviceId: "all",
      source: "desktop" as const,
    };
    localServer.broadcastDropToLocalPhones(bytes, meta);
    if (cfg.relayUrl) relay.sendDrop(bytes, meta);
  } catch (err) {
    lastTransferError = err instanceof Error ? `Resend failed: ${err.message}` : "Resend failed";
    void broadcastSnapshot();
  }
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
