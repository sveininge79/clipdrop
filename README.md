<p align="center">
  <img src="desktop/build/icon.png" alt="ClipDrop Icon" width="108" height="108" />
</p>

<h1 align="center">ClipDrop</h1>

<p align="center">
  <strong>Fast, 100% local-Wi-Fi photo, file, screenshot, and link transfers between your iPhone, iPad, Android, and Windows 11 PC — full original quality, zero cloud accounts, and zero static IP required.</strong>
</p>

<p align="center">
  <a href="https://github.com/sveininge79/clipdrop/releases/latest">
    <img src="https://img.shields.io/github/v/release/sveininge79/clipdrop?label=Latest%20Windows%20Release&color=0ea5e9&style=for-the-badge" alt="Latest Windows Release" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-34d399?style=for-the-badge" alt="MIT License" />
  </a>
</p>

---

## Why ClipDrop?

Drop a 25 MB full-resolution iPhone photo, a PDF, or a link straight onto your Windows clipboard (ready for instant `Ctrl+V` into AI tools, IDEs, or chats) and into organized local folders — all over your own LAN with zero cloud relays, zero compression, and zero accounts.

## Key Features (`v0.2.3`)

- **100% Local Wi-Fi Server (Full Original Quality & Multi-Server Ports):** Built-in HTTP + WebSocket server (`0.0.0.0:47821`, with quick port presets `:47821`–`:47824` and automatic port stepping for multiple servers on the same network) streams raw photos and files up to `250 MB` straight to disk with **zero** canvas resizing, re-encoding, or cloud intermediaries.
- **Zero-Config `.local` Address (Built-In mDNS Responder):** Automatically advertises `http://<your-pc-name>.local:47821` over mDNS (UDP `5353`), so your iPhone Home Screen app and iOS Shortcut keep working even when your router assigns a new DHCP IP — with a 1-click **Direct IP Fallback** tab in the QR modal for restricted networks.
- **Offline-Resilient Mobile & Tablet PWA:** Scan the QR code (or enter a 6-character PIN) on iPhone, iPad, or Android to open the responsive dark-mode PWA directly from your PC — with live WebSocket sync, 15s heartbeat, cached history + offline banner when your PC sleeps, and an automatic `/sw.js` App Shell Service Worker when served over HTTPS.
- **Modern 3-Column Desktop Command Center:**
  - Resizable & maximizable dark-mode window with persistent bounds + **Low-RAM Tray Mode** (destroys the Chromium window when closed to the system tray while keeping the local server & mDNS responder active).
  - Live **Devices** sidebar, **Photos / Files / Links & Text / Pinned Clips** filters, global `Ctrl+F` search, right-hand **Inspector** preview, per-card trashcan, multi-select **`Select`** batch delete, and guarded **`Clear Unpinned`**.
  - **Auto-Sync Clipboard is OFF by default** — zero background clipboard snooping; only sends when you click **Paste** / **Send**, drop files, or explicitly enable opt-in clipboard watching.
- **Integrated Technical Photo Editor:**
  - Full-resolution canvas editing (with HiDPI support, PNG / JPG / WEBP export, Rotate 90° / Flip H / Flip V, Crop & Outward Canvas Expansion, and Canvas Padding) in Normal Split Studio or **Full-Window Mode (`F` / `F11`)**.
  - Sleek 2-column vertical Left Tool Dock + truly tool-specific Top Properties Bar: Pen (Solid/Dashed), Highlighter (neon swatches + Straight Snap), Destructive Blur / Pixelate / Blackout Redact, Loupe (Circle/Rect 1.5×–3×), Line, Smart Arrow (Single/Double/Elbow 90° + draggable bend handle), Rect (Corner Radius + Fill), Circle, Text (Bold/Italic/Pill Background), Callout (Leader Line / Speech Bubble), Auto-Steps (`S/M/L`, Filled/Outlined), Stamps (`✓`, `✕`, `!`, `★`, `i`), **Manual CAD Dimension Lines** (Arrows/Ticks), and **Manual Angle Tool**.
