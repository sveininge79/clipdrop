import { EventEmitter } from "node:events";
import WebSocket, { type RawData } from "ws";
import {
  MAX_CHUNK_BYTES,
  decodeChunkFrame,
  encodeChunkFrame,
  splitIntoChunks,
  type ClientControlMessage,
  type DeviceInfo,
  type DropStartMessage,
  type RelayedDropStartMessage,
  type RtcSignalMessage,
  type ServerControlMessage,
} from "./protocol";
import type { AppConfig } from "./store";

export type ConnectionState = "disconnected" | "connecting" | "connected" | "error";

interface InFlightReceive {
  meta: RelayedDropStartMessage;
  chunks: Array<Buffer | undefined>;
  receivedCount: number;
}

export interface RelayClientEvents {
  state: (state: ConnectionState, error?: string) => void;
  presence: (devices: DeviceInfo[], lastActiveDesktopId: string | null) => void;
  drop: (meta: RelayedDropStartMessage, bytes: Buffer) => void;
}

const PING_INTERVAL_MS = 25_000;
const PONG_TIMEOUT_MS = 10_000;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 30_000;

export class RelayClient extends EventEmitter {
  private config: AppConfig;
  private ws: WebSocket | null = null;
  private state: ConnectionState = "disconnected";
  private lastError: string | undefined;
  private devices: DeviceInfo[] = [];
  private lastActiveDesktopId: string | null = null;
  private localUrl: string | null = null;

  private intentionallyStopped = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private pongTimer: ReturnType<typeof setTimeout> | null = null;

  private inFlight = new Map<string, InFlightReceive>();
  private diagPongWaiter:
    | ((pong: {
        ts: number;
        serverTs: number;
        historyCount: number;
        knownDevicesCount: number;
        vapidReady: boolean;
        lastPushStatus?: string;
      }) => void)
    | null = null;

  constructor(initialConfig: AppConfig) {
    super();
    this.config = initialConfig;
  }

  getState(): {
    state: ConnectionState;
    error?: string;
    devices: DeviceInfo[];
    lastActiveDesktopId: string | null;
  } {
    return {
      state: this.state,
      error: this.lastError,
      devices: [...this.devices],
      lastActiveDesktopId: this.lastActiveDesktopId,
    };
  }

  start(): void {
    this.intentionallyStopped = false;
    this.reconnectAttempt = 0;
    this.connectNow();
  }

  stop(): void {
    this.intentionallyStopped = true;
    this.clearTimers();
    this.closeSocket(1000, "Client stopped");
    this.setState("disconnected");
  }

  /** Called on Windows powerMonitor 'suspend' so the DO starts 60s buffering immediately. */
  suspend(): void {
    this.intentionallyStopped = true;
    this.clearTimers();
    this.closeSocket(1000, "System suspending");
    this.setState("disconnected");
  }

  /** Called on Windows powerMonitor 'resume' / 'unlock-screen' or room/relay change. */
  forceReconnect(updatedConfig?: AppConfig): void {
    if (updatedConfig) {
      this.config = updatedConfig;
    }
    this.intentionallyStopped = false;
    this.reconnectAttempt = 0;
    this.clearTimers();
    this.closeSocket(1000, "Reconnecting");
    this.connectNow();
  }

  setLocalUrl(url: string | null): void {
    this.localUrl = url ? url.trim() : null;
    if (this.state === "connected") {
      this.sendJson({
        type: "device:update",
        deviceName: this.config.deviceName,
        paused: this.config.paused,
        shareSnips: this.config.shareSnips,
        localUrl: this.localUrl || "",
      });
    }
  }

  updateConfig(updatedConfig: AppConfig): void {
    const connectionChanged =
      updatedConfig.relayUrl !== this.config.relayUrl ||
      updatedConfig.roomId !== this.config.roomId ||
      updatedConfig.token !== this.config.token ||
      updatedConfig.deviceId !== this.config.deviceId;

    this.config = updatedConfig;

    if (connectionChanged) {
      this.forceReconnect(updatedConfig);
      return;
    }

    // Live presence update without dropping the WebSocket
    if (this.state === "connected") {
      this.sendJson({
        type: "device:update",
        deviceName: updatedConfig.deviceName,
        paused: updatedConfig.paused,
        shareSnips: updatedConfig.shareSnips,
        localUrl: this.localUrl || "",
      });
    }
  }

