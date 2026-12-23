/**
 * ClipDrop Local Wire Protocol (v0.2.0 — 100% Local LAN)
 */

export const MAX_CHUNK_BYTES = 512 * 1024; // 512 KiB WS binary chunk frame

export type DeviceRole = "desktop" | "mobile";
export type DropSource = "mobile" | "desktop" | "shortcut";

export interface DeviceInfo {
  deviceId: string;
  deviceName: string;
  role: DeviceRole;
  paused: boolean;
  connectedAt: number;
  lastSeenAt: number;
  online?: boolean;
  platform?: string;
}

export interface AuthMessage {
  type: "auth";
  token: string;
  deviceId: string;
  deviceName: string;
  role: DeviceRole;
  platform?: string;
}

export interface DeviceUpdateMessage {
  type: "device:update";
  deviceName?: string;
  platform?: string;
}

export interface DropStartMessage {
  type: "drop:start";
  dropId: string;
  transferId?: string;
  mimeType: string;
  byteLength: number;
  totalChunks: number;
  sha256?: string;
  filename?: string;
  targetDeviceId?: string;
  source: DropSource;
}

export interface DropEndMessage {
  type: "drop:end";
  dropId: string;
}

export type ClientControlMessage =
  | AuthMessage
  | DeviceUpdateMessage
  | DropStartMessage
  | DropEndMessage;

export interface RelayedDropStartMessage extends DropStartMessage {
  fromDeviceId: string;
  fromDeviceName: string;
  createdAt: number;
}

export interface DecodedChunkFrame {
  dropId: string;
  chunkIndex: number;
  totalChunks: number;
  payload: Buffer;
}

const FRAME_MAGIC_0 = 0x43; // 'C'
const FRAME_MAGIC_1 = 0x44; // 'D'
const FRAME_VERSION = 1;
const FRAME_TYPE_CHUNK = 1;

export function encodeChunkFrame(
  dropId: string,
  chunkIndex: number,
  totalChunks: number,
  payload: Buffer,
): Buffer {
  const idBytes = Buffer.from(dropId, "utf8");
  if (idBytes.byteLength === 0 || idBytes.byteLength > 255) {
    throw new Error("dropId must be 1..255 UTF-8 bytes");
  }
  const headerLen = 5 + idBytes.byteLength + 4;
  const frame = Buffer.allocUnsafe(headerLen + payload.byteLength);
  frame[0] = FRAME_MAGIC_0;
  frame[1] = FRAME_MAGIC_1;
  frame[2] = FRAME_VERSION;
  frame[3] = FRAME_TYPE_CHUNK;
  frame[4] = idBytes.byteLength;
  idBytes.copy(frame, 5);
  const metaOffset = 5 + idBytes.byteLength;
  frame.writeUInt16BE(chunkIndex, metaOffset);
  frame.writeUInt16BE(totalChunks, metaOffset + 2);
  payload.copy(frame, headerLen);
  return frame;
}

export function decodeChunkFrame(buf: Buffer): DecodedChunkFrame | null {
  if (buf.byteLength < 10) return null;
  if (
    buf[0] !== FRAME_MAGIC_0 ||
    buf[1] !== FRAME_MAGIC_1 ||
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
  if (totalChunks === 0 || chunkIndex >= totalChunks) return null;

  return {
    dropId,
    chunkIndex,
    totalChunks,
    payload: buf.subarray(headerLen),
  };
}

export function splitIntoChunks(bytes: Buffer, maxChunkBytes = MAX_CHUNK_BYTES): Buffer[] {
  if (bytes.byteLength === 0) return [];
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += maxChunkBytes) {
    chunks.push(bytes.subarray(offset, Math.min(offset + maxChunkBytes, bytes.byteLength)));
  }
  return chunks;
}
