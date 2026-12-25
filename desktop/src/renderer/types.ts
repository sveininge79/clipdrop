export type SaveDateGrouping = "month" | "day" | "flat";
export type ConnectionMode = "local-server" | "client";

export interface AppConfig {
  connectionMode: ConnectionMode;
  remoteServerUrl: string;
  remoteDeviceToken: string;
  remoteDeviceId: string;
  remoteRoomId: string;
  hubLastSeq?: number;
  roomId: string;
  token: string;
  deviceId: string;
  deviceName: string;
  serverPort: number;
  useMdnsHostname: boolean;
  customShareUrl: string;
  maxUploadMb: number;
  setupCompleted: boolean;
  paused: boolean;
  autoSyncClipboard: boolean;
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

export interface DeviceInfo {
  deviceId: string;
  deviceName: string;
  role: "desktop" | "mobile";
  paused: boolean;
  connectedAt: number;
  lastSeenAt: number;
  online?: boolean;
  platform?: string;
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
  localFilePath: string;
  thumbnailDataUrl: string;
}

export interface DropToastPayload {
  id: string;
  kind: "image" | "text" | "file";
  fromDeviceName: string;
  filename: string;
  textPreview?: string;
  thumbnailDataUrl?: string;
  copiedToClipboard?: boolean;
  hasSavedFile?: boolean;
}

export interface TransferProgress {
  active: boolean;
  current: number;
  total: number;
  filename: string;
  percent: number;
}

export type HistorySourceFilter = "all" | "mobile" | "pc";

export function isTabletDeviceName(name: string): boolean {
  return /ipad|tablet|tab/i.test(name || "");
}

export function matchesHistoryFilter(item: DropHistoryItem, filter: HistorySourceFilter): boolean {
  if (filter === "all") return true;
  if (filter === "pc") return item.source === "desktop";
  return item.source !== "desktop";
}

export interface PairingInfo {
  activeBaseUrl: string;
  localBaseUrl: string;
  mdnsBaseUrl: string | null;
  pwaUrl: string;
  ipPwaUrl: string;
  pairingCode: string;
  qrDataUrl: string;
  ipQrDataUrl: string;
  shortcutEndpoint: string;
}

export interface UpdateState {
  status: "idle" | "checking" | "available" | "downloaded" | "error";
  version?: string;
  message?: string;
}

export interface SystemCheckItem {
  name: string;
  status: "pass" | "warn" | "fail";
  latencyMs?: number;
  detail: string;
}

export interface SystemCheckReport {
  ok: boolean;
  checks: SystemCheckItem[];
  firewallCommand: string;
  redactedReport: string;
}

export interface RemoteAddDeviceResult {
  ok: boolean;
  error?: string;
  device?: { id: string; name: string; type: string };
  pin?: string;
  pinExpiresAt?: number;
  qrDataUrl?: string;
  pwaPairUrl?: string;
  shortcutEndpoint?: string;
  publicOrigin?: string;
}

export interface AppSnapshot {
  config: AppConfig;
  connectionMode: ConnectionMode;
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

export interface ClipDropApi {
  getVersion: () => Promise<string>;
  getState: () => Promise<AppSnapshot>;
  updateConfig: (patch: Partial<AppConfig>) => Promise<AppSnapshot>;
  generatePin: () => Promise<{ ok: boolean; pin: string; expiresAt: number }>;
  pairWithHub: (
    serverUrl: string,
    pin: string,
  ) => Promise<{ ok: boolean; error?: string; snapshot?: AppSnapshot }>;
  disconnectHub: () => Promise<AppSnapshot>;
  addRemoteDevice: (
    name: string,
    type: "iphone" | "desktop" | "android" | "browser" | "shortcut",
  ) => Promise<RemoteAddDeviceResult>;
  sendClipboard: (targetDeviceIds?: string[] | null) => Promise<{ ok: boolean; kind?: "image" | "text"; error?: string }>;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
  openSetupGuide: () => Promise<{ ok: boolean; error?: string }>;
  clearError: () => Promise<{ ok: boolean }>;
  createNewRoom: () => Promise<AppSnapshot>;
  forgetDevice: (deviceId: string) => Promise<AppSnapshot>;
  recopyHistory: (dropId: string) => Promise<{ ok: boolean; error?: string }>;
  deleteHistoryItem: (dropId: string) => Promise<AppSnapshot>;
  deleteHistoryItems: (dropIds: string[]) => Promise<AppSnapshot>;
  openViewer: (dropId: string, filter?: HistorySourceFilter) => Promise<{ ok: boolean }>;
  setPinned: (pinned: boolean) => Promise<{ ok: boolean; pinned: boolean }>;
  hideToTray: () => Promise<{ ok: boolean }>;
  setContextMenuEnabled: (enabled: boolean) => Promise<{ ok: boolean; error?: string; snapshot?: AppSnapshot }>;
  showHistoryContextMenu: (dropId: string, filter?: HistorySourceFilter) => Promise<{ ok: boolean }>;
  windowControl: (action: "minimize" | "maximize" | "close") => Promise<{ ok: boolean }>;
  getWindowBoundsState: () => Promise<{
    maximized: boolean;
    bounds: { x: number; y: number; width: number; height: number };
  } | null>;
  setWindowMaximized: (
    maximized: boolean,
    restoreBounds?: { x: number; y: number; width: number; height: number },
  ) => Promise<{ ok: boolean; maximized?: boolean }>;
  togglePinHistory: (dropId: string) => Promise<AppSnapshot>;
  pickAndSendFiles: (
    kind?: "photos" | "files",
    targetDeviceIds?: string[] | null,
  ) => Promise<{ ok: boolean; canceled?: boolean; sentCount: number; error?: string }>;
  sendText: (text: string, targetDeviceIds?: string[] | null) => Promise<{ ok: boolean; error?: string }>;
  getPendingToast: () => Promise<DropToastPayload | null>;
  dismissToast: () => Promise<{ ok: boolean }>;
  onToastShow: (listener: (payload: DropToastPayload) => void) => () => void;
  sendFiles: (filePaths: string[], targetDeviceIds?: string[] | null) => Promise<{ ok: boolean; sentCount: number; error?: string }>;
  getFilePath: (file: File) => string;
  getHistoryImage: (dropId: string) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
  getHistoryImageBytes: (
    dropId: string,
  ) => Promise<{ ok: boolean; bytes?: Uint8Array; mimeType?: string; error?: string }>;
  saveHistoryAs: (dropId: string) => Promise<{ ok: boolean; canceled?: boolean; savedPath?: string; error?: string }>;
  copyImageDataUrl: (dataUrl: string) => Promise<{ ok: boolean; error?: string }>;
  saveImageDataUrl: (
    dataUrl: string,
    defaultFilename: string,
    format?: "png" | "jpeg" | "webp",
  ) => Promise<{ ok: boolean; canceled?: boolean; savedPath?: string; error?: string }>;
  sendImageDataUrl: (
    dataUrl: string,
    filename: string,
    mimeType?: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  clearHistory: () => Promise<AppSnapshot>;
  pickSaveFolder: () => Promise<{ canceled: boolean; path?: string; snapshot?: AppSnapshot }>;
  pickCategoryFolder: (category: "Photos" | "Files" | "Screenshots") => Promise<{ canceled: boolean; path?: string; snapshot?: AppSnapshot }>;
  openSaveFolder: () => Promise<{ ok: boolean; error?: string }>;
  resetSaveFolder: () => Promise<{ ok: boolean; path?: string; snapshot?: AppSnapshot }>;
  showInFolder: (dropId: string) => Promise<{ ok: boolean; error?: string }>;
  copyText: (text: string) => Promise<{ ok: boolean }>;
  allowFirewall: () => Promise<{ ok: boolean; error?: string }>;
  runSystemCheck: () => Promise<SystemCheckReport>;
  installUpdate: () => Promise<void>;
  onViewerSelect: (listener: (payload: { dropId: string; filter?: HistorySourceFilter }) => void) => () => void;
  onTransferProgress: (listener: (progress: TransferProgress) => void) => () => void;
  quit: () => Promise<void>;
  onStateChange: (listener: (snapshot: AppSnapshot) => void) => () => void;
}

declare global {
  interface Window {
    clipdrop: ClipDropApi;
  }
}