  sendAck(dropId: string, status: "copied" | "saved" | "error", error?: string): void {
    this.sendJson({
      type: "drop:ack",
      dropId,
      status,
      error,
    });
  }

  sendRtcSignal(msg: RtcSignalMessage): void {
    this.sendJson(msg);
  }

  forgetDevice(deviceId: string): boolean {
    if (this.state !== "connected" || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.sendJson({ type: "device:forget", deviceId });
    return true;
  }

  pingDiagnostics(timeoutMs = 5000): Promise<{
    ok: boolean;
    rttMs?: number;
    historyCount?: number;
    knownDevicesCount?: number;
    vapidReady?: boolean;
    lastPushStatus?: string;
    error?: string;
  }> {
    if (this.state !== "connected" || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve({ ok: false, error: `WebSocket is ${this.state}` });
    }
    return new Promise((resolve) => {
      const ts = Date.now();
      const timer = setTimeout(() => {
        this.diagPongWaiter = null;
        resolve({ ok: false, error: "Timed out waiting for Durable Object diag:pong" });
      }, timeoutMs);
      this.diagPongWaiter = (pong) => {
        clearTimeout(timer);
        resolve({
          ok: true,
          rttMs: Math.max(1, Date.now() - ts),
          historyCount: pong.historyCount,
          knownDevicesCount: pong.knownDevicesCount,
          vapidReady: pong.vapidReady,
          lastPushStatus: pong.lastPushStatus,
        });
      };
      this.sendJson({ type: "diag:ping", ts });
    });
  }

  sendDrop(
    bytes: Buffer,
    meta: Omit<DropStartMessage, "type" | "byteLength" | "totalChunks">,
  ): boolean {
    if (this.state !== "connected" || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }

    const chunks = splitIntoChunks(bytes, MAX_CHUNK_BYTES);
    this.sendJson({
      type: "drop:start",
      ...meta,
      byteLength: bytes.byteLength,
      totalChunks: chunks.length,
    });

    for (let i = 0; i < chunks.length; i++) {
      const frame = encodeChunkFrame(meta.dropId, i, chunks.length, chunks[i]);
      this.ws.send(frame);
    }

    this.sendJson({
      type: "drop:end",
      dropId: meta.dropId,
    });
    return true;
  }

  // -------------------------------------------------------------------------
  // Connection & Backoff
  // -------------------------------------------------------------------------

  private connectNow(): void {
    if (this.intentionallyStopped) return;
    this.clearTimers();
    this.inFlight.clear();

    const rawRelay = (this.config.relayUrl || "").trim();
    if (!rawRelay) {
      this.devices = [];
      this.lastActiveDesktopId = null;
      this.setState("disconnected");
      return;
    }

    let wsUrl: string;
    try {
      const base = rawRelay.replace(/\/+$/, "");
      const parsed = new URL(base);
      const wsProto = parsed.protocol === "http:" ? "ws:" : "wss:";
      const basePath = parsed.pathname.replace(/\/+$/, "");
      wsUrl = `${wsProto}//${parsed.host}${basePath}/ws?room=${encodeURIComponent(this.config.roomId)}`;
    } catch {
      this.setState("error", "Invalid Relay URL");
      return;
    }

    this.setState("connecting");

    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.on("open", () => {
      if (this.ws !== ws) return;
      this.sendJson({
        type: "auth",
        token: this.config.token,
        deviceId: this.config.deviceId,
        deviceName: this.config.deviceName,
        role: "desktop",
        platform: "windows",
        paused: this.config.paused,
        shareSnips: this.config.shareSnips,
        localUrl: this.localUrl || undefined,
      });
    });

    ws.on("message", (data: RawData, isBinary: boolean) => {
      if (this.ws !== ws) return;
      if (isBinary) {
        this.handleBinaryFrame(rawDataToBuffer(data));
      } else {
        this.handleTextFrame(rawDataToBuffer(data).toString("utf8"));
      }
    });

    ws.on("close", (code: number) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.clearTimers();
      this.inFlight.clear();

      if (code === 4003 || code === 4001) {
        this.setState("error", "Unauthorized room token");
        return;
      }

      if (!this.intentionallyStopped) {
        this.setState("disconnected");
        this.scheduleReconnect();
      }
    });

    ws.on("error", (err: Error) => {
      if (this.ws !== ws) return;
      this.lastError = err.message;
      // 'close' event fires immediately after and triggers backoff
    });
  }

