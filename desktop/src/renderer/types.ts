export type ConnectionState = "disconnected" | "connecting" | "connected" | "error";

export type SaveDateGrouping = "month" | "day" | "flat";

export interface AppConfig {
  roomId: string;
  token: string;
  deviceId: string;
  deviceName: string;
  relayUrl: string;
  setupCompleted: boolean;
  paused: boolean;
  shareSnips: boolean;
  autoStart: boolean;
  autoResize1080p: boolean;
  notifications: boolean;
  saveToFolder: boolean;
  saveFolderPath: string;
  saveDateGrouping: SaveDateGrouping;
}

export interface DeviceInfo {
  deviceId: string;
  deviceName: string;
  role: "desktop" | "mobile";
  paused: boolean;
  shareSnips: boolean;
  connectedAt: number;
  lastSeenAt: number;
}

export interface DropHistoryItem {
  id: string;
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

export interface AppSnapshot {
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
  clearError: () => Promise<{ ok: boolean }>;
  createNewRoom: () => Promise<AppSnapshot>;
  recopyHistory: (dropId: string) => Promise<{ ok: boolean; error?: string }>;
  getHistoryImage: (dropId: string) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
  saveHistoryImage: (dropId: string) => Promise<{ ok: boolean; canceled?: boolean; savedPath?: string; error?: string }>;
  clearHistory: () => Promise<AppSnapshot>;
  pickSaveFolder: () => Promise<{ canceled: boolean; path?: string; snapshot?: AppSnapshot }>;
  openSaveFolder: () => Promise<{ ok: boolean; error?: string }>;
  resetSaveFolder: () => Promise<{ ok: boolean; path?: string; snapshot?: AppSnapshot }>;
  showInFolder: (dropId: string) => Promise<{ ok: boolean; error?: string }>;
  copyText: (text: string) => Promise<{ ok: boolean }>;
  reconnect: () => Promise<{ ok: boolean }>;
  installUpdate: () => Promise<void>;
  sendRtcSignal: (msg: RtcSignalMessage) => Promise<{ ok: boolean }>;
  setLanPeerStatus: (peerId: string, open: boolean) => Promise<{ ok: boolean }>;
  deliverLanDrop: (meta: Record<string, unknown>, bytes: Uint8Array) => Promise<{ ok: boolean; error?: string }>;
  onRtcSignal: (listener: (msg: RtcSignalMessage) => void) => () => void;
  quit: () => Promise<void>;
  onStateChange: (listener: (snapshot: AppSnapshot) => void) => () => void;
}

declare global {
  interface Window {
    clipdrop: ClipDropApi;
  }
}
