/**
 * ClipDrop Wire Protocol (Desktop mirror)
 *
 * Intentionally mirrored from `worker/src/protocol.ts` with zero cross-folder imports.
 */

export const MAX_CHUNK_BYTES = 512 * 1024; // 512 KiB
export const MAX_DROP_BYTES = 25 * 1024 * 1024; // 25 MiB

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
  targetDeviceId?: string;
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
  | DiagPingMessage;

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
  ackedAt: number;
  deliveredTo: DeliveredReceipt[];
}

export interface ErrorMessage {
  type: "error";
  code: string;
  message: string;
  dropId?: string;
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
  | DiagPongMessage
  | ErrorMessage
  | RtcSignalMessage;

// Binary Chunk Frame Encoding / Decoding
const MAGIC_0 = 0x43; // 'C'
const MAGIC_1 = 0x44; // 'D'
const FRAME_VERSION = 1;
const FRAME_TYPE_CHUNK = 1;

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
  const idBytes = Buffer.from(dropId, "utf8");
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

export function decodeChunkFrame(buf: Buffer): DecodedChunkFrame | null {
  if (buf.byteLength < 10) return null;
  if (
    buf[0] !== MAGIC_0 ||
    buf[1] !== MAGIC_1 ||
    buf[2] !== FRAME_VERSION ||
    buf[3] !== FRAME_TYPE_CHUNK
  ) {
    return null;
  }

  const idLen = buf[4];
  const headerLen = 5 + idLen + 4;
  if (idLen === 0 || buf.byteLength < headerLen) return null;

  const dropId = buf.subarray(5, 5 + idLen).toString("utf8");
  const metaOffset = 5 + idLen;
  const chunkIndex = buf.readUInt16BE(metaOffset);
  const totalChunks = buf.readUInt16BE(metaOffset + 2);
  const payload = buf.subarray(headerLen);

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
