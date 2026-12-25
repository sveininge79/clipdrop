export const SERVER_VERSION = "0.3.7";
export const APPLE_SHORTCUT_INSTALL_URL =
  "https://www.icloud.com/shortcuts/70506b34a5144467bd77cc7bca559618";

export type UserRole = "admin" | "user";
export type DeviceType = "desktop" | "iphone" | "android" | "browser" | "shortcut";
export type ItemKind = "image" | "text" | "file";

export interface UserRecord {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  passwordHash: string;
  disabled: boolean;
  /** Optional storage quota in MiB (null or 0 = unlimited) */
  quotaMb: number | null;
  roomId: string;
  createdAt: number;
}

export interface PushSubscriptionRecord {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface DeviceRecord {
  id: string;
  userId: string;
  name: string;
  type: DeviceType;
  token: string;
  createdAt: number;
  lastSeenAt: number;
  revokedAt?: number | null;
  pushSubscription?: PushSubscriptionRecord | null;
}

export interface HistoryItemRecord {
  id: string;
  userId: string;
  seq: number;
  deliveredDeviceIds: string[];
  transferId?: string;
  kind: ItemKind;
  filename: string;
  mimeType: string;
  byteLength: number;
  sha256: string;
  textContent?: string;
  fromDeviceId: string;
  fromDeviceName: string;
  /** Optional target device IDs (null/empty = All Devices in workspace) */
  targetDeviceIds?: string[] | null;
  targetDeviceNames?: string[];
  /** Relative path under CLIPDROP_MEDIA_DIR (empty for text items) */
  mediaRelPath: string;
  /** Relative path under CLIPDROP_CONFIG_DIR/thumbs (empty if no thumbnail) */
  thumbRelPath: string;
  createdAt: number;
}

export interface ServerSettings {
  serverName: string;
  publicUrl: string;
  retentionDays: number;
  maxUploadMb: number;
}

export interface PersistedState {
  schemaVersion: number;
  sessionSecret: string;
  recoveryKeyHash?: string | null;
  vapidPublicKey?: string;
  vapidPrivateKey?: string;
  userSeqs: Record<string, number>;
  settings: ServerSettings;
  users: UserRecord[];
  devices: DeviceRecord[];
  history: HistoryItemRecord[];
}

export interface PairingPinEntry {
  pin: string;
  userId: string;
  deviceId: string;
  expiresAt: number;
}

export interface PublicUserDto {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  disabled: boolean;
  quotaMb: number | null;
  roomId: string;
  storageUsedBytes: number;
  deviceCount: number;
  itemCount: number;
  createdAt: number;
}

export interface PublicDeviceDto {
  id: string;
  userId: string;
  name: string;
  type: DeviceType;
  online: boolean;
  lastSeenAt: number;
  createdAt: number;
}

export interface PublicHistoryItemDto {
  id: string;
  seq: number;
  transferId?: string;
  kind: ItemKind;
  filename: string;
  mimeType: string;
  byteLength: number;
  sha256: string;
  textContent?: string;
  fromDeviceId: string;
  fromDeviceName: string;
  targetDeviceIds?: string[] | null;
  targetDeviceNames?: string[];
  fileUrl: string;
  thumbUrl: string;
  createdAt: number;
}
