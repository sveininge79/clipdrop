import { isValidRoomId } from "./protocol";
import { PWA_HTML, PWA_ICON_SVG, PWA_MANIFEST_JSON } from "./pwa";
export { RoomDO } from "./room-do";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, X-Room-Id, X-Target-Device, X-Device-Name, X-Filename, X-Batch-Id, X-Batch-Index, X-Batch-Total",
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

    if (request.method === "GET" && url.pathname === "/manifest.webmanifest") {
      return new Response(PWA_MANIFEST_JSON, {
        status: 200,
        headers: {
          "Content-Type": "application/manifest+json; charset=utf-8",
          "Cache-Control": "public, max-age=3600",
        },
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
