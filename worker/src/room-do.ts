import { DurableObject } from "cloudflare:workers";
import {
  DEVICE_ID_RE,
  HTTP_ACK_TIMEOUT_MS,
  MAX_BUFFERED_BYTES,
  MAX_BUFFERED_DROPS,
  MAX_CHUNK_BYTES,
  MAX_DROP_BYTES,
  OFFLINE_BUFFER_TTL_MS,
  decodeChunkFrame,
  encodeChunkFrame,
  isValidToken,
  sha256Hex,
  splitIntoChunks,
  timingSafeEqualHex,
  type ClientControlMessage,
  type DeviceAck,
  type DeviceInfo,
  type DeviceRole,
  type DropAckMessage,
  type DropStartMessage,
  type RelayedDropStartMessage,
  type RoomHistorySyncItem,
  type RtcSignalMessage,
  type ServerControlMessage,
} from "./protocol";

const MAX_ROOM_HISTORY_ITEMS = 20;
const MAX_SQLITE_BLOB_BYTES = 1_500_000; // 1.5 MiB cap per SQLite cached blob (safely under 2 MiB DO row limit)

interface SocketAttachment {
  authenticated: boolean;
  roomId: string;
  deviceId: string;
  deviceName: string;
  role: DeviceRole;
  paused: boolean;
  shareSnips: boolean;
  connectedAt: number;
  lastSeenAt: number;
}

interface InFlightDrop {
  meta: RelayedDropStartMessage;
  senderWs: WebSocket;
  chunks: Array<Uint8Array | undefined>;
  receivedChunks: number;
  receivedBytes: number;
  createdAt: number;
}

interface BufferedDrop {
  meta: RelayedDropStartMessage;
  chunks: Uint8Array[];
  byteLength: number;
  targetDeviceId: string; // specific deviceId or "all"
  senderDeviceId: string;
  deliveredDeviceIds: Set<string>;
  expiresAt: number;
}

interface ActiveDelivery {
  dropId: string;
  senderDeviceId: string;
  acks: DeviceAck[];
  httpResolve?: (acks: DeviceAck[]) => void;
  httpTimer?: ReturnType<typeof setTimeout>;
  createdAt: number;
}

