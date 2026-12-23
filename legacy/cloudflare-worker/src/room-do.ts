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
  type DeliveredReceipt,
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
import {
  generateVapidKeys,
  isValidPushSubscription,
  sendWebPush,
  type StoredVapidKeys,
  type WebPushSubscription,
} from "./push";

const MAX_ROOM_HISTORY_ITEMS = 20;
const MAX_SQLITE_BLOB_BYTES = 1_500_000; // 1.5 MiB cap per SQLite cached blob (safely under 2 MiB DO row limit)

interface SocketAttachment {
  authenticated: boolean;
  roomId: string;
  deviceId: string;
  deviceName: string;
  role: DeviceRole;
  platform: string;
  paused: boolean;
  shareSnips: boolean;
  localUrl?: string;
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
          payload BLOB,
          delivered_to TEXT NOT NULL DEFAULT '[]'
        );
        CREATE INDEX IF NOT EXISTS idx_room_history_created ON room_history (created_at DESC);
        CREATE TABLE IF NOT EXISTS known_devices (
          device_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          role TEXT NOT NULL,
          platform TEXT NOT NULL,
          last_seen INTEGER NOT NULL,
          push_subscription_json TEXT
        );
      `);
      // Safe schema migrations for existing rooms
      try {
        this.ctx.storage.sql.exec(
          `ALTER TABLE room_history ADD COLUMN delivered_to TEXT NOT NULL DEFAULT '[]'`,
        );
      } catch {
        // Column already exists
      }
      try {
        this.ctx.storage.sql.exec(`ALTER TABLE room_history ADD COLUMN transfer_id TEXT`);
      } catch {
        // Column already exists
      }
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

    if (request.method === "GET" && url.pathname === "/api/history") {
      return this.handleGetHistory(request, url);
    }

    if (request.method === "POST" && url.pathname === "/api/drop/ack") {
      return this.handleHttpDropAck(request);
    }

    const historyBlobMatch = /^\/api\/history\/([a-zA-Z0-9_-]{4,80})$/.exec(url.pathname);
    if (request.method === "GET" && historyBlobMatch) {
      return this.handleHistoryBlobFetch(request, historyBlobMatch[1]);
    }

    if (request.method === "GET" && url.pathname === "/api/push/vapid-public-key") {
      return this.handleGetVapidPublicKey(request);
    }

    if (request.method === "POST" && url.pathname === "/api/push/subscribe") {
      return this.handlePushSubscribe(request);
    }

    if (request.method === "POST" && url.pathname === "/api/push/test") {
      return this.handlePushTest(request);
    }

    if (request.method === "POST" && url.pathname === "/api/devices/forget") {
      return this.handleForgetDeviceHttp(request);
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
      platform: "windows",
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
      this.touchKnownDeviceLastSeen(att.deviceId);
      this.logEvent("ws_close", { deviceId: att.deviceId, role: att.role, code });
      this.broadcastPresence();
    }
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    const att = this.getAttachment(ws);
    this.cleanupInFlightForSocket(ws);
    if (att?.authenticated) {
      this.touchKnownDeviceLastSeen(att.deviceId);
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
      case "device:forget":
        if (typeof msg.deviceId === "string" && msg.deviceId.trim()) {
          this.forgetKnownDevice(msg.deviceId.trim());
        }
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
      case "diag:ping":
        this.handleDiagPing(ws, typeof msg.ts === "number" ? msg.ts : Date.now());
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
    att.platform = (
      msg.platform || (att.role === "desktop" ? "windows" : "mobile")
    ).slice(0, 32);
    att.paused = Boolean(msg.paused);
    att.shareSnips = msg.shareSnips !== undefined ? Boolean(msg.shareSnips) : true;
    att.localUrl =
      typeof msg.localUrl === "string" && /^https?:\/\//i.test(msg.localUrl.trim())
        ? msg.localUrl.trim().slice(0, 128)
        : undefined;
    att.connectedAt = now;
    att.lastSeenAt = now;
    ws.serializeAttachment(att);

    this.upsertKnownDevice(att.deviceId, att.deviceName, att.role, att.platform, now);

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

    // Sync the last 20 room history items (tagged sent/received for this device)
    this.sendJson(ws, {
      type: "history_sync",
      items: this.listRoomHistory(att.deviceId),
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
    if (typeof msg.platform === "string" && msg.platform.trim().length > 0) {
      att.platform = msg.platform.trim().slice(0, 32);
    }
    if (typeof msg.paused === "boolean") {
      att.paused = msg.paused;
    }
    if (typeof msg.shareSnips === "boolean") {
      att.shareSnips = msg.shareSnips;
    }
    if (typeof msg.localUrl === "string") {
      const trimmedUrl = msg.localUrl.trim();
      att.localUrl = /^https?:\/\//i.test(trimmedUrl) ? trimmedUrl.slice(0, 128) : undefined;
    }
    ws.serializeAttachment(att);

    this.upsertKnownDevice(att.deviceId, att.deviceName, att.role, att.platform || att.role, Date.now());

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
    awaitPush = false,
  ): Promise<{
    deliveredNow: number;
    queuedFor: string[];
    queuedDeviceNames: string[];
    pushTargetedCount: number;
  }> {
    const fromRole: DeviceRole =
      senderAtt?.role ?? (meta.source === "desktop" ? "desktop" : "mobile");

    // Persist in SQLite room_history (last 20 drops) so offline/sleeping devices sync on reopen
    const historyPreview = this.recordRoomHistory(meta, chunks, byteLength, fromRole);

    const targets = this.resolveTargets(meta, senderWs);
    const onlineTargetIds = new Set(targets.map((t) => t.att.deviceId));
    const desiredTarget = meta.targetDeviceId || "all";

    // Find sleeping/offline known devices matching this drop (for Web Push + wake buffer + friendly status)
    const sleepingTargets = this.findSleepingTargets(meta, onlineTargetIds);
    const pushTargets = sleepingTargets.filter((d) => Boolean(d.pushSubscriptionJson));
    if (pushTargets.length > 0) {
      const pushPromise = this.notifySleepingTargetsWithPush(meta, historyPreview, pushTargets);
      this.ctx.waitUntil(pushPromise);
      if (awaitPush) {
        await pushPromise;
      }
    }

    // Desktop -> Other PCs + Mobile/Tablet PWAs (online + sleeping)
    if (meta.source === "desktop") {
      if (targets.length === 0) {
        const sleepingNames = sleepingTargets.map((d) => d.name);
        if (senderWs) {
          this.sendJson(senderWs, {
            type: "drop:status",
            dropId: meta.dropId,
            status: sleepingNames.length > 0 ? "queued" : "no_targets",
            deliveredTo: [],
            queuedFor: sleepingTargets.map((d) => d.deviceId),
            message:
              sleepingNames.length > 0
                ? `Queued for ${sleepingNames.join(", ")} (Asleep — will sync on open)`
                : "Saved to room history — no other active devices connected right now",
          });
        }
        return {
          deliveredNow: 0,
          queuedFor: sleepingTargets.map((d) => d.deviceId),
          queuedDeviceNames: sleepingNames,
          pushTargetedCount: pushTargets.length,
        };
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
        pushTargetedCount: pushTargets.length,
      });

      return {
        deliveredNow: targets.length,
        queuedFor: sleepingTargets.map((d) => d.deviceId),
        queuedDeviceNames: sleepingTargets.map((d) => d.name),
        pushTargetedCount: pushTargets.length,
      };
    }

    // Mobile PWA or iOS Shortcut -> Any targeted device(s): PC, iPad, iPhone, Android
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

      // If there are ALSO sleeping targets matching "all", buffer for 60s excluding already-delivered online IDs
      if (sleepingTargets.length > 0 && desiredTarget === "all") {
        await this.enqueueBufferedDrop({
          meta,
          chunks,
          byteLength,
          targetDeviceId: "all",
          senderDeviceId: senderAtt?.deviceId ?? meta.fromDeviceId,
          deliveredDeviceIds: new Set<string>(onlineTargetIds),
          expiresAt: Date.now() + OFFLINE_BUFFER_TTL_MS,
        });
      }

      this.logEvent("drop_relayed", {
        dropId: meta.dropId,
        source: meta.source,
        byteLength,
        targetCount: targets.length,
        pushTargetedCount: pushTargets.length,
      });

      return {
        deliveredNow: targets.length,
        queuedFor: sleepingTargets.map((d) => d.deviceId),
        queuedDeviceNames: sleepingTargets.map((d) => d.name),
        pushTargetedCount: pushTargets.length,
      };
    }

    // No matching target online right now -> store in ~60s ephemeral memory buffer + SQLite room_history
    await this.enqueueBufferedDrop({
      meta,
      chunks,
      byteLength,
      targetDeviceId: desiredTarget,
      senderDeviceId: senderAtt?.deviceId ?? meta.fromDeviceId,
      deliveredDeviceIds: new Set<string>(),
      expiresAt: Date.now() + OFFLINE_BUFFER_TTL_MS,
    });

    const queuedDeviceNames = sleepingTargets.map((d) => d.name);
    const queuedFor =
      sleepingTargets.length > 0 ? sleepingTargets.map((d) => d.deviceId) : [desiredTarget];
    const friendlyMsg =
      queuedDeviceNames.length > 0
        ? `Queued for ${queuedDeviceNames.join(", ")} (Asleep — will sync on open)`
        : "Saved to room history & buffered for 60s";

    if (senderWs) {
      this.sendJson(senderWs, {
        type: "drop:status",
        dropId: meta.dropId,
        status: "queued",
        deliveredTo: [],
        queuedFor,
        message: friendlyMsg,
      });
    }

    this.logEvent("drop_buffered", {
      dropId: meta.dropId,
      source: meta.source,
      byteLength,
      targetDeviceId: desiredTarget,
      pushTargetedCount: pushTargets.length,
    });

    return {
      deliveredNow: 0,
      queuedFor,
      queuedDeviceNames,
      pushTargetedCount: pushTargets.length,
    };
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
    const ackDeviceId = (msg.deviceId || att.deviceId || "").slice(0, 64);
    const ackDeviceName = (msg.deviceName || att.deviceName || "Device").slice(0, 64);
    const now = Date.now();
    const ack: DeviceAck = {
      deviceId: ackDeviceId,
      deviceName: ackDeviceName,
      status: msg.status,
      error: msg.error,
      ackedAt: now,
    };

    if (att.role === "desktop") {
      this.setMeta("last_active_desktop_id", att.deviceId);
    }

    // Persist delivery receipt in room_history & notify original sender live (even after DO hibernation!)
    if (msg.status !== "error" && msg.dropId) {
      this.recordDeliveryReceiptAndNotifySender(msg.dropId, ackDeviceId, ackDeviceName, now);
    }

    const delivery = this.activeDeliveries.get(msg.dropId);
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

    // Resolve pending HTTP POST /api/drop waiter (e.g. iOS Shortcut / Mobile PWA)
    if (delivery.httpResolve) {
      if (delivery.httpTimer) clearTimeout(delivery.httpTimer);
      const resolve = delivery.httpResolve;
      delivery.httpResolve = undefined;
      resolve(delivery.acks);
    }

    this.logEvent("drop_ack", {
      dropId: msg.dropId,
      deviceId: ackDeviceId,
      status: msg.status,
    });
  }

  private recordDeliveryReceiptAndNotifySender(
    dropId: string,
    byDeviceId: string,
    byDeviceName: string,
    ackedAt: number,
  ): void {
    try {
      const row = this.ctx.storage.sql
        .exec<{ from_device_id: string; delivered_to: string | null }>(
          `SELECT from_device_id, delivered_to FROM room_history WHERE id = ?`,
          dropId,
        )
        .toArray()[0];
      if (!row) return;
      if (row.from_device_id === byDeviceId) return;

      let existing: DeliveredReceipt[] = [];
      try {
        const parsed = JSON.parse(row.delivered_to || "[]");
        if (Array.isArray(parsed)) existing = parsed as DeliveredReceipt[];
      } catch {
        existing = [];
      }

      const idx = existing.findIndex((r) => r.deviceId === byDeviceId);
      const receipt: DeliveredReceipt = { deviceId: byDeviceId, deviceName: byDeviceName, ackedAt };
      if (idx >= 0) existing[idx] = receipt;
      else existing.push(receipt);

      this.ctx.storage.sql.exec(
        `UPDATE room_history SET delivered_to = ? WHERE id = ?`,
        JSON.stringify(existing),
        dropId,
      );

      // Broadcast live receipt back to the original sender so "Queued" flips to "Delivered ✓"
      this.notifySenderStatus(row.from_device_id, {
        type: "drop:delivered",
        dropId,
        byDeviceId,
        byDeviceName,
        deliveredTo: existing,
      });
    } catch {
      // ignore
    }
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

    // Target resolution: explicit header/query if provided; otherwise "all" (desktop + mobile, never desktop-only)
    const requestedTarget =
      request.headers.get("X-Target-Device")?.trim() ||
      url.searchParams.get("target")?.trim() ||
      "";
    const resolvedTarget = requestedTarget || "all";

    const batchId = request.headers.get("X-Batch-Id") || undefined;
    const batchIndexHeader = request.headers.get("X-Batch-Index");
    const batchTotalHeader = request.headers.get("X-Batch-Total");
    const rawSource = request.headers.get("X-Source")?.trim().toLowerCase();
    const source = rawSource === "mobile" ? "mobile" : "shortcut";
    const transportNote =
      safeDecodeHeader(request.headers.get("X-Transport-Note"))?.slice(0, 120) || undefined;
    const transferId = request.headers.get("X-Transfer-Id")?.trim().slice(0, 80) || undefined;
    const origSizeHeader = request.headers.get("X-Original-Size");
    const originalByteLength =
      origSizeHeader && Number.isFinite(Number(origSizeHeader)) && Number(origSizeHeader) > 0
        ? Math.round(Number(origSizeHeader))
        : undefined;
    const resizedHeader = request.headers.get("X-Image-Resized")?.trim();
    const wasResized = resizedHeader === "1" ? true : resizedHeader === "0" ? false : undefined;

    const meta: RelayedDropStartMessage = {
      type: "drop:start",
      dropId,
      transferId,
      originalByteLength,
      wasResized,
      mimeType,
      byteLength: bytes.byteLength,
      totalChunks: chunks.length,
      filename,
      targetDeviceId: resolvedTarget,
      source,
      transportNote,
      fromDeviceId: request.headers.get("X-Device-Id")?.slice(0, 64) || (source === "mobile" ? "iphone-pwa" : "ios-shortcut"),
      fromDeviceName:
        safeDecodeHeader(request.headers.get("X-Device-Name"))?.slice(0, 64) ||
        (source === "mobile" ? "Mobile Device" : "iPhone Shortcut"),
      batchId,
      batchIndex: batchIndexHeader ? Number(batchIndexHeader) : undefined,
      batchTotal: batchTotalHeader ? Number(batchTotalHeader) : undefined,
      createdAt: Date.now(),
    };

    const { deliveredNow, queuedFor, queuedDeviceNames, pushTargetedCount } =
      await this.dispatchDrop(meta, chunks, bytes.byteLength, null, null, true);

    if (deliveredNow === 0) {
      const targetLabel =
        queuedDeviceNames.length > 0 ? queuedDeviceNames.join(", ") : "offline devices";
      return Response.json(
        {
          ok: true,
          status: "queued",
          dropId,
          queuedFor,
          queuedDeviceNames,
          pushSentCount: pushTargetedCount,
          expiresInSeconds: Math.round(OFFLINE_BUFFER_TTL_MS / 1000),
          message:
            queuedDeviceNames.length > 0
              ? `Queued for ${targetLabel} (Asleep — will sync on open)`
              : "No target device online right now — saved to room history & buffered for 60s",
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
  ): { kind: "image" | "text" | "file"; textPreview?: string } {
    const mime = (meta.mimeType || "application/octet-stream").toLowerCase();
    const kind: "image" | "text" | "file" = mime.startsWith("text/")
      ? "text"
      : mime.startsWith("image/")
        ? "image"
        : "file";
    let textPreview: string | undefined;
    try {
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
        textPreview = textContent.trim().slice(0, 110);
      } else if (byteLength > 0 && byteLength <= MAX_SQLITE_BLOB_BYTES) {
        const combined = new Uint8Array(byteLength);
        let offset = 0;
        for (const chunk of chunks) {
          combined.set(chunk, offset);
          offset += chunk.byteLength;
        }
        payload = combined;
      }

      const transferId = (meta.transferId || "").trim().slice(0, 80) || null;
      if (transferId) {
        const existing = this.ctx.storage.sql
          .exec<{ id: string; byte_length: number }>(
            `SELECT id, byte_length FROM room_history WHERE transfer_id = ? LIMIT 1`,
            transferId,
          )
          .toArray()[0];
        if (existing) {
          if (existing.byte_length >= byteLength) {
            // Keep the larger / full-res copy and do not create a duplicate history row
            return { kind, textPreview };
          }
          // Replace the smaller fallback row with the larger full-res copy
          this.ctx.storage.sql.exec(`DELETE FROM room_history WHERE id = ?`, existing.id);
        }
      }

      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO room_history
         (id, kind, mime_type, filename, text_content, byte_length, from_device_id, from_device_name, from_role, created_at, payload, transfer_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        transferId,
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
    return { kind, textPreview };
  }

  private listRoomHistory(viewerDeviceId?: string): RoomHistorySyncItem[] {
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
          delivered_to: string | null;
        }>(
          `SELECT id, kind, mime_type, filename, text_content, byte_length,
                  from_device_id, from_device_name, from_role, created_at,
                  CASE WHEN payload IS NOT NULL THEN 1 ELSE 0 END AS has_blob,
                  delivered_to
           FROM room_history
           ORDER BY created_at DESC
           LIMIT ?`,
          MAX_ROOM_HISTORY_ITEMS,
        )
        .toArray();

      return rows.map((r) => {
        let deliveredTo: DeliveredReceipt[] = [];
        try {
          const parsed = JSON.parse(r.delivered_to || "[]");
          if (Array.isArray(parsed)) deliveredTo = parsed as DeliveredReceipt[];
        } catch {
          deliveredTo = [];
        }
        return {
          id: r.id,
          direction: viewerDeviceId && r.from_device_id === viewerDeviceId ? "sent" : "received",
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
          deliveredTo,
        };
      });
    } catch {
      return [];
    }
  }

  private async handleGetHistory(request: Request, url: URL): Promise<Response> {
    const authErr = await this.verifyHttpAuth(request);
    if (authErr) return authErr;
    const viewerDeviceId =
      request.headers.get("X-Device-Id")?.trim() ||
      url.searchParams.get("deviceId")?.trim() ||
      undefined;
    return Response.json({
      ok: true,
      items: this.listRoomHistory(viewerDeviceId),
    });
  }

  private async handleHttpDropAck(request: Request): Promise<Response> {
    const authErr = await this.verifyHttpAuth(request);
    if (authErr) return authErr;
    let body: { dropId?: string; deviceId?: string; deviceName?: string };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
    }
    const dropId = (body.dropId || "").trim();
    const deviceId = (body.deviceId || request.headers.get("X-Device-Id") || "").trim().slice(0, 64);
    const deviceName = (
      body.deviceName ||
      safeDecodeHeader(request.headers.get("X-Device-Name")) ||
      "Device"
    ).slice(0, 64);
    if (!dropId || !deviceId) {
      return Response.json({ ok: false, error: "dropId and deviceId required" }, { status: 400 });
    }
    this.recordDeliveryReceiptAndNotifySender(dropId, deviceId, deviceName, Date.now());
    return Response.json({ ok: true });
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

  // -------------------------------------------------------------------------
  // Known Devices & Zero-Config Web Push (Auto-Generated VAPID Keys)
  // -------------------------------------------------------------------------

  private upsertKnownDevice(
    deviceId: string,
    name: string,
    role: DeviceRole,
    platform: string,
    lastSeen: number,
  ): void {
    try {
      this.ctx.storage.sql.exec(
        `INSERT INTO known_devices (device_id, name, role, platform, last_seen, push_subscription_json)
         VALUES (?, ?, ?, ?, ?, NULL)
         ON CONFLICT(device_id) DO UPDATE SET
           name = excluded.name,
           role = excluded.role,
           platform = excluded.platform,
           last_seen = excluded.last_seen`,
        deviceId,
        name.slice(0, 64),
        role,
        platform.slice(0, 32),
        lastSeen,
      );
    } catch {
      // ignore
    }
  }

  private touchKnownDeviceLastSeen(deviceId: string): void {
    if (!deviceId) return;
    try {
      this.ctx.storage.sql.exec(
        `UPDATE known_devices SET last_seen = ? WHERE device_id = ?`,
        Date.now(),
        deviceId,
      );
    } catch {
      // ignore
    }
  }

  private forgetKnownDevice(deviceId: string): void {
    try {
      this.ctx.storage.sql.exec(`DELETE FROM known_devices WHERE device_id = ?`, deviceId);
    } catch {
      // ignore
    }
    this.broadcastPresence();
  }

  private findSleepingTargets(
    meta: RelayedDropStartMessage,
    onlineTargetIds: Set<string>,
  ): Array<{ deviceId: string; name: string; role: DeviceRole; pushSubscriptionJson: string | null }> {
    try {
      const onlineSocketIds = new Set<string>();
      for (const ws of this.ctx.getWebSockets()) {
        if (ws.readyState !== 1) continue;
        const att = this.getAttachment(ws);
        if (att?.authenticated && att.deviceId) onlineSocketIds.add(att.deviceId);
      }

      const rows = this.ctx.storage.sql
        .exec<{
          device_id: string;
          name: string;
          role: string;
          push_subscription_json: string | null;
        }>(`SELECT device_id, name, role, push_subscription_json FROM known_devices ORDER BY last_seen DESC`)
        .toArray();

      const result: Array<{
        deviceId: string;
        name: string;
        role: DeviceRole;
        pushSubscriptionJson: string | null;
      }> = [];

      for (const r of rows) {
        if (meta.fromDeviceId && r.device_id === meta.fromDeviceId) continue;
        if (onlineTargetIds.has(r.device_id) || onlineSocketIds.has(r.device_id)) continue;
        if (meta.targetDeviceId && meta.targetDeviceId !== "all" && r.device_id !== meta.targetDeviceId) {
          continue;
        }
        result.push({
          deviceId: r.device_id,
          name: r.name,
          role: r.role === "desktop" ? "desktop" : "mobile",
          pushSubscriptionJson: r.push_subscription_json,
        });
      }
      return result;
    } catch {
      return [];
    }
  }

  private async getOrCreateVapidKeys(): Promise<StoredVapidKeys> {
    const existingRaw = this.getMeta("vapid_keys_json");
    if (existingRaw) {
      try {
        const parsed = JSON.parse(existingRaw) as StoredVapidKeys;
        if (parsed.publicKeyB64Url && parsed.privateJwk) {
          return parsed;
        }
      } catch {
        // regenerate below if corrupted
      }
    }
    const fresh = await generateVapidKeys();
    this.setMeta("vapid_keys_json", JSON.stringify(fresh));
    return fresh;
  }

  private async notifySleepingTargetsWithPush(
    meta: RelayedDropStartMessage,
    preview: { kind: "image" | "text" | "file"; textPreview?: string },
    targets: Array<{ deviceId: string; name: string; pushSubscriptionJson: string | null }>,
  ): Promise<void> {
    try {
      const vapid = await this.getOrCreateVapidKeys();
      const title = `ClipDrop from ${meta.fromDeviceName || "Your Device"}`;
      const body =
        preview.kind === "text"
          ? preview.textPreview || "Text received"
          : preview.kind === "image"
            ? meta.filename
              ? `Photo received: ${meta.filename}`
              : "Photo received"
            : `File: ${meta.filename || "Attachment"}`;

      await Promise.allSettled(
        targets.map(async (target) => {
          if (!target.pushSubscriptionJson) return;
          let sub: WebPushSubscription;
          try {
            const parsed = JSON.parse(target.pushSubscriptionJson);
            if (!isValidPushSubscription(parsed)) return;
            sub = parsed;
          } catch {
            return;
          }

          const res = await sendWebPush(
            sub,
            { title, body, dropId: meta.dropId, url: "/?view=history" },
            vapid,
          );
          const timeStr = new Date().toISOString().slice(11, 19) + "Z";
          const summary = res.ok
            ? `HTTP ${res.status} OK -> ${target.name} (${timeStr})`
            : `HTTP ${res.status} ${res.error || (res.expired ? "Expired" : "Rejected")} -> ${target.name} (${timeStr})`;
          this.setMeta("last_push_status", summary);

          if (res.expired) {
            try {
              this.ctx.storage.sql.exec(
                `UPDATE known_devices SET push_subscription_json = NULL WHERE device_id = ?`,
                target.deviceId,
              );
            } catch {
              // ignore
            }
            this.logEvent("push_subscription_expired_cleared", { deviceId: target.deviceId });
          } else {
            this.logEvent("push_sent", {
              deviceId: target.deviceId,
              ok: res.ok,
              status: res.status,
            });
          }
        }),
      );
    } catch {
      // Never fail drops due to push delivery errors
    }
  }

  private async verifyHttpAuth(request: Request): Promise<Response | null> {
    const token = extractBearerToken(request);
    if (!isValidToken(token)) {
      return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
    const authorized = await this.verifyOrInitializeRoomToken(token);
    if (!authorized) {
      return Response.json({ ok: false, error: "Unauthorized" }, { status: 403 });
    }
    return null;
  }

  private async handleGetVapidPublicKey(request: Request): Promise<Response> {
    const authErr = await this.verifyHttpAuth(request);
    if (authErr) return authErr;
    const vapid = await this.getOrCreateVapidKeys();
    return Response.json({ ok: true, publicKey: vapid.publicKeyB64Url });
  }

  private async handlePushSubscribe(request: Request): Promise<Response> {
    const authErr = await this.verifyHttpAuth(request);
    if (authErr) return authErr;

    let body: {
      deviceId?: string;
      deviceName?: string;
      platform?: string;
      role?: DeviceRole;
      subscription?: unknown;
    };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
    }

    const deviceId = (body.deviceId || "").trim();
    if (!deviceId || !DEVICE_ID_RE.test(deviceId)) {
      return Response.json({ ok: false, error: "Valid deviceId required" }, { status: 400 });
    }

    const deviceName = (body.deviceName || "Mobile Device").trim().slice(0, 64);
    const platform = (body.platform || "mobile").trim().slice(0, 32);
    const role: DeviceRole = body.role === "desktop" ? "desktop" : "mobile";

    let subJson: string | null = null;
    if (body.subscription !== null && body.subscription !== undefined) {
      if (!isValidPushSubscription(body.subscription)) {
        return Response.json({ ok: false, error: "Invalid push subscription" }, { status: 400 });
      }
      subJson = JSON.stringify(body.subscription);
    }

    this.ctx.storage.sql.exec(
      `INSERT INTO known_devices (device_id, name, role, platform, last_seen, push_subscription_json)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(device_id) DO UPDATE SET
         name = excluded.name,
         role = excluded.role,
         platform = excluded.platform,
         last_seen = excluded.last_seen,
         push_subscription_json = excluded.push_subscription_json`,
      deviceId,
      deviceName,
      role,
      platform,
      Date.now(),
      subJson,
    );

    this.broadcastPresence();
    return Response.json({ ok: true, subscribed: Boolean(subJson) });
  }

  private handleDiagPing(ws: WebSocket, ts: number): void {
    let historyCount = 0;
    let knownDevicesCount = 0;
    try {
      historyCount =
        this.ctx.storage.sql
          .exec<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM room_history`)
          .toArray()[0]?.cnt ?? 0;
      knownDevicesCount =
        this.ctx.storage.sql
          .exec<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM known_devices`)
          .toArray()[0]?.cnt ?? 0;
    } catch {
      // ignore
    }
    const vapidReady = Boolean(this.getMeta("vapid_keys_json"));
    const lastPushStatus = this.getMeta("last_push_status") || "none yet";
    this.sendJson(ws, {
      type: "diag:pong",
      ts,
      serverTs: Date.now(),
      historyCount,
      knownDevicesCount,
      vapidReady,
      lastPushStatus,
    });
  }

  private async handlePushTest(request: Request): Promise<Response> {
    const authErr = await this.verifyHttpAuth(request);
    if (authErr) return authErr;

    let bodyDeviceId = "";
    try {
      const body = (await request.json()) as { deviceId?: string };
      bodyDeviceId = (body.deviceId || "").trim();
    } catch {
      // Allow X-Device-Id fallback when body is empty
    }
    const deviceId = bodyDeviceId || (request.headers.get("X-Device-Id") || "").trim();
    if (!deviceId || !DEVICE_ID_RE.test(deviceId)) {
      return Response.json({ ok: false, status: 400, error: "Valid deviceId required" }, { status: 400 });
    }

    const row = this.ctx.storage.sql
      .exec<{ name: string; push_subscription_json: string | null }>(
        `SELECT name, push_subscription_json FROM known_devices WHERE device_id = ?`,
        deviceId,
      )
      .toArray()[0];

    if (!row || !row.push_subscription_json) {
      return Response.json(
        {
          ok: false,
          status: 404,
          error: "No saved push subscription for this device — enable Push Notifications first",
        },
        { status: 404 },
      );
    }

    let sub: WebPushSubscription;
    try {
      const parsed = JSON.parse(row.push_subscription_json);
      if (!isValidPushSubscription(parsed)) {
        return Response.json(
          { ok: false, status: 400, error: "Saved push subscription is invalid — re-enable Push" },
          { status: 400 },
        );
      }
      sub = parsed;
    } catch {
      return Response.json(
        { ok: false, status: 400, error: "Saved push subscription is corrupted — re-enable Push" },
        { status: 400 },
      );
    }

    const vapid = await this.getOrCreateVapidKeys();
    const res = await sendWebPush(
      sub,
      {
        title: "ClipDrop System Check ✓",
        body: "Push notifications are working!",
        dropId: `diag-${Date.now()}`,
        url: "/?view=history",
      },
      vapid,
    );
    const timeStr = new Date().toISOString().slice(11, 19) + "Z";
    this.setMeta(
      "last_push_status",
      res.ok
        ? `HTTP ${res.status} OK -> ${row.name} [test] (${timeStr})`
        : `HTTP ${res.status} ${res.error || (res.expired ? "Expired" : "Rejected")} -> ${row.name} [test] (${timeStr})`,
    );

    if (res.expired) {
      try {
        this.ctx.storage.sql.exec(
          `UPDATE known_devices SET push_subscription_json = NULL WHERE device_id = ?`,
          deviceId,
        );
      } catch {
        // ignore
      }
      this.broadcastPresence();
      return Response.json({
        ok: false,
        status: res.status,
        expired: true,
        error: "Push subscription expired at Apple/Google (HTTP " + res.status + ") — tap Disable then Enable",
      });
    }

    return Response.json({
      ok: res.ok,
      status: res.status,
      error: res.ok ? undefined : res.error || `Push service rejected request (HTTP ${res.status})`,
    });
  }

  private async handleForgetDeviceHttp(request: Request): Promise<Response> {
    const authErr = await this.verifyHttpAuth(request);
    if (authErr) return authErr;

    let body: { deviceId?: string };
    try {
      body = (await request.json()) as { deviceId?: string };
    } catch {
      return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
    }
    const deviceId = (body.deviceId || "").trim();
    if (!deviceId) {
      return Response.json({ ok: false, error: "deviceId required" }, { status: 400 });
    }
    this.forgetKnownDevice(deviceId);
    return Response.json({ ok: true });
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
    const knownRows = new Map<
      string,
      { name: string; role: DeviceRole; platform: string; lastSeen: number; hasPush: boolean }
    >();
    try {
      const rows = this.ctx.storage.sql
        .exec<{
          device_id: string;
          name: string;
          role: string;
          platform: string;
          last_seen: number;
          has_push: number;
        }>(
          `SELECT device_id, name, role, platform, last_seen,
                  CASE WHEN push_subscription_json IS NOT NULL THEN 1 ELSE 0 END AS has_push
           FROM known_devices
           ORDER BY last_seen DESC`,
        )
        .toArray();
      for (const r of rows) {
        knownRows.set(r.device_id, {
          name: r.name,
          role: r.role === "desktop" ? "desktop" : "mobile",
          platform: r.platform,
          lastSeen: r.last_seen,
          hasPush: Boolean(r.has_push),
        });
      }
    } catch {
      // ignore
    }

    const byDeviceId = new Map<string, { ws: WebSocket; info: DeviceInfo }>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== 1) continue;
      const att = this.getAttachment(ws);
      if (!att?.authenticated || !att.deviceId) continue;

      const known = knownRows.get(att.deviceId);
      const info: DeviceInfo = {
        deviceId: att.deviceId,
        deviceName: att.deviceName,
        role: att.role,
        platform: att.platform || known?.platform || (att.role === "desktop" ? "windows" : "mobile"),
        paused: att.paused,
        shareSnips: att.shareSnips,
        localUrl: att.localUrl,
        connectedAt: att.connectedAt,
        lastSeenAt: att.lastSeenAt,
        online: true,
        hasPushSubscription: Boolean(known?.hasPush),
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

    // Online devices first, followed by sleeping/offline known devices sorted by last_seen DESC
    const onlineList = Array.from(byDeviceId.values(), (entry) => entry.info);
    const offlineList: DeviceInfo[] = [];
    for (const [deviceId, known] of knownRows) {
      if (byDeviceId.has(deviceId)) continue;
      offlineList.push({
        deviceId,
        deviceName: known.name,
        role: known.role,
        platform: known.platform,
        paused: false,
        shareSnips: false,
        connectedAt: 0,
        lastSeenAt: known.lastSeen,
        online: false,
        hasPushSubscription: known.hasPush,
      });
    }

    return [...onlineList, ...offlineList];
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

function safeDecodeHeader(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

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
      filename: safeDecodeHeader(request.headers.get("X-Filename")) || "clip.txt",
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
      filename: safeDecodeHeader(request.headers.get("X-Filename")) || "clip.txt",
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
  const filename = safeDecodeHeader(request.headers.get("X-Filename")) || undefined;
  return {
    ok: true,
    bytes: new Uint8Array(rawBuffer),
    mimeType,
    filename,
  };
}
