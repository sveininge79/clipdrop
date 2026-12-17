# ClipDrop

Fast, bulletproof, zero-VPN tool for sending screenshots and photos seamlessly between your **iPhone** and **Windows 11 PCs** — landing directly in the Windows clipboard for instant `Ctrl+V` into AI chats and IDEs, with batch camera-roll transfers and two-way `Win+Shift+S` sync.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/sveininge79/clipdrop/tree/main/worker)

---

## Features

- **Works on restricted networks** — 100% outbound HTTPS & WebSockets (`wss://`) over TCP port 443 (no VPN, no Tailscale, no LAN assumptions).
- **Cloudflare Free-Tier Relay (`worker/`)** — SQLite Durable Objects + WebSocket Hibernation API (`ping`/`pong` auto-response) with **zero permanent cloud image storage** and a ~60s ephemeral offline buffer for waking PCs.
- **Windows 11 System-Tray App (`desktop/`)** — Frameless dark-mode popover, auto-start on login, HEIC→PNG decoding, optional 1080p max-width resize, optional Save-to-Folder, Recent Drop History (click to re-copy), and `powerMonitor` sleep/wake reconnect with exponential backoff.
- **Native `Win+Shift+S` Two-Way Sync** — Windows Snipping Tool screenshots sync to other Windows PCs in your room and appear live in the Mobile PWA's **From PC** feed (with an independent **Share PC Snips** toggle).
- **Zero-Friction iPhone Experience** — Scan the QR code to open the pre-paired Mobile PWA, batch-send camera-roll photos with real-time `Copied ✓` ACK feedback, or bind a 1-tap **iOS Shortcut** (Back Tap / Action Button / Share Sheet) via `POST /api/drop`.

---

## Repository Layout

Strictly separated monorepo (no npm workspaces, no cross-folder imports):

```text
clipdrop/
├── worker/    # 100% self-contained Cloudflare Worker + Durable Object + Mobile PWA
└── desktop/   # Windows 11 Electron + React + Vite + TypeScript tray app + NSIS installer
```

---

## 1. Deploy Your Relay (`worker/`)

### Option A — One-Click Deploy
Click the **Deploy to Cloudflare** button at the top of this README.

### Option B — Cloudflare Workers GitHub Auto-Deploy
1. Push this repository to GitHub (`sveininge79/clipdrop`).
2. In the Cloudflare Dashboard → **Workers & Pages** → **Create** → **Import a repository**.
3. Set **Root directory** to `worker`.
4. Deploy! `worker/wrangler.jsonc` has no hardcoded `account_id` or secrets and uses Free-Tier SQLite Durable Objects (`new_sqlite_classes`).

### Local Development
```bash
cd worker
npm install
npm run dev        # starts local relay on http://127.0.0.1:8787
npm run test:e2e   # runs 8-step end-to-end relay + PWA verification
```

---

## 2. Install & Pair the Windows 11 App (`desktop/`)

### Download Installer
Download the latest `ClipDrop-Setup-*.exe` from **GitHub Releases** (auto-updates via `electron-updater` when new `v*` tags are released).

### Build Locally
```bash
cd desktop
npm install
npm run dist:win   # outputs desktop/release/ClipDrop-Setup-<version>.exe
```

### Connect to Your Relay & Pair Devices
1. Open the ClipDrop tray popover → **Settings** → paste your deployed `https://clipdrop-relay.<your-subdomain>.workers.dev` URL into **Custom Relay URL** and click **Apply**.
2. Open the **Pair** tab and scan the QR code with your iPhone Camera.
   - *Adding to iPhone Home Screen?* Tap **Copy Code** in the PWA header before tapping *Add to Home Screen*, then paste it once when opening the Home Screen icon.
3. **Add a 2nd Windows PC**: Click **Copy Pairing Code** on PC #1, then paste it into **Join Existing Room** in the **Pair** tab on PC #2.

---

## 3. 1-Tap iOS Shortcut (Back Tap / Action Button / Share Sheet)

Open the **Shortcut** tab inside the Mobile PWA to copy your exact values with one tap:
1. Open Apple **Shortcuts** → tap **+**.
2. Add **Get Latest Screenshots** (or accept *Images* from Share Sheet).
3. Add **Get Contents of URL**:
   - **URL**: `https://<your-relay>/api/drop`
   - **Method**: `POST`
   - **Headers**:
     - `X-Room-Id`: `<your roomId>`
     - `Authorization`: `Bearer <your token>`
   - **Request Body**: **File** → select the screenshot output.
4. Bind the Shortcut to **Settings → Accessibility → Touch → Back Tap** or the **Action Button**.
