# ClipDrop — Project Specification & Architecture Rules

ClipDrop is a fast, bulletproof, easy-to-install tool for sending screenshots, photos, and files seamlessly between mobile devices (iPhone/Android) and Windows 11 PCs — landing directly in the Windows clipboard for instant `Ctrl+V` into AI tools and IDEs, plus supporting batch camera-roll transfers, categorized local storage, and multi-PC screenshot sync.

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

### 2.1 Hybrid Transport: Smart Auto-Switch (Local LAN P2P + Cloud 5G Relay)
- **Zero Static IP / Zero Manual Switching:** Use the Cloudflare Relay WebSocket (`worker/`) as a lightweight signaling channel (`rtc-offer`, `rtc-answer`, `rtc-ice`) so Desktop (`desktop/`) and Mobile PWA (`worker/src/pwa.ts`) automatically establish a direct **WebRTC DataChannel** whenever both devices are on the same local network (host ICE candidates) — avoiding static IP requirements and iOS Safari HTTPS-to-HTTP mixed-content blocks.
- **Local LAN = Full Original Quality:** When the WebRTC LAN DataChannel is active, transfer photos and files directly over LAN in **full original resolution and size** (bypassing 1080p downscaling and Cloudflare payload limits, using chunked binary transfer).
- **Cloud / 5G Fallback (Restricted-Network Safe):** When away on 5G or restricted networks (or if the LAN DataChannel does not open within ~2 seconds), automatically route over standard outbound **HTTPS** and **WebSockets (`wss://`)** on **TCP port 443** via Cloudflare Relay — applying **1080p optimization** only to online/Cloud image uploads. No VPNs, no Tailscale, and no custom inbound ports required.
- **Live Connection Status:** Display a clear connection badge in both Mobile PWA and Desktop (`● Local LAN (Full Res)` vs. `● Cloud (5G)`), and automatically re-attempt LAN peering on network/focus changes (`online` / `visibilitychange`).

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
- First launch of the desktop app generates a private `roomId` + secret `token` and displays a **QR code** to pair a phone immediately.
- Users can connect multiple Windows PCs to the same room via a **pairing code** or **QR code**.
- Each PC reports its **device name** and **online status**, with a quick **Pause Sync** toggle in the tray.
- Include a **Custom Relay URL** setting in the Windows app so BYO Cloudflare Worker users can point to their own `.workers.dev` (or custom) URL and have the pairing QR code update automatically.

### 2.4 Windows 11 Electron Tray App (`desktop/`)
- **UI**: Dark-mode, frameless system-tray popover containing:
  - Online/offline status, active transport badge (`Local LAN` / `Cloud`), and connected devices indicator.
  - Quick **Pause Sync** toggle.
  - **Auto-start** toggle (launch on Windows login).
  - **Recent drop history** (click any thumbnail to open a dark-mode **click-to-zoom lightbox** with wheel/button zoom, drag-to-pan, **Copy to Clipboard**, and **Show in Folder**).
  - **Auto-resize** toggle (applies 1080p max width to Cloud/online transfers only; Local LAN transfers remain full resolution).
  - **HEIC-to-PNG** conversion for iPhone photos.
  - Pairing QR code / pairing code view & **Custom Relay URL** setting.
- **Categorized & User-Configurable Storage (`Settings → Storage`)**:
  - Default root folder: `Pictures\ClipDrop` (`path.join(app.getPath('pictures'), 'ClipDrop')`), with **"Change Folder"**, **"Open Folder"**, and **"Reset to Default"** buttons plus an **"Auto-save received items"** toggle (default ON).
  - Automatically categorize incoming drops into subfolders under the chosen root folder:
    - **`Photos/`** — camera photos and regular images.
    - **`Files/`** — non-image files (PDFs, docs, zips, etc.), **preserving original filenames**.
    - **`Screenshots/`** — screenshots (kept completely as-is in original quality).
  - Support optional date grouping in Settings (`YYYY-MM` default, `YYYY-MM-DD`, or `Flat`).
- **Native Windows Screenshot Capture**:
  - Watch the Windows clipboard so screenshots taken with the built-in Windows Snipping Tool (`Win+Shift+S`) are automatically captured into ClipDrop's history and can be synced to other devices in the room.
  - Use **hash-based deduplication** (e.g., SHA-256 of image payload) to prevent sync loops when writing incoming images to the clipboard.
