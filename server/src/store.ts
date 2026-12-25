import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import webPush from "web-push";
import { hashPassword, normalizeRecoveryKey, verifyPassword } from "./auth";
import type {
  DeviceRecord,
  DeviceType,
  HistoryItemRecord,
  PersistedState,
  PublicDeviceDto,
  PublicHistoryItemDto,
  PublicUserDto,
  PushSubscriptionRecord,
  ServerSettings,
  UserRecord,
  UserRole,
} from "./types";

const DEFAULT_MAX_UPLOAD_MB = 250;

export class ServerStore {
  readonly configDir: string;
  readonly mediaDir: string;
  readonly thumbsDir: string;
  readonly tempDir: string;
  private readonly statePath: string;
  private state: PersistedState;
  private stateMtimeMs = 0;
  private writeQueue: Promise<void> = Promise.resolve();

  /** In-memory live presence (never flushed to state.json on heartbeat ticks) */
  private readonly liveDeviceCounts = new Map<string, number>();
  private readonly liveLastSeen = new Map<string, number>();

  constructor(opts?: { configDir?: string; mediaDir?: string }) {
    const isProd = process.env.NODE_ENV === "production";
    this.configDir = path.resolve(
      opts?.configDir || process.env.CLIPDROP_CONFIG_DIR || (isProd ? "/config" : "./data/config"),
    );
    this.mediaDir = path.resolve(
      opts?.mediaDir || process.env.CLIPDROP_MEDIA_DIR || (isProd ? "/media" : "./data/media"),
    );
    this.thumbsDir = path.join(this.configDir, "thumbs");
    this.tempDir = path.join(this.mediaDir, ".tmp");
    this.statePath = path.join(this.configDir, "state.json");

    fs.mkdirSync(this.configDir, { recursive: true });
    fs.mkdirSync(this.mediaDir, { recursive: true });
    fs.mkdirSync(this.thumbsDir, { recursive: true });
    fs.mkdirSync(this.tempDir, { recursive: true });

    this.state = this.loadOrInitState();
  }

