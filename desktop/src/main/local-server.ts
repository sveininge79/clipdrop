import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import QRCode from "qrcode";
import WebSocket, { WebSocketServer } from "ws";
import {
  LOCAL_APPLE_TOUCH_B64,
  LOCAL_FAVICON_ICO_B64,
  LOCAL_ICON_192_B64,
} from "./local-icon";
import {
  LOCAL_PWA_ICON_SVG,
  LOCAL_PWA_MANIFEST_JSON,
  renderLocalPwaHtml,
  renderLocalSwJs,
} from "./local-pwa";
import {
  type ClientControlMessage,
  type DeviceInfo,
  type RelayedDropStartMessage,
} from "./protocol";
import type { AppConfig, DropHistoryItem } from "./store";

const DEFAULT_LOCAL_PORT = 47821;
const PIN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PIN_TTL_MS = 5 * 60_000;
const WS_HEARTBEAT_MS = 15_000;

interface LocalSocketMeta {
  authenticated: boolean;
  deviceId: string;
  deviceName: string;
  role: "desktop" | "mobile";
  platform: string;
  connectedAt: number;
  lastSeenAt: number;
  alive: boolean;
}

interface StoredPin {
  roomId: string;
  token: string;
  expiresAt: number;
}

export interface LocalServerCallbacks {
  onIncomingStreamedFile: (
    tempFilePath: string,
    sha256: string,
    byteLength: number,
    meta: RelayedDropStartMessage,
  ) => Promise<{ ok: boolean; item?: DropHistoryItem; deduplicated?: boolean; error?: string }>;
  onIncomingText: (
    textBytes: Buffer,
    meta: RelayedDropStartMessage,
  ) => Promise<{ ok: boolean; item?: DropHistoryItem; deduplicated?: boolean; error?: string }>;
  getHistory: () => DropHistoryItem[];
  findHistoryItem: (id: string) => DropHistoryItem | undefined;
  deleteHistoryItems: (ids: string[]) => Promise<void>;
  clearUnpinnedHistory: () => Promise<{ removedCount: number; keptPinnedCount: number }>;
  togglePinHistoryItem: (id: string) => Promise<DropHistoryItem | undefined>;
  getKnownDevices?: () => DeviceInfo[];
  onDeviceSeen?: (device: DeviceInfo) => void;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, X-Room-Id, X-Target-Device, X-Device-Id, X-Device-Name, X-Source, X-Filename, X-Transfer-Id, X-Drop-Id",
  "Access-Control-Expose-Headers": "X-Transfer-Id, X-Drop-Id",
};

/**
 * Built-in local-only HTTP + WebSocket server bound to 0.0.0.0:<port>.
 * Serves the same-origin Mobile PWA, streamed full-res uploads (up to maxUploadMb, default 250 MB),
 * history REST API, 6-char PIN pairing, and 15s-heartbeat WebSocket sync.
 */
export class LocalLanServer extends EventEmitter {
  private config: AppConfig;
  private readonly callbacks: LocalServerCallbacks;
  private readonly appVersion: string;
  private readonly tempDir: string;
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private port: number | null = null;
  private lanIp: string = detectLanIpv4();
  private readonly sockets = new Map<WebSocket, LocalSocketMeta>();
  private readonly pins = new Map<string, StoredPin>();

  constructor(
    initialConfig: AppConfig,
    callbacks: LocalServerCallbacks,
    appVersion = "0.2.4",
    tempDir?: string,
  ) {
    super();
    this.config = initialConfig;
    this.callbacks = callbacks;
    this.appVersion = appVersion;
    this.tempDir = tempDir || path.join(os.tmpdir(), "clipdrop-uploads");
    fs.mkdirSync(this.tempDir, { recursive: true });
  }

  updateConfig(next: AppConfig): void {
    this.config = next;
  }

  getLocalUrl(): string | null {
    if (!this.port) return null;
    this.lanIp = detectLanIpv4();
    return `http://${this.lanIp}:${this.port}`;
  }

  getEffectiveShareUrl(): string | null {
    const custom = (this.config.customShareUrl || "").trim().replace(/\/+$/, "");
    if (custom && /^https?:\/\//i.test(custom)) {
      return custom;
    }
    if (this.config.useMdnsHostname !== false) {
      const mdnsHint = this.getLocalHostnameHint();
      if (mdnsHint) return mdnsHint;
    }
    return this.getLocalUrl();
  }

  getLanIps(): string[] {
    return detectAllLanIpv4s();
  }