export class RoomDO extends DurableObject<Env> {
  private inFlight = new Map<string, InFlightDrop>();
  private bufferedDrops = new Map<string, BufferedDrop>();
  private activeDeliveries = new Map<string, ActiveDelivery>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);

    // Free-Tier superpower: Cloudflare edge replies "pong" to "ping" without waking the DO.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));

    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS room_history (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          filename TEXT NOT NULL,
          text_content TEXT,
          byte_length INTEGER NOT NULL,
          from_device_id TEXT NOT NULL,
          from_device_name TEXT NOT NULL,
          from_role TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          payload BLOB
        );
        CREATE INDEX IF NOT EXISTS idx_room_history_created ON room_history (created_at DESC);
      `);
    });
  }

  // -------------------------------------------------------------------------
  // HTTP & WebSocket Entrypoint
  // -------------------------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      return this.handleWebSocketUpgrade(request, url);
    }

    if (request.method === "POST" && url.pathname.endsWith("/drop")) {
      return this.handleHttpDrop(request, url);
    }

    if (request.method === "GET" && url.pathname.endsWith("/status")) {
      return this.handleRoomStatus(request);
    }

    const historyBlobMatch = /^\/api\/history\/([a-zA-Z0-9_-]{4,80})$/.exec(url.pathname);
    if (request.method === "GET" && historyBlobMatch) {
      return this.handleHistoryBlobFetch(request, historyBlobMatch[1]);
    }

    if (request.method === "POST" && url.pathname === "/pin/store") {
      return this.handlePinStore(request);
    }

    if (request.method === "POST" && url.pathname === "/pin/claim") {
      return this.handlePinClaim();
    }

    return Response.json({ ok: false, error: "Not found" }, { status: 404 });
  }

  private handleWebSocketUpgrade(_request: Request, url: URL): Response {
    const roomId = url.searchParams.get("room") ?? "unknown";
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const attachment: SocketAttachment = {
      authenticated: false,
      roomId,
      deviceId: "",
      deviceName: "",
      role: "desktop",
      paused: false,
      shareSnips: true,
      connectedAt: Date.now(),
      lastSeenAt: Date.now(),
    };

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(attachment);

    return new Response(null, { status: 101, webSocket: client });
  }

  // -------------------------------------------------------------------------
  // WebSocket Hibernation Handlers
  // -------------------------------------------------------------------------

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const att = this.getAttachment(ws);
    if (!att) {
      ws.close(1011, "Missing socket state");
      return;
    }

    if (typeof message === "string") {
      await this.handleTextMessage(ws, att, message);
      return;
    }

    if (!att.authenticated) {
      this.sendJson(ws, {
        type: "auth:error",
        code: "UNAUTHENTICATED",
        message: "Authenticate before sending binary frames",
      });
      return;
    }

    this.handleBinaryChunk(ws, att, message);
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    const att = this.getAttachment(ws);
    this.cleanupInFlightForSocket(ws);
    try {
      ws.close(code, reason);
    } catch {
      // Socket already closed
    }
    if (att?.authenticated) {
      this.logEvent("ws_close", { deviceId: att.deviceId, role: att.role, code });
      this.broadcastPresence();
    }
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    const att = this.getAttachment(ws);
    this.cleanupInFlightForSocket(ws);
    if (att?.authenticated) {
      this.logEvent("ws_error", { deviceId: att.deviceId, role: att.role });
      this.broadcastPresence();
    }
  }

  // -------------------------------------------------------------------------
  // Alarm Handler (Expires 60s Offline Buffer & Stale In-Flight Drops)
  // -------------------------------------------------------------------------

  async alarm(): Promise<void> {
    const now = Date.now();
    let nextAlarmAt: number | null = null;

    for (const [dropId, buffered] of this.bufferedDrops) {
      if (buffered.expiresAt <= now) {
        this.bufferedDrops.delete(dropId);
        this.notifySenderStatus(buffered.senderDeviceId, {
          type: "drop:status",
          dropId,
          status: "expired",
          deliveredTo: [],
          message: "Offline buffer expired after 60 seconds",
        });
        this.logEvent("buffer_expired", { dropId });
      } else if (nextAlarmAt === null || buffered.expiresAt < nextAlarmAt) {
        nextAlarmAt = buffered.expiresAt;
      }
    }

    // Clean up stale incomplete uploads (> 60s)
    for (const [dropId, inflight] of this.inFlight) {
      if (now - inflight.createdAt > OFFLINE_BUFFER_TTL_MS) {
        this.inFlight.delete(dropId);
      }
    }

    // Clean up old active delivery trackers (> 2m)
    for (const [dropId, delivery] of this.activeDeliveries) {
      if (now - delivery.createdAt > 120_000 && !delivery.httpResolve) {
        this.activeDeliveries.delete(dropId);
      }
    }

    // Clean up expired pairing PIN if this DO is a PIN holder
    const pinRaw = this.getMeta("pairing_pin_payload");
    if (pinRaw) {
      try {
        const pinObj = JSON.parse(pinRaw) as { expiresAt: number };
        if (pinObj.expiresAt <= now) {
          this.deleteMeta("pairing_pin_payload");
        } else if (nextAlarmAt === null || pinObj.expiresAt < nextAlarmAt) {
          nextAlarmAt = pinObj.expiresAt;
        }
      } catch {
        this.deleteMeta("pairing_pin_payload");
      }
    }

    if (nextAlarmAt !== null) {
      await this.ctx.storage.setAlarm(nextAlarmAt);
    }
  }

  // -------------------------------------------------------------------------
  // Text Control Messages
  // -------------------------------------------------------------------------

  private async handleTextMessage(
    ws: WebSocket,
    att: SocketAttachment,
    raw: string,
  ): Promise<void> {
    let msg: ClientControlMessage;
    try {
      msg = JSON.parse(raw) as ClientControlMessage;
    } catch {
      this.sendJson(ws, { type: "error", code: "BAD_JSON", message: "Invalid JSON message" });
      return;
    }

    if (!msg || typeof msg.type !== "string") {
      this.sendJson(ws, { type: "error", code: "BAD_MESSAGE", message: "Missing message type" });
      return;
    }

    if (msg.type === "auth") {
      await this.handleAuth(ws, att, msg);
      return;
    }

    if (!att.authenticated) {
      this.sendJson(ws, {
        type: "auth:error",
        code: "UNAUTHENTICATED",
        message: "Send auth message first",
      });
      return;
    }

    att.lastSeenAt = Date.now();
    ws.serializeAttachment(att);

    switch (msg.type) {
      case "device:update":
        this.handleDeviceUpdate(ws, att, msg);
        break;
      case "drop:start":
        this.handleDropStart(ws, att, msg);
        break;
      case "drop:end":
        await this.handleDropEnd(ws, att, msg.dropId);
        break;
      case "drop:ack":
        this.handleDropAck(att, msg);
        break;
      case "rtc-offer":
      case "rtc-answer":
      case "rtc-ice":
        this.handleRtcSignal(att, msg);
        break;
      case "history:clear":
        this.handleHistoryClear();
        break;
      default:
        this.sendJson(ws, {
          type: "error",
          code: "UNKNOWN_TYPE",
          message: "Unsupported message type",
        });
    }
  }

  private async handleAuth(
    ws: WebSocket,
    att: SocketAttachment,
    msg: Extract<ClientControlMessage, { type: "auth" }>,
  ): Promise<void> {
    if (!isValidToken(msg.token)) {
      this.sendJson(ws, {
        type: "auth:error",
        code: "INVALID_TOKEN",
        message: "Token must be 16..256 characters",
      });
      ws.close(4001, "Invalid token");
      return;
    }

    if (!msg.deviceId || !DEVICE_ID_RE.test(msg.deviceId)) {
      this.sendJson(ws, {
        type: "auth:error",
        code: "INVALID_DEVICE_ID",
        message: "deviceId must be 4..64 URL-safe characters",
      });
      ws.close(4002, "Invalid deviceId");
      return;
    }

    const authorized = await this.verifyOrInitializeRoomToken(msg.token);
    if (!authorized) {
      this.sendJson(ws, {
        type: "auth:error",
        code: "UNAUTHORIZED",
        message: "Invalid room token",
      });
      ws.close(4003, "Unauthorized");
      return;
    }

    // Close any stale socket with the exact same deviceId or already-closed sockets
    for (const existing of this.ctx.getWebSockets()) {
      if (existing === ws) continue;
      const existingAtt = this.getAttachment(existing);
      if (existing.readyState !== 1) {
        try {
          existing.close(1000, "Pruned closed socket");
        } catch {
          // ignore
        }
        continue;
      }
      if (existingAtt?.authenticated && existingAtt.deviceId === msg.deviceId) {
        try {
          existing.close(4000, "Replaced by newer connection");
        } catch {
          // ignore
        }
      }
    }

    const now = Date.now();
    att.authenticated = true;
    att.deviceId = msg.deviceId;
    att.deviceName = (
      msg.deviceName || (msg.role === "desktop" ? "Windows PC" : "Mobile Device")
    ).slice(0, 64);
    att.role = msg.role === "mobile" ? "mobile" : "desktop";
    att.paused = Boolean(msg.paused);
    att.shareSnips = msg.shareSnips !== undefined ? Boolean(msg.shareSnips) : true;
    att.connectedAt = now;
    att.lastSeenAt = now;
    ws.serializeAttachment(att);

    if (att.role === "desktop") {
      this.setMeta("last_active_desktop_id", att.deviceId);
    }

    this.logEvent("auth_ok", { deviceId: att.deviceId, role: att.role, paused: att.paused });

    this.sendJson(ws, {
      type: "auth:ok",
      roomId: att.roomId,
      deviceId: att.deviceId,
      devices: this.listConnectedDevices(),
      lastActiveDesktopId: this.getMeta("last_active_desktop_id"),
    });

    this.broadcastPresence();

    // Sync the last 20 room history items so reopened phones/tablets pull missed drops immediately
    this.sendJson(ws, {
      type: "history_sync",
      items: this.listRoomHistory(),
    });

    // Flush any matching 60s buffered drops for any unpaused device (desktop or mobile)
    if (!att.paused) {
      this.flushBufferedDropsForDevice(ws, att);
    }
  }

  private handleDeviceUpdate(
    ws: WebSocket,
    att: SocketAttachment,
    msg: Extract<ClientControlMessage, { type: "device:update" }>,
  ): void {
    const wasPaused = att.paused;
    if (typeof msg.deviceName === "string" && msg.deviceName.trim().length > 0) {
      att.deviceName = msg.deviceName.trim().slice(0, 64);
    }
    if (typeof msg.paused === "boolean") {
      att.paused = msg.paused;
    }
    if (typeof msg.shareSnips === "boolean") {
      att.shareSnips = msg.shareSnips;
    }
    ws.serializeAttachment(att);

    if (att.role === "desktop" && !att.paused) {
      this.setMeta("last_active_desktop_id", att.deviceId);
    }

    this.broadcastPresence();

    if (att.role === "desktop" && wasPaused && !att.paused) {
      this.flushBufferedDropsForDevice(ws, att);
    }
  }

  // -------------------------------------------------------------------------
  // WebSocket Drop Ingestion (Chunked)
  // -------------------------------------------------------------------------

  private handleDropStart(ws: WebSocket, att: SocketAttachment, msg: DropStartMessage): void {
    if (!msg.dropId || msg.dropId.length > 64) {
      this.sendJson(ws, { type: "error", code: "INVALID_DROP_ID", message: "Invalid dropId" });
      return;
    }

    if (msg.byteLength <= 0 || msg.byteLength > MAX_DROP_BYTES) {
      this.sendJson(ws, {
        type: "error",
        code: "DROP_TOO_LARGE",
        message: `Drop size must be 1..${MAX_DROP_BYTES} bytes`,
        dropId: msg.dropId,
      });
      return;
    }

    const expectedMaxChunks = Math.ceil(msg.byteLength / MAX_CHUNK_BYTES) + 1;
    if (msg.totalChunks <= 0 || msg.totalChunks > Math.max(expectedMaxChunks, 128)) {
      this.sendJson(ws, {
        type: "error",
        code: "INVALID_CHUNKS",
        message: "Invalid totalChunks",
        dropId: msg.dropId,
      });
      return;
    }

    const meta: RelayedDropStartMessage = {
      ...msg,
      fromDeviceId: att.deviceId,
      fromDeviceName: att.deviceName,
      createdAt: Date.now(),
    };

    this.inFlight.set(msg.dropId, {
      meta,
      senderWs: ws,
      chunks: new Array<Uint8Array | undefined>(msg.totalChunks),
      receivedChunks: 0,
      receivedBytes: 0,
      createdAt: Date.now(),
    });
  }

  private handleBinaryChunk(ws: WebSocket, _att: SocketAttachment, buffer: ArrayBuffer): void {
    const frame = decodeChunkFrame(buffer);
    if (!frame) {
      this.sendJson(ws, {
        type: "error",
        code: "BAD_BINARY_FRAME",
        message: "Unrecognized binary chunk frame",
      });
      return;
    }

    const inflight = this.inFlight.get(frame.dropId);
    if (!inflight || inflight.senderWs !== ws) {
      this.sendJson(ws, {
        type: "error",
        code: "UNKNOWN_DROP",
        message: "Received chunk for unknown dropId",
        dropId: frame.dropId,
      });
      return;
    }

    if (frame.chunkIndex >= inflight.chunks.length) {
      this.sendJson(ws, {
        type: "error",
        code: "CHUNK_OUT_OF_RANGE",
        message: "chunkIndex exceeds totalChunks",
        dropId: frame.dropId,
      });
      return;
    }

    if (inflight.chunks[frame.chunkIndex] === undefined) {
      inflight.receivedChunks += 1;
      inflight.receivedBytes += frame.payload.byteLength;
    }

    if (inflight.receivedBytes > MAX_DROP_BYTES) {
      this.inFlight.delete(frame.dropId);
      this.sendJson(ws, {
        type: "error",
        code: "DROP_TOO_LARGE",
        message: "Drop exceeded maximum allowed size",
        dropId: frame.dropId,
      });
      return;
    }

    // Copy subarray so it does not retain the outer frame header
    inflight.chunks[frame.chunkIndex] = new Uint8Array(frame.payload);
  }

  private async handleDropEnd(
    ws: WebSocket,
    att: SocketAttachment,
    dropId: string,
  ): Promise<void> {
    const inflight = this.inFlight.get(dropId);
    if (!inflight || inflight.senderWs !== ws) {
      this.sendJson(ws, {
        type: "error",
        code: "UNKNOWN_DROP",
        message: "drop:end for unknown dropId",
        dropId,
      });
      return;
    }

    this.inFlight.delete(dropId);

    if (inflight.receivedChunks !== inflight.chunks.length) {
      this.sendJson(ws, {
        type: "error",
        code: "INCOMPLETE_DROP",
        message: `Expected ${inflight.chunks.length} chunks, received ${inflight.receivedChunks}`,
        dropId,
      });
      return;
    }

    const completedChunks = inflight.chunks as Uint8Array[];
    await this.dispatchDrop(inflight.meta, completedChunks, inflight.receivedBytes, ws, att);
  }

  // -------------------------------------------------------------------------
  // Drop Routing, Delivery & 60s Offline Buffering
  // -------------------------------------------------------------------------

  private async dispatchDrop(
    meta: RelayedDropStartMessage,
    chunks: Uint8Array[],
    byteLength: number,
    senderWs: WebSocket | null,
    senderAtt: SocketAttachment | null,
  ): Promise<{ deliveredNow: number; queuedFor: string[] }> {
    const fromRole: DeviceRole =
      senderAtt?.role ?? (meta.source === "desktop" ? "desktop" : "mobile");

    // Persist in SQLite room_history (last 20 drops) so offline phones/tablets sync on reopen
    this.recordRoomHistory(meta, chunks, byteLength, fromRole);

    const targets = this.resolveTargets(meta, senderWs);

    // Desktop -> Other PCs + Mobile/Tablet PWAs
    if (meta.source === "desktop") {
      if (targets.length === 0) {
        if (senderWs) {
          this.sendJson(senderWs, {
            type: "drop:status",
            dropId: meta.dropId,
            status: "no_targets",
            deliveredTo: [],
            message: "Saved to room history — no other active devices connected right now",
          });
        }
        return { deliveredNow: 0, queuedFor: [] };
      }

      this.activeDeliveries.set(meta.dropId, {
        dropId: meta.dropId,
        senderDeviceId: meta.fromDeviceId,
        acks: [],
        createdAt: Date.now(),
      });

      for (const target of targets) {
        this.streamDropToSocket(target.ws, meta, chunks);
      }

      this.logEvent("drop_relayed", {
        dropId: meta.dropId,
        source: meta.source,
        byteLength,
        targetCount: targets.length,
      });

      return { deliveredNow: targets.length, queuedFor: [] };
    }

    // Mobile PWA or iOS Shortcut -> Any targeted device(s): PC, iPad, iPhone, Android
    const desiredTarget = meta.targetDeviceId || "all";

    if (targets.length > 0) {
      this.activeDeliveries.set(meta.dropId, {
        dropId: meta.dropId,
        senderDeviceId: meta.fromDeviceId,
        acks: [],
        createdAt: Date.now(),
      });

      for (const target of targets) {
        this.streamDropToSocket(target.ws, meta, chunks);
        if (target.att.role === "desktop") {
          this.setMeta("last_active_desktop_id", target.att.deviceId);
        }
      }

      this.logEvent("drop_relayed", {
        dropId: meta.dropId,
        source: meta.source,
        byteLength,
        targetCount: targets.length,
      });

      return { deliveredNow: targets.length, queuedFor: [] };
    }

    // No matching target online right now -> store in ~60s ephemeral memory buffer
    await this.enqueueBufferedDrop({
      meta,
      chunks,
      byteLength,
      targetDeviceId: desiredTarget,
      senderDeviceId: senderAtt?.deviceId ?? meta.fromDeviceId,
      deliveredDeviceIds: new Set<string>(),
      expiresAt: Date.now() + OFFLINE_BUFFER_TTL_MS,
    });

    const queuedFor = [desiredTarget];
    if (senderWs) {
      this.sendJson(senderWs, {
        type: "drop:status",
        dropId: meta.dropId,
        status: "queued",
        deliveredTo: [],
        queuedFor,
        message: "Target device offline — cached in room history & buffered for 60s",
      });
    }

    this.logEvent("drop_buffered", {
      dropId: meta.dropId,
      source: meta.source,
      byteLength,
      targetDeviceId: desiredTarget,
    });

    return { deliveredNow: 0, queuedFor };
  }

  private resolveTargets(
    meta: RelayedDropStartMessage,
    senderWs: WebSocket | null,
  ): Array<{ ws: WebSocket; att: SocketAttachment }> {
    const allSockets = this.ctx.getWebSockets();
    const result: Array<{ ws: WebSocket; att: SocketAttachment }> = [];

    // Universal device-to-device routing: PC <-> iPhone <-> iPad <-> Android
    for (const ws of allSockets) {
      if (ws === senderWs) continue;
      const att = this.getAttachment(ws);
      if (!att?.authenticated) continue;
      // Never echo a drop back to the exact sending device (including HTTP POST /api/drop)
      if (meta.fromDeviceId && att.deviceId === meta.fromDeviceId) continue;
      if (att.role === "desktop" && att.paused) continue;
      if (meta.targetDeviceId && meta.targetDeviceId !== "all" && att.deviceId !== meta.targetDeviceId) {
        continue;
      }
      result.push({ ws, att });
    }

    return result;
  }

  private streamDropToSocket(
    ws: WebSocket,
    meta: RelayedDropStartMessage,
    chunks: Uint8Array[],
  ): void {
    try {
      this.sendJson(ws, meta);
      for (let i = 0; i < chunks.length; i++) {
        const frame = encodeChunkFrame(meta.dropId, i, chunks.length, chunks[i]);
        ws.send(frame);
      }
      this.sendJson(ws, { type: "drop:end", dropId: meta.dropId });
    } catch {
      // Socket closed mid-stream; cleanup handled by webSocketClose/webSocketError
    }
  }

  private async enqueueBufferedDrop(entry: BufferedDrop): Promise<void> {
    // Enforce buffer caps (evict oldest first)
    let totalBytes = 0;
    for (const b of this.bufferedDrops.values()) {
      totalBytes += b.byteLength;
    }

    while (
      this.bufferedDrops.size >= MAX_BUFFERED_DROPS ||
      (totalBytes + entry.byteLength > MAX_BUFFERED_BYTES && this.bufferedDrops.size > 0)
    ) {
      const oldestKey = this.bufferedDrops.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.bufferedDrops.get(oldestKey);
      if (oldest) totalBytes -= oldest.byteLength;
      this.bufferedDrops.delete(oldestKey);
    }

    this.bufferedDrops.set(entry.meta.dropId, entry);

    const currentAlarm = await this.ctx.storage.getAlarm();
    if (currentAlarm === null || entry.expiresAt < currentAlarm) {
      await this.ctx.storage.setAlarm(entry.expiresAt);
    }
  }

  private flushBufferedDropsForDevice(ws: WebSocket, att: SocketAttachment): void {
    const now = Date.now();
    for (const [dropId, buffered] of this.bufferedDrops) {
      if (buffered.expiresAt <= now) {
        this.bufferedDrops.delete(dropId);
        continue;
      }

      if (buffered.senderDeviceId && buffered.senderDeviceId === att.deviceId) {
        continue;
      }

      const matchesTarget =
        buffered.targetDeviceId === "all" || buffered.targetDeviceId === att.deviceId;
      if (!matchesTarget || buffered.deliveredDeviceIds.has(att.deviceId)) {
        continue;
      }

      buffered.deliveredDeviceIds.add(att.deviceId);
      if (!this.activeDeliveries.has(dropId)) {
        this.activeDeliveries.set(dropId, {
          dropId,
          senderDeviceId: buffered.senderDeviceId,
          acks: [],
          createdAt: Date.now(),
        });
      }

      this.streamDropToSocket(ws, buffered.meta, buffered.chunks);
      this.logEvent("buffer_flushed", { dropId, targetDeviceId: att.deviceId });

      // If it was targeted to this specific PC (or "all" and delivered), remove from buffer
      this.bufferedDrops.delete(dropId);
    }
  }

  // -------------------------------------------------------------------------
  // Delivery ACKs
  // -------------------------------------------------------------------------

  private handleRtcSignal(att: SocketAttachment, msg: RtcSignalMessage): void {
    if (!msg.targetDeviceId) return;
    const forwarded: RtcSignalMessage = {
      ...msg,
      fromDeviceId: att.deviceId,
    };
    for (const peerWs of this.ctx.getWebSockets()) {
      if (peerWs.readyState !== 1) continue;
      const peerAtt = this.getAttachment(peerWs);
      if (peerAtt?.authenticated && peerAtt.deviceId === msg.targetDeviceId) {
        this.sendJson(peerWs, forwarded);
      }
    }
  }

  private handleDropAck(att: SocketAttachment, msg: DropAckMessage): void {
    const delivery = this.activeDeliveries.get(msg.dropId);
    const ack: DeviceAck = {
      deviceId: att.deviceId,
      deviceName: att.deviceName,
      status: msg.status,
      error: msg.error,
      ackedAt: Date.now(),
    };

    if (att.role === "desktop") {
      this.setMeta("last_active_desktop_id", att.deviceId);
    }

    if (!delivery) {
      return;
    }

    delivery.acks.push(ack);

    // Notify WebSocket sender if connected
    this.notifySenderStatus(delivery.senderDeviceId, {
      type: "drop:status",
      dropId: msg.dropId,
      status: msg.status === "error" ? "error" : "delivered",
      deliveredTo: delivery.acks,
      message: msg.error,
    });

    // Resolve pending HTTP POST /api/drop waiter (e.g. iOS Shortcut)
    if (delivery.httpResolve) {
      if (delivery.httpTimer) clearTimeout(delivery.httpTimer);
      const resolve = delivery.httpResolve;
      delivery.httpResolve = undefined;
      resolve(delivery.acks);
    }

    this.logEvent("drop_ack", {
      dropId: msg.dropId,
      deviceId: att.deviceId,
      status: msg.status,
    });
  }

  // -------------------------------------------------------------------------
  // HTTP POST /api/drop (iOS Shortcut & Direct Upload Endpoint)
  // -------------------------------------------------------------------------

  private async handleHttpDrop(request: Request, url: URL): Promise<Response> {
    const token = extractBearerToken(request);
    if (!isValidToken(token)) {
      return Response.json(
        { ok: false, error: "Missing or invalid Authorization Bearer token" },
        { status: 401 },
      );
    }

    const authorized = await this.verifyOrInitializeRoomToken(token);
    if (!authorized) {
      return Response.json({ ok: false, error: "Unauthorized" }, { status: 403 });
    }

    const parsed = await parseIncomingPayload(request);
    if (!parsed.ok) {
      return Response.json({ ok: false, error: parsed.error }, { status: parsed.status });
    }

    const { bytes, mimeType, filename } = parsed;
    const chunks = splitIntoChunks(bytes, MAX_CHUNK_BYTES);
    const dropId = crypto.randomUUID();

    // Target resolution: explicit header/query -> last_active_desktop_id -> "all"
    const requestedTarget =
      request.headers.get("X-Target-Device")?.trim() ||
      url.searchParams.get("target")?.trim() ||
      "";
    const lastActive = this.getMeta("last_active_desktop_id");

    let resolvedTarget = requestedTarget;
    if (!resolvedTarget) {
      // Prefer last active desktop if it is currently online & unpaused; otherwise any online desktop
      const onlineDesktops = this.listConnectedDevices().filter(
        (d) => d.role === "desktop" && !d.paused,
      );
      if (lastActive && onlineDesktops.some((d) => d.deviceId === lastActive)) {
        resolvedTarget = lastActive;
      } else if (onlineDesktops.length > 0) {
        resolvedTarget = onlineDesktops[0].deviceId;
      } else {
        resolvedTarget = lastActive || "all";
      }
    }

    const batchId = request.headers.get("X-Batch-Id") || undefined;
    const batchIndexHeader = request.headers.get("X-Batch-Index");
    const batchTotalHeader = request.headers.get("X-Batch-Total");
    const rawSource = request.headers.get("X-Source")?.trim().toLowerCase();
    const source = rawSource === "mobile" ? "mobile" : "shortcut";

    const meta: RelayedDropStartMessage = {
      type: "drop:start",
      dropId,
      mimeType,
      byteLength: bytes.byteLength,
      totalChunks: chunks.length,
      filename,
      targetDeviceId: resolvedTarget,
      source,
      fromDeviceId: request.headers.get("X-Device-Id")?.slice(0, 64) || (source === "mobile" ? "iphone-pwa" : "ios-shortcut"),
      fromDeviceName: request.headers.get("X-Device-Name")?.slice(0, 64) || (source === "mobile" ? "Mobile Device" : "iPhone Shortcut"),
      batchId,
      batchIndex: batchIndexHeader ? Number(batchIndexHeader) : undefined,
      batchTotal: batchTotalHeader ? Number(batchTotalHeader) : undefined,
      createdAt: Date.now(),
    };

    const { deliveredNow, queuedFor } = await this.dispatchDrop(
      meta,
      chunks,
      bytes.byteLength,
      null,
      null,
    );

    if (deliveredNow === 0) {
      return Response.json(
        {
          ok: true,
          status: "queued",
          dropId,
          queuedFor,
          expiresInSeconds: Math.round(OFFLINE_BUFFER_TTL_MS / 1000),
          message: "No target device online right now — saved to room history & buffered for 60s",
        },
        { status: 202 },
      );
    }

    // Wait briefly for the PC to confirm clipboard write (ACK)
    const acks = await this.waitForHttpAck(dropId, HTTP_ACK_TIMEOUT_MS);
    if (acks.length > 0) {
      const succeeded = acks.filter((a) => a.status !== "error");
      if (succeeded.length === 0) {
        return Response.json(
          {
            ok: false,
            status: "error",
            dropId,
            error: acks[0].error || "Target PC failed to process image",
            deliveredTo: acks,
          },
          { status: 502 },
        );
      }
      return Response.json({
        ok: true,
        status: "delivered",
        dropId,
        deliveredTo: acks,
      });
    }

    return Response.json(
      {
        ok: true,
        status: "sent_unacked",
        dropId,
        message: "Relayed to PC, awaiting clipboard confirmation",
      },
      { status: 202 },
    );
  }

  private waitForHttpAck(dropId: string, timeoutMs: number): Promise<DeviceAck[]> {
    const delivery = this.activeDeliveries.get(dropId);
    if (!delivery) return Promise.resolve([]);
    if (delivery.acks.length > 0) return Promise.resolve(delivery.acks);

    return new Promise((resolve) => {
      delivery.httpResolve = resolve;
      delivery.httpTimer = setTimeout(() => {
        if (delivery.httpResolve) {
          delivery.httpResolve = undefined;
          resolve(delivery.acks);
        }
      }, timeoutMs);
    });
  }

  private recordRoomHistory(
    meta: RelayedDropStartMessage,
    chunks: Uint8Array[],
    byteLength: number,
    fromRole: DeviceRole,
  ): void {
    try {
      const mime = (meta.mimeType || "application/octet-stream").toLowerCase();
      const kind: "image" | "text" | "file" = mime.startsWith("text/")
        ? "text"
        : mime.startsWith("image/")
          ? "image"
          : "file";

      let textContent: string | null = null;
      let payload: Uint8Array | null = null;

      if (kind === "text") {
        const combined = new Uint8Array(byteLength);
        let offset = 0;
        for (const chunk of chunks) {
          combined.set(chunk, offset);
          offset += chunk.byteLength;
        }
        textContent = new TextDecoder().decode(combined).slice(0, 65_536);
      } else if (byteLength > 0 && byteLength <= MAX_SQLITE_BLOB_BYTES) {
        const combined = new Uint8Array(byteLength);
        let offset = 0;
        for (const chunk of chunks) {
          combined.set(chunk, offset);
          offset += chunk.byteLength;
        }
        payload = combined;
      }

      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO room_history
         (id, kind, mime_type, filename, text_content, byte_length, from_device_id, from_device_name, from_role, created_at, payload)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        meta.dropId,
        kind,
        meta.mimeType || "application/octet-stream",
        meta.filename || (kind === "text" ? "clip.txt" : kind === "image" ? "photo.png" : "file"),
        textContent,
        byteLength,
        meta.fromDeviceId || "unknown",
        meta.fromDeviceName || (fromRole === "desktop" ? "Windows PC" : "Mobile Device"),
        fromRole,
        meta.createdAt || Date.now(),
        payload,
      );

      this.ctx.storage.sql.exec(
        `DELETE FROM room_history
         WHERE id NOT IN (
           SELECT id FROM room_history ORDER BY created_at DESC LIMIT ?
         )`,
        MAX_ROOM_HISTORY_ITEMS,
      );
    } catch {
      // Never block live delivery if SQLite history caching hits a row/storage limit
    }
  }

  private listRoomHistory(): RoomHistorySyncItem[] {
    try {
      const rows = this.ctx.storage.sql
        .exec<{
          id: string;
          kind: string;
          mime_type: string;
          filename: string;
          text_content: string | null;
          byte_length: number;
          from_device_id: string;
          from_device_name: string;
          from_role: string;
          created_at: number;
          has_blob: number;
        }>(
          `SELECT id, kind, mime_type, filename, text_content, byte_length,
                  from_device_id, from_device_name, from_role, created_at,
                  CASE WHEN payload IS NOT NULL THEN 1 ELSE 0 END AS has_blob
           FROM room_history
           ORDER BY created_at DESC
           LIMIT ?`,
          MAX_ROOM_HISTORY_ITEMS,
        )
        .toArray();

      return rows.map((r) => ({
        id: r.id,
        kind: r.kind === "text" || r.kind === "file" ? r.kind : "image",
        mimeType: r.mime_type,
        filename: r.filename,
        textContent: r.text_content ?? undefined,
        byteLength: r.byte_length,
        fromDeviceId: r.from_device_id,
        fromDeviceName: r.from_device_name,
        fromRole: r.from_role === "desktop" ? "desktop" : "mobile",
        createdAt: r.created_at,
        hasBlob: Boolean(r.has_blob),
      }));
    } catch {
      return [];
    }
  }

  private handleHistoryClear(): void {
    try {
      this.ctx.storage.sql.exec(`DELETE FROM room_history`);
    } catch {
      // ignore
    }
    const serialized = JSON.stringify({ type: "history_sync", items: [] });
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (att?.authenticated) {
        try {
          ws.send(serialized);
        } catch {
          // ignore
        }
      }
    }
  }

  private async handleHistoryBlobFetch(request: Request, dropId: string): Promise<Response> {
    const token = extractBearerToken(request);
    if (!isValidToken(token)) {
      return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
    const storedHash = this.getMeta("token_hash");
    if (!storedHash) {
      return Response.json({ ok: false, error: "Not found" }, { status: 404 });
    }
    const candidateHash = await sha256Hex(token);
    if (!timingSafeEqualHex(storedHash, candidateHash)) {
      return Response.json({ ok: false, error: "Unauthorized" }, { status: 403 });
    }

    const row = this.ctx.storage.sql
      .exec<{ mime_type: string; filename: string; payload: ArrayBuffer | null }>(
        `SELECT mime_type, filename, payload FROM room_history WHERE id = ?`,
        dropId,
      )
      .toArray()[0];

    if (!row || !row.payload) {
      return Response.json({ ok: false, error: "Cached file not found" }, { status: 404 });
    }

    return new Response(row.payload, {
      status: 200,
      headers: {
        "Content-Type": row.mime_type || "application/octet-stream",
        "Cache-Control": "private, max-age=3600",
        "Content-Disposition": `inline; filename="${row.filename.replace(/"/g, "")}"`,
      },
    });
  }

  private async handleRoomStatus(request: Request): Promise<Response> {
    const token = extractBearerToken(request);
    if (!isValidToken(token)) {
      return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
    const storedHash = this.getMeta("token_hash");
    if (!storedHash) {
      return Response.json({
        ok: true,
        devices: [],
        lastActiveDesktopId: null,
        bufferedDrops: 0,
      });
    }
    const candidateHash = await sha256Hex(token);
    if (!timingSafeEqualHex(storedHash, candidateHash)) {
      return Response.json({ ok: false, error: "Unauthorized" }, { status: 403 });
    }

    return Response.json({
      ok: true,
      devices: this.listConnectedDevices(),
      lastActiveDesktopId: this.getMeta("last_active_desktop_id"),
      bufferedDrops: this.bufferedDrops.size,
    });
  }

  private async handlePinStore(request: Request): Promise<Response> {
    const body = (await request.json()) as {
      roomId?: string;
      token?: string;
      expiresAt?: number;
    };
    if (!body.roomId || !body.token || !body.expiresAt) {
      return Response.json({ ok: false, error: "Invalid PIN payload" }, { status: 400 });
    }
    this.setMeta("pairing_pin_payload", JSON.stringify(body));
    await this.ctx.storage.setAlarm(body.expiresAt);
    return Response.json({ ok: true });
  }

  private handlePinClaim(): Response {
    const raw = this.getMeta("pairing_pin_payload");
    if (!raw) {
      return Response.json({ ok: false, error: "PIN invalid or expired" }, { status: 404 });
    }
    // One-time use: delete immediately on claim attempt
    this.deleteMeta("pairing_pin_payload");
    try {
      const payload = JSON.parse(raw) as { roomId: string; token: string; expiresAt: number };
      if (!payload.expiresAt || payload.expiresAt <= Date.now()) {
        return Response.json({ ok: false, error: "PIN expired — generate a new one on your PC" }, { status: 410 });
      }
      return Response.json({
        ok: true,
        roomId: payload.roomId,
        token: payload.token,
      });
    } catch {
      return Response.json({ ok: false, error: "PIN invalid or expired" }, { status: 404 });
    }
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private async verifyOrInitializeRoomToken(token: string): Promise<boolean> {
    const candidateHash = await sha256Hex(token);
    const existingHash = this.getMeta("token_hash");
    if (!existingHash) {
      this.setMeta("token_hash", candidateHash);
      return true;
    }
    return timingSafeEqualHex(existingHash, candidateHash);
  }

  private getMeta(key: string): string | null {
    const rows = this.ctx.storage.sql
      .exec<{ value: string }>("SELECT value FROM room_meta WHERE key = ?", key)
      .toArray();
    return rows.length > 0 ? rows[0].value : null;
  }

  private setMeta(key: string, value: string): void {
    this.ctx.storage.sql.exec(
      "INSERT INTO room_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      value,
    );
  }

  private deleteMeta(key: string): void {
    this.ctx.storage.sql.exec("DELETE FROM room_meta WHERE key = ?", key);
  }

  private getAttachment(ws: WebSocket): SocketAttachment | null {
    try {
      return ws.deserializeAttachment() as SocketAttachment | null;
    } catch {
      return null;
    }
  }

  private listConnectedDevices(): DeviceInfo[] {
    const byDeviceId = new Map<string, { ws: WebSocket; info: DeviceInfo }>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== 1) continue;
      const att = this.getAttachment(ws);
      if (!att?.authenticated || !att.deviceId) continue;

      const info: DeviceInfo = {
        deviceId: att.deviceId,
        deviceName: att.deviceName,
        role: att.role,
        paused: att.paused,
        shareSnips: att.shareSnips,
        connectedAt: att.connectedAt,
        lastSeenAt: att.lastSeenAt,
      };

      const existing = byDeviceId.get(att.deviceId);
      if (!existing) {
        byDeviceId.set(att.deviceId, { ws, info });
      } else if (info.connectedAt >= existing.info.connectedAt) {
        try {
          existing.ws.close(4000, "Duplicate connection pruned");
        } catch {
          // ignore
        }
        byDeviceId.set(att.deviceId, { ws, info });
      } else {
        try {
          ws.close(4000, "Duplicate connection pruned");
        } catch {
          // ignore
        }
      }
    }
    return Array.from(byDeviceId.values(), (entry) => entry.info);
  }

  private broadcastPresence(): void {
    const message: ServerControlMessage = {
      type: "presence",
      devices: this.listConnectedDevices(),
      lastActiveDesktopId: this.getMeta("last_active_desktop_id"),
    };
    const serialized = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (!att?.authenticated) continue;
      try {
        ws.send(serialized);
      } catch {
        // ignore closed sockets
      }
    }
  }

  private notifySenderStatus(senderDeviceId: string, msg: ServerControlMessage): void {
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.getAttachment(ws);
      if (att?.authenticated && att.deviceId === senderDeviceId) {
        this.sendJson(ws, msg);
      }
    }
  }

  private sendJson(ws: WebSocket, msg: ServerControlMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // ignore closed socket
    }
  }

  private cleanupInFlightForSocket(ws: WebSocket): void {
    for (const [dropId, inflight] of this.inFlight) {
      if (inflight.senderWs === ws) {
        this.inFlight.delete(dropId);
      }
    }
  }

  private logEvent(event: string, data: Record<string, unknown>): void {
    console.log(JSON.stringify({ service: "clipdrop-room", event, ...data }));
  }
}

