/**
 * ClipDrop Wire Protocol (Worker side)
 *
 * Intentionally self-contained inside `worker/` (mirrored in `desktop/`).
 * All remote traffic runs over HTTPS + WSS on TCP port 443.
 */

export const MAX_CHUNK_BYTES = 512 * 1024; // 512 KiB (safely below Cloudflare's 1 MiB WS frame limit)
export const MAX_DROP_BYTES = 25 * 1024 * 1024; // 25 MiB per image
export const OFFLINE_BUFFER_TTL_MS = 60_000; // ~60s ephemeral offline buffer
export const MAX_BUFFERED_DROPS = 20;
export const MAX_BUFFERED_BYTES = 40 * 1024 * 1024; // 40 MiB cap across buffered drops
export const HTTP_ACK_TIMEOUT_MS = 8_000;

export type DeviceRole = "desktop" | "mobile";
export type DropSource = "mobile" | "desktop" | "shortcut";

export interface DeviceInfo {
  deviceId: string;
  deviceName: string;
  role: DeviceRole;
  paused: boolean;
  shareSnips: boolean;
  connectedAt: number;
  lastSeenAt: number;
  online?: boolean;
  platform?: string;
  hasPushSubscription?: boolean;
  localUrl?: string;
}

export interface DeviceAck {
  deviceId: string;
  deviceName: string;
  status: "copied" | "saved" | "error";
  error?: string;
  ackedAt: number;
}

// ---------------------------------------------------------------------------
// Client -> Server JSON Control Messages
// ---------------------------------------------------------------------------

export interface AuthMessage {
  type: "auth";
  token: string;
  deviceId: string;
  deviceName: string;
  role: DeviceRole;
  platform?: string;
  paused?: boolean;
  shareSnips?: boolean;
  localUrl?: string;
}

export interface DeviceUpdateMessage {
  type: "device:update";
  deviceName?: string;
  platform?: string;
  paused?: boolean;
  shareSnips?: boolean;
  localUrl?: string;
}

export interface DeviceForgetMessage {
  type: "device:forget";
  deviceId: string;
}

export interface DropStartMessage {
  type: "drop:start";
  dropId: string;
  mimeType: string;
  byteLength: number;
  totalChunks: number;
  sha256?: string;
  filename?: string;
  targetDeviceId?: string; // specific deviceId or "all"
  source: DropSource;
  batchId?: string;
  batchIndex?: number;
  batchTotal?: number;
  transportNote?: string;
  transferId?: string;
  originalByteLength?: number;
  wasResized?: boolean;
}

export interface DropEndMessage {
  type: "drop:end";
  dropId: string;
}

export interface DropAckMessage {
  type: "drop:ack";
  dropId: string;
  status: "copied" | "saved" | "error";
  deviceId?: string;
  deviceName?: string;
  error?: string;
}

export interface RtcOfferMessage {
  type: "rtc-offer";
  targetDeviceId: string;
  sdp: string;
  fromDeviceId?: string;
}

export interface RtcAnswerMessage {
  type: "rtc-answer";
  targetDeviceId: string;
  sdp: string;
  fromDeviceId?: string;
}

export interface RtcIceMessage {
  type: "rtc-ice";
  targetDeviceId: string;
  candidate: unknown;
  fromDeviceId?: string;
}

export type RtcSignalMessage = RtcOfferMessage | RtcAnswerMessage | RtcIceMessage;

export interface HistoryClearMessage {
  type: "history:clear";
}

export interface DiagPingMessage {
  type: "diag:ping";
  ts: number;
}

export type ClientControlMessage =
  | AuthMessage
  | DeviceUpdateMessage
  | DeviceForgetMessage
  | DropStartMessage
  | DropEndMessage
  | DropAckMessage
  | RtcSignalMessage
  | HistoryClearMessage
  | DiagPingMessage;

// ---------------------------------------------------------------------------
// Server -> Client JSON Control Messages
// ---------------------------------------------------------------------------

export interface AuthOkMessage {
  type: "auth:ok";
  roomId: string;
  deviceId: string;
  devices: DeviceInfo[];
  lastActiveDesktopId: string | null;
}

export interface AuthErrorMessage {
  type: "auth:error";
  code: string;
  message: string;
}

export interface PresenceMessage {
  type: "presence";
  devices: DeviceInfo[];
  lastActiveDesktopId: string | null;
}

export interface RelayedDropStartMessage extends DropStartMessage {
  fromDeviceId: string;
  fromDeviceName: string;
  createdAt: number;
}

export interface DropStatusMessage {
  type: "drop:status";
  dropId: string;
  status: "delivered" | "queued" | "expired" | "no_targets" | "error";
  deliveredTo: DeviceAck[];
  queuedFor?: string[];
  message?: string;
}

export interface ErrorMessage {
  type: "error";
  code: string;
  message: string;
  dropId?: string;
}

export interface DeliveredReceipt {
  deviceId: string;
  deviceName: string;
  ackedAt: number;
}

