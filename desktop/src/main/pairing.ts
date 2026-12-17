import QRCode from "qrcode";
import type { AppConfig } from "./store";

export interface PairingBundle {
  relayUrl: string;
  roomId: string;
  token: string;
}

export interface PairingInfo {
  mode: "hybrid" | "local";
  activeBaseUrl: string;
  localBaseUrl: string;
  pwaUrl: string;
  localPwaUrl: string;
  pairingCode: string;
  qrDataUrl: string;
  localQrDataUrl: string;
  shortcutEndpoint: string;
}

const ROOM_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

export function normalizeRelayUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Relay URL must start with https:// or http://");
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

export function buildPairingUrl(config: Pick<AppConfig, "relayUrl" | "roomId" | "token">): string {
  const base = normalizeRelayUrl(config.relayUrl);
  // Use URL hash fragment (#) so the secret token is never sent in HTTP logs/proxies.
  return `${base}/#room=${encodeURIComponent(config.roomId)}&token=${encodeURIComponent(config.token)}`;
}

export function encodePairingCode(config: Pick<AppConfig, "relayUrl" | "roomId" | "token">): string {
  const payload = JSON.stringify({
    r: normalizeRelayUrl(config.relayUrl),
    i: config.roomId,
    t: config.token,
  });
  return `clipdrop:${Buffer.from(payload, "utf8").toString("base64url")}`;
}

export function parsePairingInput(input: string): PairingBundle {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error("Paste a ClipDrop pairing code or pairing URL");
  }

  // Format 1: clipdrop:<base64url JSON>
  if (trimmed.toLowerCase().startsWith("clipdrop:")) {
    const encoded = trimmed.slice("clipdrop:".length).trim();
    let parsed: { r?: string; i?: string; t?: string };
    try {
      parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as {
        r?: string;
        i?: string;
        t?: string;
      };
    } catch {
      throw new Error("Invalid pairing code format");
    }
    return validateBundle(parsed.r, parsed.i, parsed.t);
  }

  // Format 2: Full pairing URL (https://<relay>/#room=<roomId>&token=<token>)
  try {
    const url = new URL(trimmed);
    const hash = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
    const params = new URLSearchParams(hash || url.search);
    const roomId = params.get("room") ?? undefined;
    const token = params.get("token") ?? undefined;
    const relayUrl = `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
    return validateBundle(relayUrl, roomId, token);
  } catch (err) {
    if (err instanceof Error && err.message.includes("Room")) throw err;
    throw new Error("Unrecognized pairing code. Paste a clipdrop:... code or pairing URL.");
  }
}

function validateBundle(
  relayUrl: string | undefined,
  roomId: string | undefined,
  token: string | undefined,
): PairingBundle {
  if (!relayUrl) throw new Error("Pairing code is missing relay URL");
  const normalizedRelay = normalizeRelayUrl(relayUrl);
  if (!roomId || !ROOM_ID_RE.test(roomId)) {
    throw new Error("Room ID in pairing code is invalid");
  }
  if (!token || token.length < 16 || token.length > 256) {
    throw new Error("Room token in pairing code is invalid");
  }
  return {
    relayUrl: normalizedRelay,
    roomId,
    token,
  };
}

export async function generatePairingInfo(
  config: AppConfig,
  localUrl: string,
): Promise<PairingInfo> {
  const hasCloud = Boolean(config.relayUrl && config.relayUrl.trim().length > 0);
  const localBaseUrl = normalizeRelayUrl(localUrl);
  const activeBaseUrl = hasCloud ? normalizeRelayUrl(config.relayUrl) : localBaseUrl;

  const pwaUrl = buildPairingUrl({
    relayUrl: activeBaseUrl,
    roomId: config.roomId,
    token: config.token,
  });
  const localPwaUrl = buildPairingUrl({
    relayUrl: localBaseUrl,
    roomId: config.roomId,
    token: config.token,
  });
  const pairingCode = encodePairingCode({
    relayUrl: activeBaseUrl,
    roomId: config.roomId,
    token: config.token,
  });

  const qrOptions = {
    width: 220,
    margin: 2,
    color: {
      dark: "#f1f5f9",
      light: "#121722",
    },
  };

  const [qrDataUrl, localQrDataUrl] = await Promise.all([
    QRCode.toDataURL(pwaUrl, qrOptions),
    hasCloud ? QRCode.toDataURL(localPwaUrl, qrOptions) : Promise.resolve(""),
  ]);

  return {
    mode: hasCloud ? "hybrid" : "local",
    activeBaseUrl,
    localBaseUrl,
    pwaUrl,
    localPwaUrl,
    pairingCode,
    qrDataUrl,
    localQrDataUrl: hasCloud ? localQrDataUrl : qrDataUrl,
    shortcutEndpoint: `${activeBaseUrl}/api/drop`,
  };
}
