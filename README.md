<p align="center">
  <img src="desktop/build/icon.png" alt="ClipDrop Icon" width="96" height="96" />
</p>

<h1 align="center">ClipDrop</h1>

<p align="center">
  <strong>Instant, zero-VPN clipboard, screenshot, photo, file, and link sync across Windows 11, iPhone, iPad, and Android.</strong><br />
  Drop from your phone straight into your Windows clipboard for instant <code>Ctrl+V</code> — over Local Wi-Fi (full resolution) or your own free Cloudflare Worker (5G / anywhere).
</p>

<p align="center">
  <a href="https://github.com/sveininge79/clipdrop/releases/latest">
    <img src="https://img.shields.io/badge/Windows%2011-Download%20Installer-0ea5e9?style=for-the-badge&logo=windows" alt="Download Windows Installer" />
  </a>
  &nbsp;
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/sveininge79/clipdrop/tree/main/worker">
    <img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare" />
  </a>
  &nbsp;
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-34d399?style=for-the-badge" alt="MIT License" />
  </a>
</p>

---

## Key Features

- **Smart Hybrid Transport (Local Wi-Fi + Cloudflare 5G Relay)** — Automatically establishes a direct **WebRTC Local LAN** DataChannel for full-resolution transfers whenever devices share Wi-Fi, and seamlessly falls back to outbound HTTPS/WSS (port 443) via your private **Cloudflare Worker** when on 5G or restricted networks. Zero VPNs, zero static IPs, zero inbound port forwarding.
- **24/7 Device Mesh (Windows ↔ iPhone ↔ iPad ↔ Android)** — Sync between any combination of devices in your private room, including iPhone ↔ iPad when your Windows PC is asleep or off. Features a responsive **two-column dashboard on iPad/tablets** and a streamlined dark-mode mobile UI.
- **Persistent History & Live Delivery Receipts** — Drops are saved locally in **IndexedDB** on mobile/tablet and cached in the Durable Object's **SQLite** room queue so sleeping devices automatically pull missed drops on reopen. Senders see live status flips from **`Queued ✓`** to **`Delivered to <Device> ✓`**.
- **Lock-Screen Web Push Notifications** — Auto-generates P-256 VAPID keys directly inside your Durable Object's SQLite storage (zero hardcoded secrets) and sends native lock-screen Push Notifications to sleeping iPhone, iPad, and Android Home Screen PWAs.
- **1-Tap iOS Share Sheet Shortcut & Android Native Share Menu** — Share photos, screenshots, or links directly from iOS Photos/Safari using a single-URL Shortcut (`POST /api/drop?room=...&token=...`) that broadcasts to all devices in your room, or install the Chrome PWA on Android to appear directly in the system **Share** menu.
- **Native Windows 11 Desktop Experience** —
  - Incoming images land directly on the Windows clipboard (`Ctrl+V` into AI chats, IDEs, browsers) with HEIC→PNG decoding and duplicate echo-loop protection.
  - Automatic capture of native `Win+Shift+S` snips to push to your phone/tablet or other PCs.
  - Custom dark-mode incoming drop popup with live thumbnail preview and quick actions (**View**, **Copy**, **Folder**).
  - Dedicated resizable `980×740` **Pop-Out Image Viewer** (zoom, pan, rotate, Save As, `Ctrl+C`, Show in Folder, `←`/`→` navigation) and History source filters (**All / From Mobile / From PC**).
  - Windows Explorer right-click **Send to ClipDrop**, Drag-and-Drop onto the app window, global hotkey (`Ctrl+Shift+Alt+V`), Always-on-Top **Pin**, and categorized auto-save folders (**`Photos/`**, **`Screenshots/`**, **`Files/`**).
- **System Health Diagnostics & Built-In Offline Setup Guide** — One-click **Run System Check** and **Send Test Push** (with redacted **Copy Diagnostic Report**) in both Desktop and Mobile Settings, plus a complete illustrated offline **Setup & Installation Guide** accessible directly from Desktop Settings.

---

## Download & Quick Start