  getLocalHostnameHint(): string | null {
    if (!this.port) return null;
    const raw = os.hostname().toLowerCase().replace(/\.local$/i, "");
    const cleaned = raw.replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
    return cleaned ? `http://${cleaned}.local:${this.port}` : null;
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
        platform: meta.platform,
        paused: false,
        connectedAt: meta.connectedAt,
        lastSeenAt: meta.lastSeenAt,
        online: true,
      });
    }
    return Array.from(byId.values());
  }

  getAllDevices(): DeviceInfo[] {
    const byId = new Map<string, DeviceInfo>();
    byId.set(this.config.deviceId, {
      deviceId: this.config.deviceId,
      deviceName: this.config.deviceName,
      role: "desktop",
      platform: "windows",
      paused: this.config.paused,
      connectedAt: Date.now(),
      lastSeenAt: Date.now(),
      online: true,
    });
    for (const live of this.getConnectedDevices()) {
      byId.set(live.deviceId, { ...live, online: true });
    }
    for (const known of this.callbacks.getKnownDevices?.() || []) {
      if (!byId.has(known.deviceId)) {
        byId.set(known.deviceId, { ...known, online: false });
      }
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

  async start(preferredPort?: number): Promise<number> {
    if (this.server && this.port) return this.port;
    const targetPort = preferredPort || this.config.serverPort || DEFAULT_LOCAL_PORT;

    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });
    // Allow generous time for large 250 MB uploads over Wi-Fi
    server.requestTimeout = 0;
    server.headersTimeout = 60_000;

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

    const tryListen = (portToTry: number): Promise<number> =>
      new Promise((resolve, reject) => {
        const onError = (err: NodeJS.ErrnoException) => {
          server.removeListener("error", onError);
          reject(err);
        };
        server.once("error", onError);
        server.listen(portToTry, "0.0.0.0", () => {
          server.removeListener("error", onError);
          const addr = server.address();
          if (addr && typeof addr === "object") resolve(addr.port);
          else resolve(portToTry);
        });
      });

    let boundPort: number | null = null;
    if (targetPort === 0) {
      boundPort = await tryListen(0);
    } else {
      // Step cleanly across targetPort..targetPort+20 when multiple servers run on the same host
      const maxSteps = 20;
      for (let offset = 0; offset <= maxSteps; offset++) {
        const candidate = targetPort + offset;
        if (candidate > 65535) break;
        try {
          boundPort = await tryListen(candidate);
          break;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException)?.code;
          if (code !== "EADDRINUSE") throw err;
        }
      }
      if (boundPort === null) {
        boundPort = await tryListen(0);
      }
    }

    this.server = server;
    this.wss = wss;
    this.port = boundPort;
    this.lanIp = detectLanIpv4();

    // 15s WebSocket ping/pong heartbeat to detect dead mobile sockets cleanly
    this.heartbeatTimer = setInterval(() => {
      for (const [ws, meta] of this.sockets) {
        if (ws.readyState !== WebSocket.OPEN) {
          this.sockets.delete(ws);
          continue;
        }
        if (!meta.alive) {
          try {
            ws.terminate();
          } catch {
            // ignore
          }
          this.sockets.delete(ws);
          this.broadcastPresence();
          this.emit("presence", this.getConnectedDevices());
          continue;
        }
        meta.alive = false;
        try {
          ws.ping();
        } catch {
          // ignore
        }
      }
    }, WS_HEARTBEAT_MS);

    return boundPort;
  }

  async restart(newPort: number): Promise<number> {
    await this.stop();
    return this.start(newPort);
  }

  async stop(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const ws of this.sockets.keys()) {
      try {
        ws.close(1001, "Server stopping");
      } catch {
        // ignore
      }
    }
    this.sockets.clear();
    if (this.wss) {
      try {
        this.wss.close();
      } catch {
        // ignore
      }
      this.wss = null;
    }
    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1500);
        try {
          srv.close(() => {
            clearTimeout(timer);
            resolve();
          });
          if (typeof srv.closeAllConnections === "function") {
            srv.closeAllConnections();
          }
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }
    this.port = null;
  }

  // -------------------------------------------------------------------------
  // Live Event Broadcasts (Desktop <-> Mobile PWA)
  // -------------------------------------------------------------------------

  broadcastItemAdded(item: DropHistoryItem, targetDeviceIds?: string[] | null): number {
    return this.broadcastJson(
      { type: "item:added", item: serializeItemForClient(item) },
      targetDeviceIds,
    );
  }

  broadcastItemUpdated(item: DropHistoryItem): number {
    return this.broadcastJson({ type: "item:updated", item: serializeItemForClient(item) });
  }

  broadcastItemsDeleted(ids: string[]): number {
    return this.broadcastJson({ type: "item:deleted", ids });
  }

  broadcastHistoryCleared(): number {
    return this.broadcastJson({ type: "history:cleared" });
  }

  broadcastPresence(): void {
    this.broadcastJson({
      type: "presence",
      devices: this.getAllDevices(),
    });
  }

  private broadcastJson(payload: unknown, targetDeviceIds?: string[] | null): number {
    const text = JSON.stringify(payload);
    const allowedSet =
      Array.isArray(targetDeviceIds) && targetDeviceIds.length > 0
        ? new Set(targetDeviceIds)
        : null;
    let sent = 0;
    for (const [ws, meta] of this.sockets) {
      if (!meta.authenticated || ws.readyState !== WebSocket.OPEN) continue;
      if (allowedSet && meta.deviceId && !allowedSet.has(meta.deviceId)) continue;
      try {
        ws.send(text);
        sent += 1;
      } catch {
        // ignore closed socket
      }
    }
    return sent;
  }

  // -------------------------------------------------------------------------
  // HTTP Handling
  // -------------------------------------------------------------------------

  private async handleHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const method = (req.method || "GET").toUpperCase();
    const url = new URL(req.url || "/", "http://localhost");

    if (method === "OPTIONS") {
      res.writeHead(204, CORS_HEADERS);
      res.end();
      return;
    }

    if ((method === "GET" || method === "HEAD") && (url.pathname === "/health" || url.pathname === "/api/health")) {
      const payload = JSON.stringify({
        ok: true,
        service: "clipdrop-local",
        mode: "local-server",
        version: this.appVersion,
        deviceName: this.config.deviceName,
        port: this.port,
        maxUploadMb: this.config.maxUploadMb || 250,
        timestamp: Date.now(),
      });
      res.writeHead(200, {
        ...CORS_HEADERS,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": String(Buffer.byteLength(payload)),
        "Cache-Control": "no-store",
      });
      if (method === "HEAD") res.end();
      else res.end(payload);
      return;
    }

    if (
      method === "GET" &&
      (url.pathname === "/" ||
        url.pathname === "/index.html" ||
        url.pathname === "/app" ||
        url.pathname === "/app/")
    ) {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=60, stale-while-revalidate=86400, stale-if-error=604800",
      });
      res.end(
        renderLocalPwaHtml(this.appVersion, {
          preferredBaseUrl: this.getEffectiveShareUrl() || undefined,
          directIpBaseUrl: this.getLocalUrl() || undefined,
        }),
      );
      return;
    }

    if (method === "GET" && url.pathname === "/sw.js") {
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-cache",
        "Service-Worker-Allowed": "/",
      });
      res.end(renderLocalSwJs(this.appVersion));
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

    // Pairing PIN endpoints
    if (method === "POST" && url.pathname === "/api/pin") {
      if (!this.isAuthorizedRequest(req, url)) {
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

    if (method === "POST" && (url.pathname === "/api/pin/claim" || url.pathname === "/api/pair")) {
      const bodyBuf = await readSmallBody(req, 16 * 1024);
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
      const normalized = (parsed.pin || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
      this.pruneExpiredPins();
      const entry = this.pins.get(normalized);
      if (!entry || entry.expiresAt <= Date.now()) {
        sendJson(res, 404, { ok: false, error: "PIN invalid or expired" });
        return;
      }
      this.pins.delete(normalized);
      const base = this.getEffectiveShareUrl() || this.getLocalUrl() || `http://127.0.0.1:${this.port || 47821}`;
      sendJson(res, 200, {
        ok: true,
        roomId: entry.roomId,
        token: entry.token,
        publicOrigin: base,
        shortcutEndpoint: `${base}/api/shortcut?room=${encodeURIComponent(entry.roomId)}&token=${encodeURIComponent(entry.token)}`,
      });
      return;
    }

    // Authenticated Devices list & + Add Device (protocol parity with standalone server)
    if (method === "GET" && url.pathname === "/api/devices") {
      if (!this.isAuthorizedRequest(req, url)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }
      sendJson(res, 200, { ok: true, devices: this.getAllDevices() });
      return;
    }

    if (method === "POST" && url.pathname === "/api/devices") {
      if (!this.isAuthorizedRequest(req, url)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }
      const bodyBuf = await readSmallBody(req, 16 * 1024);
      let parsed: { name?: string; type?: string } = {};
      if (bodyBuf) {
        try {
          parsed = JSON.parse(bodyBuf.toString("utf8")) as { name?: string; type?: string };
        } catch {
          // ignore
        }
      }
      const generated = this.generateLocalPin();
      const base = this.getEffectiveShareUrl() || this.getLocalUrl() || `http://127.0.0.1:${this.port || 47821}`;
      const pwaPairUrl = `${base}/app?pair=${encodeURIComponent(generated.pin)}`;
      const shortcutEndpoint = `${base}/api/shortcut?room=${encodeURIComponent(this.config.roomId)}&token=${encodeURIComponent(this.config.token)}`;
      const qrDataUrl = await QRCode.toDataURL(pwaPairUrl, {
        width: 240,
        margin: 2,
        color: { dark: "#0b0f17", light: "#ffffff" },
      });
      sendJson(res, 201, {
        ok: true,
        device: {
          id: `dev_${crypto.randomBytes(4).toString("hex")}`,
          name: String(parsed.name || "New Device").trim().slice(0, 48),
          type: String(parsed.type || "iphone"),
        },
        pin: generated.pin,
        pinExpiresAt: generated.expiresAt,
        publicOrigin: base,
        pwaPairUrl,
        qrDataUrl,
        shortcutEndpoint,
      });
      return;
    }

    // Authenticated History list / pagination / HTTP catch-up (?since=<ms>&limit=<n>&offset=<n>)
    if (method === "GET" && (url.pathname === "/api/items" || url.pathname === "/api/history")) {
      if (!this.isAuthorizedRequest(req, url)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }
      const since = Number(url.searchParams.get("since") || 0);
      const limit = Math.max(1, Math.min(200, Number(url.searchParams.get("limit") || 100)));
      const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
      let items = this.callbacks.getHistory();
      if (Number.isFinite(since) && since > 0) {
        items = items.filter((it) => it.createdAt > since);
      }
      const total = items.length;
      const page = items.slice(offset, offset + limit).map(serializeItemForClient);
      sendJson(res, 200, { ok: true, total, items: page });
      return;
    }

    // Raw file download: GET /api/items/:id/file OR GET /api/files/:id
    const fileMatch = /^\/api\/(?:items\/([^/]+)\/file|files\/([^/]+))$/.exec(url.pathname);
    if (method === "GET" && fileMatch) {
      if (!this.isAuthorizedRequest(req, url)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }
      const itemId = decodeURIComponent(fileMatch[1] || fileMatch[2]);
      const item = this.callbacks.findHistoryItem(itemId);
      if (!item) {
        sendJson(res, 404, { ok: false, error: "Item not found" });
        return;
      }
      const filePath =
        item.savedPath && fs.existsSync(item.savedPath)
          ? item.savedPath
          : item.localFilePath && fs.existsSync(item.localFilePath)
            ? item.localFilePath
            : null;
      if (!filePath) {
        sendJson(res, 404, { ok: false, error: "File not found on disk" });
        return;
      }
      try {
        const stat = fs.statSync(filePath);
        const safeName = (item.filename || path.basename(filePath)).replace(/"/g, "");
        res.writeHead(200, {
          ...CORS_HEADERS,
          "Content-Type": item.mimeType || "application/octet-stream",
          "Content-Length": String(stat.size),
          "Content-Disposition": `inline; filename="${safeName}"`,
          "Cache-Control": "private, max-age=3600",
        });
        fs.createReadStream(filePath).pipe(res);
      } catch {
        sendJson(res, 500, { ok: false, error: "Failed to read file" });
      }
      return;
    }

    // Pin toggle: POST /api/items/:id/pin
    const pinMatch = /^\/api\/items\/([^/]+)\/pin$/.exec(url.pathname);
    if (method === "POST" && pinMatch) {
      if (!this.isAuthorizedRequest(req, url)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }
      const itemId = decodeURIComponent(pinMatch[1]);
      const updated = await this.callbacks.togglePinHistoryItem(itemId);
      if (!updated) {
        sendJson(res, 404, { ok: false, error: "Item not found" });
        return;
      }
      this.broadcastItemUpdated(updated);
      sendJson(res, 200, { ok: true, item: serializeItemForClient(updated) });
      return;
    }

    // Single item delete: DELETE /api/items/:id OR DELETE /api/history/:id
    const delMatch = /^\/api\/(?:items|history)\/([^/]+)$/.exec(url.pathname);
    if (method === "DELETE" && delMatch) {
      if (!this.isAuthorizedRequest(req, url)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }
      const itemId = decodeURIComponent(delMatch[1]);
      await this.callbacks.deleteHistoryItems([itemId]);
      this.broadcastItemsDeleted([itemId]);
      sendJson(res, 200, { ok: true, deleted: [itemId] });
      return;
    }

    // Multi-item delete: POST /api/items/delete OR POST /api/history/bulk-delete
    if (method === "POST" && (url.pathname === "/api/items/delete" || url.pathname === "/api/history/bulk-delete")) {
      if (!this.isAuthorizedRequest(req, url)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }
      const bodyBuf = await readSmallBody(req, 64 * 1024);
      if (!bodyBuf) {
        sendJson(res, 413, { ok: false, error: "Payload too large" });
        return;
      }
      let parsed: { ids?: unknown };
      try {
        parsed = JSON.parse(bodyBuf.toString("utf8")) as { ids?: unknown };
      } catch {
        sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        return;
      }
      const ids = Array.isArray(parsed.ids)
        ? parsed.ids.filter((x): x is string => typeof x === "string" && x.length > 0)
        : [];
      await this.callbacks.deleteHistoryItems(ids);
      if (ids.length > 0) this.broadcastItemsDeleted(ids);
      sendJson(res, 200, { ok: true, deletedCount: ids.length });
      return;
    }

    // Guarded unpinned clear: POST /api/items/clear
    if (method === "POST" && url.pathname === "/api/items/clear") {
      if (!this.isAuthorizedRequest(req, url)) {
        sendJson(res, 401, { ok: false, error: "Unauthorized" });
        return;
      }
      const resClear = await this.callbacks.clearUnpinnedHistory();
      this.broadcastHistoryCleared();
      sendJson(res, 200, { ok: true, ...resClear });
      return;
    }

    // Direct streamed full-res uploads & iPhone Shortcut endpoint
    if (
      method === "POST" &&
      (url.pathname === "/api/upload" ||
        url.pathname === "/api/drop" ||
        url.pathname === "/api/shortcut")
    ) {
      await this.handleUpload(req, res, url);
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not found" });
  }

  private async handleUpload(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL,
  ): Promise<void> {
    if (!this.isAuthorizedRequest(req, url)) {
      sendJson(res, 401, { ok: false, error: "Unauthorized — re-pair from PC" });
      return;
    }

    const maxBytes = Math.max(10, this.config.maxUploadMb || 250) * 1024 * 1024;
    const rawContentType = String(req.headers["content-type"] || "");
    const lowerCt = rawContentType.toLowerCase();

    const dropId = String(req.headers["x-drop-id"] || "").trim() || crypto.randomUUID();
    const transferId =
      String(req.headers["x-transfer-id"] || url.searchParams.get("transferId") || "")
        .trim()
        .slice(0, 80) || dropId;
    const isShortcutPath = url.pathname === "/api/shortcut";
    const rawSource = String(req.headers["x-source"] || "").toLowerCase();
    const source: "mobile" | "shortcut" =
      isShortcutPath && rawSource !== "mobile"
        ? "shortcut"
        : rawSource === "mobile"
          ? "mobile"
          : "shortcut";
    const requestedTarget = String(req.headers["x-target-device"] || "all").trim() || "all";
    const fromDeviceId = String(req.headers["x-device-id"] || "local-mobile").slice(0, 64);
    const fromDeviceName = (
      safeDecodeHeader(String(req.headers["x-device-name"] || "")) ||
      (source === "shortcut" ? "iPhone Shortcut" : "Mobile Device")
    ).slice(0, 64);

    // 1. JSON or text/plain text drops
    if (lowerCt.includes("application/json") || lowerCt.startsWith("text/plain")) {
      const bodyBuf = await readSmallBody(req, 2 * 1024 * 1024);
      if (!bodyBuf) {
        sendJson(res, 413, { ok: false, error: "Text payload too large" });
        return;
      }
      let textBytes = bodyBuf;
      let filename = safeDecodeHeader(String(req.headers["x-filename"] || "")) || "clip.txt";
      if (lowerCt.includes("application/json")) {
        try {
          const obj = JSON.parse(bodyBuf.toString("utf8")) as { text?: unknown };
          if (typeof obj.text !== "string" || obj.text.trim().length === 0) {
            sendJson(res, 400, { ok: false, error: "JSON body must contain non-empty 'text'" });
            return;
          }
          textBytes = Buffer.from(obj.text, "utf8");
        } catch {
          sendJson(res, 400, { ok: false, error: "Invalid JSON body" });
          return;
        }
      }
      if (textBytes.byteLength === 0) {
        sendJson(res, 400, { ok: false, error: "Empty text body" });
        return;
      }

      const meta: RelayedDropStartMessage = {
        type: "drop:start",
        dropId,
        transferId,
        mimeType: "text/plain; charset=utf-8",
        byteLength: textBytes.byteLength,
        totalChunks: 1,
        filename,
        targetDeviceId: requestedTarget,
        source,
        fromDeviceId,
        fromDeviceName,
        createdAt: Date.now(),
      };

      const result = await this.callbacks.onIncomingText(textBytes, meta);
      if (!result.ok) {
        sendJson(res, 502, { ok: false, status: "error", dropId, error: result.error || "Failed to process text" });
        return;
      }
      if (result.item && !result.deduplicated) {
        this.broadcastItemAdded(result.item);
      }
      sendJson(res, 200, {
        ok: true,
        status: "delivered",
        dropId,
        transferId,
        deduplicated: Boolean(result.deduplicated),
        item: result.item ? serializeItemForClient(result.item) : undefined,
        deliveredTo: [{ deviceId: this.config.deviceId, deviceName: this.config.deviceName, status: "copied" }],
      });
      return;
    }

    // 2. Streamed binary OR multipart/form-data upload straight to temp file on disk
    fs.mkdirSync(this.tempDir, { recursive: true });
    const tempFilePath = path.join(this.tempDir, `upload_${crypto.randomUUID()}.tmp`);

    let streamed: {
      byteLength: number;
      sha256: string;
      filename?: string;
      mimeType?: string;
      transferId?: string;
    };

    try {
      if (lowerCt.includes("multipart/form-data")) {
        const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(rawContentType);
        if (!boundaryMatch) {
          sendJson(res, 400, { ok: false, error: "Missing multipart boundary" });
          return;
        }
        const boundary = boundaryMatch[1] || boundaryMatch[2];
        streamed = await streamMultipartFirstFileToDisk(req, boundary, tempFilePath, maxBytes);
      } else {
        streamed = await streamRawBodyToDisk(req, tempFilePath, maxBytes);
      }
    } catch (err) {
      try {
        if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
      } catch {
        // ignore
      }
      const msg = err instanceof Error ? err.message : "Upload failed";
      const status = msg.includes("exceeds") ? 413 : 400;
      sendJson(res, status, { ok: false, error: msg });
      return;
    }

    if (streamed.byteLength === 0) {
      try {
        if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
      } catch {
        // ignore
      }
      sendJson(res, 400, { ok: false, error: "Empty file upload" });
      return;
    }

    const finalFilename =
      safeDecodeHeader(String(req.headers["x-filename"] || "")) ||
      streamed.filename ||
      undefined;
    const rawHeaderMime = lowerCt.includes("multipart/form-data")
      ? ""
      : rawContentType.split(";")[0].trim();
    let finalMime =
      streamed.mimeType ||
      (rawHeaderMime && rawHeaderMime !== "application/octet-stream" ? rawHeaderMime : "") ||
      sniffMimeFromFileHead(tempFilePath) ||
      guessMimeFromFilename(finalFilename);
    if (!finalMime) finalMime = "application/octet-stream";
    const finalTransferId = (streamed.transferId || transferId).slice(0, 80);

    const meta: RelayedDropStartMessage = {
      type: "drop:start",
      dropId,
      transferId: finalTransferId,
      mimeType: finalMime,
      byteLength: streamed.byteLength,
      totalChunks: 1,
      sha256: streamed.sha256,
      filename: finalFilename,
      targetDeviceId: requestedTarget,
      source,
      fromDeviceId,
      fromDeviceName,
      createdAt: Date.now(),
    };

    const result = await this.callbacks.onIncomingStreamedFile(
      tempFilePath,
      streamed.sha256,
      streamed.byteLength,
      meta,
    );

    if (!result.ok) {
      try {
        if (fs.existsSync(tempFilePath)) fs.unlinkSync(tempFilePath);
      } catch {
        // ignore
      }
      sendJson(res, 502, {
        ok: false,
        status: "error",
        dropId,
        error: result.error || "Failed to save upload",
      });
      return;
    }

    if (result.item && !result.deduplicated) {
      this.broadcastItemAdded(result.item);
    }

    sendJson(res, 200, {
      ok: true,
      status: "delivered",
      dropId,
      transferId: finalTransferId,
      deduplicated: Boolean(result.deduplicated),
      item: result.item ? serializeItemForClient(result.item) : undefined,
      deliveredTo: [
        {
          deviceId: this.config.deviceId,
          deviceName: this.config.deviceName,
          status: "saved",
          ackedAt: Date.now(),
        },
      ],
    });
  }

  // -------------------------------------------------------------------------
  // WebSocket Handling
  // -------------------------------------------------------------------------

  private handleWsConnection(ws: WebSocket): void {
    const meta: LocalSocketMeta = {
      authenticated: false,
      deviceId: "",
      deviceName: "Mobile Device",
      role: "mobile",
      platform: "mobile",
      connectedAt: Date.now(),
      lastSeenAt: Date.now(),
      alive: true,
    };
    this.sockets.set(ws, meta);

    ws.on("pong", () => {
      meta.alive = true;
      meta.lastSeenAt = Date.now();
    });

    ws.on("message", (raw, isBinary) => {
      meta.alive = true;
      meta.lastSeenAt = Date.now();
      if (isBinary) return;
      const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw);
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
        // Evict any duplicate connection with the same deviceId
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
        meta.deviceId = (msg.deviceId || `mob_${crypto.randomBytes(4).toString("hex")}`).slice(0, 64);
        meta.deviceName = (msg.deviceName || "Mobile Device").slice(0, 48);
        meta.role = msg.role === "desktop" ? "desktop" : "mobile";
        meta.platform = (msg.platform || "mobile").slice(0, 32);
        meta.connectedAt = Date.now();
        meta.lastSeenAt = Date.now();

        this.callbacks.onDeviceSeen?.({
          deviceId: meta.deviceId,
          deviceName: meta.deviceName,
          role: meta.role,
          platform: meta.platform,
          paused: false,
          connectedAt: meta.connectedAt,
          lastSeenAt: meta.lastSeenAt,
          online: true,
        });

        ws.send(
          JSON.stringify({
            type: "auth:ok",
            roomId: this.config.roomId,
            deviceId: meta.deviceId,
            devices: this.getAllDevices(),
          }),
        );
        this.broadcastPresence();
        this.emit("presence", this.getConnectedDevices());
        return;
      }

      if (!meta.authenticated) return;

      if ((msg as { type: string }).type === "ping") {
        try {
          ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
        } catch {
          // ignore
        }
        return;
      }

      if (msg.type === "device:update") {
        if (typeof msg.deviceName === "string" && msg.deviceName.trim()) {
          meta.deviceName = msg.deviceName.trim().slice(0, 48);
        }
        if (typeof msg.platform === "string" && msg.platform.trim()) {
          meta.platform = msg.platform.trim().slice(0, 32);
        }
        meta.lastSeenAt = Date.now();
        this.callbacks.onDeviceSeen?.({
          deviceId: meta.deviceId,
          deviceName: meta.deviceName,
          role: meta.role,
          platform: meta.platform,
          paused: false,
          connectedAt: meta.connectedAt,
          lastSeenAt: meta.lastSeenAt,
          online: true,
        });
        this.broadcastPresence();
        this.emit("presence", this.getConnectedDevices());
      }
    });

    ws.on("close", () => {
      const wasAuth = meta.authenticated;
      this.sockets.delete(ws);
      if (wasAuth) {
        this.callbacks.onDeviceSeen?.({
          deviceId: meta.deviceId,
          deviceName: meta.deviceName,
          role: meta.role,
          platform: meta.platform,
          paused: false,
          connectedAt: meta.connectedAt,
          lastSeenAt: Date.now(),
          online: false,
        });
        this.broadcastPresence();
        this.emit("presence", this.getConnectedDevices());
      }
    });

    ws.on("error", () => {
      this.sockets.delete(ws);
    });
  }

  // -------------------------------------------------------------------------
  // Auth & Helpers
  // -------------------------------------------------------------------------

  private isAuthorizedRequest(req: http.IncomingMessage, url: URL): boolean {
    const auth = String(req.headers.authorization || "");
    let token = "";
    if (auth.toLowerCase().startsWith("bearer ")) {
      token = auth.slice(7).trim();
    } else if (req.headers["x-api-key"]) {
      token = String(req.headers["x-api-key"]).trim();
    } else {
      token = url.searchParams.get("token")?.trim() || "";
    }

    const roomId =
      String(req.headers["x-room-id"] || "").trim() ||
      url.searchParams.get("room")?.trim() ||
      "";
    if (!token || !timingSafeEqualStr(token, this.config.token)) {
      return false;
    }
    if (roomId && roomId !== this.config.roomId) {
      return false;
    }
    return true;
  }

  private pruneExpiredPins(): void {
    const now = Date.now();
    for (const [pin, entry] of this.pins) {
      if (entry.expiresAt <= now) this.pins.delete(pin);
    }
  }
}

function serializeItemForClient(item: DropHistoryItem) {
  return {
    id: item.id,
    transferId: item.transferId,
    kind: item.kind || "image",
    category: item.category,
    filename: item.filename,
    mimeType: item.mimeType,
    textContent: item.textContent,
    width: item.width,
    height: item.height,
    byteLength: item.byteLength,
    fromDeviceName: item.fromDeviceName,
    source: item.source,
    pinned: Boolean(item.pinned),
    createdAt: item.createdAt,
    thumbnailDataUrl: item.thumbnailDataUrl || "",
    fileUrl: item.kind === "text" ? "" : `/api/items/${encodeURIComponent(item.id)}/file`,
  };
}

function readSmallBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer | null> {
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

function streamRawBodyToDisk(
  req: http.IncomingMessage,
  destPath: string,
  maxBytes: number,
): Promise<{ byteLength: number; sha256: string }> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const out = fs.createWriteStream(destPath);
    let total = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      req.destroy();
      out.destroy();
      reject(err);
    };

    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      total += chunk.byteLength;
      if (total > maxBytes) {
        fail(new Error(`Upload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`));
        return;
      }
      hash.update(chunk);
      if (!out.write(chunk)) {
        req.pause();
        out.once("drain", () => {
          if (!settled) req.resume();
        });
      }
    });

    req.on("end", () => {
      if (settled) return;
      out.end();
    });

    out.on("finish", () => {
      if (settled) return;
      settled = true;
      resolve({ byteLength: total, sha256: hash.digest("hex") });
    });

    req.on("error", (err) => fail(err));
    out.on("error", (err) => fail(err));
  });
}