// ---------------------------------------------------------------------------
// Request Parsing Helpers
// ---------------------------------------------------------------------------

function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get("Authorization");
  if (auth) {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
    if (match) return match[1].trim();
  }
  // Fallback: single-URL auth (?token=...) for 1-tap iOS Shortcuts without manual headers
  const url = new URL(request.url);
  const queryToken = url.searchParams.get("token")?.trim();
  return queryToken || null;
}

async function parseIncomingPayload(
  request: Request,
): Promise<
  | { ok: true; bytes: Uint8Array; mimeType: string; filename?: string }
  | { ok: false; status: number; error: string }
> {
  const contentType = request.headers.get("Content-Type")?.toLowerCase() || "";

  // JSON text/link drop: { text: "..." }
  if (contentType.includes("application/json")) {
    let body: { text?: unknown };
    try {
      body = (await request.json()) as { text?: unknown };
    } catch {
      return { ok: false, status: 400, error: "Invalid JSON body" };
    }
    if (typeof body.text !== "string" || body.text.trim().length === 0) {
      return { ok: false, status: 400, error: "JSON body must include non-empty 'text' string" };
    }
    const bytes = new TextEncoder().encode(body.text);
    if (bytes.byteLength > MAX_DROP_BYTES) {
      return { ok: false, status: 413, error: `Text exceeds ${MAX_DROP_BYTES} bytes` };
    }
    return {
      ok: true,
      bytes,
      mimeType: "text/plain; charset=utf-8",
      filename: request.headers.get("X-Filename") || "clip.txt",
    };
  }

  // Plain text / link drop
  if (contentType.startsWith("text/plain")) {
    const text = await request.text();
    if (text.trim().length === 0) {
      return { ok: false, status: 400, error: "Empty text body" };
    }
    const bytes = new TextEncoder().encode(text);
    if (bytes.byteLength > MAX_DROP_BYTES) {
      return { ok: false, status: 413, error: `Text exceeds ${MAX_DROP_BYTES} bytes` };
    }
    return {
      ok: true,
      bytes,
      mimeType: "text/plain; charset=utf-8",
      filename: request.headers.get("X-Filename") || "clip.txt",
    };
  }

  if (contentType.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return { ok: false, status: 400, error: "Invalid multipart form data" };
    }

    let fileEntry: File | null = null;
    for (const [, value] of formData.entries()) {
      if (typeof value !== "string") {
        fileEntry = value;
        break;
      }
    }

    if (!fileEntry) {
      return { ok: false, status: 400, error: "No file field found in multipart payload" };
    }

    if (fileEntry.size <= 0 || fileEntry.size > MAX_DROP_BYTES) {
      return {
        ok: false,
        status: 413,
        error: `Image size must be 1..${MAX_DROP_BYTES} bytes`,
      };
    }

    const bytes = new Uint8Array(await fileEntry.arrayBuffer());
    return {
      ok: true,
      bytes,
      mimeType: fileEntry.type || "application/octet-stream",
      filename: fileEntry.name || undefined,
    };
  }

  const rawBuffer = await request.arrayBuffer();
  if (rawBuffer.byteLength === 0) {
    return { ok: false, status: 400, error: "Empty request body" };
  }
  if (rawBuffer.byteLength > MAX_DROP_BYTES) {
    return {
      ok: false,
      status: 413,
      error: `Image size exceeds ${MAX_DROP_BYTES} bytes`,
    };
  }

  const mimeType = contentType.split(";")[0].trim() || "image/png";
  const filename = request.headers.get("X-Filename") || undefined;
  return {
    ok: true,
    bytes: new Uint8Array(rawBuffer),
    mimeType,
    filename,
  };
}
