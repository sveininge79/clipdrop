import crypto from "node:crypto";
import type http from "node:http";
import os from "node:os";

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const SESSION_COOKIE_NAME = "clipdrop_session";
export const DEVICE_COOKIE_NAME = "clipdrop_device";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

/**
 * Generates a high-entropy, human-readable one-time recovery key
 * formatted as 6 groups of 4 unambiguous chars (e.g. ABCD-EFGH-JKLM-NPQR-STUV-WXYZ).
 */
export function generateRecoveryKey(): string {
  const bytes = crypto.randomBytes(24);
  const groups: string[] = [];
  for (let g = 0; g < 6; g++) {
    let part = "";
    for (let i = 0; i < 4; i++) {
      part += RECOVERY_ALPHABET[bytes[g * 4 + i] % RECOVERY_ALPHABET.length];
    }
    groups.push(part);
  }
  return groups.join("-");
}

export function normalizeRecoveryKey(raw: string): string {
  return String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto
    .scryptSync(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P })
    .toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = (storedHash || "").split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const actual = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    const expected = Buffer.from(expectedHex, "hex");
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a || "", "utf8");
  const bb = Buffer.from(b || "", "utf8");
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export function createSessionToken(userId: string, secret: string): string {
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ u: userId, exp }), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string, secret: string): { userId: string } | null {
  if (!token || !secret) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  if (!timingSafeEqualStr(sig, expectedSig)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      u?: string;
      exp?: number;
    };
    if (!parsed.u || !parsed.exp || parsed.exp <= Date.now()) return null;
    return { userId: parsed.u };
  } catch {
    return null;
  }
}

export function parseCookies(req: http.IncomingMessage): Record<string, string> {
  const header = String(req.headers.cookie || "");
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

/**
 * Tailscale Serve & reverse-proxy aware HTTPS detection.
 * Dynamically sets Secure on cookies ONLY when the request arrived over HTTPS.
 */
export function isHttpsRequest(req: http.IncomingMessage): boolean {
  const fwdProto = String(req.headers["x-forwarded-proto"] || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (fwdProto === "https") return true;
  if (fwdProto === "http") return false;
  return Boolean((req.socket as { encrypted?: boolean }).encrypted);
}

/**
 * Returns the primary non-internal LAN IPv4 address (skipping 127.x, 169.254.x, and Docker 172.17.x).
 */
export function getPrimaryLanIpv4(): string | null {
  const ifaces = os.networkInterfaces();
  const candidates: { addr: string; priority: number }[] = [];
  for (const [name, entries] of Object.entries(ifaces)) {
    if (!entries) continue;
    const lowerName = name.toLowerCase();
    const isDockerLike =
      lowerName.startsWith("docker") ||
      lowerName.startsWith("br-") ||
      lowerName.startsWith("veth");
    for (const info of entries) {
      if (info.family !== "IPv4" || info.internal) continue;
      const addr = info.address;
      if (!addr || addr.startsWith("127.") || addr.startsWith("169.254.") || addr.startsWith("172.17.")) {
        continue;
      }
      let priority = 3;
      if (addr.startsWith("192.168.")) priority = 1;
      else if (addr.startsWith("10.")) priority = 2;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) priority = 2;
      if (isDockerLike) priority += 5;
      candidates.push({ addr, priority });
    }
  }
  candidates.sort((a, b) => a.priority - b.priority);
  return candidates[0]?.addr || null;
}

/**
 * Resolves the external base URL (e.g. https://clipdrop.<tailnet>.ts.net or http://<lan-ip>:47821)
 * from CLIPDROP_PUBLIC_URL / settings.publicUrl -> X-Forwarded-Proto + X-Forwarded-Host -> Host.
 * If Host is localhost / 127.0.0.1 / [::1], automatically substitutes the primary LAN IPv4
 * (skipping 127.x and Docker 172.17.x) so phone QR codes never point to localhost.
 */
export function resolvePublicOrigin(
  req: http.IncomingMessage,
  configuredPublicUrl?: string,
): string {
  const envUrl = (process.env.CLIPDROP_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (envUrl && /^https?:\/\//i.test(envUrl)) return envUrl;

  const cfgUrl = (configuredPublicUrl || "").trim().replace(/\/+$/, "");
  if (cfgUrl && /^https?:\/\//i.test(cfgUrl)) return cfgUrl;

  const proto = isHttpsRequest(req) ? "https" : "http";
  const fwdHost = String(req.headers["x-forwarded-host"] || "")
    .split(",")[0]
    .trim();
  const rawHost = fwdHost || String(req.headers.host || "localhost:47821").trim();

  // Replace loopback hosts with primary LAN IPv4 while preserving the port
  const loopbackMatch = /^(localhost|127\.0\.0\.1|\[::1\])(?::(\d+))?$/i.exec(rawHost);
  if (loopbackMatch) {
    const lanIp = getPrimaryLanIpv4();
    if (lanIp) {
      const portSuffix = loopbackMatch[2] ? `:${loopbackMatch[2]}` : "";
      return `${proto}://${lanIp}${portSuffix}`.replace(/\/+$/, "");
    }
  }

  return `${proto}://${rawHost}`.replace(/\/+$/, "");
}

export function buildCookieHeader(
  name: string,
  value: string,
  opts: { maxAgeSeconds: number; secure: boolean; httpOnly?: boolean },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(opts.maxAgeSeconds))}`,
  ];
  if (opts.httpOnly !== false) parts.push("HttpOnly");
  if (opts.secure) parts.push("Secure");
  return parts.join("; ");
}

export function getClientIp(req: http.IncomingMessage): string {
  const fwd = String(req.headers["x-forwarded-for"] || "")
    .split(",")[0]
    .trim();
  return fwd || req.socket.remoteAddress || "unknown";
}

/**
 * Sliding-window IP rate limiter for POST /api/pair (5 failed attempts per 15 min).
 */
export class PairRateLimiter {
  private readonly failures = new Map<string, number[]>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;

  constructor(maxAttempts = 5, windowMs = 15 * 60_000) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
  }

  isBlocked(ip: string): { blocked: boolean; retryAfterSec: number } {
    const now = Date.now();
    const list = (this.failures.get(ip) || []).filter((t) => now - t < this.windowMs);
    if (list.length === 0) {
      this.failures.delete(ip);
      return { blocked: false, retryAfterSec: 0 };
    }
    this.failures.set(ip, list);
    if (list.length >= this.maxAttempts) {
      const oldest = list[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { blocked: true, retryAfterSec };
    }
    return { blocked: false, retryAfterSec: 0 };
  }

  recordFailure(ip: string): void {
    const now = Date.now();
    const list = (this.failures.get(ip) || []).filter((t) => now - t < this.windowMs);
    list.push(now);
    this.failures.set(ip, list);
  }

  clear(ip: string): void {
    this.failures.delete(ip);
  }
}