/**
 * Lightweight zero-dependency streaming multipart/form-data parser.
 * Streams the first file part straight to `destPath` on disk while hashing SHA-256,
 * never buffering large files in RAM.
 */
function streamMultipartFirstFileToDisk(
  req: http.IncomingMessage,
  boundary: string,
  destPath: string,
  maxBytes: number,
): Promise<{
  byteLength: number;
  sha256: string;
  filename?: string;
  mimeType?: string;
  transferId?: string;
}> {
  return new Promise((resolve, reject) => {
    const boundaryBuf = Buffer.from(`--${boundary}`);
    const crlfBoundaryBuf = Buffer.from(`\r\n--${boundary}`);
    const headerSep = Buffer.from("\r\n\r\n");

    const hash = crypto.createHash("sha256");
    const out = fs.createWriteStream(destPath);
    let settled = false;
    let totalBytes = 0;
    let fileBytes = 0;
    let filename: string | undefined;
    let mimeType: string | undefined;
    let transferId: string | undefined;

    let state: "preamble" | "headers" | "fileBody" | "fieldBody" | "done" = "preamble";
    let currentFieldName = "";
    let fieldChunks: Buffer[] = [];
    let pending = Buffer.alloc(0);

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      req.destroy();
      out.destroy();
      reject(err);
    };

    const writeFileBytes = (buf: Buffer) => {
      if (buf.byteLength === 0) return;
      fileBytes += buf.byteLength;
      hash.update(buf);
      if (!out.write(buf)) {
        req.pause();
        out.once("drain", () => {
          if (!settled) req.resume();
        });
      }
    };

    const processPending = () => {
      while (!settled && state !== "done") {
        if (state === "preamble") {
          const idx = pending.indexOf(boundaryBuf);
          if (idx === -1) {
            if (pending.length > boundaryBuf.length) {
              pending = pending.subarray(pending.length - boundaryBuf.length);
            }
            return;
          }
          const after = idx + boundaryBuf.length;
          if (pending.length < after + 2) return;
          if (pending[after] === 0x2d && pending[after + 1] === 0x2d) {
            state = "done";
            return;
          }
          // Skip \r\n after boundary
          pending = pending.subarray(after + 2);
          state = "headers";
        } else if (state === "headers") {
          const sepIdx = pending.indexOf(headerSep);
          if (sepIdx === -1) return;
          const headerText = pending.subarray(0, sepIdx).toString("utf8");
          pending = pending.subarray(sepIdx + 4);

          const dispMatch = /content-disposition:[^\r\n]*name="([^"]+)"/i.exec(headerText);
          const fnMatch = /filename="([^"]*)"/i.exec(headerText);
          const ctMatch = /content-type:\s*([^\r\n;]+)/i.exec(headerText);

          currentFieldName = dispMatch ? dispMatch[1] : "";
          if (fnMatch && fileBytes === 0) {
            filename = fnMatch[1] || filename;
            mimeType = ctMatch ? ctMatch[1].trim() : mimeType;
            state = "fileBody";
          } else {
            fieldChunks = [];
            state = "fieldBody";
          }
        } else if (state === "fileBody") {
          const bIdx = pending.indexOf(crlfBoundaryBuf);
          if (bIdx !== -1) {
            writeFileBytes(pending.subarray(0, bIdx));
            const after = bIdx + crlfBoundaryBuf.length;
            if (pending.length < after + 2) {
              pending = pending.subarray(bIdx);
              return;
            }
            if (pending[after] === 0x2d && pending[after + 1] === 0x2d) {
              state = "done";
              return;
            }
            pending = pending.subarray(after + 2);
            state = "headers";
          } else {
            const safeLen = pending.length - (crlfBoundaryBuf.length + 4);
            if (safeLen > 0) {
              writeFileBytes(pending.subarray(0, safeLen));
              pending = pending.subarray(safeLen);
            }
            return;
          }
        } else if (state === "fieldBody") {
          const bIdx = pending.indexOf(crlfBoundaryBuf);
          if (bIdx !== -1) {
            fieldChunks.push(pending.subarray(0, bIdx));
            const val = Buffer.concat(fieldChunks).toString("utf8").trim();
            if (currentFieldName === "transferId" && val) transferId = val;
            const after = bIdx + crlfBoundaryBuf.length;
            if (pending.length < after + 2) {
              pending = pending.subarray(bIdx);
              return;
            }
            if (pending[after] === 0x2d && pending[after + 1] === 0x2d) {
              state = "done";
              return;
            }
            pending = pending.subarray(after + 2);
            state = "headers";
          } else {
            const safeLen = pending.length - (crlfBoundaryBuf.length + 4);
            if (safeLen > 0) {
              fieldChunks.push(pending.subarray(0, safeLen));
              pending = pending.subarray(safeLen);
            }
            return;
          }
        }
      }
    };

    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes + 64 * 1024) {
        fail(new Error(`Upload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`));
        return;
      }
      pending = (pending.length > 0 ? Buffer.concat([pending, chunk]) : chunk) as Buffer<ArrayBuffer>;
      processPending();
    });

    req.on("end", () => {
      if (settled) return;
      processPending();
      out.end();
    });

    out.on("finish", () => {
      if (settled) return;
      settled = true;
      resolve({
        byteLength: fileBytes,
        sha256: hash.digest("hex"),
        filename,
        mimeType,
        transferId,
      });
    });

    req.on("error", (err) => fail(err));
    out.on("error", (err) => fail(err));
  });
}