### 1. Install ClipDrop on Windows 11
Download and run the latest `ClipDrop-Setup-*.exe` from **[GitHub Releases](https://github.com/sveininge79/clipdrop/releases/latest)** (includes automatic updates via `electron-updater`).

> **Windows SmartScreen Note:** Because ClipDrop is an independent open-source build without a commercial code-signing certificate, Windows SmartScreen may prompt on first run. Click **More info → Run anyway** to launch the installer.

### 2. Choose Your Mode

#### Option A: Local-Only Mode (Zero Account, Instant Wi-Fi)
1. Complete the First-Run Setup Wizard and leave **Cloudflare Relay URL** blank.
2. Open the **Pair** tab and scan the **Local Wi-Fi QR code** from your iPhone, iPad, or Android on the same Wi-Fi network.
3. Start dropping full-resolution photos, files, and text immediately.

#### Option B: Free Cloudflare Worker Relay (Works Anywhere on 5G + Web Push)
Runs on Cloudflare's **Free plan** (SQLite Durable Objects + WebSocket Hibernation = zero idle cost, no credit card required):
1. Click **[Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/sveininge79/clipdrop/tree/main/worker)** — or deploy from your terminal (see [Self-Hosting](#development--self-hosting) below).
2. Copy your generated `https://clipdrop-relay.<your-subdomain>.workers.dev` URL.
3. Paste it into ClipDrop Desktop → **Settings → Cloudflare Relay URL** and click **Apply**.
4. Scan the updated **Cloud QR code** (or enter a 6-character PIN) on your iPhone, iPad, or Android, then **Add to Home Screen** (iOS/iPadOS) or **Install App** (Android) to enable lock-screen Push Notifications.

> **Need step-by-step screenshots?** Open ClipDrop Desktop → **Settings → Open Setup & Installation Guide** to launch the built-in illustrated offline guide in your browser.

---

## Security & Privacy

- **BYO Private Relay:** Every user deploys their own private Cloudflare Worker. No personal Worker URLs, `account_id`s, room tokens, or VAPID keys are hardcoded anywhere in this repository or in the Windows installer.
- **Local-Only Credentials:** Your room ID, bearer token, and custom Cloudflare Relay URL are generated and stored strictly locally in `%APPDATA%\ClipDrop\`. Pairing links pass credentials in URL `#hash` fragments so they stay out of standard HTTP proxy logs.
- **Keep Your QR Code & Drop Link Private:** Treat your Pairing QR code, Pairing Code, and iOS Shortcut Drop Link like a password. If you ever expose a code or replace a device, use **Settings → Generate New Room** on Windows to rotate to a brand-new room ID and token immediately, or use **× Forget** to remove stale devices.

---

## Development & Self-Hosting

ClipDrop is organized as a single repository with two **100% self-contained** directories (no npm workspaces and no cross-folder imports) so `worker/` deploys cleanly via Cloudflare Workers GitHub Auto-Deploy (root directory: `worker`) or `wrangler deploy`.

```text
clipdrop/
├── desktop/                # Windows 11 Electron + React + Vite + TypeScript app + NSIS installer
│   ├── build/              # App icons (icon.ico / icon.png) & NSIS Explorer context-menu script
│   ├── resources/          # Bundled offline illustrated Setup & Installation Guide (setup-guide.html)
│   └── src/
│       ├── main/           # Tray, windows, relay client, local Wi-Fi server, clipboard & storage
│       ├── preload/        # Sandboxed contextBridge IPC API
│       └── renderer/       # Main window, Pop-Out Viewer, Setup Wizard, & Dark Drop Toast UI
└── worker/                 # 100% self-contained Cloudflare Worker + SQLite Durable Objects + PWA
    ├── wrangler.jsonc      # Free-Tier SQLite DO config (zero hardcoded account_id or secrets)
    ├── src/                # Worker router, Hibernation RoomDO, Web Push (RFC 8291/8292) & PWA
    └── scripts/            # 19-check end-to-end relay, push, history sync & receipts test suite
```

### Cloudflare Worker (`worker/`)

```bash
cd worker
npm install
npx wrangler login        # authenticate once with your free Cloudflare account
npx wrangler deploy       # deploys to https://clipdrop-relay.<your-subdomain>.workers.dev

# Local development & E2E verification
npm run dev               # local relay on http://127.0.0.1:8787
npm run typecheck         # TypeScript check
npm run test:e2e          # run 19-check E2E test suite against local wrangler dev
```

### Windows Desktop App (`desktop/`)

```bash
cd desktop
npm install
npm run typecheck         # TypeScript check (main + renderer)
npm run build             # compiles main/preload, Vite renderer & bundles setup-guide.html
npm run dist:win          # builds desktop/release/ClipDrop-Setup-<version>.exe
```

---

## License

ClipDrop is open-source software licensed under the [MIT License](LICENSE).