- **Organized Local Save Folders & Explorer Integration:**
  - Automatically sorts drops into `Photos/`, `Screenshots/`, and `Files/` with optional date subfolders (`YYYY-MM`, `YYYY-MM-DD`, or `Flat`).
  - Right-click any file in Windows Explorer → **Send to ClipDrop** (toggleable in Settings) + Drag-and-Drop onto the app window.
- **Built-In System Health & 1-Click Network/Firewall Fix:** One-click diagnostics verifying the local server, mDNS (`.local`) responder, Windows `Public` vs `Private` Wi-Fi profile, Windows Firewall rules (`TCP 47821–47840` + `UDP 5353`), storage write access, and Explorer integration — plus a 1-click **`Fix Network & Firewall`** button.
- **2-Step Apple Share Sheet Shortcut:** Inside the mobile PWA's **Shortcut** tab, tap **1. Copy Shortcut Endpoint** (prefers your `.local` mDNS URL, with a Direct IPv4 fallback) → **2. Install Apple Shortcut** to add the clean Apple-signed iCloud Shortcut template and paste your endpoint during setup *(installing from iCloud requires internet once; all subsequent transfers stay 100% on local Wi-Fi)*.

---

## Quick Start (3 Steps)

1. **Install ClipDrop on Windows 11:** Download and run `ClipDrop-Setup-*.exe` from [GitHub Releases](https://github.com/sveininge79/clipdrop/releases/latest) (if Windows SmartScreen appears, click **More info → Run anyway**).
2. **Allow Private Network Access:** When Windows Firewall prompts, allow ClipDrop on **Private networks** (or run the copyable PowerShell rule in **Settings → System Health**).
3. **Scan the QR Code on Your Phone:** Click the green **`● Local Server`** pill in the ClipDrop header and scan the **`Stable .local (Recommended)`** QR code with your iPhone, iPad, or Android camera (on the same Wi-Fi). Add it to your Home Screen for 1-tap access.

---

## Repository Structure

```text
clipdrop/
├── desktop/                  # Active Windows 11 Electron + Vite + React + TypeScript app
│   ├── src/main/             # Main process, local HTTP/WS server, mDNS responder, same-origin PWA, file pipeline
│   ├── src/preload/          # Context-isolated IPC bridge
│   ├── src/renderer/         # 3-column Command Center UI, Photo Editor, Settings, Setup Wizard
│   ├── resources/            # Bundled offline illustrated Setup Guide (setup-guide.html)
│   └── scripts/              # Icon generator & local smoke test suite
└── legacy/
    └── cloudflare-worker/    # Archived pre-v0.2.0 Cloudflare Worker relay (not part of active build)
```

---

## Local Development

```bash
cd desktop
npm install
npm run typecheck
npm run build
npm start
```

### Run the Local Server Smoke Test

Verifies the rendered PWA script syntax, mDNS (`.local`) DNS codec, `/health`, 6-character PIN pairing, a **25 MB full-resolution streamed upload** with exact SHA-256 byte-match verification, `transferId` deduplication, live WebSocket events + heartbeat, pin preservation on clear, and single/multi delete:

```bash
cd desktop
npm run build
node scripts/smoke-test-local.mjs
```

### Build the Windows NSIS Installer

```bash
cd desktop
npm run dist:win
```

The installer is output to `desktop/release/ClipDrop-Setup-<version>.exe`.

---

## Privacy & Security

- **100% Local:** All photos, files, and clipboard items stay strictly on your local Wi-Fi network.
- **Private Room Token:** A random per-install `roomId` and `token` are stored locally in `%APPDATA%\ClipDrop\config.json` and can be rotated anytime from **Settings → Local Server & Pairing**.
- **Zero Hardcoded Credentials:** No personal URLs, IPs, hostnames, or tokens exist anywhere in the repository.

---

## License

[MIT](LICENSE)