- **Bulletproof Reliability**:
  - Handle Windows sleep/wake (`powerMonitor`), network switches, and auto-reconnect with **exponential backoff**.
  - Require an explicit delivery **`ACK`** from the receiving PC so the sender (Mobile PWA / Shortcut) confirms the item actually landed on the PC.
- **Easy Distribution**:
  - Package as a single Windows installer (**NSIS** via `electron-builder`).
  - Publish to **GitHub Releases** with **`electron-updater`** automatic updates.

### 2.5 Low-Friction Mobile Experience (iOS & Android)
- **Mobile PWA** (served directly from the Worker):
  - Scanning the QR code opens the dark-mode mobile PWA already paired to the room.
  - Displays online PCs, live transport mode (`Local LAN` / `Cloud`), and lets the user target a **specific PC** or **all online PCs**.
  - Supports **batch camera-roll uploads**, file drops, and quick screenshot sends with real-time delivery (`ACK`) feedback.
  - **Persistent History**: Persist "From PC" and "Sent from Phone" items in **IndexedDB** (`clipdrop-history-db`, capped at the last 50 items with oldest-first pruning), deduplicated by ID on reconnect, with a dedicated **"Clear History"** button.
  - **Click-to-Zoom Lightbox**: Tapping any image opens a full-screen lightbox with pinch-to-zoom / double-tap zoom and a close button.
  - **Explicit iOS / Android Setup Switcher**: Provide a segmented `[ iOS ] | [ Android ]` toggle in the Shortcut tab (auto-selecting the current OS, always manually switchable).
- **iOS Shortcut Endpoint**:
  - Provide a clean, authenticated **HTTP `POST`** endpoint (`workers.dev`) so the 1-tap iOS Shortcut (Back Tap / Action Button / Share Sheet) works reliably everywhere (both on 5G and Wi-Fi).
  - Defaults to the **last active PC** when no explicit target PC is provided.

---

## 3. Locked-In Architectural Decisions

1. **Batch Camera-Roll Transfers & Clipboard Behavior**:
   - Put the **most recent image** from a batch into the Windows clipboard (raw image data for universal `Ctrl+V` into AI tools and IDEs).
   - Store **all** images from the batch in **Recent Drop History** (one-click re-copy to clipboard).
   - Save **all** received items to disk into their respective category folder (`Photos/`, `Files/`, `Screenshots/`) when **Auto-save** is enabled.
2. **Desktop Renderer Stack (`desktop/`)**:
   - Use **React + Vite + TypeScript** for the Electron renderer UI.
3. **Two-Way Sync (PC → Mobile)**:
   - Screenshots captured on Windows (`Win+Shift+S`) sync to other connected Windows PCs **and** appear in the **Mobile PWA's live feed** so the user can tap-and-save them on mobile.
   - Include a **"Share PC Snips"** toggle in the Windows tray so outgoing PC screenshot sharing can be enabled/disabled independently.

---

## 4. Workflow & Engineering Rules

- **Always plan before coding.** Confirm architecture and key trade-offs before implementing each phase.
- **Minimal dependencies & clean Windows packaging.** Prefer Electron built-ins, standard Web APIs, and lightweight pure-JS/WASM libraries over heavy native C++ addons that complicate `electron-builder` NSIS packaging.
- **Security by default.** Never log room tokens or image payloads; treat `token` as a bearer secret and keep pairing credentials out of server logs (e.g., prefer URL hash fragments `#...` for QR pairing links so tokens are not logged by intermediate proxies).
- **Version Sync & Auto-Bump on Release (Single Source of Truth):**
  - Never hardcode or assume a version number from the prompt.
  - Before every release, read the current version from `desktop/package.json` **and** check the latest git tag (`git tag --sort=-v:refname | head -n 1`).
  - Automatically increment the patch version by `+1` from the **highest** existing version (e.g., `0.1.7` → `0.1.8`), unless a minor or major bump is explicitly requested.
  - Sync `desktop/package.json`, `worker/package.json`, and `worker/src/version.ts` to the exact same new version, run typechecks + E2E tests, deploy `worker/` with `npx wrangler deploy`, then commit, push `main`, and push the matching `v<new-version>` tag.
