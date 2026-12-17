# ClipDrop — Project Specification & Architecture Rules

ClipDrop is a fast, bulletproof, easy-to-install tool for sending screenshots and photos seamlessly between an iPhone and Windows 11 PCs — landing directly in the Windows clipboard for instant `Ctrl+V` into AI tools and IDEs, plus supporting batch camera-roll transfers and multi-PC screenshot sync.

---

## 1. Repository Structure (Single GitHub Monorepo)

Use a single GitHub repository with two strictly separated top-level directories:

- `desktop/` — Windows 11 Electron system-tray application + `electron-builder` NSIS installer configuration.
- `worker/` — 100% self-contained Cloudflare Worker + Durable Object relay + Mobile PWA (`package.json` and `wrangler.jsonc` live inside `worker/`).

### Critical Monorepo Rule
- **Do NOT** use npm/pnpm/yarn workspaces.
- **Do NOT** create or import from a `../shared` directory between `desktop/` and `worker/`.
- `worker/` must be **100% self-contained** with zero relative imports outside `worker/` so it works cleanly with:
  1. Cloudflare Workers GitHub Auto-Deploy (with root directory set to `worker`).
  2. A one-click **Deploy to Cloudflare** button for BYO-relay users.
- Any shared protocol schemas or message types are intentionally mirrored in `desktop/` and `worker/` and kept in sync by specification.

---

## 2. Core Requirements

### 2.1 Restricted-Network Transport (No VPN / No Tailscale)
- All remote traffic must use standard outbound **HTTPS** and **WebSockets (`wss://`)** over **TCP port 443**.
- No LAN-only assumptions, no VPNs, no Tailscale, and no custom inbound ports.

### 2.2 Cloudflare Worker + Durable Object Relay (Free-Tier Compatible)
- Use **Durable Objects with the SQLite backend** (`new_sqlite_classes`) and the **WebSocket Hibernation API** so deployments run on Cloudflare's Free plan with zero idle cost.
- **No permanent cloud storage** of user images:
  - Operate as an in-memory relay only.
  - Include a short **~60-second offline buffer** (ephemeral) so drops sent while a PC is waking up or reconnecting can still be delivered once it comes back online.
- Keep `worker/wrangler.jsonc` clean:
  - No hardcoded `account_id`.
  - No hardcoded secrets.
  - Ready for automatic deployment via Cloudflare GitHub integration with zero local Wrangler setup required.

### 2.3 Multi-PC Sync Rooms & Zero-Config Pairing
- First launch of the desktop app generates a private `roomId` + secret `token` and displays a **QR code** to pair an iPhone immediately.
- Users can connect multiple Windows PCs to the same room via a **pairing code** or **QR code**.
- Each PC reports its **device name** and **online status**, with a quick **Pause Sync** toggle in the tray.
- Include a **Custom Relay URL** setting in the Windows app so BYO Cloudflare Worker users can point to their own `.workers.dev` (or custom) URL and have the pairing QR code update automatically.

### 2.4 Windows 11 Electron Tray App (`desktop/`)
- **UI**: Dark-mode, frameless system-tray popover containing:
  - Online/offline status & connected devices indicator.
  - Quick **Pause Sync** toggle.
  - **Auto-start** toggle (launch on Windows login).
  - **Recent drop history** (click any thumbnail to re-copy to clipboard).
  - **Auto-resize** toggle (1080p max width).
  - **HEIC-to-PNG** conversion for iPhone photos.
  - Optional **Save to folder** toggle.
  - Pairing QR code / pairing code view & **Custom Relay URL** setting.
- **Native Windows Screenshot Capture**:
  - Watch the Windows clipboard so screenshots taken with the built-in Windows Snipping Tool (`Win+Shift+S`) are automatically captured into ClipDrop's history and can be synced to other devices in the room.
  - Use **hash-based deduplication** (e.g., SHA-256 of image payload) to prevent sync loops when writing incoming images to the clipboard.
- **Bulletproof Reliability**:
  - Handle Windows sleep/wake (`powerMonitor`), network switches, and auto-reconnect with **exponential backoff**.
  - Require an explicit delivery **`ACK`** from the receiving PC so the sender (iPhone PWA / Shortcut) confirms the image actually landed in the Windows clipboard.
- **Easy Distribution**:
  - Package as a single Windows installer (**NSIS** via `electron-builder`).
  - Publish to **GitHub Releases** with **`electron-updater`** automatic updates.

### 2.5 Low-Friction iPhone Experience
- **Mobile PWA** (served directly from the Worker):
  - Scanning the QR code opens the dark-mode mobile PWA already paired to the room.
  - Displays online PCs and lets the user target a **specific PC** or **all online PCs**.
  - Supports **batch camera-roll uploads** and quick screenshot sends with real-time delivery (`ACK`) feedback.
- **iOS Shortcut Endpoint**:
  - Provide a clean, authenticated **HTTP `POST`** endpoint so users can bind a 1-tap iOS Shortcut (Back Tap / Action Button / Share Sheet).
  - Defaults to the **last active PC** when no explicit target PC is provided.

---

## 3. Locked-In Architectural Decisions

1. **Batch Camera-Roll Transfers & Clipboard Behavior**:
   - Put the **most recent image** from a batch into the Windows clipboard (raw image data for universal `Ctrl+V` into AI tools and IDEs).
   - Store **all** images from the batch in **Recent Drop History** (one-click re-copy to clipboard).
   - Save **all** images to disk when **Save to Folder** is enabled.
2. **Desktop Renderer Stack (`desktop/`)**:
   - Use **React + Vite + TypeScript** for the Electron renderer UI.
3. **Two-Way Sync (PC → iPhone)**:
   - Screenshots captured on Windows (`Win+Shift+S`) sync to other connected Windows PCs **and** appear in the **Mobile PWA's live feed** so the user can tap-and-save them on iPhone.
   - Include a **"Share PC Snips"** toggle in the Windows tray so outgoing PC screenshot sharing can be enabled/disabled independently.

---

## 4. Workflow & Engineering Rules

- **Always plan before coding.** Confirm architecture and key trade-offs before implementing each phase.
- **Minimal dependencies & clean Windows packaging.** Prefer Electron built-ins, standard Web APIs, and lightweight pure-JS/WASM libraries over heavy native C++ addons that complicate `electron-builder` NSIS packaging.
- **Security by default.** Never log room tokens or image payloads; treat `token` as a bearer secret and keep pairing credentials out of server logs (e.g., prefer URL hash fragments `#...` for QR pairing links so tokens are not logged by intermediate proxies).
- **Version Sync & Auto-Bump on Release.** Always keep `desktop/package.json`, `worker/package.json`, and `worker/src/version.ts` on the exact same semantic version, and bump the patch version (e.g. `0.1.5` → `0.1.6`) on every release.
