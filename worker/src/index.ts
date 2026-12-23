import { isValidRoomId, isValidToken } from "./protocol";
import { PWA_HTML, PWA_ICON_SVG, PWA_MANIFEST_JSON, PWA_SW_JS } from "./pwa";
import {
  APPLE_TOUCH_ICON_B64,
  FAVICON_ICO_B64,
  ICON_192_B64,
  ICON_512_B64,
  base64ToUint8Array,
} from "./pwa/assets";
import { APP_VERSION } from "./version";
export { RoomDO } from "./room-do";

const PIN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 unambiguous chars
const PIN_TTL_MS = 5 * 60_000;

function generateSixCharPin(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += PIN_ALPHABET[bytes[i] % PIN_ALPHABET.length];
  }
  return out;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, X-Room-Id, X-Target-Device, X-Device-Id, X-Device-Name, X-Source, X-Filename, X-Batch-Id, X-Batch-Index, X-Batch-Total, X-Transport-Note, X-Transfer-Id, X-Original-Size, X-Image-Resized",
  "Access-Control-Expose-Headers": "X-Transfer-Id, X-Transport-Note, X-Original-Size, X-Image-Resized",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // Health check
    if (request.method === "GET" && url.pathname === "/health") {
      return withCors(
        Response.json({
          ok: true,
          service: "clipdrop-relay",
          version: APP_VERSION,
          timestamp: Date.now(),
        }),
      );
    }

    // WebSocket relay endpoint: GET /ws?room=<roomId>
    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return withCors(
          Response.json({ ok: false, error: "Expected WebSocket upgrade" }, { status: 426 }),
        );
      }

      const roomId = url.searchParams.get("room");
      if (!isValidRoomId(roomId)) {
        return withCors(
          Response.json(
            { ok: false, error: "Valid room query parameter (8..64 URL-safe chars) required" },
            { status: 400 },
          ),
        );
      }

      const stub = env.CLIPDROP_ROOM.getByName(roomId);
      return stub.fetch(request);
    }

    // iOS Shortcut & Direct HTTP Drop endpoint:
    //   POST /api/drop (with X-Room-Id header or ?room=<roomId>)
    //   POST /api/rooms/<roomId>/drop
    if (request.method === "POST" && url.pathname === "/api/drop") {
      const roomId =
        request.headers.get("X-Room-Id")?.trim() || url.searchParams.get("room")?.trim();
      if (!isValidRoomId(roomId)) {
        return withCors(
          Response.json(
            { ok: false, error: "Valid X-Room-Id header or ?room= parameter required" },
            { status: 400 },
          ),
        );
      }

      const stub = env.CLIPDROP_ROOM.getByName(roomId);
      return withCors(await stub.fetch(request));
    }

    // Authenticated Cloud Room History list (GET /api/history) & HTTP drop ACK (POST /api/drop/ack)
    if (
      (request.method === "GET" && url.pathname === "/api/history") ||
      (request.method === "POST" && url.pathname === "/api/drop/ack")
    ) {
      const roomId =
        request.headers.get("X-Room-Id")?.trim() || url.searchParams.get("room")?.trim();
      if (!isValidRoomId(roomId)) {
        return withCors(
          Response.json(
            { ok: false, error: "Valid X-Room-Id header or ?room= parameter required" },
            { status: 400 },
          ),
        );
      }
      const stub = env.CLIPDROP_ROOM.getByName(roomId);
      return withCors(await stub.fetch(request));
    }

    // Authenticated Cloud Room History cached blob download: GET /api/history/<dropId>
    const historyBlobRoute = /^\/api\/history\/([a-zA-Z0-9_-]{4,80})$/.exec(url.pathname);
    if (request.method === "GET" && historyBlobRoute) {
      const roomId =
        request.headers.get("X-Room-Id")?.trim() || url.searchParams.get("room")?.trim();
      if (!isValidRoomId(roomId)) {
        return withCors(
          Response.json(
            { ok: false, error: "Valid X-Room-Id header or ?room= parameter required" },
            { status: 400 },
          ),
        );
      }
      const stub = env.CLIPDROP_ROOM.getByName(roomId);
      return withCors(await stub.fetch(request));
    }

    // Authenticated Web Push VAPID public key, Push subscription, Test Push, & Forget Device endpoints
    if (
      (request.method === "GET" && url.pathname === "/api/push/vapid-public-key") ||
      (request.method === "POST" && url.pathname === "/api/push/subscribe") ||
      (request.method === "POST" && url.pathname === "/api/push/test") ||
      (request.method === "POST" && url.pathname === "/api/devices/forget")
    ) {
      const roomId =
        request.headers.get("X-Room-Id")?.trim() || url.searchParams.get("room")?.trim();
      if (!isValidRoomId(roomId)) {
        return withCors(
          Response.json(
            { ok: false, error: "Valid X-Room-Id header or ?room= parameter required" },
            { status: 400 },
          ),
        );
      }
      const stub = env.CLIPDROP_ROOM.getByName(roomId);
      return withCors(await stub.fetch(request));
    }

    // Temporary 6-character pairing PIN creation (valid 5 minutes, one-time use)
    if (request.method === "POST" && url.pathname === "/api/pin") {
      const roomId = request.headers.get("X-Room-Id")?.trim();
      const auth = request.headers.get("Authorization")?.trim() || "";
      const match = /^Bearer\s+(.+)$/i.exec(auth);
      const token = match ? match[1].trim() : null;

      if (!isValidRoomId(roomId) || !isValidToken(token)) {
        return withCors(
          Response.json({ ok: false, error: "Valid X-Room-Id and Bearer token required" }, { status: 401 }),
        );
      }

      // Verify token against the room DO
      const roomStub = env.CLIPDROP_ROOM.getByName(roomId);
      const verifyRes = await roomStub.fetch(
        new Request("https://internal/status", {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      if (!verifyRes.ok) {
        return withCors(Response.json({ ok: false, error: "Unauthorized" }, { status: 403 }));
      }

      const pin = generateSixCharPin();
      const expiresAt = Date.now() + PIN_TTL_MS;
      const pinStub = env.CLIPDROP_ROOM.getByName(`__pin_${pin}`);
      await pinStub.fetch(
        new Request("https://internal/pin/store", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ roomId, token, expiresAt }),
        }),
      );

      return withCors(
        Response.json({
          ok: true,
          pin,
          expiresAt,
          expiresInSeconds: Math.round(PIN_TTL_MS / 1000),
        }),
      );
    }

    // Claim a 6-character pairing PIN from iPhone or a 2nd PC
    if (request.method === "POST" && url.pathname === "/api/pin/claim") {
      let body: { pin?: string };
      try {
        body = (await request.json()) as { pin?: string };
      } catch {
        return withCors(Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 }));
      }
      const normalized = (body.pin || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (normalized.length !== 6) {
        return withCors(Response.json({ ok: false, error: "Enter a 6-character PIN" }, { status: 400 }));
      }
      const pinStub = env.CLIPDROP_ROOM.getByName(`__pin_${normalized}`);
      const claimRes = await pinStub.fetch(
        new Request("https://internal/pin/claim", { method: "POST" }),
      );
      return withCors(claimRes);
    }

    const roomRouteMatch = /^\/api\/rooms\/([a-zA-Z0-9_-]{8,64})\/(drop|status)$/.exec(
      url.pathname,
    );
    if (roomRouteMatch) {
      const [, roomId] = roomRouteMatch;
      const stub = env.CLIPDROP_ROOM.getByName(roomId);
      return withCors(await stub.fetch(request));
    }

    // Self-contained Mobile PWA routes
    if (request.method === "GET" && url.pathname === "/") {
      return new Response(PWA_HTML, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    if (
      request.method === "GET" &&
      (url.pathname === "/manifest.webmanifest" || url.pathname === "/manifest.json")
    ) {
      return new Response(PWA_MANIFEST_JSON, {
        status: 200,
        headers: {
          "Content-Type": "application/manifest+json; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }

    if (request.method === "GET" && url.pathname === "/sw.js") {
      return new Response(PWA_SW_JS, {
        status: 200,
        headers: {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "no-cache",
          "Service-Worker-Allowed": "/",
        },
      });
    }

    if (request.method === "GET" && url.pathname === "/icon-512.png") {
      return new Response(base64ToUint8Array(ICON_512_B64), {
        status: 200,
        headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
      });
    }

    if (request.method === "GET" && url.pathname === "/icon-192.png") {
      return new Response(base64ToUint8Array(ICON_192_B64), {
        status: 200,
        headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
      });
    }

    if (request.method === "GET" && url.pathname === "/apple-touch-icon.png") {
      return new Response(base64ToUint8Array(APPLE_TOUCH_ICON_B64), {
        status: 200,
        headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
      });
    }

    if (request.method === "GET" && url.pathname === "/favicon.ico") {
      return new Response(base64ToUint8Array(FAVICON_ICO_B64), {
        status: 200,
        headers: { "Content-Type": "image/x-icon", "Cache-Control": "public, max-age=86400" },
      });
    }

    if (request.method === "GET" && url.pathname === "/icon.svg") {
      return new Response(PWA_ICON_SVG, {
        status: 200,
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=86400",
        },
      });
    }

    return withCors(Response.json({ ok: false, error: "Not found" }, { status: 404 }));
  },
} satisfies ExportedHandler<Env>;
