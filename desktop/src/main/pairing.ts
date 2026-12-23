import QRCode from "qrcode";
import type { AppConfig } from "./store";

export interface PairingInfo {
  /** Primary URL used for QR, Home Screen PWA, and Shortcut (customShareUrl > .local > IPv4) */
  activeBaseUrl: string;
  /** Raw LAN IPv4 URL (e.g. http://192.168.1.50:47821) */
  localBaseUrl: string;
  /** Stable mDNS URL (e.g. http://my-pc.local:47821) if available */
  mdnsBaseUrl: string | null;
  pwaUrl: string;
  ipPwaUrl: string;
  pairingCode: string;
  qrDataUrl: string;
  ipQrDataUrl: string;
  shortcutEndpoint: string;
}

export function normalizeBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("URL must start with http:// or https://");
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

export function buildPairingUrl(baseUrl: string, roomId: string, token: string): string {
  const base = normalizeBaseUrl(baseUrl);
  // Use URL hash fragment (#) so the secret token is never logged in server/proxy access logs.
  return `${base}/#room=${encodeURIComponent(roomId)}&token=${encodeURIComponent(token)}`;
}

export function encodePairingCode(baseUrl: string, roomId: string, token: string): string {
  const payload = JSON.stringify({
    r: normalizeBaseUrl(baseUrl),
    i: roomId,
    t: token,
  });
  return `clipdrop:${Buffer.from(payload, "utf8").toString("base64url")}`;
}

export async function generatePairingInfo(
  config: AppConfig,
  localUrl: string,
  mdnsUrl: string | null = null,
): Promise<PairingInfo> {
  const localBaseUrl = normalizeBaseUrl(localUrl);
  const mdnsBaseUrl = mdnsUrl ? normalizeBaseUrl(mdnsUrl) : null;

  let activeBaseUrl = localBaseUrl;
  if (config.customShareUrl && config.customShareUrl.trim().length > 0) {
    try {
      activeBaseUrl = normalizeBaseUrl(config.customShareUrl);
    } catch {
      activeBaseUrl = config.useMdnsHostname !== false && mdnsBaseUrl ? mdnsBaseUrl : localBaseUrl;
    }
  } else if (config.useMdnsHostname !== false && mdnsBaseUrl) {
    activeBaseUrl = mdnsBaseUrl;
  }

  const pwaUrl = buildPairingUrl(activeBaseUrl, config.roomId, config.token);
  const ipPwaUrl = buildPairingUrl(localBaseUrl, config.roomId, config.token);
  const pairingCode = encodePairingCode(activeBaseUrl, config.roomId, config.token);

  const qrOpts = {
    width: 240,
    margin: 2,
    color: {
      dark: "#0b0f17",
      light: "#ffffff",
    },
  };

  const qrDataUrl = await QRCode.toDataURL(pwaUrl, qrOpts);
  const ipQrDataUrl =
    ipPwaUrl === pwaUrl ? qrDataUrl : await QRCode.toDataURL(ipPwaUrl, qrOpts);

  const shortcutEndpoint = `${activeBaseUrl}/api/shortcut?room=${encodeURIComponent(config.roomId)}&token=${encodeURIComponent(config.token)}`;

  return {
    activeBaseUrl,
    localBaseUrl,
    mdnsBaseUrl,
    pwaUrl,
    ipPwaUrl,
    pairingCode,
    qrDataUrl,
    ipQrDataUrl,
    shortcutEndpoint,
  };
}
