import { contextBridge, ipcRenderer, webUtils } from "electron";

export interface ClipDropBridge {
  getVersion: () => Promise<string>;
  getState: () => Promise<unknown>;
  updateConfig: (patch: Record<string, unknown>) => Promise<unknown>;
  joinRoom: (pairingInput: string) => Promise<unknown>;
  generatePin: (preferLocal?: boolean) => Promise<{ ok: boolean; pin: string; expiresAt: number; mode?: "local" | "cloud" }>;
  verifyRelayUrl: (rawUrl: string) => Promise<{ ok: boolean; relayUrl?: string; error?: string; snapshot?: unknown }>;
  probeClipboardRelayUrl: () => Promise<{ found: boolean; relayUrl?: string; snapshot?: unknown }>;
  resetClipboardProbe: () => Promise<{ ok: boolean }>;
  sendClipboard: () => Promise<{ ok: boolean; kind?: "image" | "text"; error?: string }>;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
  openSetupGuide: () => Promise<{ ok: boolean; error?: string }>;
  clearError: () => Promise<{ ok: boolean }>;
  createNewRoom: () => Promise<unknown>;
  recopyHistory: (dropId: string) => Promise<{ ok: boolean; error?: string }>;
  deleteHistoryItem: (dropId: string) => Promise<unknown>;
  deleteHistoryItems: (dropIds: string[]) => Promise<unknown>;
  openViewer: (dropId: string, filter?: "all" | "mobile" | "pc") => Promise<{ ok: boolean }>;
  setPinned: (pinned: boolean) => Promise<{ ok: boolean; pinned: boolean }>;
  hideToTray: () => Promise<{ ok: boolean }>;
  setContextMenuEnabled: (enabled: boolean) => Promise<{ ok: boolean; error?: string; snapshot?: unknown }>;
  showHistoryContextMenu: (dropId: string, filter?: "all" | "mobile" | "pc") => Promise<{ ok: boolean }>;
  windowControl: (action: "minimize" | "maximize" | "close") => Promise<{ ok: boolean }>;
  getWindowBoundsState: () => Promise<{
    maximized: boolean;
    bounds: { x: number; y: number; width: number; height: number };
  } | null>;
  setWindowMaximized: (
    maximized: boolean,
    restoreBounds?: { x: number; y: number; width: number; height: number },
  ) => Promise<{ ok: boolean; maximized?: boolean }>;
  togglePinHistory: (dropId: string) => Promise<unknown>;
  pickAndSendFiles: (
    kind?: "photos" | "files",
  ) => Promise<{ ok: boolean; canceled?: boolean; sentCount: number; error?: string }>;
  sendText: (text: string) => Promise<{ ok: boolean; error?: string }>;
  getPendingToast: () => Promise<unknown>;
  dismissToast: () => Promise<{ ok: boolean }>;
  onToastShow: (listener: (payload: unknown) => void) => () => void;
  sendFiles: (filePaths: string[]) => Promise<{ ok: boolean; sentCount: number; error?: string }>;
  getFilePath: (file: File) => string;
  getHistoryImage: (dropId: string) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
  getHistoryImageBytes: (
    dropId: string,
  ) => Promise<{ ok: boolean; bytes?: Uint8Array; mimeType?: string; error?: string }>;
  saveHistoryImage: (dropId: string) => Promise<{ ok: boolean; canceled?: boolean; savedPath?: string; error?: string }>;
  copyImageDataUrl: (dataUrl: string) => Promise<{ ok: boolean; error?: string }>;
  saveImageDataUrl: (
    dataUrl: string,
    defaultFilename: string,
    format?: "png" | "jpeg",
  ) => Promise<{ ok: boolean; canceled?: boolean; savedPath?: string; error?: string }>;
  sendImageDataUrl: (
    dataUrl: string,
    filename: string,
    mimeType?: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  clearHistory: () => Promise<unknown>;
  pickSaveFolder: () => Promise<{ canceled: boolean; path?: string; snapshot?: unknown }>;
  pickCategoryFolder: (category: "Photos" | "Files" | "Screenshots") => Promise<{ canceled: boolean; path?: string; snapshot?: unknown }>;
  openSaveFolder: () => Promise<{ ok: boolean; error?: string }>;
  resetSaveFolder: () => Promise<{ ok: boolean; path?: string; snapshot?: unknown }>;
  showInFolder: (dropId: string) => Promise<{ ok: boolean; error?: string }>;
  copyText: (text: string) => Promise<{ ok: boolean }>;
  reconnect: () => Promise<{ ok: boolean }>;
  forgetDevice: (deviceId: string) => Promise<{ ok: boolean }>;
  runSystemCheck: () => Promise<unknown>;
  installUpdate: () => Promise<void>;
  sendRtcSignal: (msg: unknown) => Promise<{ ok: boolean }>;
  setLanPeerStatus: (peerId: string, open: boolean) => Promise<{ ok: boolean }>;
  deliverLanDrop: (meta: unknown, bytes: Uint8Array) => Promise<{ ok: boolean; error?: string }>;
  onRtcSignal: (listener: (msg: unknown) => void) => () => void;
  onViewerSelect: (listener: (payload: { dropId: string; filter?: "all" | "mobile" | "pc" }) => void) => () => void;
  onTransferProgress: (listener: (progress: unknown) => void) => () => void;
  quit: () => Promise<void>;
  onStateChange: (listener: (snapshot: unknown) => void) => () => void;
}

const api: ClipDropBridge = {
  getVersion: () => ipcRenderer.invoke("clipdrop:get-version"),
  getState: () => ipcRenderer.invoke("clipdrop:get-state"),
  updateConfig: (patch) => ipcRenderer.invoke("clipdrop:update-config", patch),
  joinRoom: (pairingInput) => ipcRenderer.invoke("clipdrop:join-room", pairingInput),
  generatePin: (preferLocal) => ipcRenderer.invoke("clipdrop:generate-pin", preferLocal),
  verifyRelayUrl: (rawUrl) => ipcRenderer.invoke("clipdrop:verify-relay-url", rawUrl),
  probeClipboardRelayUrl: () => ipcRenderer.invoke("clipdrop:probe-clipboard-relay-url"),
  resetClipboardProbe: () => ipcRenderer.invoke("clipdrop:reset-clipboard-probe"),
  sendClipboard: () => ipcRenderer.invoke("clipdrop:send-clipboard"),
  openExternal: (url) => ipcRenderer.invoke("clipdrop:open-external", url),
  openSetupGuide: () => ipcRenderer.invoke("clipdrop:open-setup-guide"),
  clearError: () => ipcRenderer.invoke("clipdrop:clear-error"),
  createNewRoom: () => ipcRenderer.invoke("clipdrop:create-new-room"),
  recopyHistory: (dropId) => ipcRenderer.invoke("clipdrop:recopy-history", dropId),
  deleteHistoryItem: (dropId) => ipcRenderer.invoke("clipdrop:delete-history-item", dropId),
  deleteHistoryItems: (dropIds) => ipcRenderer.invoke("clipdrop:delete-history-items", dropIds),
  openViewer: (dropId, filter) => ipcRenderer.invoke("clipdrop:open-viewer", dropId, filter),
  setPinned: (pinned) => ipcRenderer.invoke("clipdrop:set-pinned", pinned),
  hideToTray: () => ipcRenderer.invoke("clipdrop:hide-to-tray"),
  setContextMenuEnabled: (enabled) => ipcRenderer.invoke("clipdrop:set-context-menu-enabled", enabled),
  showHistoryContextMenu: (dropId, filter) =>
    ipcRenderer.invoke("clipdrop:show-history-context-menu", dropId, filter),
  windowControl: (action) => ipcRenderer.invoke("clipdrop:window-control", action),
  getWindowBoundsState: () => ipcRenderer.invoke("clipdrop:get-window-bounds-state"),
  setWindowMaximized: (maximized, restoreBounds) =>
    ipcRenderer.invoke("clipdrop:set-window-maximized", maximized, restoreBounds),
  togglePinHistory: (dropId) => ipcRenderer.invoke("clipdrop:toggle-pin-history", dropId),
  pickAndSendFiles: (kind) => ipcRenderer.invoke("clipdrop:pick-and-send-files", kind),
  sendText: (text) => ipcRenderer.invoke("clipdrop:send-text", text),
  getPendingToast: () => ipcRenderer.invoke("clipdrop:get-pending-toast"),
  dismissToast: () => ipcRenderer.invoke("clipdrop:dismiss-toast"),
  onToastShow: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => {
      listener(payload);
    };
    ipcRenderer.on("clipdrop:toast-show", handler);
    return () => {
      ipcRenderer.removeListener("clipdrop:toast-show", handler);
    };
  },
  sendFiles: (filePaths) => ipcRenderer.invoke("clipdrop:send-files", filePaths),
  getFilePath: (file) => webUtils.getPathForFile(file),
  getHistoryImage: (dropId) => ipcRenderer.invoke("clipdrop:get-history-image", dropId),
  getHistoryImageBytes: (dropId) => ipcRenderer.invoke("clipdrop:get-history-image-bytes", dropId),
  saveHistoryImage: (dropId) => ipcRenderer.invoke("clipdrop:save-history-image", dropId),
  copyImageDataUrl: (dataUrl) => ipcRenderer.invoke("clipdrop:copy-image-data-url", dataUrl),
  saveImageDataUrl: (dataUrl, defaultFilename, format) =>
    ipcRenderer.invoke("clipdrop:save-image-data-url", dataUrl, defaultFilename, format),
  sendImageDataUrl: (dataUrl, filename, mimeType) =>
    ipcRenderer.invoke("clipdrop:send-image-data-url", dataUrl, filename, mimeType),
  clearHistory: () => ipcRenderer.invoke("clipdrop:clear-history"),
  pickSaveFolder: () => ipcRenderer.invoke("clipdrop:pick-save-folder"),
  pickCategoryFolder: (category) => ipcRenderer.invoke("clipdrop:pick-category-folder", category),
  openSaveFolder: () => ipcRenderer.invoke("clipdrop:open-save-folder"),
  resetSaveFolder: () => ipcRenderer.invoke("clipdrop:reset-save-folder"),
  showInFolder: (dropId) => ipcRenderer.invoke("clipdrop:show-in-folder", dropId),
  copyText: (text) => ipcRenderer.invoke("clipdrop:copy-text", text),
  reconnect: () => ipcRenderer.invoke("clipdrop:reconnect"),
  forgetDevice: (deviceId) => ipcRenderer.invoke("clipdrop:forget-device", deviceId),
  runSystemCheck: () => ipcRenderer.invoke("clipdrop:run-system-check"),
  installUpdate: () => ipcRenderer.invoke("clipdrop:install-update"),
  sendRtcSignal: (msg) => ipcRenderer.invoke("clipdrop:send-rtc-signal", msg),
  setLanPeerStatus: (peerId, open) => ipcRenderer.invoke("clipdrop:set-lan-peer-status", peerId, open),
  deliverLanDrop: (meta, bytes) => ipcRenderer.invoke("clipdrop:deliver-lan-drop", meta, bytes),
  onRtcSignal: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, msg: unknown) => {
      listener(msg);
    };
    ipcRenderer.on("clipdrop:rtc-signal", handler);
    return () => {
      ipcRenderer.removeListener("clipdrop:rtc-signal", handler);
    };
  },
  onViewerSelect: (listener) => {
    const handler = (
      _event: Electron.IpcRendererEvent,
      payload: string | { dropId: string; filter?: "all" | "mobile" | "pc" },
    ) => {
      if (typeof payload === "string") {
        listener({ dropId: payload });
      } else {
        listener(payload);
      }
    };
    ipcRenderer.on("clipdrop:viewer-select", handler);
    return () => {
      ipcRenderer.removeListener("clipdrop:viewer-select", handler);
    };
  },
  onTransferProgress: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, progress: unknown) => {
      listener(progress);
    };
    ipcRenderer.on("clipdrop:transfer-progress", handler);
    return () => {
      ipcRenderer.removeListener("clipdrop:transfer-progress", handler);
    };
  },
  quit: () => ipcRenderer.invoke("clipdrop:quit"),
  onStateChange: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: unknown) => {
      listener(snapshot);
    };
    ipcRenderer.on("clipdrop:state", handler);
    return () => {
      ipcRenderer.removeListener("clipdrop:state", handler);
    };
  },
};

contextBridge.exposeInMainWorld("clipdrop", api);
