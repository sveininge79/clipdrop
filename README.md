<p align="center">
  <img src="deploy/unraid/clipdrop-icon-256.png" alt="ClipDrop Icon" width="96" height="96" />
</p>

<h1 align="center">ClipDrop</h1>

<p align="center">
  Fast, private, self-hosted photo, screenshot, file, and clipboard sync between iPhone, iPad, Android, Windows 11, and Unraid/Docker — in <strong>full original resolution</strong> with zero cloud accounts.
</p>

<p align="center">
  <a href="https://github.com/sveininge79/clipdrop/releases/latest"><strong>Download Windows Installer (.exe)</strong></a>
  &nbsp;•&nbsp;
  <a href="desktop/README.md">Desktop App Guide</a>
  &nbsp;•&nbsp;
  <a href="server/README.md">Docker Server Guide</a>
  &nbsp;•&nbsp;
  <a href="deploy/unraid/README.md">Unraid &amp; Tailscale Guide</a>
</p>

---

## Choose Your Setup

ClipDrop supports two flexible, 100% self-hosted architectures using the exact same protocol:

1. **Standalone Windows Desktop (Local Server Mode — Default)**
   - Install `ClipDrop-Setup.exe` on Windows 11.
   - Runs a built-in local HTTP/WebSocket server on port `47821` with zero-config `.local` mDNS.
   - Scan the QR code from your iPhone, iPad, or Android to open the Mobile PWA (`/app`) and transfer full-resolution photos, files, and links straight into your Windows clipboard and `Pictures\ClipDrop\` folders.
   - Zero Docker, zero cloud accounts, zero static IP required.

2. **Always-On Unraid / Docker Hub + Desktop Client Mode**
   - Run `ghcr.io/sveininge79/clipdrop-server:latest` on Unraid, Synology, or any Docker host.
   - **Multi-user workspaces & quotas:** First-run Admin setup, per-user isolated storage (`/media/<userId>`), optional per-user storage quotas, and retention policies.
   - **Clean Separation of Concerns:**
     - **`/` (Server Admin WebGUI):** Server status, uptime, storage usage, user management, device pairing, and settings.
     - **`/app` (Mobile PWA Client):** Dedicated mobile-first dark-mode client for live transfers, full-res uploads, lightbox preview, bulk delete, Apple Shortcut setup, and in-app `+ Add Device`.
   - **Native Unraid Tailscale Serve Support:** Flip Tailscale Serve on in Unraid for automatic HTTPS (`https://clipdrop.<tailnet>.ts.net`), secure cookies, and remote 5G access without port-forwarding.
   - Switch ClipDrop Desktop to **Settings → Connection Mode → Client Mode**, enter your Server URL + 6-character PIN, and add phones/tablets directly from Desktop using **`+ Add Device`**.

---

## Key Features

- **Full Original Resolution (Zero Resizing):** Streams untouched originals (12MP/48MP photos, RAW, PDFs, ZIPs, up to configurable `250 MB+`) directly to disk.
- **Integrated Full-Res Desktop Photo Editor:** Non-destructive vector annotations (Pen, Highlighter, Blur/Redact, Magnifier, Shapes, Text, Callout, Auto-Steps, CAD Dimension, Angle, Crop/Canvas) loaded directly from full-res original files.
- **2-Step Apple Share Sheet Shortcut:** Share photos, screenshots, or files from anywhere in iOS using the Apple-signed [Send to ClipDrop Shortcut](https://www.icloud.com/shortcuts/70506b34a5144467bd77cc7bca559618).
- **Privacy First & Zero-SMTP Password Recovery:** Zero hardcoded personal IPs, room tokens, or default passwords. Background Windows clipboard auto-sync is **OFF by default** (opt-in only). Standalone server includes a one-time Admin Recovery Key (stored only as a salted `scrypt` hash) plus a built-in container CLI (`clipdrop-reset-password`) for emergency resets.
- **Persistent Online / Asleep Devices & Disk-Level Delete Sync:** Paired devices remain visible even when sleeping; deleting an item removes it across connected clients and physically frees disk space.

---

## Repository Structure

Each top-level component is **100% self-contained** (no npm workspaces, no cross-folder imports):

| Directory | Description |
| :--- | :--- |
| [`desktop/`](desktop/README.md) | Windows 11 Electron tray & Command Center app (Dual-Mode Local Server / Hub Client + Photo Editor) |
| [`server/`](server/README.md) | Pure-TypeScript multi-user Node 26 Docker server (`/` Admin WebGUI + `/app` Mobile PWA) |
| [`deploy/unraid/`](deploy/unraid/README.md) | Unraid Community Applications XML template, maintainer profile, icons, and setup guide |
| `docker-compose.yml` | Ready-to-run Docker Compose stack for self-hosting `clipdrop-server` |

---

## Quick Start (Development)

### Windows Desktop (`desktop/`)
```bash
cd desktop
npm install
npm run typecheck
npm run build
npm start
```

### Standalone Docker Server (`server/`)
```bash
cd server
npm install
npm run typecheck
npm run build
npm start
```

Or run with Docker Compose:
```bash
docker compose up -d
```

---

## License

MIT — see [LICENSE](LICENSE).
