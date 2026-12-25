import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import WebSocket from "ws";
import type { DeviceInfo } from "./protocol";

export interface HubRemoteItem {
  id: string;
  seq?: number;
  transferId?: string;
  kind: "image" | "text" | "file";
  filename: string;
  mimeType: string;
  byteLength: number;
  sha256: string;
  textContent?: string;
  fromDeviceId?: string;
  fromDeviceName: string;
  targetDeviceIds?: string[] | null;
  targetDeviceNames?: string[];
  fileUrl?: string;
  thumbUrl?: string;
  createdAt: number;
}

export interface HubSyncPayload {
  latestSeq: number;
  items: HubRemoteItem[];
  missedItems: HubRemoteItem[];
}

export interface HubPairResult {
  ok: boolean;
  error?: string;
  serverUrl?: string;
  token?: string;
  roomId?: string;
  deviceId?: string;
}

export interface HubAddDeviceResult {
  ok: boolean;
  error?: string;
  device?: { id: string; name: string; type: string };
  pin?: string;
  pinExpiresAt?: number;
  qrDataUrl?: string;
  pwaPairUrl?: string;
  shortcutEndpoint?: string;
  publicOrigin?: string;
}

/**
 * Lightweight Client Mode connector for Windows Desktop.
 * Pairs and connects to EITHER:
 *  - An Unraid / Docker `clipdrop-server`, OR
 *  - Another Windows PC running ClipDrop in Local Server Mode.
 */
export class HubClient extends EventEmitter {
  private serverUrl = "";
  private token = "";
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempt = 0;
  private running = false;
  private connected = false;
  private connectionState: "connected" | "reconnecting" | "offline" = "offline";
  private serverName = "";
  private statusMessage = "Not paired";
  private lastSeq = 0;
  private devices: DeviceInfo[] = [];

  isConnected(): boolean {
    return this.connected;
  }

  getConnectionState(): "connected" | "reconnecting" | "offline" {
    return this.connectionState;
  }

  getServerName(): string {
    if (this.serverName) return this.serverName;
    if (!this.serverUrl) return "";
    try {
      return new URL(this.serverUrl).host;
    } catch {
      return this.serverUrl;
    }
  }

  getStatusMessage(): string {
    return this.statusMessage;
  }

  getDevices(): DeviceInfo[] {
    return [...this.devices];
  }

  static normalizeServerUrl(raw: string): string {
    const trimmed = (raw || "").trim().replace(/\/+$/, "");
    if (!trimmed) return "";
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `http://${trimmed}`;
  }

