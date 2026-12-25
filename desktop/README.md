# ClipDrop Desktop (Windows 11)

Windows 11 Electron Command Center and system-tray application for **ClipDrop**, featuring dual-mode networking (**Local Server Mode** and **Client Mode**), a full-resolution integrated **Photo Editor**, categorized disk storage, and Windows Explorer right-click integration.

---

## Dual-Mode Networking (`Settings → Connection Mode`)

### 1. Local Server Mode (Default — Standalone)
- Starts an embedded HTTP + WebSocket server on `0.0.0.0:47821` (configurable port in Settings, with automatic port stepping when running multiple servers).
- Built-in zero-config `.local` mDNS responder so your iPhone/iPad bookmarks and Apple Shortcut keep working even if your PC's Wi-Fi IP changes.
- Serves the Mobile PWA at `/app` (and `/` for existing bookmarks) and exposes full protocol parity (`/api/health`, `/api/pair`, `/api/devices`, `/api/upload`, `/api/shortcut`, `/api/history`, `/api/files/:id`, `WS /ws`).
- Click **Fix Network & Firewall** in Settings to switch your Windows network profile to Private and allow inbound TCP `47821–47840` + mDNS UDP `5353`.

### 2. Client Mode (Connect to Hub)
- Cleanly stops the embedded server (releasing port `47821`) and connects to **either**:
  - An Unraid / Docker `clipdrop-server` (over LAN or Tailscale Serve HTTPS), **or**
  - Another Windows PC running ClipDrop in Local Server Mode.
- Pair in seconds by entering the Hub's **Server URL** and a single-use **6-character PIN**.
- Click **`+ Add Device`** directly inside ClipDrop Desktop to generate QR codes (`/app?pair=...`), 6-char PINs, and Apple Shortcut endpoints for your iPhone, iPad, Android, or other PCs without opening the Server WebGUI.

---

## Key Desktop Features

- **Full-Resolution Photo Editor:** Always loads untouched full-resolution originals via IPC (never downscales to 260px thumbnails). Includes Pointer, Crop/Canvas, Pen, Highlighter, Blur/Redact, Magnifier, Shapes, Text, Callout, Auto-Steps, CAD Dimension, and Angle tools.
- **Categorized Save Folders:** Automatically organizes incoming drops into `Photos/`, `Screenshots/`, and `Files/` under `Pictures\ClipDrop` (or custom per-category folders) with optional date grouping (`YYYY-MM`, `YYYY-MM-DD`, or `Flat`).
- **Windows Integration:**
  - Right-click any file in Windows Explorer → **Send to ClipDrop**.
  - Drag & drop files directly onto the app window.
  - Global toggle hotkey: `Ctrl+Shift+Alt+V`.
  - Background clipboard auto-sync is **OFF by default** (opt-in in Settings).
- **Low-RAM Tray Mode:** Closing the window destroys the Chromium renderer process while keeping background sync active.

---

## Development & Verification

```bash
cd desktop
npm install
npm run typecheck
npm run build
node scripts/smoke-test-local.mjs
```

To build the Windows NSIS installer:
```bash
npm run dist:win
```
