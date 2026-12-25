# ClipDrop Standalone Server (`server/`)

A lightweight, multi-user, pure-TypeScript Node 26 server designed for **Unraid**, **Docker**, and **Tailscale Serve**. Zero native C++ addons (`better-sqlite3`, `sharp`, or `electron` are not used), enabling fast multi-arch (`linux/amd64` and `linux/arm64`) Alpine builds.

---

## Architecture: Admin WebGUI (`/`) vs. Mobile PWA (`/app`)

| Route | Purpose |
| :--- | :--- |
| **`/`** | **Server Admin WebGUI:** Strictly server management — Overview/Status (uptime, LAN & Public/Tailscale URLs, user & device counts, `/media` & `/config` disk usage, retention status, `/app` QR code), Devices (`+ Add Device`), Admin → Users (create/edit/disable/delete users & quotas), and Server Settings. No transfer feed or upload UI. |
| **`/app`** | **Mobile PWA Client:** Dedicated mobile-first dark-slate client with live transfer feed, full-resolution photo/file upload (with `<canvas>` JPEG thumbnails + untouched originals), text/link send, lightbox preview, 1-click & bulk delete, 2-step Apple Shortcut setup, offline/reconnecting banner, and in-app **Devices / + Add Device** drawer. |
| **`/api/health`** | Supports both `GET` and `HEAD` for Docker & reverse-proxy health checks. |

---

## Split Persistent Storage

| Container Path | Env Variable | Contents |
| :--- | :--- | :--- |
| `/config` | `CLIPDROP_CONFIG_DIR` | `state.json` (atomic writes via serialized queue), lightweight JPEG thumbnails (`thumbs/<userId>/`), and Unraid Tailscale state (`.tailscale_state`). |
| `/media` | `CLIPDROP_MEDIA_DIR` | Full-resolution original photos and files organized per user (`<userId>/`). Originals are never resized or re-encoded. |

---

## Security & Multi-User Isolation

- **First-Run Admin Setup:** No hardcoded default passwords. Visit `/` on first launch to create the initial Admin account (`crypto.scrypt` salted hashes).
- **Strict Workspace Isolation:** Every user has their own `roomId`, device list, and media folder. Cross-user file reads or deletions return `403 Forbidden`.
- **Client-Scoped Device API:** Paired devices (desktop or mobile) can call `GET/POST/PATCH/DELETE /api/devices` scoped strictly to their own `userId` workspace so users can add new phones or PCs without admin access. `/api/admin/*` endpoints remain strictly Admin-only (`403` for non-admins and device tokens).
- **Rate-Limited PIN Pairing & Recovery:** Both `POST /api/pair` and `POST /api/auth/recover` enforce a sliding-window IP rate limit (5 failed attempts per 15 minutes).
- **Safe Self-Hosted Password Recovery (No SMTP Required):**
  1. **Admin One-Time Recovery Key:** Generated once during first-run setup (stored only as a salted `crypto.scrypt` hash in `/config/state.json`) and regenerable anytime in **Settings → Admin Recovery Key**. Use **Forgot password?** on the Login screen to reset the admin password, revoke active web sessions, and receive a fresh recovery key. Standard users can have their password reset by an Admin under **Admin → Users**.
  2. **Container CLI Fallback (`clipdrop-reset-password`):** If the recovery key is also lost, run `clipdrop-reset-password` inside the container console (interactive prompt, or `--user <name> --password <newpass>`). It atomically updates the user's salted `scrypt` hash in `/config/state.json`, revokes active web sessions, preserves all `/media` files and paired devices, and takes effect immediately without restarting the container.
- **Tailscale Serve / Reverse-Proxy Aware:** Automatically honors `X-Forwarded-Proto` and `X-Forwarded-Host` (or `CLIPDROP_PUBLIC_URL`), dynamically sets `Secure` on cookies over HTTPS only, and substitutes your primary LAN IPv4 if accessed via `localhost` so phone QR codes always work.

---

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `47821` | HTTP & WebSocket listening port |
| `CLIPDROP_CONFIG_DIR` | `/config` (`./data/config` in dev) | Config, state, and thumbnail directory |
| `CLIPDROP_MEDIA_DIR` | `/media` (`./data/media` in dev) | Full-resolution original media directory |
| `CLIPDROP_PUBLIC_URL` | *(auto-detected)* | Optional public/Tailscale base URL override (e.g. `https://clipdrop.your-tailnet.ts.net`) |
| `CLIPDROP_MAX_UPLOAD_MB` | `250` | Maximum streamed upload size in MiB |
| `PUID` / `PGID` | `99` / `100` | Unraid file ownership UID/GID |

---

## Development & Smoke Testing

```bash
cd server
npm install
npm run typecheck
npm run build
node scripts/smoke-test-server.mjs
```

### Run via Docker Compose
```bash
docker compose up -d
```
