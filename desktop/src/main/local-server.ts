import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import http from "node:http";
import os from "node:os";
import WebSocket, { WebSocketServer } from "ws";
import {
  LOCAL_APPLE_TOUCH_B64,
  LOCAL_FAVICON_ICO_B64,
  LOCAL_ICON_192_B64,
} from "./local-icon";
import { LOCAL_PWA_ICON_SVG, LOCAL_PWA_MANIFEST_JSON, renderLocalPwaHtml } from "./local-pwa";
import {
  MAX_CHUNK_BYTES,
  MAX_DROP_BYTES,
  encodeChunkFrame,
  splitIntoChunks,
  type ClientControlMessage,
  type DeviceInfo,
  type DropStartMessage,
  type RelayedDropStartMessage,
} from "./protocol";
import type { AppConfig } from "./store";

const DEFAULT_LOCAL_PORT = 47821;
const PIN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PIN_TTL_MS = 5 * 60_000;

interface LocalSocketMeta {
  authenticated: boolean;
  deviceId: string;
  deviceName: string;
  role: "desktop" | "mobile";
  connectedAt: number;
  lastSeenAt: number;
}

interface StoredPin {
  roomId: string;
  token: string;
  expiresAt: number;
}

export type LocalDropHandler = (
  meta: RelayedDropStartMessage,
  bytes: Buffer,
) => Promise<{ ok: boolean; error?: string }>;

const MAX_LOCAL_DROP_BYTES = 64 * 1024 * 1024; // 64 MiB untouched full-res Local Wi-Fi uploads

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, X-Room-Id, X-Target-Device, X-Device-Id, X-Device-Name, X-Source, X-Filename, X-Transport-Note, X-Transfer-Id, X-Drop-Id, X-Original-Size, X-Image-Resized",
  "Access-Control-Expose-Headers":
    "X-Transfer-Id, X-Transport-Note, X-Original-Size, X-Image-Resized",
  "Access-Control-Allow-Private-Network": "true",
};

/**
 * Always-on Local Wi-Fi HTTP + WebSocket server bound to 0.0.0.0.
 * Allows zero-account instant pairing and drops on local Wi-Fi, and runs alongside
 * an optional Cloudflare Relay in Hybrid Mode.
 */
export class LocalLanServer extends EventEmitter {
  private config: AppConfig;
  private readonly onIncomingDrop: LocalDropHandler;
  private readonly appVersion: string;
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private port: number | null = null;
  private lanIp: string = detectLanIpv4();
  private readonly sockets = new Map<WebSocket, LocalSocketMeta>();
  private readonly pins = new Map<string, StoredPin>();

  constructor(initialConfig: AppConfig, onIncomingDrop: LocalDropHandler, appVersion = "0.1.29") {
    super();
    this.config = initialConfig;
    this.onIncomingDrop = onIncomingDrop;
    this.appVersion = appVersion;
  }

  updateConfig(next: AppConfig): void {
    this.config = next;
  }

  getLocalUrl(): string | null {
    if (!this.port) return null;
    this.lanIp = detectLanIpv4();
    return `http://${this.lanIp}:${this.port}`;
  }

  getPort(): number | null {
    return this.port;
  }

  getConnectedDevices(): DeviceInfo[] {
    const byId = new Map<string, DeviceInfo>();
    for (const [ws, meta] of this.sockets) {
      if (ws.readyState !== WebSocket.OPEN || !meta.authenticated) continue;
      byId.set(meta.deviceId, {
        deviceId: meta.deviceId,
        deviceName: meta.deviceName,
        role: meta.role,
        paused: false,
        shareSnips: true,
        connectedAt: meta.connectedAt,
        lastSeenAt: meta.lastSeenAt,
      });
    }
    return Array.from(byId.values());
  }

  generateLocalPin(): { pin: string; expiresAt: number } {
    this.pruneExpiredPins();
    const bytes = crypto.randomBytes(6);
    let pin = "";
    for (let i = 0; i < 6; i++) {
      pin += PIN_ALPHABET[bytes[i] % PIN_ALPHABET.length];
    }
    const expiresAt = Date.now() + PIN_TTL_MS;
    this.pins.set(pin, {
      roomId: this.config.roomId,
      token: this.config.token,
      expiresAt,
    });
    return { pin, expiresAt };
  }

