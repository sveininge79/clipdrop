<p align="center">
  <img src="desktop/build/icon.png" alt="ClipDrop Icon" width="96" height="96" />
</p>

<h1 align="center">ClipDrop</h1>

<p align="center">
  Instant, zero-VPN screenshot, photo, file, and text sync between iPhone/Android and Windows 11 — straight into your Windows clipboard for <code>Ctrl+V</code> into AI tools and IDEs.
</p>

<p align="center">
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/sveininge79/clipdrop/tree/main/worker">
    <img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare" />
  </a>
  &nbsp;
  <a href="https://github.com/sveininge79/clipdrop/releases/latest">
    <img src="https://img.shields.io/badge/Windows%2011-Latest%20Release-0ea5e9?style=for-the-badge&logo=windows" alt="Latest Windows Release" />
  </a>
</p>

---

## Key Features

- **Smart Hybrid Transport** — Automatically switches between **WebRTC Local LAN (Full Resolution)** on shared Wi-Fi and **Cloudflare Relay (5G / Remote, 1080p optimized)** when away. Zero VPNs, zero Tailscale, zero static IPs, and zero inbound port forwarding.
- **Two-Way Sync** — Send photos, files, or text/links from the **Mobile PWA**, **iOS Shortcut** (1-tap Back Tap / Action Button / Share Sheet), or **Android Share Sheet** straight to your Windows clipboard (with HEIC→PNG decoding and duplicate echo-loop protection), and automatically mirror Windows `Win+Shift+S` snips to your phone and other PCs.
- **Native-Feel Desktop UX** — Movable & minimizable dark-mode window with Always-on-Top **Pin (`📌`)**, a **custom dark-mode incoming drop popup** featuring a live thumbnail preview and quick actions (**View**, **Copy**, **Folder**), **History source filters** (**All / From iPhone / From PC**), native right-click menus on History cards, and global toggle hotkey (`Ctrl+Shift+Alt+V`).
- **Dedicated Pop-Out Image Viewer** — Resizable `980×740` dark-mode viewer with wheel/button zoom, drag-to-pan, 90° rotation, **Save As…**, **Copy (`Ctrl+C`)**, **Show in Folder**, Delete, and `←` / `→` keyboard navigation that respects the active History filter.
- **Windows Explorer Integration** — Right-click any file or image in Explorer → **Send to ClipDrop** (with live enable/disable & repair in Settings; on Windows 11: *Show more options* → *Send to ClipDrop*) plus **Drag-and-Drop** directly onto the ClipDrop window.
- **4-Step First-Run Setup Wizard & Categorized Storage** — Guided setup for device name, startup preferences, BYO Cloudflare Relay, sync toggles, and phone pairing. Automatically organizes saved drops into **`Photos/`**, **`Screenshots/`**, and **`Files/`** (with optional custom folder overrides and `YYYY-MM`, `YYYY-MM-DD`, or `Flat` date grouping).
- **Privacy & Local-Only Config** — Zero hardcoded personal URLs, `account_id`s, or credentials in the repo or installer. All room IDs, bearer tokens, and custom Cloudflare Relay URLs are generated and stored strictly locally in `%APPDATA%\ClipDrop\`, and the relay stores zero images permanently (ephemeral ~60s wake buffer only).

---

## Quick Start

1. **Install the Windows 11 App** — Download and run the latest `ClipDrop-Setup-*.exe` from [Latest Windows Release](https://github.com/sveininge79/clipdrop/releases/latest) (supports automatic updates via `electron-updater`).
2. **Choose Local LAN or Deploy a Free Cloudflare Relay** — Works instantly on shared Wi-Fi with zero accounts, or click **[Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/sveininge79/clipdrop/tree/main/worker)** (Free-Tier SQLite Durable Objects, no credit card) and paste your `https://<your-relay>.workers.dev` URL into the Setup Wizard (or **Settings → Cloudflare Relay URL**).
3. **Pair Your Phone** — Scan the QR code (or enter the 6-character temporary PIN) from the **Pair** tab on your iPhone/Android, tap **Add to Home Screen** (or **Install App** on Android), and drop your first screenshot straight to `Ctrl+V`.

> **Tip:** Open the **Shortcut** tab in the Mobile PWA (`[ iOS ] | [ Android ]`) for 1-tap iOS Shortcut setup (single-URL `POST /api/drop?room=...&token=...`) or native Android Share Sheet installation.

---

## Architecture & Repository Layout

Single GitHub repository with two **100% self-contained** top-level directories (zero npm workspaces, zero cross-folder imports) so `worker/` deploys cleanly via Cloudflare Workers GitHub Auto-Deploy (root directory: `worker`) or the one-click button:

```text
clipdrop/
├── desktop/   # Windows 11 Electron + React + Vite + TypeScript app + NSIS installer
│   ├── build/         # App icons (icon.ico / icon.png) & NSIS Explorer context-menu script
│   └── src/
│       ├── main/      # Tray, windows, relay client, local Wi-Fi server, clipboard & storage
│       ├── preload/   # Sandboxed contextBridge IPC API
│       └── renderer/  # Main popover, Pop-Out Viewer, Setup Wizard, & Dark Drop Toast UI
└── worker/    # 100% self-contained Cloudflare Worker + SQLite Durable Objects + Mobile PWA
    ├── wrangler.jsonc # Free-Tier SQLite DO config (no account_id, no secrets)
    ├── src/           # Worker router, Hibernation WebSocket RoomDO, WebRTC signaling & PWA
    └── scripts/       # 12-step end-to-end relay + PWA + signaling verification suite
```

### Local Development

```bash
# Worker (Cloudflare Relay + Mobile PWA)
cd worker
npm install
npm run dev          # local relay on http://127.0.0.1:8787
npm run test:e2e     # end-to-end relay, PIN, text/image drop & WebRTC signaling checks

# Desktop (Windows 11 Electron App)
cd desktop
npm install
npm run typecheck
npm run build        # compiles main/preload + Vite renderer
npm run dist:win     # builds desktop/release/ClipDrop-Setup-<version>.exe
```