  private scheduleReconnect(): void {
    if (this.intentionallyStopped) return;
    const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, this.reconnectAttempt));
    const jitter = Math.floor(Math.random() * Math.min(1000, exp * 0.3));
    const delay = exp + jitter;
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectNow();
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.pingTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      try {
        this.ws.send("ping");
      } catch {
        return;
      }

      if (this.pongTimer) clearTimeout(this.pongTimer);
      this.pongTimer = setTimeout(() => {
        // Zombie socket detected -> force close and reconnect
        this.closeSocket(4008, "Heartbeat timeout");
      }, PONG_TIMEOUT_MS);
    }, PING_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.pongTimer) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  }

  private clearTimers(): void {
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private closeSocket(code: number, reason: string): void {
    if (!this.ws) return;
    const target = this.ws;
    this.ws = null;
    try {
      target.close(code, reason);
    } catch {
      try {
        target.terminate();
      } catch {
        // ignore
      }
    }
  }

  // -------------------------------------------------------------------------
  // Incoming Message Handling
  // -------------------------------------------------------------------------

  private handleTextFrame(text: string): void {
    if (text === "pong") {
      if (this.pongTimer) {
        clearTimeout(this.pongTimer);
        this.pongTimer = null;
      }
      return;
    }

    let msg: ServerControlMessage;
    try {
      msg = JSON.parse(text) as ServerControlMessage;
    } catch {
      return;
    }

    switch (msg.type) {
      case "auth:ok":
        this.reconnectAttempt = 0;
        this.devices = msg.devices;
        this.lastActiveDesktopId = msg.lastActiveDesktopId;
        this.setState("connected");
        this.startHeartbeat();
        this.emit("presence", this.devices, this.lastActiveDesktopId);
        break;

      case "auth:error":
        this.setState("error", msg.message);
        break;

      case "presence":
        this.devices = msg.devices;
        this.lastActiveDesktopId = msg.lastActiveDesktopId;
        this.emit("presence", this.devices, this.lastActiveDesktopId);
        break;

      case "drop:start":
        this.inFlight.set(msg.dropId, {
          meta: msg,
          chunks: new Array<Buffer | undefined>(msg.totalChunks),
          receivedCount: 0,
        });
        break;

      case "drop:end": {
        const entry = this.inFlight.get(msg.dropId);
        this.inFlight.delete(msg.dropId);
        if (!entry || entry.receivedCount !== entry.chunks.length) {
          this.sendAck(msg.dropId, "error", "Incomplete image transfer");
          return;
        }
        const combined = Buffer.concat(entry.chunks as Buffer[]);
        this.emit("drop", entry.meta, combined);
        break;
      }

      case "rtc-offer":
      case "rtc-answer":
      case "rtc-ice":
        this.emit("rtc-signal", msg);
        break;

      case "diag:pong":
        if (this.diagPongWaiter) {
          const waiter = this.diagPongWaiter;
          this.diagPongWaiter = null;
          waiter(msg);
        }
        break;

      case "error":
      case "drop:status":
      case "drop:delivered":
        break;
    }
  }

  private handleBinaryFrame(buf: Buffer): void {
    const frame = decodeChunkFrame(buf);
    if (!frame) return;
    const entry = this.inFlight.get(frame.dropId);
    if (!entry) return;
    if (frame.chunkIndex >= entry.chunks.length) return;
    if (entry.chunks[frame.chunkIndex] === undefined) {
      entry.receivedCount += 1;
    }
    entry.chunks[frame.chunkIndex] = Buffer.from(frame.payload);
  }

  private sendJson(msg: ClientControlMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(msg));
    } catch {
      // ignore
    }
  }

  private setState(state: ConnectionState, error?: string): void {
    this.state = state;
    this.lastError = error;
    this.emit("state", state, error);
  }
}

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}
