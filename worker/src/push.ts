/**
 * Zero-dependency Web Push (RFC 8292 VAPID + RFC 8291 aes128gcm)
 * using standard Web Crypto API (`crypto.subtle`) for Cloudflare Workers.
 *
 * Zero hardcoded secrets: VAPID P-256 keys are generated dynamically on first use
 * and persisted inside the room's Durable Object SQLite storage.
 */

export interface StoredVapidKeys {
  publicKeyB64Url: string;
  privateJwk: JsonWebKey;
}

export interface WebPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface WebPushPayload {
  title: string;
  body: string;
  dropId?: string;
  url?: string;
}

export interface WebPushSendResult {
  ok: boolean;
  status: number;
  expired?: boolean;
  error?: string;
}

const enc = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(b64url: string): Uint8Array {
  const norm = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 === 0 ? "" : "=".repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, data);
  return new Uint8Array(sig);
}

/**
 * Generates a fresh ECDSA P-256 VAPID keypair using Web Crypto.
 */
export async function generateVapidKeys(): Promise<StoredVapidKeys> {
  const keyPair = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;

  const rawPub = new Uint8Array(
    (await crypto.subtle.exportKey("raw", keyPair.publicKey)) as ArrayBuffer,
  );
  const privateJwk = (await crypto.subtle.exportKey("jwk", keyPair.privateKey)) as JsonWebKey;

  return {
    publicKeyB64Url: base64UrlEncode(rawPub),
    privateJwk,
  };
}

/**
 * Builds an RFC 8292 `Authorization: vapid t=<jwt>, k=<pub>` header.
 */
async function buildVapidAuthHeader(
  endpoint: string,
  vapid: StoredVapidKeys,
): Promise<string> {
  const aud = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;

  const headerB64 = base64UrlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payloadB64 = base64UrlEncode(
    enc.encode(
      JSON.stringify({
        aud,
        exp,
        sub: "https://github.com/sveininge79/clipdrop",
      }),
    ),
  );
  const signingInput = `${headerB64}.${payloadB64}`;

  const privateKey = await crypto.subtle.importKey(
    "jwk",
    vapid.privateJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );

  // Web Crypto ECDSA sign returns raw IEEE P1363 (r || s) 64 bytes — exact JWS ES256 format.
  const sigBuf = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    enc.encode(signingInput),
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(sigBuf))}`;
  return `vapid t=${jwt}, k=${vapid.publicKeyB64Url}`;
}

/**
 * Encrypts a UTF-8 Web Push payload according to RFC 8291 + RFC 8188 (`aes128gcm`).
 */
export async function encryptWebPushPayload(
  subscription: WebPushSubscription,
  plaintextUtf8: string,
): Promise<Uint8Array> {
  const uaPublic = base64UrlDecode(subscription.keys.p256dh);
  const authSecret = base64UrlDecode(subscription.keys.auth);

  if (uaPublic.byteLength !== 65 || authSecret.byteLength !== 16) {
    throw new Error("Invalid push subscription keys");
  }

  // Generate ephemeral ECDH P-256 keypair for this single push message
  const ephemeral = (await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  )) as CryptoKeyPair;

  const asPublic = new Uint8Array(
    (await crypto.subtle.exportKey("raw", ephemeral.publicKey)) as ArrayBuffer,
  );

  const uaPubKey = await crypto.subtle.importKey(
    "raw",
    uaPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaPubKey } as SubtleCryptoDeriveKeyAlgorithm,
      ephemeral.privateKey,
      256,
    ),
  );

  const salt = crypto.getRandomValues(new Uint8Array(16));

  // RFC 8291 Section 3.3: IKM derivation
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(
    enc.encode("WebPush: info\0"),
    uaPublic,
    asPublic,
    new Uint8Array([1]),
  );
  const ikm = await hmacSha256(prkKey, keyInfo);

  // RFC 8291 Section 3.4 / RFC 8188: CEK & NONCE derivation
  const prk = await hmacSha256(salt, ikm);
  const cekInfo = concatBytes(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1]));
  const cek = (await hmacSha256(prk, cekInfo)).subarray(0, 16);

  const nonceInfo = concatBytes(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1]));
  const nonce = (await hmacSha256(prk, nonceInfo)).subarray(0, 12);

  // RFC 8188: plaintext || 0x02 (final record delimiter)
  const paddedPlaintext = concatBytes(enc.encode(plaintextUtf8), new Uint8Array([2]));

  const aesKey = await crypto.subtle.importKey("raw", cek, { name: "AES-GCM" }, false, ["encrypt"]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, aesKey, paddedPlaintext),
  );

  // RFC 8188 header: salt(16) || rs(4 BE = 4096) || idlen(1 = 65) || asPublic(65)
  const header = new Uint8Array(16 + 4 + 1 + 65);
  header.set(salt, 0);
  const view = new DataView(header.buffer);
  view.setUint32(16, 4096, false);
  header[20] = 65;
  header.set(asPublic, 21);

  return concatBytes(header, ciphertext);
}

export function isValidPushSubscription(raw: unknown): raw is WebPushSubscription {
  if (!raw || typeof raw !== "object") return false;
  const sub = raw as Partial<WebPushSubscription>;
  if (typeof sub.endpoint !== "string" || !sub.endpoint.startsWith("https://")) return false;
  if (!sub.keys || typeof sub.keys.p256dh !== "string" || typeof sub.keys.auth !== "string") {
    return false;
  }
  return sub.keys.p256dh.length >= 60 && sub.keys.auth.length >= 16;
}

/**
 * Sends a single encrypted Web Push notification to the given subscription endpoint.
 */
export async function sendWebPush(
  subscription: WebPushSubscription,
  payload: WebPushPayload,
  vapid: StoredVapidKeys,
): Promise<WebPushSendResult> {
  try {
    const authHeader = await buildVapidAuthHeader(subscription.endpoint, vapid);
    const body = await encryptWebPushPayload(subscription, JSON.stringify(payload));

    const res = await fetch(subscription.endpoint, {
      method: "POST",
      headers: {
        Authorization: authHeader,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: "high",
      },
      body,
    });

    if (res.status === 404 || res.status === 410) {
      return { ok: false, status: res.status, expired: true };
    }
    if (res.ok || res.status === 201 || res.status === 202) {
      return { ok: true, status: res.status };
    }
    const errText = await res.text().catch(() => "");
    return { ok: false, status: res.status, error: errText.slice(0, 160) };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : "Push network error",
    };
  }
}
