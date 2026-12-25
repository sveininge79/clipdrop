import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import QRCode from "qrcode";
import webPush from "web-push";
import WebSocket, { WebSocketServer } from "ws";
import {
  DEVICE_COOKIE_NAME,
  PairRateLimiter,
  SESSION_COOKIE_NAME,
  buildCookieHeader,
  createSessionToken,
  generateRecoveryKey,
  getClientIp,
  getPrimaryLanIpv4,
  isHttpsRequest,
  parseCookies,
  resolvePublicOrigin,
  verifyPassword,
  verifySessionToken,
} from "./auth";
import { ServerStore } from "./store";
import {
  APPLE_SHORTCUT_INSTALL_URL,
  SERVER_VERSION,
  type DeviceRecord,
  type DeviceType,
  type HistoryItemRecord,
  type PairingPinEntry,
  type PushSubscriptionRecord,
  type UserRecord,
} from "./types";
import {
  extFromMime,
  guessMimeFromFilename,
  readSmallBody,
  sniffMimeFromFileHead,
  streamMultipartToDisk,
  streamRawBodyToDisk,
} from "./upload";
import {
  LOCAL_APPLE_TOUCH_B64,
  LOCAL_FAVICON_ICO_B64,
  LOCAL_ICON_192_B64,
  LOCAL_ICON_512_B64,
} from "./web/icon";
import { renderMobilePwaHtml } from "./web/app";
import { renderWebGuiHtml } from "./web/index";
import { SERVER_PWA_MANIFEST_JSON, renderServerSwJs } from "./web/sw";

const PIN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PIN_TTL_MS = 10 * 60_000; // 10 minutes
const WS_HEARTBEAT_MS = 15_000;

interface AuthContext {
  user: UserRecord;
  device: DeviceRecord | null;
  via: "session" | "device";
}

interface WsClientMeta {
  authenticated: boolean;
  userId: string;
  deviceId: string;
  deviceName: string;
  lastSeq: number;
  alive: boolean;
}

export class ClipDropServer {
  readonly store: ServerStore;
  private server: http.Server | null = null;
  private wss: WebSocketServer | null = null;
  private port: number | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private retentionTimer: ReturnType<typeof setInterval> | null = null;

  private readonly pins = new Map<string, PairingPinEntry>();
  private readonly pairLimiter = new PairRateLimiter(5, 15 * 60_000);
  private readonly recoverLimiter = new PairRateLimiter(5, 15 * 60_000);
  private readonly sockets = new Map<WebSocket, WsClientMeta>();
  private readonly startedAt = Date.now();

  constructor(store?: ServerStore) {
    this.store = store || new ServerStore();
  }

  getPort(): number | null {
    return this.port;
  }