  private loadOrInitState(): PersistedState {
    const generatedVapid = webPush.generateVAPIDKeys();
    const fallback: PersistedState = {
      schemaVersion: 1,
      sessionSecret: crypto.randomBytes(32).toString("hex"),
      recoveryKeyHash: null,
      vapidPublicKey: generatedVapid.publicKey,
      vapidPrivateKey: generatedVapid.privateKey,
      userSeqs: {},
      settings: {
        serverName: "ClipDrop Server",
        publicUrl: (process.env.CLIPDROP_PUBLIC_URL || "").trim().replace(/\/+$/, ""),
        retentionDays: 0,
        maxUploadMb: Number(process.env.CLIPDROP_MAX_UPLOAD_MB) || DEFAULT_MAX_UPLOAD_MB,
      },
      users: [],
      devices: [],
      history: [],
    };

    if (!fs.existsSync(this.statePath)) {
      this.writeStateSync(fallback);
      return fallback;
    }

    try {
      const raw = JSON.parse(fs.readFileSync(this.statePath, "utf8")) as Partial<PersistedState>;
      const merged: PersistedState = {
        schemaVersion: 1,
        sessionSecret:
          typeof raw.sessionSecret === "string" && raw.sessionSecret.length >= 32
            ? raw.sessionSecret
            : fallback.sessionSecret,
        recoveryKeyHash:
          typeof raw.recoveryKeyHash === "string" && raw.recoveryKeyHash.startsWith("scrypt:")
            ? raw.recoveryKeyHash
            : null,
        vapidPublicKey:
          typeof raw.vapidPublicKey === "string" && raw.vapidPublicKey.length >= 32
            ? raw.vapidPublicKey
            : fallback.vapidPublicKey,
        vapidPrivateKey:
          typeof raw.vapidPrivateKey === "string" && raw.vapidPrivateKey.length >= 16
            ? raw.vapidPrivateKey
            : fallback.vapidPrivateKey,
        userSeqs:
          raw.userSeqs && typeof raw.userSeqs === "object" && !Array.isArray(raw.userSeqs)
            ? { ...(raw.userSeqs as Record<string, number>) }
            : {},
        settings: {
          serverName: raw.settings?.serverName || fallback.settings.serverName,
          publicUrl: typeof raw.settings?.publicUrl === "string" ? raw.settings.publicUrl.trim() : "",
          retentionDays: Math.max(0, Number(raw.settings?.retentionDays) || 0),
          maxUploadMb: Math.max(
            10,
            Math.min(4096, Number(raw.settings?.maxUploadMb) || fallback.settings.maxUploadMb),
          ),
        },
        users: Array.isArray(raw.users) ? raw.users : [],
        devices: Array.isArray(raw.devices) ? raw.devices : [],
        history: Array.isArray(raw.history) ? raw.history : [],
      };
      // Backfill monotonic seq & deliveredDeviceIds for any pre-v0.3.5 history items
      // Pre-populate deliveredDeviceIds with already-existing paired devices so upgrades
      // don't re-notify old history as "missed".
      let needsMigration = !raw.vapidPublicKey || !raw.vapidPrivateKey || !raw.userSeqs;
      const existingDeviceIdsByUser = new Map<string, string[]>();
      for (const d of merged.devices) {
        if (d.revokedAt) continue;
        const arr = existingDeviceIdsByUser.get(d.userId) || [];
        arr.push(d.id);
        existingDeviceIdsByUser.set(d.userId, arr);
      }
      const byUserAsc = new Map<string, HistoryItemRecord[]>();
      for (const h of merged.history) {
        if (!Array.isArray(h.deliveredDeviceIds)) {
          const seeded = new Set<string>(existingDeviceIdsByUser.get(h.userId) || []);
          if (h.fromDeviceId) seeded.add(h.fromDeviceId);
          h.deliveredDeviceIds = Array.from(seeded);
          needsMigration = true;
        }
        const list = byUserAsc.get(h.userId) || [];
        list.push(h);
        byUserAsc.set(h.userId, list);
      }
      for (const [uid, list] of byUserAsc) {
        list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        let maxSeq = Math.max(0, Number(merged.userSeqs[uid]) || 0);
        for (const h of list) {
          if (typeof h.seq === "number" && h.seq > 0) {
            if (h.seq > maxSeq) maxSeq = h.seq;
          }
        }
        for (const h of list) {
          if (typeof h.seq !== "number" || h.seq <= 0) {
            maxSeq += 1;
            h.seq = maxSeq;
            needsMigration = true;
          }
        }
        if ((merged.userSeqs[uid] || 0) < maxSeq) {
          merged.userSeqs[uid] = maxSeq;
          needsMigration = true;
        }
      }
      if (needsMigration) {
        this.writeStateSync(merged);
      } else {
        this.stateMtimeMs = this.readStateMtimeMs();
      }
      return merged;
    } catch {
      this.writeStateSync(fallback);
      return fallback;
    }
  }

  private readStateMtimeMs(): number {
    try {
      return fs.statSync(this.statePath).mtimeMs;
    } catch {
      return 0;
    }
  }