  broadcastDropToLocalPhones(
    bytes: Buffer,
    meta: Omit<DropStartMessage, "type" | "byteLength" | "totalChunks">,
  ): number {
    const chunks = splitIntoChunks(bytes, MAX_CHUNK_BYTES);
    const startMsg: RelayedDropStartMessage = {
      type: "drop:start",
      ...meta,
      byteLength: bytes.byteLength,
      totalChunks: chunks.length,
      fromDeviceId: this.config.deviceId,
      fromDeviceName: this.config.deviceName,
      createdAt: Date.now(),
    };
    const startJson = JSON.stringify(startMsg);
    const endJson = JSON.stringify({ type: "drop:end", dropId: meta.dropId });

    let sentCount = 0;
    for (const [ws, sockMeta] of this.sockets) {
      if (ws.readyState !== WebSocket.OPEN || !sockMeta.authenticated) continue;
      try {
        ws.send(startJson);
        for (let i = 0; i < chunks.length; i++) {
          ws.send(encodeChunkFrame(meta.dropId, i, chunks.length, chunks[i]));
        }
        ws.send(endJson);
        sentCount += 1;
      } catch {
        // ignore closed sockets
      }
    }
    return sentCount;
  }

  async start(): Promise<string> {
    if (this.server && this.port) {
      return this.getLocalUrl()!;
    }

    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });

    const wss = new WebSocketServer({ noServer: true });
    server.on("upgrade", (req, socket, head) => {
      const url = new URL(req.url || "/", "http://localhost");
      if (url.pathname !== "/ws") {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        this.handleWsConnection(ws);
      });
    });

    this.server = server;
    this.wss = wss;

    const boundPort = await listenWithFallback(server, DEFAULT_LOCAL_PORT);
    this.port = boundPort;
    this.lanIp = detectLanIpv4();
    return this.getLocalUrl()!;
  }

  stop(): void {
    for (const ws of this.sockets.keys()) {
      try {
        ws.close(1000, "Server stopped");
      } catch {
        // ignore
      }
    }
    this.sockets.clear();
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    this.port = null;
  }

  // -------------------------------------------------------------------------
  // HTTP Handling
  // -------------------------------------------------------------------------

  private async handleHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const method = req.method || "GET";
    const url = new URL(req.url || "/", "http://localhost");

    if (method === "OPTIONS") {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }

    if (method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        service: "clipdrop-local",
        mode: "lan",
        version: this.appVersion,
        deviceName: this.config.deviceName,
      });
      return;
    }

    if (method === "GET" && url.pathname === "/") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(renderLocalPwaHtml(this.appVersion));
      return;
    }

    if (method === "GET" && url.pathname === "/manifest.webmanifest") {
      res.writeHead(200, {
        "Content-Type": "application/manifest+json; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      });
      res.end(LOCAL_PWA_MANIFEST_JSON);
      return;
    }

    if (method === "GET" && url.pathname === "/icon-192.png") {
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
      res.end(Buffer.from(LOCAL_ICON_192_B64, "base64"));
      return;
    }

    if (method === "GET" && url.pathname === "/apple-touch-icon.png") {
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
      res.end(Buffer.from(LOCAL_APPLE_TOUCH_B64, "base64"));
      return;
    }

    if (method === "GET" && url.pathname === "/favicon.ico") {
      res.writeHead(200, { "Content-Type": "image/x-icon", "Cache-Control": "public, max-age=86400" });
      res.end(Buffer.from(LOCAL_FAVICON_ICO_B64, "base64"));
      return;
    }

    if (method === "GET" && url.pathname === "/icon.svg") {
      res.writeHead(200, {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "public, max-age=86400",
      });
      res.end(LOCAL_PWA_ICON_SVG);
      return;
    }

    if (method === "POST" && url.pathname === "/api/pin") {
      if (!this.isAuthorizedRequest(req)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }
      const generated = this.generateLocalPin();
      sendJson(res, 200, {
        ok: true,
        pin: generated.pin,
        expiresAt: generated.expiresAt,
        expiresInSeconds: Math.round(PIN_TTL_MS / 1000),
      });
      return;
    }

    if (method === "POST" && url.pathname === "/api/pin/claim") {
      const bodyBuf = await readBody(req, 16 * 1024);
      if (!bodyBuf) {
        sendJson(res, 413, { ok: false, error: "Payload too large" });
        return;
      }
      let parsed: { pin?: string };
      try {
        parsed = JSON.parse(bodyBuf.toString("utf8")) as { pin?: string };
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        return;
      }
      const normalized = (parsed.pin || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      this.pruneExpiredPins();
      const entry = this.pins.get(normalized);
      if (!entry) {
        sendJson(res, 404, { ok: false, error: "PIN invalid or expired" });
        return;
      }
      this.pins.delete(normalized);
      sendJson(res, 200, {
        ok: true,
        roomId: entry.roomId,
        token: entry.token,
      });
      return;
    }

    if (method === "POST" && url.pathname === "/api/drop") {
      await this.handleHttpDrop(req, res);
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not found" });
  }

  private async handleHttpDrop(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    if (!this.isAuthorizedRequest(req)) {
      sendJson(res, 401, { ok: false, error: "Unauthorized — re-pair from PC" });
      return;
    }

    const rawBody = await readBody(req, MAX_LOCAL_DROP_BYTES);
    if (!rawBody) {
      sendJson(res, 413, { ok: false, error: `Payload exceeds ${MAX_LOCAL_DROP_BYTES} bytes` });
      return;
    }
    if (rawBody.byteLength === 0) {
      sendJson(res, 400, { ok: false, error: "Empty request body" });
      return;
    }

    const contentType = String(req.headers["content-type"] || "").toLowerCase();
    let payloadBytes = rawBody;
    let mimeType = contentType.split(";")[0].trim() || "image/png";
    let filename = safeDecodeHeader(String(req.headers["x-filename"] || "")) || undefined;

    if (contentType.includes("application/json")) {
      try {
        const obj = JSON.parse(rawBody.toString("utf8")) as { text?: unknown };
        if (typeof obj.text !== "string" || obj.text.trim().length === 0) {
          sendJson(res, 400, { ok: false, error: "JSON body must contain non-empty 'text'" });
          return;
        }
        payloadBytes = Buffer.from(obj.text, "utf8");
        mimeType = "text/plain; charset=utf-8";
        filename = filename || "clip.txt";
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON body" });
        return;
      }
    } else if (contentType.startsWith("text/plain")) {
      mimeType = "text/plain; charset=utf-8";
      filename = filename || "clip.txt";
    }

    const dropId = String(req.headers["x-drop-id"] || "") || crypto.randomUUID();
    const transferId = String(req.headers["x-transfer-id"] || "").trim().slice(0, 80) || dropId;
    const origSizeRaw = Number(req.headers["x-original-size"] || 0);
    const originalByteLength = Number.isFinite(origSizeRaw) && origSizeRaw > 0 ? Math.round(origSizeRaw) : undefined;
    const resizedRaw = String(req.headers["x-image-resized"] || "").trim();
    const wasResized = resizedRaw === "1" ? true : resizedRaw === "0" ? false : false;
    const rawSource = String(req.headers["x-source"] || "").toLowerCase();
    const source = rawSource === "mobile" ? "mobile" : "shortcut";
    const requestedTarget = String(req.headers["x-target-device"] || "all").trim() || "all";
    const fromDeviceId = String(req.headers["x-device-id"] || "local-mobile").slice(0, 64);
    const fromDeviceName = (
      safeDecodeHeader(String(req.headers["x-device-name"] || "")) || "Mobile Device"
    ).slice(0, 64);

    const meta: RelayedDropStartMessage = {
      type: "drop:start",
      dropId,
      transferId,
      originalByteLength,
      wasResized,
      mimeType,
      byteLength: payloadBytes.byteLength,
      totalChunks: 1,
      filename,
      targetDeviceId: requestedTarget,
      source,
      fromDeviceId,
      fromDeviceName,
      createdAt: Date.now(),
    };

    const deliveredTo: Array<{
      deviceId: string;
      deviceName: string;
      status: "copied" | "saved";
      ackedAt: number;
    }> = [];

    // 1. Deliver to this Windows Desktop if targeted ("all" or this PC's deviceId)
    if (requestedTarget === "all" || requestedTarget === this.config.deviceId) {
      const result = await this.onIncomingDrop(meta, payloadBytes);
      if (!result.ok && requestedTarget === this.config.deviceId) {
        sendJson(res, 502, {
          ok: false,
          status: "error",
          dropId,
          error: result.error || "Failed to process drop",
        });
        return;
      }
      if (result.ok) {
        deliveredTo.push({
          deviceId: this.config.deviceId,
          deviceName: this.config.deviceName,
          status: "copied",
          ackedAt: Date.now(),
        });
      }
    }

    // 2. Forward to any matching connected mobile/tablet WebSockets (iPhone <-> iPad over Local Wi-Fi)
    const chunks = splitIntoChunks(payloadBytes, MAX_CHUNK_BYTES);
    const wsMeta: RelayedDropStartMessage = {
      ...meta,
      totalChunks: chunks.length,
    };
    for (const [ws, sockMeta] of this.sockets) {
      if (!sockMeta.authenticated || ws.readyState !== WebSocket.OPEN) continue;
      if (sockMeta.deviceId === fromDeviceId) continue;
      if (requestedTarget !== "all" && sockMeta.deviceId !== requestedTarget) continue;
      try {
        ws.send(JSON.stringify(wsMeta));
        for (let i = 0; i < chunks.length; i++) {
          ws.send(encodeChunkFrame(meta.dropId, i, chunks.length, chunks[i]));
        }
        ws.send(JSON.stringify({ type: "drop:end", dropId: meta.dropId }));
        deliveredTo.push({
          deviceId: sockMeta.deviceId,
          deviceName: sockMeta.deviceName,
          status: "saved",
          ackedAt: Date.now(),
        });
      } catch {
        // ignore closed sockets
      }
    }

    sendJson(res, 200, {
      ok: true,
      status: "delivered",
      dropId,
      deliveredTo,
    });
  }

  // -------------------------------------------------------------------------
  // WebSocket Handling (Local Wi-Fi Presence + PC -> iPhone Live Feed)
  // -------------------------------------------------------------------------

  private handleWsConnection(ws: WebSocket): void {
    const meta: LocalSocketMeta = {
      authenticated: false,
      deviceId: "",
      deviceName: "Mobile Device",
      role: "mobile",
      connectedAt: Date.now(),
      lastSeenAt: Date.now(),
    };
    this.sockets.set(ws, meta);

    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      const text = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
      if (text === "ping") {
        try {
          ws.send("pong");
        } catch {
          // ignore
        }
        return;
      }

      let msg: ClientControlMessage;
      try {
        msg = JSON.parse(text) as ClientControlMessage;
      } catch {
        return;
      }

      if (msg.type === "auth") {
        if (!timingSafeEqualStr(msg.token || "", this.config.token)) {
          ws.send(JSON.stringify({ type: "auth:error", code: "UNAUTHORIZED", message: "Invalid token" }));
          ws.close(4003, "Unauthorized");
          return;
        }

        // Evict any existing socket with the same deviceId
        for (const [otherWs, otherMeta] of this.sockets) {
          if (otherWs !== ws && otherMeta.authenticated && otherMeta.deviceId === msg.deviceId) {
            try {
              otherWs.close(4000, "Replaced by newer connection");
            } catch {
              // ignore
            }
            this.sockets.delete(otherWs);
          }
        }

        meta.authenticated = true;
        meta.deviceId = (msg.deviceId || "local-ios").slice(0, 64);
        meta.deviceName = (msg.deviceName || "Mobile Device").slice(0, 64);
        meta.role = msg.role === "desktop" ? "desktop" : "mobile";
        meta.connectedAt = Date.now();
        meta.lastSeenAt = Date.now();

        ws.send(
          JSON.stringify({
            type: "auth:ok",
            roomId: this.config.roomId,
            deviceId: meta.deviceId,
            devices: this.getConnectedDevices(),
            lastActiveDesktopId: this.config.deviceId,
          }),
        );
        this.emit("presence");
      } else if (msg.type === "device:update" && meta.authenticated) {
        if (typeof msg.deviceName === "string" && msg.deviceName.trim().length > 0) {
          meta.deviceName = msg.deviceName.trim().slice(0, 64);
        }
        meta.lastSeenAt = Date.now();
        this.emit("presence");
      }
    });

    ws.on("close", () => {
      const wasAuth = this.sockets.get(ws)?.authenticated;
      this.sockets.delete(ws);
      if (wasAuth) this.emit("presence");
    });

    ws.on("error", () => {
      const wasAuth = this.sockets.get(ws)?.authenticated;
      this.sockets.delete(ws);
      if (wasAuth) this.emit("presence");
    });
  }

  private isAuthorizedRequest(req: http.IncomingMessage): boolean {
    const url = new URL(req.url || "/", "http://localhost");
    const auth = String(req.headers.authorization || "").trim();
    const match = /^Bearer\s+(.+)$/i.exec(auth);
    const token = match ? match[1].trim() : (url.searchParams.get("token") || "").trim();
    if (!token) return false;

    const roomId =
      String(req.headers["x-room-id"] || "").trim() || (url.searchParams.get("room") || "").trim();
    if (roomId && roomId !== this.config.roomId) return false;
    return timingSafeEqualStr(token, this.config.token);
  }

  private pruneExpiredPins(): void {
    const now = Date.now();
    for (const [pin, entry] of this.pins) {
      if (entry.expiresAt <= now) {
        this.pins.delete(pin);
      }
    }
  }
}