function guessMimeFromFilename(filename?: string): string {
  const ext = path.extname(filename || "").toLowerCase();
  const map: Record<string, string> = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".heic": "image/heic",
    ".heif": "image/heif",
    ".bmp": "image/bmp",
    ".pdf": "application/pdf",
    ".zip": "application/zip",
    ".txt": "text/plain; charset=utf-8",
    ".mp4": "video/mp4",
    ".mov": "video/quicktime",
  };
  return map[ext] || "application/octet-stream";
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

export function detectAllLanIpv4s(): string[] {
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
  const seen = new Set<string>();
  const ips: string[] = [];
  for (const c of candidates) {
    if (!seen.has(c.address)) {
      seen.add(c.address);
      ips.push(c.address);
    }
  }
  return ips.length > 0 ? ips : ["127.0.0.1"];
}

export function detectLanIpv4(): string {
  return detectAllLanIpv4s()[0];
}

function sniffMimeFromFileHead(filePath: string): string | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, "r");
    const head = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, head, 0, 16, 0);
    if (bytesRead < 4) return null;
    // JPEG: FF D8 FF
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
    // PNG: 89 50 4E 47
    if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return "image/png";
    // GIF: GIF8
    if (head.subarray(0, 4).toString("ascii") === "GIF8") return "image/gif";
    // WebP: RIFF....WEBP
    if (
      bytesRead >= 12 &&
      head.subarray(0, 4).toString("ascii") === "RIFF" &&
      head.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      return "image/webp";
    }
    // PDF: %PDF-
    if (bytesRead >= 5 && head.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
    // HEIC/HEIF ISO BMFF: ....ftypheic / ftypheix / ftypmif1
    if (bytesRead >= 12 && head.subarray(4, 8).toString("ascii") === "ftyp") {
      const brand = head.subarray(8, 12).toString("ascii").toLowerCase();
      if (brand === "heic" || brand === "heix" || brand === "mif1" || brand === "hevc") {
        return "image/heic";
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}