export interface DropDeliveredMessage {
  type: "drop:delivered";
  dropId: string;
  byDeviceId: string;
  byDeviceName: string;
  deliveredTo: DeliveredReceipt[];
}

export interface RoomHistorySyncItem {
  id: string;
  direction?: "sent" | "received";
  kind: "image" | "text" | "file";
  mimeType: string;
  filename: string;
  textContent?: string;
  byteLength: number;
  fromDeviceId: string;
  fromDeviceName: string;
  fromRole: DeviceRole;
  createdAt: number;
  hasBlob: boolean;
  deliveredTo?: DeliveredReceipt[];
}

export interface HistorySyncMessage {
  type: "history_sync";
  items: RoomHistorySyncItem[];
}

export interface DiagPongMessage {
  type: "diag:pong";
  ts: number;
  serverTs: number;
  historyCount: number;
  knownDevicesCount: number;
  vapidReady: boolean;
  lastPushStatus?: string;
}

export type ServerControlMessage =
  | AuthOkMessage
  | AuthErrorMessage
  | PresenceMessage
  | RelayedDropStartMessage
  | DropEndMessage
  | DropStatusMessage
  | DropDeliveredMessage
  | HistorySyncMessage
  | DiagPongMessage
  | ErrorMessage
  | RtcSignalMessage;

// ---------------------------------------------------------------------------
// Binary Chunk Frame Encoding / Decoding
// Layout:
//   [0..1]   Magic: 0x43, 0x44 ("CD")
//   [2]      Version: 1
//   [3]      FrameType: 1 (DROP_CHUNK)
//   [4]      dropIdLen (uint8)
//   [5..5+L] dropId UTF-8 bytes
//   [+0..1]  chunkIndex (uint16 BE)
//   [+2..3]  totalChunks (uint16 BE)
//   [+4..]   raw chunk payload
// ---------------------------------------------------------------------------

const MAGIC_0 = 0x43; // 'C'
const MAGIC_1 = 0x44; // 'D'
const FRAME_VERSION = 1;
const FRAME_TYPE_CHUNK = 1;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface DecodedChunkFrame {
  dropId: string;
  chunkIndex: number;
  totalChunks: number;
  payload: Uint8Array;
}

export function encodeChunkFrame(
  dropId: string,
  chunkIndex: number,
  totalChunks: number,
  payload: Uint8Array,
): Uint8Array {
  const idBytes = textEncoder.encode(dropId);
  if (idBytes.byteLength === 0 || idBytes.byteLength > 255) {
    throw new Error("dropId must be 1..255 UTF-8 bytes");
  }
  const headerLen = 5 + idBytes.byteLength + 4;
  const frame = new Uint8Array(headerLen + payload.byteLength);
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);

  frame[0] = MAGIC_0;
  frame[1] = MAGIC_1;
  frame[2] = FRAME_VERSION;
  frame[3] = FRAME_TYPE_CHUNK;
  frame[4] = idBytes.byteLength;
  frame.set(idBytes, 5);

  const metaOffset = 5 + idBytes.byteLength;
  view.setUint16(metaOffset, chunkIndex, false);
  view.setUint16(metaOffset + 2, totalChunks, false);
  frame.set(payload, headerLen);
  return frame;
}

export function decodeChunkFrame(buffer: ArrayBuffer): DecodedChunkFrame | null {
  if (buffer.byteLength < 10) return null;
  const bytes = new Uint8Array(buffer);
  if (
    bytes[0] !== MAGIC_0 ||
    bytes[1] !== MAGIC_1 ||
    bytes[2] !== FRAME_VERSION ||
    bytes[3] !== FRAME_TYPE_CHUNK
  ) {
    return null;
  }

  const idLen = bytes[4];
  const headerLen = 5 + idLen + 4;
  if (idLen === 0 || buffer.byteLength < headerLen) return null;

  const dropId = textDecoder.decode(bytes.subarray(5, 5 + idLen));
  const view = new DataView(buffer);
  const metaOffset = 5 + idLen;
  const chunkIndex = view.getUint16(metaOffset, false);
  const totalChunks = view.getUint16(metaOffset + 2, false);
  const payload = bytes.subarray(headerLen);

  return { dropId, chunkIndex, totalChunks, payload };
}

export function splitIntoChunks(data: Uint8Array, chunkSize = MAX_CHUNK_BYTES): Uint8Array[] {
  if (data.byteLength === 0) return [new Uint8Array(0)];
  const chunks: Uint8Array[] = [];
  for (let offset = 0; offset < data.byteLength; offset += chunkSize) {
    chunks.push(data.subarray(offset, Math.min(offset + chunkSize, data.byteLength)));
  }
  return chunks;
}

// ---------------------------------------------------------------------------
// Crypto & Validation Helpers
// ---------------------------------------------------------------------------

export const ROOM_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
export const DEVICE_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

export function isValidRoomId(roomId: string | null | undefined): roomId is string {
  return typeof roomId === "string" && ROOM_ID_RE.test(roomId);
}

export function isValidToken(token: string | null | undefined): token is string {
  return typeof token === "string" && token.length >= 16 && token.length <= 256;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(value));
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