  /**
   * Picks up external state.json edits (such as `clipdrop-reset-password` run in the container console)
   * immediately without requiring a container restart.
   */
  reloadIfChangedOnDisk(): void {
    const diskMtime = this.readStateMtimeMs();
    if (!diskMtime || diskMtime <= this.stateMtimeMs) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.statePath, "utf8")) as Partial<PersistedState>;
      if (typeof raw.sessionSecret === "string" && raw.sessionSecret.length >= 32) {
        this.state.sessionSecret = raw.sessionSecret;
      }
      if (raw.recoveryKeyHash !== undefined) {
        this.state.recoveryKeyHash =
          typeof raw.recoveryKeyHash === "string" && raw.recoveryKeyHash.startsWith("scrypt:")
            ? raw.recoveryKeyHash
            : null;
      }
      if (Array.isArray(raw.users)) this.state.users = raw.users;
      if (Array.isArray(raw.devices)) this.state.devices = raw.devices;
      if (Array.isArray(raw.history)) this.state.history = raw.history;
      this.stateMtimeMs = diskMtime;
    } catch {
      // ignore transient read errors during concurrent atomic rename
    }
  }

  private writeStateSync(snapshot: PersistedState): void {
    const tmpPath = `${this.statePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot, null, 2), "utf8");
    fs.renameSync(tmpPath, this.statePath);
    this.stateMtimeMs = this.readStateMtimeMs();
  }

  /** Serialized promise queue + atomic temp-file rename so concurrent mutations never corrupt state.json */
  private scheduleSave(): Promise<void> {
    const serialized = JSON.stringify(this.state, null, 2);
    const tmpPath = `${this.statePath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    this.writeQueue = this.writeQueue
      .then(async () => {
        await fs.promises.writeFile(tmpPath, serialized, "utf8");
        await fs.promises.rename(tmpPath, this.statePath);
        this.stateMtimeMs = this.readStateMtimeMs();
      })
      .catch(() => {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
      });
    return this.writeQueue;
  }

  async flush(): Promise<void> {
    await this.writeQueue;
  }

  // -------------------------------------------------------------------------
  // In-memory live presence (zero disk writes on heartbeat ticks)
  // -------------------------------------------------------------------------

  markDeviceConnected(deviceId: string): void {
    this.liveDeviceCounts.set(deviceId, (this.liveDeviceCounts.get(deviceId) || 0) + 1);
    this.liveLastSeen.set(deviceId, Date.now());
  }

  markDeviceDisconnected(deviceId: string): void {
    const cur = this.liveDeviceCounts.get(deviceId) || 0;
    if (cur <= 1) this.liveDeviceCounts.delete(deviceId);
    else this.liveDeviceCounts.set(deviceId, cur - 1);
    this.liveLastSeen.set(deviceId, Date.now());
  }

  touchDeviceInMemory(deviceId: string): void {
    this.liveLastSeen.set(deviceId, Date.now());
  }

  isDeviceOnline(deviceId: string): boolean {
    return (this.liveDeviceCounts.get(deviceId) || 0) > 0;
  }

  getDeviceLastSeen(device: DeviceRecord): number {
    return Math.max(device.lastSeenAt || 0, this.liveLastSeen.get(device.id) || 0);
  }

  // -------------------------------------------------------------------------
  // Settings & Secrets
  // -------------------------------------------------------------------------

  getVapidKeys(): { publicKey: string; privateKey: string } {
    if (!this.state.vapidPublicKey || !this.state.vapidPrivateKey) {
      const fresh = webPush.generateVAPIDKeys();
      this.state.vapidPublicKey = fresh.publicKey;
      this.state.vapidPrivateKey = fresh.privateKey;
      this.writeStateSync(this.state);
    }
    return {
      publicKey: this.state.vapidPublicKey,
      privateKey: this.state.vapidPrivateKey,
    };
  }

  async setDevicePushSubscription(
    userId: string,
    deviceId: string,
    subscription: PushSubscriptionRecord | null,
  ): Promise<boolean> {
    const dev = this.state.devices.find(
      (d) => d.id === deviceId && d.userId === userId && !d.revokedAt,
    );
    if (!dev) return false;
    dev.pushSubscription = subscription;
    await this.scheduleSave();
    return true;
  }

  getPushTargetsForUser(
    userId: string,
    excludeDeviceId?: string,
    targetDeviceIds?: string[] | null,
  ): Array<{ deviceId: string; subscription: PushSubscriptionRecord }> {
    const allowedSet =
      Array.isArray(targetDeviceIds) && targetDeviceIds.length > 0
        ? new Set(targetDeviceIds)
        : null;
    const out: Array<{ deviceId: string; subscription: PushSubscriptionRecord }> = [];
    for (const d of this.state.devices) {
      if (d.userId !== userId || d.revokedAt) continue;
      if (excludeDeviceId && d.id === excludeDeviceId) continue;
      if (allowedSet && !allowedSet.has(d.id)) continue;
      if (d.pushSubscription?.endpoint && d.pushSubscription?.keys?.p256dh && d.pushSubscription?.keys?.auth) {
        out.push({ deviceId: d.id, subscription: d.pushSubscription });
      }
    }
    return out;
  }

  getSessionSecret(): string {
    this.reloadIfChangedOnDisk();
    return this.state.sessionSecret;
  }

  async rotateSessionSecret(): Promise<void> {
    this.state.sessionSecret = crypto.randomBytes(32).toString("hex");
    await this.scheduleSave();
  }

  hasRecoveryKey(): boolean {
    this.reloadIfChangedOnDisk();
    return Boolean(this.state.recoveryKeyHash);
  }

  async setRecoveryKey(plainRecoveryKey: string): Promise<void> {
    const norm = normalizeRecoveryKey(plainRecoveryKey);
    this.state.recoveryKeyHash = hashPassword(norm);
    await this.scheduleSave();
  }

  verifyRecoveryKey(rawKey: string): boolean {
    this.reloadIfChangedOnDisk();
    if (!this.state.recoveryKeyHash) return false;
    const norm = normalizeRecoveryKey(rawKey);
    if (norm.length < 16) return false;
    return verifyPassword(norm, this.state.recoveryKeyHash);
  }

  isSetupRequired(): boolean {
    return this.state.users.length === 0;
  }

  getSettings(): ServerSettings {
    return { ...this.state.settings };
  }

  async updateSettings(patch: Partial<ServerSettings>): Promise<ServerSettings> {
    if (typeof patch.serverName === "string" && patch.serverName.trim()) {
      this.state.settings.serverName = patch.serverName.trim().slice(0, 64);
    }
    if (typeof patch.publicUrl === "string") {
      this.state.settings.publicUrl = patch.publicUrl.trim().replace(/\/+$/, "");
    }
    if (typeof patch.retentionDays === "number" && Number.isFinite(patch.retentionDays)) {
      this.state.settings.retentionDays = Math.max(0, Math.min(3650, Math.round(patch.retentionDays)));
    }
    if (typeof patch.maxUploadMb === "number" && Number.isFinite(patch.maxUploadMb)) {
      this.state.settings.maxUploadMb = Math.max(10, Math.min(4096, Math.round(patch.maxUploadMb)));
    }
    await this.scheduleSave();
    return this.getSettings();
  }

  // -------------------------------------------------------------------------
  // Users
  // -------------------------------------------------------------------------

  getUsers(): UserRecord[] {
    return [...this.state.users];
  }

  findUserById(id: string): UserRecord | undefined {
    this.reloadIfChangedOnDisk();
    return this.state.users.find((u) => u.id === id);
  }

  findUserByUsername(username: string): UserRecord | undefined {
    this.reloadIfChangedOnDisk();
    const norm = username.trim().toLowerCase();
    return this.state.users.find((u) => u.username.toLowerCase() === norm);
  }

  getUserStorageUsedBytes(userId: string): number {
    let total = 0;
    for (const item of this.state.history) {
      if (item.userId === userId && item.kind !== "text") {
        total += item.byteLength || 0;
      }
    }
    return total;
  }

  toPublicUser(u: UserRecord): PublicUserDto {
    const items = this.state.history.filter((h) => h.userId === u.id);
    const devices = this.state.devices.filter((d) => d.userId === u.id && !d.revokedAt);
    return {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      disabled: u.disabled,
      quotaMb: u.quotaMb,
      roomId: u.roomId,
      storageUsedBytes: this.getUserStorageUsedBytes(u.id),
      deviceCount: devices.length,
      itemCount: items.length,
      createdAt: u.createdAt,
    };
  }

  async createUser(input: {
    username: string;
    displayName?: string;
    password: string;
    role: UserRole;
    quotaMb?: number | null;
  }): Promise<UserRecord> {
    const cleanUsername = input.username.trim().toLowerCase();
    if (!/^[a-z0-9._-]{2,32}$/.test(cleanUsername)) {
      throw new Error("Username must be 2–32 chars (letters, numbers, ., _, -)");
    }
    if (this.findUserByUsername(cleanUsername)) {
      throw new Error("Username already exists");
    }
    if (!input.password || input.password.length < 6) {
      throw new Error("Password must be at least 6 characters");
    }
    const quota =
      input.quotaMb !== undefined && input.quotaMb !== null && Number(input.quotaMb) > 0
        ? Math.round(Number(input.quotaMb))
        : null;

    const user: UserRecord = {
      id: `usr_${crypto.randomBytes(6).toString("hex")}`,
      username: cleanUsername,
      displayName: (input.displayName || cleanUsername).trim().slice(0, 48),
      role: input.role,
      passwordHash: hashPassword(input.password),
      disabled: false,
      quotaMb: quota,
      roomId: `room_${crypto.randomBytes(8).toString("hex")}`,
      createdAt: Date.now(),
    };
    this.state.users.push(user);
    fs.mkdirSync(this.getUserMediaDir(user.id), { recursive: true });
    fs.mkdirSync(this.getUserThumbsDir(user.id), { recursive: true });
    await this.scheduleSave();
    return user;
  }

  async updateUser(
    userId: string,
    patch: {
      displayName?: string;
      password?: string;
      disabled?: boolean;
      quotaMb?: number | null;
      role?: UserRole;
    },
  ): Promise<UserRecord | null> {
    const u = this.findUserById(userId);
    if (!u) return null;
    if (typeof patch.displayName === "string" && patch.displayName.trim()) {
      u.displayName = patch.displayName.trim().slice(0, 48);
    }
    if (typeof patch.password === "string" && patch.password.length > 0) {
      if (patch.password.length < 6) throw new Error("Password must be at least 6 characters");
      u.passwordHash = hashPassword(patch.password);
    }
    if (typeof patch.disabled === "boolean") {
      u.disabled = patch.disabled;
    }
    if (patch.quotaMb !== undefined) {
      u.quotaMb = patch.quotaMb && Number(patch.quotaMb) > 0 ? Math.round(Number(patch.quotaMb)) : null;
    }
    if (patch.role === "admin" || patch.role === "user") {
      u.role = patch.role;
    }
    await this.scheduleSave();
    return u;
  }

  async deleteUser(userId: string): Promise<boolean> {
    const idx = this.state.users.findIndex((u) => u.id === userId);
    if (idx < 0) return false;
    // Physically delete user's media & thumbnails
    const userItems = this.state.history.filter((h) => h.userId === userId);
    for (const it of userItems) {
      this.unlinkItemFiles(it);
    }
    this.state.history = this.state.history.filter((h) => h.userId !== userId);
    this.state.devices = this.state.devices.filter((d) => d.userId !== userId);
    this.state.users.splice(idx, 1);
    try {
      fs.rmSync(this.getUserMediaDir(userId), { recursive: true, force: true });
      fs.rmSync(this.getUserThumbsDir(userId), { recursive: true, force: true });
    } catch {
      // ignore
    }
    await this.scheduleSave();
    return true;
  }

  // -------------------------------------------------------------------------
  // Devices
  // -------------------------------------------------------------------------

  getDevicesForUser(userId: string): DeviceRecord[] {
    return this.state.devices.filter((d) => d.userId === userId && !d.revokedAt);
  }

  toPublicDevice(d: DeviceRecord): PublicDeviceDto {
    return {
      id: d.id,
      userId: d.userId,
      name: d.name,
      type: d.type,
      online: this.isDeviceOnline(d.id),
      lastSeenAt: this.getDeviceLastSeen(d),
      createdAt: d.createdAt,
    };
  }

  findActiveDeviceByToken(token: string): DeviceRecord | undefined {
    if (!token) return undefined;
    const tBuf = Buffer.from(token, "utf8");
    for (const d of this.state.devices) {
      if (d.revokedAt) continue;
      const dBuf = Buffer.from(d.token, "utf8");
      if (dBuf.length === tBuf.length && crypto.timingSafeEqual(dBuf, tBuf)) {
        return d;
      }
    }
    return undefined;
  }

  findDeviceById(deviceId: string): DeviceRecord | undefined {
    return this.state.devices.find((d) => d.id === deviceId && !d.revokedAt);
  }

  async createDevice(userId: string, name: string, type: DeviceType): Promise<DeviceRecord> {
    const dev: DeviceRecord = {
      id: `dev_${crypto.randomBytes(6).toString("hex")}`,
      userId,
      name: (name || "My Device").trim().slice(0, 48),
      type,
      token: crypto.randomBytes(24).toString("base64url"),
      createdAt: Date.now(),
      lastSeenAt: Date.now(),
      revokedAt: null,
    };
    this.state.devices.push(dev);
    await this.scheduleSave();
    return dev;
  }

  async renameDevice(userId: string, deviceId: string, name: string): Promise<DeviceRecord | null> {
    const dev = this.state.devices.find((d) => d.id === deviceId && d.userId === userId && !d.revokedAt);
    if (!dev) return null;
    dev.name = name.trim().slice(0, 48) || dev.name;
    await this.scheduleSave();
    return dev;
  }

  async revokeDevice(userId: string, deviceId: string): Promise<boolean> {
    const dev = this.state.devices.find((d) => d.id === deviceId && d.userId === userId && !d.revokedAt);
    if (!dev) return false;
    dev.revokedAt = Date.now();
    this.liveDeviceCounts.delete(deviceId);
    await this.scheduleSave();
    return true;
  }

  // -------------------------------------------------------------------------
  // History & Split Media/Thumb Storage
  // -------------------------------------------------------------------------

  getUserMediaDir(userId: string): string {
    return path.join(this.mediaDir, sanitizePathSegment(userId));
  }

  getUserThumbsDir(userId: string): string {
    return path.join(this.thumbsDir, sanitizePathSegment(userId));
  }

  resolveMediaAbsPath(relPath: string): string | null {
    if (!relPath) return null;
    const abs = path.resolve(this.mediaDir, relPath);
    if (!abs.startsWith(this.mediaDir)) return null;
    return abs;
  }

  resolveThumbAbsPath(relPath: string): string | null {
    if (!relPath) return null;
    const abs = path.resolve(this.thumbsDir, relPath);
    if (!abs.startsWith(this.thumbsDir)) return null;
    return abs;
  }

  nextSeqForUser(userId: string): number {
    const cur = Math.max(0, Number(this.state.userSeqs[userId]) || 0);
    const next = cur + 1;
    this.state.userSeqs[userId] = next;
    return next;
  }

  getLatestSeqForUser(userId: string): number {
    let maxSeq = Math.max(0, Number(this.state.userSeqs[userId]) || 0);
    for (const h of this.state.history) {
      if (h.userId === userId && (h.seq || 0) > maxSeq) maxSeq = h.seq;
    }
    return maxSeq;
  }

  isItemVisibleToDevice(item: HistoryItemRecord, deviceId?: string | null): boolean {
    if (!item.targetDeviceIds || item.targetDeviceIds.length === 0) return true;
    if (!deviceId) return true;
    return item.fromDeviceId === deviceId || item.targetDeviceIds.includes(deviceId);
  }

  getActiveItemIdsForUser(userId: string, deviceId?: string | null): string[] {
    return this.state.history
      .filter((h) => h.userId === userId && this.isItemVisibleToDevice(h, deviceId))
      .map((h) => h.id);
  }

  getHistoryForUser(
    userId: string,
    opts?: { since?: number; sinceSeq?: number; limit?: number; deviceId?: string | null },
  ): HistoryItemRecord[] {
    let items = this.state.history.filter(
      (h) => h.userId === userId && this.isItemVisibleToDevice(h, opts?.deviceId),
    );
    if (opts?.sinceSeq !== undefined && Number.isFinite(opts.sinceSeq) && opts.sinceSeq >= 0) {
      items = items.filter((h) => (h.seq || 0) > opts.sinceSeq!);
      items.sort((a, b) => (a.seq || 0) - (b.seq || 0));
      const limit = Math.max(1, Math.min(500, opts?.limit || 200));
      return items.slice(0, limit);
    }
    if (opts?.since && opts.since > 0) {
      items = items.filter((h) => h.createdAt > opts.since!);
    }
    items.sort((a, b) => (b.seq || 0) - (a.seq || 0) || b.createdAt - a.createdAt);
    const limit = Math.max(1, Math.min(500, opts?.limit || 100));
    return items.slice(0, limit);
  }

  getMissedItemsForDevice(
    userId: string,
    deviceId: string | null,
    lastSeq: number,
  ): HistoryItemRecord[] {
    const safeLastSeq = Number.isFinite(lastSeq) && lastSeq >= 0 ? lastSeq : 0;
    const missed = this.state.history.filter((h) => {
      if (h.userId !== userId) return false;
      if (!this.isItemVisibleToDevice(h, deviceId)) return false;
      if (deviceId && h.fromDeviceId === deviceId) return false;
      const beyondSeq = (h.seq || 0) > safeLastSeq;
      const notDelivered = Boolean(deviceId && !h.deliveredDeviceIds?.includes(deviceId));
      return beyondSeq || notDelivered;
    });
    missed.sort((a, b) => (a.seq || 0) - (b.seq || 0));
    return missed;
  }

  async ackHistoryForDevice(
    userId: string,
    deviceId: string,
    opts: { upToSeq?: number; itemIds?: string[] },
  ): Promise<number> {
    if (!deviceId) return 0;
    const upToSeq =
      opts.upToSeq !== undefined && Number.isFinite(opts.upToSeq) ? opts.upToSeq : undefined;
    const idSet = Array.isArray(opts.itemIds) && opts.itemIds.length > 0 ? new Set(opts.itemIds) : null;
    let acked = 0;
    for (const h of this.state.history) {
      if (h.userId !== userId) continue;
      const matchesSeq = upToSeq !== undefined && (h.seq || 0) <= upToSeq;
      const matchesId = Boolean(idSet && idSet.has(h.id));
      if (!matchesSeq && !matchesId) continue;
      if (!Array.isArray(h.deliveredDeviceIds)) h.deliveredDeviceIds = [];
      if (!h.deliveredDeviceIds.includes(deviceId)) {
        h.deliveredDeviceIds.push(deviceId);
        acked += 1;
      }
    }
    if (acked > 0) {
      await this.scheduleSave();
    }
    return acked;
  }

  findHistoryItem(itemId: string): HistoryItemRecord | undefined {
    return this.state.history.find((h) => h.id === itemId);
  }

  findHistoryByTransferId(userId: string, transferId: string): HistoryItemRecord | undefined {
    if (!transferId) return undefined;
    return this.state.history.find(
      (h) => h.userId === userId && (h.transferId === transferId || h.id === transferId),
    );
  }

  toPublicItem(item: HistoryItemRecord): PublicHistoryItemDto {
    return {
      id: item.id,
      seq: item.seq || 0,
      transferId: item.transferId,
      kind: item.kind,
      filename: item.filename,
      mimeType: item.mimeType,
      byteLength: item.byteLength,
      sha256: item.sha256,
      textContent:
        typeof item.textContent === "string" ? item.textContent.slice(0, 65536) : undefined,
      fromDeviceId: item.fromDeviceId,
      fromDeviceName: item.fromDeviceName,
      targetDeviceIds: item.targetDeviceIds && item.targetDeviceIds.length > 0 ? [...item.targetDeviceIds] : null,
      targetDeviceNames: item.targetDeviceNames && item.targetDeviceNames.length > 0 ? [...item.targetDeviceNames] : [],
      fileUrl: item.kind === "text" ? "" : `/api/files/${encodeURIComponent(item.id)}`,
      thumbUrl: item.thumbRelPath
        ? `/api/thumbs/${encodeURIComponent(item.id)}`
        : item.kind === "image"
          ? `/api/files/${encodeURIComponent(item.id)}`
          : "",
      createdAt: item.createdAt,
    };
  }

  async addHistoryItem(item: HistoryItemRecord): Promise<HistoryItemRecord> {
    this.state.history.unshift(item);
    await this.scheduleSave();
    return item;
  }

  private unlinkItemFiles(item: HistoryItemRecord): void {
    const mediaAbs = this.resolveMediaAbsPath(item.mediaRelPath);
    if (mediaAbs) {
      try {
        if (fs.existsSync(mediaAbs)) fs.unlinkSync(mediaAbs);
      } catch {
        // ignore
      }
    }
    const thumbAbs = this.resolveThumbAbsPath(item.thumbRelPath);
    if (thumbAbs) {
      try {
        if (fs.existsSync(thumbAbs)) fs.unlinkSync(thumbAbs);
      } catch {
        // ignore
      }
    }
  }

  /**
   * Verifies ownership, physically removes the original file from CLIPDROP_MEDIA_DIR
   * and thumbnail from CLIPDROP_CONFIG_DIR, and persists state.json.
   */
  async deleteHistoryItemsForUser(userId: string, ids: string[]): Promise<string[]> {
    const idSet = new Set(ids);
    const removedIds: string[] = [];
    const remaining: HistoryItemRecord[] = [];
    for (const item of this.state.history) {
      if (item.userId === userId && idSet.has(item.id)) {
        this.unlinkItemFiles(item);
        removedIds.push(item.id);
      } else {
        remaining.push(item);
      }
    }
    if (removedIds.length > 0) {
      this.state.history = remaining;
      await this.scheduleSave();
    }
    return removedIds;
  }

  async runRetentionCleanup(): Promise<number> {
    const days = this.state.settings.retentionDays;
    if (!days || days <= 0) return 0;
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const remaining: HistoryItemRecord[] = [];
    let removed = 0;
    for (const item of this.state.history) {
      if (item.createdAt < cutoff) {
        this.unlinkItemFiles(item);
        removed++;
      } else {
        remaining.push(item);
      }
    }
    if (removed > 0) {
      this.state.history = remaining;
      await this.scheduleSave();
    }
    return removed;
  }
}

function sanitizePathSegment(s: string): string {
  return s.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "default";
}
