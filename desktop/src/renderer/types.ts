export type ConnectionState = "disconnected" | "connecting" | "connected" | "error";

export type SaveDateGrouping = "month" | "day" | "flat";

export type HistorySourceFilter = "all" | "mobile" | "pc";

export function matchesHistoryFilter(item: DropHistoryItem, filter: HistorySourceFilter): boolean {
  if (filter === "all") return true;
  const isDesktop = item.source === "desktop";
  return filter === "pc" ? isDesktop : !isDesktop;
}

export function isTabletDeviceName(name?: string): boolean {
  return /ipad|tablet|\btab\b/i.test(name || "");
}

export interface DropToastPayload {
  id: string;
  kind: "image" | "text" | "file";
  fromDeviceName: string;
  filename: string;
  textPreview?: string;
  thumbnailDataUrl?: string;
  copiedToClipboard: boolean;
  hasSavedFile: boolean;
}

export interface ViewerSelectPayload {
  dropId: string;
  filter?: HistorySourceFilter;
}

export interface AppConfig {
  roomId: string;
  token: string;
  deviceId: string;
  deviceName: string;
  relayUrl: string;
  localHttpsUrl: string;
  setupCompleted: boolean;
  paused: boolean;
  autoSyncClipboard: boolean;
  shareSnips: boolean;
  autoStart: boolean;
  startMinimized: boolean;
  autoCopyReceived: boolean;
  autoResize1080p: boolean;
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

export interface TransferProgress {
  active: boolean;
  current: number;
  total: number;
  filename: string;
  percent: number;
}

export interface DeviceInfo {
  deviceId: string;
  deviceName: string;
  role: "desktop" | "mobile";
  paused: boolean;
  shareSnips: boolean;
  connectedAt: number;
  lastSeenAt: number;
  online?: boolean;
  platform?: string;
  hasPushSubscription?: boolean;
  localUrl?: string;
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
  localFilePath: string;
  thumbnailDataUrl: string;
}

export interface PairingInfo {
  mode: "hybrid" | "local";
  activeBaseUrl: string;
  localBaseUrl: string;
  pwaUrl: string;
  localPwaUrl: string;
  pairingCode: string;
  qrDataUrl: string;
  localQrDataUrl: string;
  shortcutEndpoint: string;
}

export interface UpdateState {
  status: "idle" | "checking" | "available" | "downloaded" | "error";
  version?: string;
  message?: string;
}

export interface RtcSignalMessage {
  type: "rtc-offer" | "rtc-answer" | "rtc-ice";
  targetDeviceId: string;
  sdp?: string;
  candidate?: unknown;
  fromDeviceId?: string;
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
  redactedReport: string;
}

export interface AppSnapshot {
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

export interface ClipDropApi {
  getVersion: () => Promise<string>;
  getState: () => Promise<AppSnapshot>;
  updateConfig: (patch: Partial<AppConfig>) => Promise<AppSnapshot>;
  joinRoom: (pairingInput: string) => Promise<AppSnapshot>;
  generatePin: (preferLocal?: boolean) => Promise<{ ok: boolean; pin: string; expiresAt: number; mode?: "local" | "cloud" }>;
  verifyRelayUrl: (rawUrl: string) => Promise<{ ok: boolean; relayUrl?: string; error?: string; snapshot?: AppSnapshot }>;
  probeClipboardRelayUrl: () => Promise<{ found: boolean; relayUrl?: string; snapshot?: AppSnapshot }>;
  resetClipboardProbe: () => Promise<{ ok: boolean }>;
  sendClipboard: () => Promise<{ ok: boolean; kind?: "image" | "text"; error?: string }>;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
  openSetupGuide: () => Promise<{ ok: boolean; error?: string }>;
  clearError: () => Promise<{ ok: boolean }>;
  createNewRoom: () => Promise<AppSnapshot>;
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
  ) => Promise<{ ok: boolean; canceled?: boolean; sentCount: number; error?: string }>;
  sendText: (text: string) => Promise<{ ok: boolean; error?: string }>;
  getPendingToast: () => Promise<DropToastPayload | null>;
  dismissToast: () => Promise<{ ok: boolean }>;
  onToastShow: (listener: (payload: DropToastPayload) => void) => () => void;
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
  clearHistory: () => Promise<AppSnapshot>;
  pickSaveFolder: () => Promise<{ canceled: boolean; path?: string; snapshot?: AppSnapshot }>;
  pickCategoryFolder: (category: "Photos" | "Files" | "Screenshots") => Promise<{ canceled: boolean; path?: string; snapshot?: AppSnapshot }>;
  openSaveFolder: () => Promise<{ ok: boolean; error?: string }>;
  resetSaveFolder: () => Promise<{ ok: boolean; path?: string; snapshot?: AppSnapshot }>;
  showInFolder: (dropId: string) => Promise<{ ok: boolean; error?: string }>;
  copyText: (text: string) => Promise<{ ok: boolean }>;
  reconnect: () => Promise<{ ok: boolean }>;
  forgetDevice: (deviceId: string) => Promise<{ ok: boolean }>;
  runSystemCheck: () => Promise<SystemCheckReport>;
  installUpdate: () => Promise<void>;
  sendRtcSignal: (msg: RtcSignalMessage) => Promise<{ ok: boolean }>;
  setLanPeerStatus: (peerId: string, open: boolean) => Promise<{ ok: boolean }>;
  deliverLanDrop: (meta: Record<string, unknown>, bytes: Uint8Array) => Promise<{ ok: boolean; error?: string }>;
  onRtcSignal: (listener: (msg: RtcSignalMessage) => void) => () => void;
  onViewerSelect: (listener: (payload: ViewerSelectPayload) => void) => () => void;
  onTransferProgress: (listener: (progress: TransferProgress) => void) => () => void;
  quit: () => Promise<void>;
  onStateChange: (listener: (snapshot: AppSnapshot) => void) => () => void;
}

declare global {
  interface Window {
    clipdrop: ClipDropApi;
  }
}