function listenWithFallback(server: http.Server, preferredPort: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE" && preferredPort !== 0) {
        server.removeListener("error", onError);
        server.listen(0, "0.0.0.0", () => {
          const addr = server.address();
          resolve(typeof addr === "object" && addr ? addr.port : 0);
        });
      } else {
        reject(err);
      }
    };
    server.once("error", onError);
    server.listen(preferredPort, "0.0.0.0", () => {
      server.removeListener("error", onError);
      const addr = server.address();
      resolve(typeof addr === "object" && addr ? addr.port : preferredPort);
    });
  });
}

function readBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let exceeded = false;

    req.on("data", (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        exceeded = true;
        req.destroy();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!exceeded) resolve(Buffer.concat(chunks));
    });
    req.on("error", () => {
      if (!exceeded) resolve(null);
    });
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    ...CORS_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function safeDecodeHeader(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    return decodeURIComponent(trimmed);
  } catch {
    return trimmed;
  }
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const VIRTUAL_ADAPTER_RE =
  /vethernet|hyper-v|wsl|virtualbox|vmware|docker|tailscale|zerotier|loopback|nordlynx|wireguard|hamachi|bluetooth/i;

export function detectLanIpv4(): string {
  const ifaces = os.networkInterfaces();
  const candidates: Array<{ name: string; address: string; score: number }> = [];

  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      if (entry.address.startsWith("127.") || entry.address.startsWith("169.254.")) continue;

      let score = 0;
      if (VIRTUAL_ADAPTER_RE.test(name)) score -= 50;
      if (/wi-?fi|wlan|wireless/i.test(name)) score += 20;
      else if (/ethernet/i.test(name)) score += 15;
      if (entry.address.startsWith("192.168.")) score += 10;
      else if (entry.address.startsWith("10.")) score += 8;
      else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(entry.address)) score += 6;

      candidates.push({ name, address: entry.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.length > 0 ? candidates[0].address : "127.0.0.1";
}