  async start(port = Number(process.env.PORT) || 47821, host = "0.0.0.0"): Promise<number> {
    if (this.server && this.port !== null) return this.port;

    const server = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res);
    });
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
        this.handleWsConnection(ws, req);
      });
    });

    const boundPort = await new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        server.removeListener("error", reject);
        const addr = server.address();
        if (addr && typeof addr === "object") resolve(addr.port);
        else resolve(port);
      });
    });

    this.server = server;
    this.wss = wss;
    this.port = boundPort;

    // 15s WebSocket heartbeat (in-memory only; never writes state.json)
    this.heartbeatTimer = setInterval(() => {
      for (const [ws, meta] of this.sockets) {
        if (ws.readyState !== WebSocket.OPEN) {
          this.cleanupSocket(ws, meta);
          continue;
        }
        if (!meta.alive) {
          try {
            ws.terminate();
          } catch {
            // ignore
          }
          this.cleanupSocket(ws, meta);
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

    // Hourly retention cleanup (if retentionDays > 0)
    this.retentionTimer = setInterval(() => {
      void this.store.runRetentionCleanup();
    }, 60 * 60_000);

    return boundPort;
  }

  async stop(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.retentionTimer) {
      clearInterval(this.retentionTimer);
      this.retentionTimer = null;
    }
    for (const [ws, meta] of this.sockets) {
      try {
        ws.close(1001, "Server stopping");
      } catch {
        // ignore
      }
      if (meta.authenticated && meta.deviceId) {
        this.store.markDeviceDisconnected(meta.deviceId);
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
        const t = setTimeout(resolve, 1500);
        try {
          srv.close(() => {
            clearTimeout(t);
            resolve();
          });
          if (typeof srv.closeAllConnections === "function") srv.closeAllConnections();
        } catch {
          clearTimeout(t);
          resolve();
        }
      });
    }
    this.port = null;
    await this.store.flush();
  }

  // -------------------------------------------------------------------------
  // Auth Resolution
  // -------------------------------------------------------------------------

  private resolveAuth(req: http.IncomingMessage, url: URL): AuthContext | null {
    // 1. Device Bearer header or ?token= query param
    const authHeader = String(req.headers.authorization || "");
    const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
    const queryToken = (url.searchParams.get("token") || "").trim();
    const cookies = parseCookies(req);
    const deviceCookie = (cookies[DEVICE_COOKIE_NAME] || "").trim();

    const candidateDeviceToken = bearer || queryToken || deviceCookie;
    if (candidateDeviceToken) {
      const device = this.store.findActiveDeviceByToken(candidateDeviceToken);
      if (device) {
        const user = this.store.findUserById(device.userId);
        if (user && !user.disabled) {
          this.store.touchDeviceInMemory(device.id);
          return { user, device, via: "device" };
        }
      }
    }

    // 2. Signed User Session cookie
    const sessionCookie = (cookies[SESSION_COOKIE_NAME] || "").trim();
    if (sessionCookie) {
      const verified = verifySessionToken(sessionCookie, this.store.getSessionSecret());
      if (verified) {
        const user = this.store.findUserById(verified.userId);
        if (user && !user.disabled) {
          return { user, device: null, via: "session" };
        }
      }
    }

    return null;
  }

  private resolveSessionUser(req: http.IncomingMessage): UserRecord | null {
    const cookies = parseCookies(req);
    const sessionCookie = (cookies[SESSION_COOKIE_NAME] || "").trim();
    if (!sessionCookie) return null;
    const verified = verifySessionToken(sessionCookie, this.store.getSessionSecret());
    if (!verified) return null;
    const user = this.store.findUserById(verified.userId);
    if (!user || user.disabled) return null;
    return user;
  }

  // -------------------------------------------------------------------------
  // User-Scoped WebSocket Broadcasts
  // -------------------------------------------------------------------------

  private broadcastToUser(
    userId: string,
    payload: unknown,
    allowedDeviceIds?: string[] | null,
  ): string[] {
    const text = JSON.stringify(payload);
    const allowedSet =
      Array.isArray(allowedDeviceIds) && allowedDeviceIds.length > 0
        ? new Set(allowedDeviceIds)
        : null;
    const deliveredDeviceIds: string[] = [];
    for (const [ws, meta] of this.sockets) {
      if (!meta.authenticated || meta.userId !== userId || ws.readyState !== WebSocket.OPEN) continue;
      if (allowedSet && meta.deviceId && !allowedSet.has(meta.deviceId)) continue;
      try {
        ws.send(text);
        if (meta.deviceId && !deliveredDeviceIds.includes(meta.deviceId)) {
          deliveredDeviceIds.push(meta.deviceId);
        }
      } catch {
        // ignore
      }
    }
    return deliveredDeviceIds;
  }

  private resolveValidatedTargetDevices(
    userId: string,
    raw: unknown,
  ): { ids: string[] | null; names: string[] } {
    let rawIds: string[] = [];
    if (Array.isArray(raw)) {
      rawIds = raw.map((x) => String(x || "").trim()).filter(Boolean);
    } else if (typeof raw === "string") {
      const trimmed = raw.trim();
      if (trimmed) {
        if (trimmed.startsWith("[")) {
          try {
            const parsed = JSON.parse(trimmed) as unknown;
            if (Array.isArray(parsed)) {
              rawIds = parsed.map((x) => String(x || "").trim()).filter(Boolean);
            }
          } catch {
            // fallback to comma split
          }
        }
        if (rawIds.length === 0) {
          rawIds = trimmed
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
        }
      }
    }
    if (rawIds.length === 0 || rawIds.some((id) => id.toLowerCase() === "all")) {
      return { ids: null, names: [] };
    }
    const userDevices = this.store.getDevicesForUser(userId);
    const byId = new Map(userDevices.map((d) => [d.id, d]));
    const validIds: string[] = [];
    const validNames: string[] = [];
    for (const id of rawIds) {
      const dev = byId.get(id);
      if (dev && !validIds.includes(dev.id)) {
        validIds.push(dev.id);
        validNames.push(dev.name);
      }
    }
    if (validIds.length === 0) return { ids: null, names: [] };
    return { ids: validIds, names: validNames };
  }

  private sendSyncToSocket(
    ws: WebSocket,
    userId: string,
    deviceId: string | null,
    lastSeq: number,
  ): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    const latestSeq = this.store.getLatestSeqForUser(userId);
    const items = this.store
      .getHistoryForUser(userId, { limit: 200, deviceId })
      .map((it) => this.store.toPublicItem(it));
    const missedItems = this.store
      .getMissedItemsForDevice(userId, deviceId, lastSeq)
      .map((it) => this.store.toPublicItem(it));
    try {
      ws.send(
        JSON.stringify({
          type: "sync",
          latestSeq,
          items,
          missedItems,
        }),
      );
    } catch {
      // ignore
    }
  }

  private broadcastPresence(userId: string): void {
    const devices = this.store.getDevicesForUser(userId).map((d) => this.store.toPublicDevice(d));
    this.broadcastToUser(userId, { type: "presence", devices });
  }

  private disconnectDeviceSockets(deviceId: string): void {
    for (const [ws, meta] of this.sockets) {
      if (meta.authenticated && meta.deviceId === deviceId) {
        try {
          ws.close(4003, "Device revoked");
        } catch {
          // ignore
        }
        this.cleanupSocket(ws, meta);
      }
    }
  }

  private cleanupSocket(ws: WebSocket, meta: WsClientMeta): void {
    if (!this.sockets.has(ws)) return;
    this.sockets.delete(ws);
    if (meta.authenticated) {
      if (meta.deviceId) {
        this.store.markDeviceDisconnected(meta.deviceId);
      }
      this.broadcastPresence(meta.userId);
    }
  }

  private handleWsConnection(ws: WebSocket, req: http.IncomingMessage): void {
    const url = new URL(req.url || "/", "http://localhost");
    const rawLastSeq = Number(url.searchParams.get("lastSeq"));
    const queryLastSeq = Number.isFinite(rawLastSeq) && rawLastSeq >= 0 ? Math.floor(rawLastSeq) : 0;
    const meta: WsClientMeta = {
      authenticated: false,
      userId: "",
      deviceId: "",
      deviceName: "",
      lastSeq: queryLastSeq,
      alive: true,
    };
    this.sockets.set(ws, meta);

    // Allow immediate cookie-based auth on connect (for logged-in WebGUI or paired PWA)
    const initialAuth = this.resolveAuth(req, url);
    if (initialAuth) {
      meta.authenticated = true;
      meta.userId = initialAuth.user.id;
      meta.deviceId = initialAuth.device?.id || "";
      meta.deviceName = initialAuth.device?.name || initialAuth.user.displayName;
      if (meta.deviceId) this.store.markDeviceConnected(meta.deviceId);
      ws.send(
        JSON.stringify({
          type: "auth:ok",
          userId: initialAuth.user.id,
          roomId: initialAuth.user.roomId,
          deviceId: meta.deviceId || null,
          latestSeq: this.store.getLatestSeqForUser(initialAuth.user.id),
          devices: this.store
            .getDevicesForUser(initialAuth.user.id)
            .map((d) => this.store.toPublicDevice(d)),
        }),
      );
      this.sendSyncToSocket(ws, initialAuth.user.id, meta.deviceId || null, meta.lastSeq);
      this.broadcastPresence(initialAuth.user.id);
    }

    ws.on("pong", () => {
      meta.alive = true;
      if (meta.deviceId) this.store.touchDeviceInMemory(meta.deviceId);
    });

    ws.on("message", (raw, isBinary) => {
      meta.alive = true;
      if (meta.deviceId) this.store.touchDeviceInMemory(meta.deviceId);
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

      let msg: { type?: string; token?: string; lastSeq?: number; upToSeq?: number; itemIds?: string[] };
      try {
        msg = JSON.parse(text) as {
          type?: string;
          token?: string;
          lastSeq?: number;
          upToSeq?: number;
          itemIds?: string[];
        };
      } catch {
        return;
      }

      if (msg.type === "ping") {
        try {
          ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
        } catch {
          // ignore
        }
        return;
      }

      if (msg.type === "ack" && meta.authenticated && meta.deviceId) {
        void this.store.ackHistoryForDevice(meta.userId, meta.deviceId, {
          upToSeq: typeof msg.upToSeq === "number" ? msg.upToSeq : undefined,
          itemIds: Array.isArray(msg.itemIds)
            ? msg.itemIds.filter((x): x is string => typeof x === "string")
            : undefined,
        });
        return;
      }

      if (msg.type === "auth" && typeof msg.token === "string") {
        const dev = this.store.findActiveDeviceByToken(msg.token.trim());
        const user = dev ? this.store.findUserById(dev.userId) : undefined;
        if (!dev || !user || user.disabled) {
          ws.send(JSON.stringify({ type: "auth:error", code: "UNAUTHORIZED", message: "Invalid token" }));
          ws.close(4003, "Unauthorized");
          return;
        }
        if (meta.authenticated && meta.deviceId && meta.deviceId !== dev.id) {
          this.store.markDeviceDisconnected(meta.deviceId);
        }
        meta.authenticated = true;
        meta.userId = user.id;
        meta.deviceId = dev.id;
        meta.deviceName = dev.name;
        if (typeof msg.lastSeq === "number" && Number.isFinite(msg.lastSeq) && msg.lastSeq >= 0) {
          meta.lastSeq = Math.floor(msg.lastSeq);
        }
        this.store.markDeviceConnected(dev.id);

        ws.send(
          JSON.stringify({
            type: "auth:ok",
            userId: user.id,
            roomId: user.roomId,
            deviceId: dev.id,
            latestSeq: this.store.getLatestSeqForUser(user.id),
            devices: this.store.getDevicesForUser(user.id).map((d) => this.store.toPublicDevice(d)),
          }),
        );
        this.sendSyncToSocket(ws, user.id, dev.id, meta.lastSeq);
        this.broadcastPresence(user.id);
      }
    });

    ws.on("close", () => this.cleanupSocket(ws, meta));
    ws.on("error", () => this.cleanupSocket(ws, meta));
  }

  // -------------------------------------------------------------------------
  // HTTP Router
  // -------------------------------------------------------------------------

  private async handleHttpRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ): Promise<void> {
    const method = (req.method || "GET").toUpperCase();
    const url = new URL(req.url || "/", "http://localhost");
    const pathname = url.pathname;

    if (method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, POST, PATCH, DELETE, OPTIONS",
        "Access-Control-Allow-Headers":
          "Authorization, Content-Type, X-Filename, X-Transfer-Id, X-Device-Name, X-Room-Id, X-Target-Device-Ids",
      });
      res.end();
      return;
    }

    // 1. Health check (GET & HEAD)
    if ((method === "GET" || method === "HEAD") && (pathname === "/api/health" || pathname === "/health")) {
      const payload = JSON.stringify({
        ok: true,
        service: "clipdrop-server",
        mode: "server",
        version: SERVER_VERSION,
        serverName: this.store.getSettings().serverName,
        setupRequired: this.store.isSetupRequired(),
        timestamp: Date.now(),
      });
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(payload),
        "Cache-Control": "no-store",
      });
      if (method === "HEAD") {
        res.end();
      } else {
        res.end(payload);
      }
      return;
    }

    // 2. Static Server Admin WebGUI (`/`) & Mobile PWA Client (`/app`) + Assets
    if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      const origin = resolvePublicOrigin(req, this.store.getSettings().publicUrl);
      const html = renderWebGuiHtml({
        version: SERVER_VERSION,
        serverName: this.store.getSettings().serverName,
        publicOrigin: origin,
        appleShortcutUrl: APPLE_SHORTCUT_INSTALL_URL,
      });
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
      });
      res.end(html);
      return;
    }

    if (method === "GET" && (pathname === "/app" || pathname === "/app/")) {
      const origin = resolvePublicOrigin(req, this.store.getSettings().publicUrl);
      const html = renderMobilePwaHtml({
        version: SERVER_VERSION,
        serverName: this.store.getSettings().serverName,
        publicOrigin: origin,
        appleShortcutUrl: APPLE_SHORTCUT_INSTALL_URL,
      });
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=60, stale-while-revalidate=86400",
      });
      res.end(html);
      return;
    }

    if (method === "GET" && pathname === "/manifest.webmanifest") {
      res.writeHead(200, {
        "Content-Type": "application/manifest+json; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      });
      res.end(SERVER_PWA_MANIFEST_JSON);
      return;
    }

    if (method === "GET" && pathname === "/sw.js") {
      res.writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-cache",
        "Service-Worker-Allowed": "/",
      });
      res.end(renderServerSwJs(SERVER_VERSION));
      return;
    }

    if (method === "GET" && pathname === "/icon-192.png") {
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
      res.end(Buffer.from(LOCAL_ICON_192_B64, "base64"));
      return;
    }

    if (method === "GET" && pathname === "/icon-512.png") {
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
      res.end(Buffer.from(LOCAL_ICON_512_B64, "base64"));
      return;
    }

    if (method === "GET" && pathname === "/apple-touch-icon.png") {
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
      res.end(Buffer.from(LOCAL_APPLE_TOUCH_B64, "base64"));
      return;
    }

    if (method === "GET" && pathname === "/favicon.ico") {
      res.writeHead(200, { "Content-Type": "image/x-icon", "Cache-Control": "public, max-age=86400" });
      res.end(Buffer.from(LOCAL_FAVICON_ICO_B64, "base64"));
      return;
    }

    // 3. Auth Endpoints (First-Run Setup, Login, Logout, Me, Change Password)
    if (method === "POST" && pathname === "/api/auth/setup") {
      if (!this.store.isSetupRequired()) {
        sendJson(res, 409, { ok: false, error: "Server is already initialized" });
        return;
      }
      const body = await readJsonBody(req);
      if (!body) {
        sendJson(res, 400, { ok: false, error: "Invalid JSON body" });
        return;
      }
      try {
        const admin = await this.store.createUser({
          username: String(body.username || ""),
          displayName: String(body.displayName || body.username || "Admin"),
          password: String(body.password || ""),
          role: "admin",
        });
        if (typeof body.serverName === "string" && body.serverName.trim()) {
          await this.store.updateSettings({ serverName: body.serverName.trim() });
        }
        const recoveryKey = generateRecoveryKey();
        await this.store.setRecoveryKey(recoveryKey);
        const sessionToken = createSessionToken(admin.id, this.store.getSessionSecret());
        const cookie = buildCookieHeader(SESSION_COOKIE_NAME, sessionToken, {
          maxAgeSeconds: 30 * 24 * 3600,
          secure: isHttpsRequest(req),
        });
        sendJson(
          res,
          201,
          { ok: true, user: this.store.toPublicUser(admin), recoveryKey },
          { "Set-Cookie": cookie },
        );
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "Setup failed" });
      }
      return;
    }

    if (method === "POST" && pathname === "/api/auth/login") {
      const body = await readJsonBody(req);
      if (!body) {
        sendJson(res, 400, { ok: false, error: "Invalid JSON body" });
        return;
      }
      const user = this.store.findUserByUsername(String(body.username || ""));
      if (!user || user.disabled || !verifyPassword(String(body.password || ""), user.passwordHash)) {
        sendJson(res, 401, { ok: false, error: "Invalid username or password" });
        return;
      }
      const sessionToken = createSessionToken(user.id, this.store.getSessionSecret());
      const cookie = buildCookieHeader(SESSION_COOKIE_NAME, sessionToken, {
        maxAgeSeconds: 30 * 24 * 3600,
        secure: isHttpsRequest(req),
      });
      sendJson(
        res,
        200,
        { ok: true, user: this.store.toPublicUser(user) },
        { "Set-Cookie": cookie },
      );
      return;
    }

    if (method === "POST" && pathname === "/api/auth/logout") {
      const clearSession = buildCookieHeader(SESSION_COOKIE_NAME, "", {
        maxAgeSeconds: 0,
        secure: isHttpsRequest(req),
      });
      const clearDevice = buildCookieHeader(DEVICE_COOKIE_NAME, "", {
        maxAgeSeconds: 0,
        secure: isHttpsRequest(req),
      });
      res.setHeader("Set-Cookie", [clearSession, clearDevice]);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === "GET" && pathname === "/api/auth/me") {
      const auth = this.resolveAuth(req, url);
      const origin = resolvePublicOrigin(req, this.store.getSettings().publicUrl);
      if (!auth) {
        sendJson(res, 200, {
          ok: true,
          authenticated: false,
          setupRequired: this.store.isSetupRequired(),
          publicOrigin: origin,
          settings: { serverName: this.store.getSettings().serverName },
        });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        authenticated: true,
        via: auth.via,
        setupRequired: false,
        publicOrigin: origin,
        user: this.store.toPublicUser(auth.user),
        device: auth.device ? this.store.toPublicDevice(auth.device) : null,
        hasRecoveryKey: auth.user.role === "admin" ? this.store.hasRecoveryKey() : undefined,
        settings: this.store.getSettings(),
      });
      return;
    }

    if (method === "POST" && pathname === "/api/auth/password") {
      const user = this.resolveSessionUser(req);
      if (!user) {
        sendJson(res, 401, { ok: false, error: "Login required" });
        return;
      }
      const body = await readJsonBody(req);
      if (!body || !verifyPassword(String(body.currentPassword || ""), user.passwordHash)) {
        sendJson(res, 400, { ok: false, error: "Current password is incorrect" });
        return;
      }
      try {
        await this.store.updateUser(user.id, { password: String(body.newPassword || "") });
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "Failed" });
      }
      return;
    }

    if (method === "POST" && pathname === "/api/auth/recovery-key/regenerate") {
      const admin = this.resolveSessionUser(req);
      if (!admin || admin.role !== "admin") {
        sendJson(res, 403, { ok: false, error: "Admin access required" });
        return;
      }
      const body = await readJsonBody(req);
      if (!body || !verifyPassword(String(body.currentPassword || ""), admin.passwordHash)) {
        sendJson(res, 400, { ok: false, error: "Current admin password is incorrect" });
        return;
      }
      const freshKey = generateRecoveryKey();
      await this.store.setRecoveryKey(freshKey);
      sendJson(res, 200, { ok: true, recoveryKey: freshKey });
      return;
    }

    if (method === "POST" && pathname === "/api/auth/recover") {
      const ip = getClientIp(req);
      const limitState = this.recoverLimiter.isBlocked(ip);
      if (limitState.blocked) {
        sendJson(
          res,
          429,
          {
            ok: false,
            error: `Too many failed recovery attempts. Try again in ${limitState.retryAfterSec}s.`,
          },
          { "Retry-After": String(limitState.retryAfterSec) },
        );
        return;
      }

      const body = await readJsonBody(req);
      if (!body) {
        sendJson(res, 400, { ok: false, error: "Invalid JSON body" });
        return;
      }
      const username = String(body.username || "").trim();
      const recoveryKey = String(body.recoveryKey || "").trim();
      const newPassword = String(body.newPassword || "");

      if (newPassword.length < 6) {
        sendJson(res, 400, { ok: false, error: "New password must be at least 6 characters" });
        return;
      }

      const user = this.store.findUserByUsername(username);
      if (!user || user.role !== "admin" || user.disabled || !this.store.verifyRecoveryKey(recoveryKey)) {
        this.recoverLimiter.recordFailure(ip);
        sendJson(res, 401, { ok: false, error: "Invalid admin username or recovery key" });
        return;
      }

      this.recoverLimiter.clear(ip);
      await this.store.updateUser(user.id, { password: newPassword });
      await this.store.rotateSessionSecret();
      const freshRecoveryKey = generateRecoveryKey();
      await this.store.setRecoveryKey(freshRecoveryKey);

      const clearSession = buildCookieHeader(SESSION_COOKIE_NAME, "", {
        maxAgeSeconds: 0,
        secure: isHttpsRequest(req),
      });
      sendJson(
        res,
        200,
        { ok: true, recoveryKey: freshRecoveryKey },
        { "Set-Cookie": clearSession },
      );
      return;
    }

    // 4. Rate-Limited Device PIN Pairing (POST /api/pair)
    if (method === "POST" && pathname === "/api/pair") {
      const ip = getClientIp(req);
      const limitState = this.pairLimiter.isBlocked(ip);
      if (limitState.blocked) {
        sendJson(
          res,
          429,
          { ok: false, error: `Too many failed PIN attempts. Try again in ${limitState.retryAfterSec}s.` },
          { "Retry-After": String(limitState.retryAfterSec) },
        );
        return;
      }

      const body = await readJsonBody(req);
      const rawPin = String(body?.pin || "")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "");
      this.pruneExpiredPins();
      const entry = this.pins.get(rawPin);
      if (!entry || entry.expiresAt <= Date.now()) {
        this.pairLimiter.recordFailure(ip);
        sendJson(res, 404, { ok: false, error: "PIN is invalid or expired" });
        return;
      }

      const device = this.store.findDeviceById(entry.deviceId);
      const user = device ? this.store.findUserById(entry.userId) : undefined;
      if (!device || !user || user.disabled) {
        this.pins.delete(rawPin);
        this.pairLimiter.recordFailure(ip);
        sendJson(res, 404, { ok: false, error: "Device no longer active" });
        return;
      }

      this.pins.delete(rawPin);
      this.pairLimiter.clear(ip);

      const cookie = buildCookieHeader(DEVICE_COOKIE_NAME, device.token, {
        maxAgeSeconds: 365 * 24 * 3600,
        secure: isHttpsRequest(req),
      });
      const origin = resolvePublicOrigin(req, this.store.getSettings().publicUrl);
      sendJson(
        res,
        200,
        {
          ok: true,
          token: device.token,
          roomId: user.roomId,
          userId: user.id,
          device: this.store.toPublicDevice(device),
          publicOrigin: origin,
          shortcutEndpoint: `${origin}/api/shortcut?room=${encodeURIComponent(user.roomId)}&token=${encodeURIComponent(device.token)}`,
        },
        { "Set-Cookie": cookie },
      );
      return;
    }

    // 5. Admin Endpoints (Users & Server Settings)
    if (pathname.startsWith("/api/admin/")) {
      const admin = this.resolveSessionUser(req);
      if (!admin || admin.role !== "admin") {
        sendJson(res, 403, { ok: false, error: "Admin access required" });
        return;
      }

      if (method === "GET" && pathname === "/api/admin/users") {
        sendJson(res, 200, {
          ok: true,
          users: this.store.getUsers().map((u) => this.store.toPublicUser(u)),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/admin/users") {
        const body = await readJsonBody(req);
        if (!body) {
          sendJson(res, 400, { ok: false, error: "Invalid JSON body" });
          return;
        }
        try {
          const created = await this.store.createUser({
            username: String(body.username || ""),
            displayName: String(body.displayName || body.username || ""),
            password: String(body.password || ""),
            role: body.role === "admin" ? "admin" : "user",
            quotaMb: body.quotaMb !== undefined ? Number(body.quotaMb) : null,
          });
          sendJson(res, 201, { ok: true, user: this.store.toPublicUser(created) });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "Failed" });
        }
        return;
      }

      const adminUserMatch = /^\/api\/admin\/users\/([^/]+)$/.exec(pathname);
      if (adminUserMatch) {
        const targetId = decodeURIComponent(adminUserMatch[1]);
        if (method === "PATCH") {
          const body = await readJsonBody(req);
          if (!body) {
            sendJson(res, 400, { ok: false, error: "Invalid JSON body" });
            return;
          }
          try {
            const updated = await this.store.updateUser(targetId, {
              displayName: typeof body.displayName === "string" ? body.displayName : undefined,
              password: typeof body.password === "string" ? body.password : undefined,
              disabled: typeof body.disabled === "boolean" ? body.disabled : undefined,
              quotaMb: body.quotaMb !== undefined ? (body.quotaMb === null ? null : Number(body.quotaMb)) : undefined,
              role: body.role === "admin" || body.role === "user" ? body.role : undefined,
            });
            if (!updated) {
              sendJson(res, 404, { ok: false, error: "User not found" });
              return;
            }
            sendJson(res, 200, { ok: true, user: this.store.toPublicUser(updated) });
          } catch (err) {
            sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "Failed" });
          }
          return;
        }

        if (method === "DELETE") {
          if (targetId === admin.id) {
            sendJson(res, 400, { ok: false, error: "Cannot delete your own admin account" });
            return;
          }
          const ok = await this.store.deleteUser(targetId);
          if (!ok) {
            sendJson(res, 404, { ok: false, error: "User not found" });
            return;
          }
          sendJson(res, 200, { ok: true });
          return;
        }
      }

      if (method === "GET" && pathname === "/api/admin/settings") {
        sendJson(res, 200, { ok: true, settings: this.store.getSettings() });
        return;
      }

      if (method === "PATCH" && pathname === "/api/admin/settings") {
        const body = await readJsonBody(req);
        if (!body) {
          sendJson(res, 400, { ok: false, error: "Invalid JSON body" });
          return;
        }
        const updated = await this.store.updateSettings({
          serverName: typeof body.serverName === "string" ? body.serverName : undefined,
          publicUrl: typeof body.publicUrl === "string" ? body.publicUrl : undefined,
          retentionDays: body.retentionDays !== undefined ? Number(body.retentionDays) : undefined,
          maxUploadMb: body.maxUploadMb !== undefined ? Number(body.maxUploadMb) : undefined,
        });
        sendJson(res, 200, { ok: true, settings: updated });
        return;
      }

      sendJson(res, 404, { ok: false, error: "Admin endpoint not found" });
      return;
    }

    // 6. All Remaining API Routes Require Authenticated User (Session OR Device Token)
    const auth = this.resolveAuth(req, url);
    if (!auth) {
      sendJson(res, 401, { ok: false, error: "Unauthorized" });
      return;
    }

    // Server overview & status (Admin sees server-wide totals; regular users see own workspace)
    if (method === "GET" && pathname === "/api/overview") {
      const settings = this.store.getSettings();
      const origin = resolvePublicOrigin(req, settings.publicUrl);
      const lanIp = getPrimaryLanIpv4();
      const lanUrl = lanIp ? `http://${lanIp}:${this.port || 47821}` : origin;
      const isAdmin = auth.user.role === "admin" && auth.via === "session";
      const users = isAdmin ? this.store.getUsers() : [auth.user];
      let onlineDeviceCount = 0;
      let asleepDeviceCount = 0;
      let totalMediaBytes = 0;
      for (const u of users) {
        totalMediaBytes += this.store.getUserStorageUsedBytes(u.id);
        for (const d of this.store.getDevicesForUser(u.id)) {
          if (this.store.isDeviceOnline(d.id)) onlineDeviceCount++;
          else asleepDeviceCount++;
        }
      }
      const totalConfigThumbBytes = getDirBytesSafe(this.store.thumbsDir);
      const pwaUrl = `${origin}/app`;
      const pwaQrDataUrl = await QRCode.toDataURL(pwaUrl, {
        width: 220,
        margin: 2,
        color: { dark: "#0b0f17", light: "#ffffff" },
      });
      sendJson(res, 200, {
        ok: true,
        serverName: settings.serverName,
        version: SERVER_VERSION,
        uptimeMs: Date.now() - this.startedAt,
        publicOrigin: origin,
        lanUrl,
        configuredPublicUrl: settings.publicUrl,
        retentionDays: settings.retentionDays,
        maxUploadMb: settings.maxUploadMb,
        userCount: users.length,
        onlineDeviceCount,
        asleepDeviceCount,
        totalMediaBytes,
        totalConfigThumbBytes,
        pwaUrl,
        pwaQrDataUrl,
      });
      return;
    }

    // Devices management (scoped strictly to auth.user.id; works for both session & paired device tokens)
    if (method === "GET" && pathname === "/api/devices") {
      const origin = resolvePublicOrigin(req, this.store.getSettings().publicUrl);
      const list = this.store.getDevicesForUser(auth.user.id).map((d) => ({
        ...this.store.toPublicDevice(d),
        shortcutEndpoint: `${origin}/api/shortcut?room=${encodeURIComponent(auth.user.roomId)}&token=${encodeURIComponent(d.token)}`,
      }));
      sendJson(res, 200, { ok: true, devices: list, publicOrigin: origin });
      return;
    }

    if (method === "POST" && pathname === "/api/devices") {
      const body = await readJsonBody(req);
      const name = String(body?.name || "New Device").trim();
      const validTypes: DeviceType[] = ["desktop", "iphone", "android", "browser", "shortcut"];
      const type: DeviceType = validTypes.includes(body?.type as DeviceType)
        ? (body?.type as DeviceType)
        : "iphone";
      const created = await this.store.createDevice(auth.user.id, name, type);
      const pinEntry = this.createPairingPin(auth.user.id, created.id);
      const origin = resolvePublicOrigin(req, this.store.getSettings().publicUrl);
      const pwaPairUrl = `${origin}/app?pair=${encodeURIComponent(pinEntry.pin)}`;
      const shortcutEndpoint = `${origin}/api/shortcut?room=${encodeURIComponent(auth.user.roomId)}&token=${encodeURIComponent(created.token)}`;
      const qrDataUrl = await QRCode.toDataURL(pwaPairUrl, {
        width: 240,
        margin: 2,
        color: { dark: "#0b0f17", light: "#ffffff" },
      });
      this.broadcastPresence(auth.user.id);
      sendJson(res, 201, {
        ok: true,
        device: this.store.toPublicDevice(created),
        token: created.token,
        roomId: auth.user.roomId,
        pin: pinEntry.pin,
        pinExpiresAt: pinEntry.expiresAt,
        publicOrigin: origin,
        pwaPairUrl,
        qrDataUrl,
        shortcutEndpoint,
        appleShortcutInstallUrl: APPLE_SHORTCUT_INSTALL_URL,
      });
      return;
    }

    const devMatch = /^\/api\/devices\/([^/]+)$/.exec(pathname);
    if (devMatch) {
      const targetDeviceId = decodeURIComponent(devMatch[1]);
      if (method === "PATCH") {
        const body = await readJsonBody(req);
        const updated = await this.store.renameDevice(
          auth.user.id,
          targetDeviceId,
          String(body?.name || ""),
        );
        if (!updated) {
          sendJson(res, 404, { ok: false, error: "Device not found" });
          return;
        }
        this.broadcastPresence(auth.user.id);
        sendJson(res, 200, { ok: true, device: this.store.toPublicDevice(updated) });
        return;
      }
      if (method === "DELETE") {
        const ok = await this.store.revokeDevice(auth.user.id, targetDeviceId);
        if (!ok) {
          sendJson(res, 404, { ok: false, error: "Device not found" });
          return;
        }
        this.disconnectDeviceSockets(targetDeviceId);
        this.broadcastPresence(auth.user.id);
        sendJson(res, 200, { ok: true });
        return;
      }
    }

    // Web Push Notification endpoints (device-authenticated)
    if (method === "GET" && pathname === "/api/push/vapid-key") {
      const vapid = this.store.getVapidKeys();
      sendJson(res, 200, { ok: true, publicKey: vapid.publicKey });
      return;
    }

    if (method === "POST" && pathname === "/api/push/subscribe") {
      const body = await readJsonBody(req);
      const rawSub = (body?.subscription || body) as Partial<PushSubscriptionRecord> | undefined;
      const endpoint = typeof rawSub?.endpoint === "string" ? rawSub.endpoint.trim() : "";
      const p256dh = typeof rawSub?.keys?.p256dh === "string" ? rawSub.keys.p256dh.trim() : "";
      const authKey = typeof rawSub?.keys?.auth === "string" ? rawSub.keys.auth.trim() : "";
      if (!endpoint || !p256dh || !authKey) {
        sendJson(res, 400, { ok: false, error: "Invalid PushSubscription payload" });
        return;
      }
      const targetDeviceId =
        auth.device?.id ||
        (typeof body?.deviceId === "string" ? body.deviceId.trim() : "") ||
        this.store.getDevicesForUser(auth.user.id)[0]?.id ||
        "";
      if (!targetDeviceId) {
        sendJson(res, 400, { ok: false, error: "Pair this device first before enabling push notifications" });
        return;
      }
      const saved = await this.store.setDevicePushSubscription(auth.user.id, targetDeviceId, {
        endpoint,
        expirationTime: rawSub?.expirationTime ?? null,
        keys: { p256dh, auth: authKey },
      });
      if (!saved) {
        sendJson(res, 404, { ok: false, error: "Device not found" });
        return;
      }
      sendJson(res, 200, { ok: true, deviceId: targetDeviceId });
      return;
    }

    if (method === "DELETE" && pathname === "/api/push/subscribe") {
      const targetDeviceId = auth.device?.id || url.searchParams.get("deviceId")?.trim() || "";
      if (targetDeviceId) {
        await this.store.setDevicePushSubscription(auth.user.id, targetDeviceId, null);
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // Uploads (POST /api/upload & POST /api/shortcut)
    if (method === "POST" && (pathname === "/api/upload" || pathname === "/api/shortcut")) {
      await this.handleUpload(req, res, url, auth, pathname === "/api/shortcut");
      return;
    }

    // History listing (supports ?sinceSeq=<n> chronological catch-up + latestSeq + activeIds)
    if (method === "GET" && (pathname === "/api/history" || pathname === "/api/items")) {
      const since = Number(url.searchParams.get("since") || "0") || 0;
      const hasSinceSeq = url.searchParams.has("sinceSeq");
      const rawSinceSeq = Number(url.searchParams.get("sinceSeq"));
      const sinceSeq =
        hasSinceSeq && Number.isFinite(rawSinceSeq) && rawSinceSeq >= 0
          ? Math.floor(rawSinceSeq)
          : undefined;
      const limit = Number(url.searchParams.get("limit") || "200") || 200;
      const viewerDeviceId = auth.device?.id || null;
      const items = this.store
        .getHistoryForUser(auth.user.id, { since, sinceSeq, limit, deviceId: viewerDeviceId })
        .map((it) => this.store.toPublicItem(it));
      const latestSeq = this.store.getLatestSeqForUser(auth.user.id);
      const activeIds = this.store.getActiveItemIdsForUser(auth.user.id, viewerDeviceId);
      sendJson(res, 200, { ok: true, latestSeq, activeIds, items });
      return;
    }

    // Delivery acknowledgement (POST /api/history/ack)
    if (method === "POST" && pathname === "/api/history/ack") {
      const body = await readJsonBody(req);
      const deviceId =
        auth.device?.id || (typeof body?.deviceId === "string" ? body.deviceId.trim() : "");
      if (!deviceId) {
        sendJson(res, 200, { ok: true, ackedCount: 0, latestSeq: this.store.getLatestSeqForUser(auth.user.id) });
        return;
      }
      const upToSeq =
        typeof body?.upToSeq === "number" && Number.isFinite(body.upToSeq)
          ? Math.floor(body.upToSeq)
          : undefined;
      const itemIds = Array.isArray(body?.itemIds)
        ? body.itemIds.filter((x): x is string => typeof x === "string" && x.length > 0)
        : undefined;
      const ackedCount = await this.store.ackHistoryForDevice(auth.user.id, deviceId, {
        upToSeq,
        itemIds,
      });
      sendJson(res, 200, {
        ok: true,
        ackedCount,
        latestSeq: this.store.getLatestSeqForUser(auth.user.id),
      });
      return;
    }

    // Bulk delete
    if (method === "POST" && pathname === "/api/history/bulk-delete") {
      const body = await readJsonBody(req);
      const ids = Array.isArray(body?.ids)
        ? body.ids.filter((x): x is string => typeof x === "string" && x.length > 0)
        : [];
      const removedIds = await this.store.deleteHistoryItemsForUser(auth.user.id, ids);
      if (removedIds.length > 0) {
        this.broadcastToUser(auth.user.id, { type: "item_deleted", ids: removedIds });
      }
      sendJson(res, 200, { ok: true, deletedIds: removedIds, deletedCount: removedIds.length });
      return;
    }

    // Single history delete
    const histDelMatch = /^\/api\/history\/([^/]+)$/.exec(pathname);
    if (method === "DELETE" && histDelMatch) {
      const itemId = decodeURIComponent(histDelMatch[1]);
      const existing = this.store.findHistoryItem(itemId);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: "Item not found" });
        return;
      }
      if (existing.userId !== auth.user.id) {
        sendJson(res, 403, { ok: false, error: "Forbidden" });
        return;
      }
      const removedIds = await this.store.deleteHistoryItemsForUser(auth.user.id, [itemId]);
      if (removedIds.length > 0) {
        this.broadcastToUser(auth.user.id, { type: "item_deleted", ids: removedIds });
      }
      sendJson(res, 200, { ok: true, deletedIds: removedIds });
      return;
    }

    // Raw file download (GET /api/files/:id)
    const fileMatch = /^\/api\/files\/([^/]+)$/.exec(pathname);
    if (method === "GET" && fileMatch) {
      const itemId = decodeURIComponent(fileMatch[1]);
      const item = this.store.findHistoryItem(itemId);
      if (!item) {
        sendJson(res, 404, { ok: false, error: "File not found" });
        return;
      }
      if (item.userId !== auth.user.id) {
        sendJson(res, 403, { ok: false, error: "Forbidden" });
        return;
      }
      const absPath = this.store.resolveMediaAbsPath(item.mediaRelPath);
      if (!absPath || !fs.existsSync(absPath)) {
        sendJson(res, 404, { ok: false, error: "File missing on disk" });
        return;
      }
      const stat = fs.statSync(absPath);
      const forceDownload = url.searchParams.get("download") === "1";
      res.writeHead(200, {
        "Content-Type": item.mimeType || "application/octet-stream",
        "Content-Length": stat.size,
        "Content-Disposition": `${forceDownload ? "attachment" : "inline"}; filename="${safeHeaderFilename(item.filename)}"`,
        "Cache-Control": "private, max-age=3600",
      });
      fs.createReadStream(absPath).pipe(res);
      return;
    }

    // Thumbnail fetch (GET /api/thumbs/:id)
    const thumbMatch = /^\/api\/thumbs\/([^/]+)$/.exec(pathname);
    if (method === "GET" && thumbMatch) {
      const itemId = decodeURIComponent(thumbMatch[1]);
      const item = this.store.findHistoryItem(itemId);
      if (!item) {
        sendJson(res, 404, { ok: false, error: "Thumbnail not found" });
        return;
      }
      if (item.userId !== auth.user.id) {
        sendJson(res, 403, { ok: false, error: "Forbidden" });
        return;
      }
      const thumbAbs = this.store.resolveThumbAbsPath(item.thumbRelPath);
      const targetAbs =
        thumbAbs && fs.existsSync(thumbAbs)
          ? thumbAbs
          : this.store.resolveMediaAbsPath(item.mediaRelPath);
      if (!targetAbs || !fs.existsSync(targetAbs)) {
        sendJson(res, 404, { ok: false, error: "Thumbnail missing on disk" });
        return;
      }
      const stat = fs.statSync(targetAbs);
      res.writeHead(200, {
        "Content-Type": thumbAbs && targetAbs === thumbAbs ? "image/jpeg" : item.mimeType || "image/png",
        "Content-Length": stat.size,
        "Cache-Control": "private, max-age=86400",
      });
      fs.createReadStream(targetAbs).pipe(res);
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not found" });
  }

  // -------------------------------------------------------------------------
  // Streamed Full-Resolution Upload Handler (Zero Resizing)
  // -------------------------------------------------------------------------

  private async handleUpload(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    url: URL,
    auth: AuthContext,
    isShortcut: boolean,
  ): Promise<void> {
    const settings = this.store.getSettings();
    const maxBytes = Math.max(10, settings.maxUploadMb || 250) * 1024 * 1024;
    const rawContentType = String(req.headers["content-type"] || "");
    const lowerCt = rawContentType.toLowerCase();
    const transferId = String(req.headers["x-transfer-id"] || "").trim().slice(0, 80);

    // Deduplicate by transferId within this user's workspace
    if (transferId) {
      const existing = this.store.findHistoryByTransferId(auth.user.id, transferId);
      if (existing) {
        sendJson(res, 200, {
          ok: true,
          status: "delivered",
          dropId: existing.id,
          deduplicated: true,
          item: this.store.toPublicItem(existing),
        });
        return;
      }
    }

    const fromDeviceId = auth.device?.id || "web";
    const fromDeviceName =
      safeDecodeHeader(String(req.headers["x-device-name"] || "")) ||
      auth.device?.name ||
      (isShortcut ? "Apple Shortcut" : auth.user.displayName);

    // 1. Plain text or JSON { text }
    if (lowerCt.includes("application/json") || lowerCt.startsWith("text/plain")) {
      const bodyBuf = await readSmallBody(req, 2 * 1024 * 1024);
      if (!bodyBuf) {
        sendJson(res, 413, { ok: false, error: "Text payload too large" });
        return;
      }
      let text = bodyBuf.toString("utf8");
      let rawTargets: unknown = req.headers["x-target-device-ids"] || url.searchParams.get("targetDeviceIds") || undefined;
      if (lowerCt.includes("application/json")) {
        try {
          const parsed = JSON.parse(text) as { text?: unknown; targetDeviceIds?: unknown };
          if (typeof parsed.text !== "string" || !parsed.text.trim()) {
            sendJson(res, 400, { ok: false, error: "JSON body must contain non-empty 'text'" });
            return;
          }
          text = parsed.text;
          if (parsed.targetDeviceIds !== undefined) rawTargets = parsed.targetDeviceIds;
        } catch {
          sendJson(res, 400, { ok: false, error: "Invalid JSON body" });
          return;
        }
      }
      const trimmed = text.trim();
      if (!trimmed) {
        sendJson(res, 400, { ok: false, error: "Empty text body" });
        return;
      }
      const targets = this.resolveValidatedTargetDevices(auth.user.id, rawTargets);
      const textBuf = Buffer.from(trimmed, "utf8");
      const seq = this.store.nextSeqForUser(auth.user.id);
      const item: HistoryItemRecord = {
        id: crypto.randomUUID(),
        userId: auth.user.id,
        seq,
        deliveredDeviceIds: fromDeviceId ? [fromDeviceId] : [],
        transferId: transferId || undefined,
        kind: "text",
        filename: "clip.txt",
        mimeType: "text/plain; charset=utf-8",
        byteLength: textBuf.byteLength,
        sha256: crypto.createHash("sha256").update(textBuf).digest("hex"),
        textContent: trimmed,
        fromDeviceId,
        fromDeviceName,
        targetDeviceIds: targets.ids,
        targetDeviceNames: targets.names,
        mediaRelPath: "",
        thumbRelPath: "",
        createdAt: Date.now(),
      };
      const dto = this.store.toPublicItem(item);
      const wsAllowed = targets.ids ? [...targets.ids, ...(fromDeviceId ? [fromDeviceId] : [])] : null;
      const liveDelivered = this.broadcastToUser(auth.user.id, { type: "item_added", item: dto }, wsAllowed);
      for (const devId of liveDelivered) {
        if (!item.deliveredDeviceIds.includes(devId)) item.deliveredDeviceIds.push(devId);
      }
      await this.store.addHistoryItem(item);
      void this.sendPushNotificationsForItem(auth.user.id, item, fromDeviceId);
      sendJson(res, 200, { ok: true, status: "delivered", dropId: item.id, seq, deduplicated: false, item: dto });
      return;
    }

    // 2. Streamed binary OR multipart/form-data straight to CLIPDROP_MEDIA_DIR
    fs.mkdirSync(this.store.tempDir, { recursive: true });
    const tempPath = path.join(this.store.tempDir, `up_${crypto.randomUUID()}.tmp`);

    let streamed;
    try {
      if (lowerCt.includes("multipart/form-data")) {
        const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(rawContentType);
        if (!boundaryMatch) {
          sendJson(res, 400, { ok: false, error: "Missing multipart boundary" });
          return;
        }
        streamed = await streamMultipartToDisk(req, boundaryMatch[1] || boundaryMatch[2], tempPath, maxBytes);
      } else {
        streamed = await streamRawBodyToDisk(req, tempPath, maxBytes);
      }
    } catch (err) {
      cleanupTemp(tempPath);
      const msg = err instanceof Error ? err.message : "Upload failed";
      sendJson(res, msg.includes("exceeds") ? 413 : 400, { ok: false, error: msg });
      return;
    }

    if (streamed.byteLength === 0) {
      cleanupTemp(tempPath);
      sendJson(res, 400, { ok: false, error: "Empty file upload" });
      return;
    }

    // Check per-user storage quota (if configured)
    if (auth.user.quotaMb && auth.user.quotaMb > 0) {
      const used = this.store.getUserStorageUsedBytes(auth.user.id);
      const limitBytes = auth.user.quotaMb * 1024 * 1024;
      if (used + streamed.byteLength > limitBytes) {
        cleanupTemp(tempPath);
        sendJson(res, 413, {
          ok: false,
          error: `Storage quota exceeded (${auth.user.quotaMb} MB limit)`,
        });
        return;
      }
    }

    const finalTransferId = (streamed.transferId || transferId || "").slice(0, 80);
    if (finalTransferId) {
      const existing = this.store.findHistoryByTransferId(auth.user.id, finalTransferId);
      if (existing) {
        cleanupTemp(tempPath);
        sendJson(res, 200, {
          ok: true,
          status: "delivered",
          dropId: existing.id,
          deduplicated: true,
          item: this.store.toPublicItem(existing),
        });
        return;
      }
    }

    const headerFilename = safeDecodeHeader(String(req.headers["x-filename"] || ""));
    const rawHeaderMime = lowerCt.includes("multipart/form-data")
      ? ""
      : rawContentType.split(";")[0].trim();
    const finalMime =
      streamed.mimeType ||
      (rawHeaderMime && rawHeaderMime !== "application/octet-stream" ? rawHeaderMime : "") ||
      sniffMimeFromFileHead(tempPath) ||
      guessMimeFromFilename(headerFilename || streamed.filename);

    const dropId = crypto.randomUUID();
    const ext = extFromMime(finalMime);
    const cleanFilename =
      sanitizeFilename(headerFilename || streamed.filename || "") ||
      `${isShortcut ? "shortcut" : "clipdrop"}_${Date.now()}${ext}`;
    const kind = finalMime.startsWith("image/") ? "image" : "file";

    // Move untouched full-resolution file into CLIPDROP_MEDIA_DIR/<userId>/
    const userMediaDir = this.store.getUserMediaDir(auth.user.id);
    fs.mkdirSync(userMediaDir, { recursive: true });
    const storedName = `${dropId}_${cleanFilename}`;
    const mediaAbsPath = path.join(userMediaDir, storedName);
    try {
      fs.renameSync(tempPath, mediaAbsPath);
    } catch {
      fs.copyFileSync(tempPath, mediaAbsPath);
      cleanupTemp(tempPath);
    }
    const mediaRelPath = path.relative(this.store.mediaDir, mediaAbsPath).replace(/\\/g, "/");

    // Save optional client-generated JPEG thumbnail into CLIPDROP_CONFIG_DIR/thumbs/<userId>/
    let thumbRelPath = "";
    if (streamed.thumbBytes && streamed.thumbBytes.byteLength > 0) {
      const userThumbsDir = this.store.getUserThumbsDir(auth.user.id);
      fs.mkdirSync(userThumbsDir, { recursive: true });
      const thumbAbsPath = path.join(userThumbsDir, `${dropId}.jpg`);
      fs.writeFileSync(thumbAbsPath, streamed.thumbBytes);
      thumbRelPath = path.relative(this.store.thumbsDir, thumbAbsPath).replace(/\\/g, "/");
    }

    const targets = this.resolveValidatedTargetDevices(
      auth.user.id,
      streamed.targetDeviceIdsRaw ||
        req.headers["x-target-device-ids"] ||
        url.searchParams.get("targetDeviceIds"),
    );

    const seq = this.store.nextSeqForUser(auth.user.id);
    const item: HistoryItemRecord = {
      id: dropId,
      userId: auth.user.id,
      seq,
      deliveredDeviceIds: fromDeviceId ? [fromDeviceId] : [],
      transferId: finalTransferId || undefined,
      kind,
      filename: cleanFilename,
      mimeType: finalMime,
      byteLength: streamed.byteLength,
      sha256: streamed.sha256,
      fromDeviceId,
      fromDeviceName,
      targetDeviceIds: targets.ids,
      targetDeviceNames: targets.names,
      mediaRelPath,
      thumbRelPath,
      createdAt: Date.now(),
    };

    const dto = this.store.toPublicItem(item);
    const wsAllowed = targets.ids ? [...targets.ids, ...(fromDeviceId ? [fromDeviceId] : [])] : null;
    const liveDelivered = this.broadcastToUser(auth.user.id, { type: "item_added", item: dto }, wsAllowed);
    for (const devId of liveDelivered) {
      if (!item.deliveredDeviceIds.includes(devId)) item.deliveredDeviceIds.push(devId);
    }
    await this.store.addHistoryItem(item);
    void this.sendPushNotificationsForItem(auth.user.id, item, fromDeviceId);

    sendJson(res, 200, {
      ok: true,
      status: "delivered",
      dropId: item.id,
      seq,
      deduplicated: false,
      item: dto,
    });
  }

  // -------------------------------------------------------------------------
  // Web Push Notifications (VAPID, auto-prunes expired 404/410 subscriptions)
  // -------------------------------------------------------------------------

  private async sendPushNotificationsForItem(
    userId: string,
    item: HistoryItemRecord,
    excludeDeviceId?: string,
  ): Promise<void> {
    const targets = this.store.getPushTargetsForUser(userId, excludeDeviceId, item.targetDeviceIds);
    if (targets.length === 0) return;

    const vapid = this.store.getVapidKeys();
    try {
      webPush.setVapidDetails("mailto:noreply@clipdrop.local", vapid.publicKey, vapid.privateKey);
    } catch {
      return;
    }

    const preview =
      item.kind === "text"
        ? (item.textContent || "").slice(0, 90)
        : item.filename || "a file";
    const payload = JSON.stringify({
      title: "ClipDrop",
      body: `${item.fromDeviceName} sent ${preview}`,
      itemId: item.id,
      kind: item.kind,
      url: "/app",
    });

    await Promise.allSettled(
      targets.map(async (target) => {
        try {
          await webPush.sendNotification(target.subscription, payload, { TTL: 300 });
        } catch (err) {
          const statusCode = (err as { statusCode?: number })?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            await this.store.setDevicePushSubscription(userId, target.deviceId, null);
          }
        }
      }),
    );
  }

  // -------------------------------------------------------------------------
  // PIN Helpers
  // -------------------------------------------------------------------------

  private createPairingPin(userId: string, deviceId: string): PairingPinEntry {
    this.pruneExpiredPins();
    const bytes = crypto.randomBytes(6);
    let pin = "";
    for (let i = 0; i < 6; i++) {
      pin += PIN_ALPHABET[bytes[i] % PIN_ALPHABET.length];
    }
    const entry: PairingPinEntry = {
      pin,
      userId,
      deviceId,
      expiresAt: Date.now() + PIN_TTL_MS,
    };
    this.pins.set(pin, entry);
    return entry;
  }

  private pruneExpiredPins(): void {
    const now = Date.now();
    for (const [k, v] of this.pins) {
      if (v.expiresAt <= now) this.pins.delete(k);
    }
  }
}

function cleanupTemp(p: string): void {
  try {
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {
    // ignore
  }
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown> | null> {
  const buf = await readSmallBody(req, 256 * 1024);
  if (!buf) return null;
  try {
    const parsed = JSON.parse(buf.toString("utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(json),
    "Cache-Control": "no-store",
    ...(extraHeaders || {}),
  });
  res.end(json);
}

function safeDecodeHeader(raw: string): string {
  if (!raw) return "";
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

function sanitizeFilename(raw: string): string {
  const base = path.basename(raw || "").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim();
  return base.slice(0, 120);
}

function safeHeaderFilename(raw: string): string {
  return (raw || "download").replace(/["\\\r\n]/g, "_");
}

function getDirBytesSafe(dirPath: string): number {
  let total = 0;
  try {
    if (!fs.existsSync(dirPath)) return 0;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dirPath, e.name);
      if (e.isDirectory()) total += getDirBytesSafe(full);
      else if (e.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
  return total;
}