  async pairWithPin(rawServerUrl: string, rawPin: string): Promise<HubPairResult> {
    const baseUrl = HubClient.normalizeServerUrl(rawServerUrl);
    if (!baseUrl) return { ok: false, error: "Enter a valid Server URL" };
    const pin = (rawPin || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (pin.length !== 6) return { ok: false, error: "Enter a 6-character pairing PIN" };

    try {
      const res = await fetch(`${baseUrl}/api/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        token?: string;
        roomId?: string;
        device?: { id?: string; deviceId?: string };
      };
      if (!res.ok || !data.ok || !data.token) {
        return { ok: false, error: data.error || `Pairing failed (HTTP ${res.status})` };
      }
      return {
        ok: true,
        serverUrl: baseUrl,
        token: data.token,
        roomId: data.roomId || "",
        deviceId: data.device?.id || data.device?.deviceId || "",
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : "Could not reach server",
      };
    }
  }

  start(rawServerUrl: string, token: string, initialLastSeq = 0): void {
    this.stop();
    const baseUrl = HubClient.normalizeServerUrl(rawServerUrl);
    if (!baseUrl || !token) {
      this.statusMessage = "Not paired";
      this.emit("status", false, this.statusMessage);
      return;
    }
    this.serverUrl = baseUrl;
    this.token = token;
    this.lastSeq = Number.isFinite(initialLastSeq) && initialLastSeq >= 0 ? Math.floor(initialLastSeq) : 0;
    this.running = true;
    this.reconnectAttempt = 0;
    this.connectionState = "reconnecting";
    void this.fetchServerName();
    this.connect();
  }

  setLastSeq(seq: number): void {
    if (Number.isFinite(seq) && seq >= 0) {
      this.lastSeq = Math.max(this.lastSeq, Math.floor(seq));
    }
  }

  forceReconnect(): void {
    if (!this.running || !this.serverUrl || !this.token) return;
    this.reconnectAttempt = 0;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.connect();
  }

  private async fetchServerName(): Promise<void> {
    if (!this.serverUrl) return;
    try {
      const res = await fetch(`${this.serverUrl}/api/health`);
      if (!res.ok) return;
      const data = (await res.json().catch(() => ({}))) as { serverName?: string; deviceName?: string };
      const name = (data.serverName || data.deviceName || "").trim();
      if (name) {
        this.serverName = name;
        this.emit("status", this.connected, this.statusMessage);
      }
    } catch {
      // fallback to host from URL
    }
  }

  stop(): void {
    this.running = false;
    this.connected = false;
    this.connectionState = "offline";
    this.serverName = "";
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close(1000, "Client stopped");
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.devices = [];
    this.statusMessage = "Disconnected";
  }

  private connect(): void {
    if (!this.running || !this.serverUrl || !this.token) return;
    if (this.ws) {
      try {
        this.ws.close(1000, "Reconnect");
      } catch {
        // ignore
      }
      this.ws = null;
    }

    const wsUrl =
      this.serverUrl.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:") +
      `/ws?lastSeq=${encodeURIComponent(String(this.lastSeq))}`;
    this.statusMessage = "Connecting…";
    this.emit("status", false, this.statusMessage);

    let sock: WebSocket;
    try {
      sock = new WebSocket(wsUrl);
    } catch (err) {
      this.statusMessage = err instanceof Error ? err.message : "WebSocket error";
      this.scheduleReconnect();
      return;
    }
    this.ws = sock;

    sock.on("open", () => {
      if (this.ws !== sock) return;
      try {
        sock.send(JSON.stringify({ type: "auth", token: this.token, lastSeq: this.lastSeq }));
      } catch {
        // ignore
      }
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (sock.readyState === WebSocket.OPEN) {
          try {
            sock.ping();
          } catch {
            // ignore
          }
        }
      }, 15_000);
    });

    sock.on("message", (raw) => {
      if (this.ws !== sock) return;
      const text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw);
      if (text === "pong") return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === "auth:ok") {
        this.connected = true;
        this.connectionState = "connected";
        this.reconnectAttempt = 0;
        this.statusMessage = `Connected to ${this.serverUrl}`;
        if (Array.isArray(msg.devices)) {
          this.devices = normalizeRemoteDevices(msg.devices);
        }
        this.emit("status", true, this.statusMessage);
        this.emit("presence", this.getDevices());
      } else if (msg.type === "auth:error") {
        this.connected = false;
        this.connectionState = "offline";
        this.statusMessage = String(msg.message || "Authentication rejected");
        this.emit("status", false, this.statusMessage);
      } else if (msg.type === "sync") {
        const latestSeq =
          typeof msg.latestSeq === "number" && Number.isFinite(msg.latestSeq) ? msg.latestSeq : 0;
        const items = Array.isArray(msg.items) ? (msg.items as HubRemoteItem[]) : [];
        const missedItems = Array.isArray(msg.missedItems)
          ? (msg.missedItems as HubRemoteItem[])
          : [];
        this.emit("sync", { latestSeq, items, missedItems } satisfies HubSyncPayload);
      } else if (msg.type === "presence" && Array.isArray(msg.devices)) {
        this.devices = normalizeRemoteDevices(msg.devices);
        this.emit("presence", this.getDevices());
      } else if ((msg.type === "item_added" || msg.type === "item:added") && msg.item) {
        this.emit("item_added", msg.item as HubRemoteItem);
      } else if ((msg.type === "item_deleted" || msg.type === "item:deleted") && Array.isArray(msg.ids)) {
        this.emit(
          "item_deleted",
          msg.ids.filter((x): x is string => typeof x === "string"),
        );
      }
    });

    sock.on("close", () => {
      if (this.ws !== sock) return;
      this.ws = null;
      this.connected = false;
      this.connectionState = this.running ? "reconnecting" : "offline";
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      this.statusMessage = this.running ? "Reconnecting…" : "Server Offline";
      this.emit("status", false, this.statusMessage);
      this.scheduleReconnect();
    });

    sock.on("error", () => {
      // close event handles reconnect
    });
  }

  private scheduleReconnect(): void {
    if (!this.running) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const delay = Math.min(12_000, 800 * Math.pow(2, this.reconnectAttempt++));
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  async sendAck(upToSeq: number, itemIds?: string[]): Promise<void> {
    if (Number.isFinite(upToSeq) && upToSeq >= 0) {
      this.lastSeq = Math.max(this.lastSeq, Math.floor(upToSeq));
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: "ack", upToSeq: this.lastSeq, itemIds }));
        return;
      } catch {
        // fall through to HTTP ack
      }
    }
    if (!this.serverUrl || !this.token) return;
    try {
      await fetch(`${this.serverUrl}/api/history/ack`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ upToSeq: this.lastSeq, itemIds }),
      });
    } catch {
      // ignore network failure
    }
  }

  async fetchThumbnailDataUrl(thumbUrl: string): Promise<string> {
    if (!this.serverUrl || !this.token || !thumbUrl) return "";
    const fullUrl = /^https?:\/\//i.test(thumbUrl)
      ? thumbUrl
      : `${this.serverUrl}${thumbUrl.startsWith("/") ? "" : "/"}${thumbUrl}`;
    try {
      const res = await fetch(fullUrl, {
        headers: { Authorization: `Bearer ${this.token}` },
      });
      if (!res.ok) return "";
      const ct = res.headers.get("content-type") || "image/jpeg";
      const buf = Buffer.from(await res.arrayBuffer());
      return `data:${ct};base64,${buf.toString("base64")}`;
    } catch {
      return "";
    }
  }

  async downloadFileToPath(fileUrl: string, destPath: string): Promise<boolean> {
    if (!this.serverUrl || !this.token || !fileUrl) return false;
    const fullUrl = /^https?:\/\//i.test(fileUrl)
      ? fileUrl
      : `${this.serverUrl}${fileUrl.startsWith("/") ? "" : "/"}${fileUrl}`;
    const res = await fetch(fullUrl, {
      headers: { Authorization: `Bearer ${this.token}` },
    });
    if (!res.ok) return false;
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(destPath, buf);
    return true;
  }

  async uploadFile(
    filePath: string,
    deviceName: string,
    mimeType: string,
    transferId?: string,
    targetDeviceIds?: string[] | null,
  ): Promise<{ ok: boolean; error?: string; dropId?: string }> {
    if (!this.serverUrl || !this.token) return { ok: false, error: "Not connected to hub" };
    try {
      const bytes = fs.readFileSync(filePath);
      const filename = path.basename(filePath);
      const hasTargets = Array.isArray(targetDeviceIds) && targetDeviceIds.length > 0;
      const res = await fetch(`${this.serverUrl}/api/upload`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": mimeType || "application/octet-stream",
          "X-Filename": encodeURIComponent(filename),
          "X-Device-Name": encodeURIComponent(deviceName),
          ...(transferId ? { "X-Transfer-Id": transferId } : {}),
          ...(hasTargets ? { "X-Target-Device-Ids": targetDeviceIds.join(",") } : {}),
        },
        body: bytes,
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; dropId?: string };
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || `Upload failed (HTTP ${res.status})` };
      }
      return { ok: true, dropId: data.dropId };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Upload failed" };
    }
  }

  async uploadText(
    text: string,
    deviceName: string,
    targetDeviceIds?: string[] | null,
  ): Promise<{ ok: boolean; error?: string }> {
    if (!this.serverUrl || !this.token) return { ok: false, error: "Not connected to hub" };
    try {
      const hasTargets = Array.isArray(targetDeviceIds) && targetDeviceIds.length > 0;
      const res = await fetch(`${this.serverUrl}/api/upload`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
          "X-Device-Name": encodeURIComponent(deviceName),
        },
        body: JSON.stringify(hasTargets ? { text, targetDeviceIds } : { text }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) return { ok: false, error: data.error || `HTTP ${res.status}` };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Send failed" };
    }
  }

  async deleteItems(ids: string[]): Promise<void> {
    if (!this.serverUrl || !this.token || ids.length === 0) return;
    try {
      await fetch(`${this.serverUrl}/api/history/bulk-delete`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ids }),
      });
    } catch {
      // ignore network failure on delete sync
    }
  }

  /**
   * Direct `+ Add Device` from Desktop Client Mode:
   * Calls `POST /api/devices` on the connected hub using our paired device token.
   */
  async addDevice(
    name: string,
    type: "iphone" | "desktop" | "android" | "browser" | "shortcut",
  ): Promise<HubAddDeviceResult> {
    if (!this.serverUrl || !this.token) {
      return { ok: false, error: "Connect to a server first" };
    }
    try {
      const res = await fetch(`${this.serverUrl}/api/devices`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name, type }),
      });
      const data = (await res.json().catch(() => ({}))) as HubAddDeviceResult;
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || `Add device failed (HTTP ${res.status})` };
      }
      return data;
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "Could not reach server" };
    }
  }
}

function normalizeRemoteDevices(raw: unknown[]): DeviceInfo[] {
  const out: DeviceInfo[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const r = entry as Record<string, unknown>;
    const deviceId = String(r.deviceId || r.id || "").trim();
    const deviceName = String(r.deviceName || r.name || "Device").trim();
    if (!deviceId) continue;
    const rawType = String(r.role || r.type || "mobile").toLowerCase();
    const role: "desktop" | "mobile" = rawType === "desktop" ? "desktop" : "mobile";
    out.push({
      deviceId,
      deviceName,
      role,
      platform: String(r.platform || r.type || role),
      paused: Boolean(r.paused),
      connectedAt: Number(r.connectedAt || r.createdAt || Date.now()),
      lastSeenAt: Number(r.lastSeenAt || Date.now()),
      online: Boolean(r.online),
    });
  }
  return out;
}
