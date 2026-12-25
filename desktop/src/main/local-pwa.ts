/**
 * Same-origin Local Wi-Fi Mobile/Tablet PWA served directly by Desktop's LocalLanServer (v0.2.1).
 * - Zero cloud relay dependencies, zero Service Worker / Web Push console errors on http:// LAN.
 * - Always streams untouched full-resolution raw bytes via same-origin POST /api/upload.
 * - Live WebSocket (/ws) + HTTP catch-up (GET /api/items?since=...) on wake/resume.
 */

export const APPLE_SHORTCUT_INSTALL_URL =
  "https://www.icloud.com/shortcuts/70506b34a5144467bd77cc7bca559618";

export interface LocalPwaEndpointHints {
  preferredBaseUrl?: string;
  directIpBaseUrl?: string;
}

/**
 * Offline-first App Shell Service Worker (/sw.js).
 * Automatically registered when served in a secure context (https:// or localhost),
 * allowing iOS & Android Home Screen PWAs to launch cleanly even while the PC server is offline.
 */
export function renderLocalSwJs(appVersion: string): string {
  const cacheName = `clipdrop-shell-v${appVersion}`;
  return `const CACHE_NAME = ${JSON.stringify(cacheName)};
const SHELL_ASSETS = [
  "/",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/apple-touch-icon.png",
  "/favicon.ico",
  "/icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/ws" || url.pathname === "/health") return;

  // Navigation requests: network-first with instant cached app-shell fallback when server is offline
  if (req.mode === "navigate" || url.pathname === "/" || url.pathname === "/index.html") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put("/", copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match("/").then((cached) => cached || new Response("ClipDrop Offline", { status: 503 })))
    );
    return;
  }

  // Static shell icons & manifest: cache-first
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
`;
}

export const LOCAL_PWA_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#2563eb"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="116" fill="#0b0f17"/>
  <rect x="40" y="40" width="432" height="432" rx="92" fill="url(#g)" opacity="0.16"/>
  <path d="M256 108c-58 76-112 138-112 204a112 112 0 1 0 224 0c0-66-54-128-112-204z" fill="url(#g)"/>
  <circle cx="224" cy="306" r="24" fill="#e0f2fe" opacity="0.85"/>
</svg>`;

export const LOCAL_PWA_MANIFEST_JSON = JSON.stringify(
  {
    name: "ClipDrop",
    short_name: "ClipDrop",
    description: "Fast, full-resolution local Wi-Fi photo, file, and text transfer with Windows 11",
    start_url: "/",
    display: "standalone",
    background_color: "#0b0f17",
    theme_color: "#0b0f17",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any maskable",
      },
    ],
  },
  null,
  2,
);

export function renderLocalPwaHtml(
  appVersion: string,
  hints?: LocalPwaEndpointHints,
): string {
  const preferredBaseJson = JSON.stringify((hints?.preferredBaseUrl || "").replace(/\/+$/, ""));
  const directIpBaseJson = JSON.stringify((hints?.directIpBaseUrl || "").replace(/\/+$/, ""));
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="#0b0f17" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="ClipDrop" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="icon" href="/favicon.ico" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <title>ClipDrop</title>
  <style>
    :root {
      --bg: #0b0f17;
      --surface: #131926;
      --surface-2: #1a2233;
      --border: #253047;
      --text: #eef2f9;
      --muted: #8b98b2;
      --accent: #38bdf8;
      --green: #34d399;
      --amber: #fbbf24;
      --red: #f87171;
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100%;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
      font-size: 15px;
      line-height: 1.4;
    }
    .app {
      max-width: 520px;
      margin: 0 auto;
      padding: max(12px, env(safe-area-inset-top)) 14px max(24px, env(safe-area-inset-bottom));
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .brand { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .logo-img {
      width: 38px; height: 38px; border-radius: 10px; flex-shrink: 0;
      object-fit: cover; box-shadow: 0 2px 10px rgba(56,189,248,0.22);
    }
    .brand-meta { min-width: 0; }
    .brand h1 { margin: 0; font-size: 16px; font-weight: 700; letter-spacing: -0.02em; display: flex; align-items: center; gap: 6px; }
    .status-row { display: flex; align-items: center; gap: 6px; margin-top: 3px; flex-wrap: nowrap; }
    .pill {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
      border: 1px solid transparent; white-space: nowrap;
    }
    .pill-dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; flex-shrink: 0; }
    .pill-green { background: rgba(52,211,153,0.14); color: var(--green); border-color: rgba(52,211,153,0.3); }
    .pill-amber { background: rgba(251,191,36,0.14); color: var(--amber); border-color: rgba(251,191,36,0.3); }
    .pill-red { background: rgba(248,113,113,0.14); color: var(--red); border-color: rgba(248,113,113,0.3); }
    .pill-slate { background: rgba(148,163,184,0.12); color: var(--muted); border-color: var(--border); }
    .pill-blue { background: rgba(56,189,248,0.14); color: var(--accent); border-color: rgba(56,189,248,0.3); }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 13px;
    }
    .card h2 { margin: 0 0 8px; font-size: 14px; font-weight: 700; }
    .muted { color: var(--muted); font-size: 13px; }
    .btn {
      appearance: none; border: 1px solid var(--border);
      background: var(--surface-2); color: var(--text);
      padding: 9px 13px; border-radius: 10px; font-size: 13.5px; font-weight: 600;
      cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      transition: opacity 0.15s, background 0.15s;
    }
    .btn:active { opacity: 0.78; }
    .btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .btn-primary { background: var(--accent); color: #04131c; border-color: transparent; }
    .btn-outline { background: transparent; color: var(--text); border-color: var(--border); }
    .btn-danger { background: rgba(248,113,113,0.14); color: var(--red); border-color: rgba(248,113,113,0.35); }
    .btn-sm { padding: 5px 10px; font-size: 12px; border-radius: 8px; }
    .btn-icon { width: 36px; height: 36px; padding: 0; border-radius: 10px; }
    .tabs {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px;
      background: var(--surface); border: 1px solid var(--border);
      border-radius: 12px; padding: 4px;
    }
    .tab {
      border: 0; background: transparent; color: var(--muted);
      padding: 8px 6px; border-radius: 9px; font-size: 13px; font-weight: 600; cursor: pointer;
    }
    .tab.active { background: var(--surface-2); color: var(--text); }
    .tab-tablet-label { display: none; }
    .targets { display: flex; flex-wrap: wrap; gap: 6px; }
    .target-pill {
      padding: 6px 11px; border-radius: 999px; font-size: 12.5px; font-weight: 600;
      border: 1px solid var(--border); background: var(--surface-2); color: var(--muted);
      cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
    }
    .target-pill.selected {
      background: rgba(56,189,248,0.16); color: var(--accent); border-color: rgba(56,189,248,0.5);
    }
    .drop-zone {
      border: 2px dashed #2e3d59; border-radius: 14px;
      padding: 20px 14px; text-align: center; background: rgba(56,189,248,0.04);
      cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 6px;
    }
    .drop-zone.dragover { border-color: var(--accent); background: rgba(56,189,248,0.12); }
    .drop-icon {
      width: 42px; height: 42px; border-radius: 12px;
      background: rgba(56,189,248,0.14); color: var(--accent);
      display: grid; place-items: center;
    }
    .drop-title { font-size: 15px; font-weight: 700; }
    .drop-sub { font-size: 12.5px; color: var(--muted); }
    .input {
      width: 100%; background: #0d1320; border: 1px solid var(--border);
      color: var(--text); border-radius: 10px; padding: 10px 12px; font-size: 14px; outline: none;
    }
    .input:focus { border-color: var(--accent); }
    .pin-input {
      font-size: 24px; font-weight: 700; letter-spacing: 0.35em; text-align: center;
      text-transform: uppercase; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .copy-box {
      display: flex; align-items: center; gap: 8px;
      background: #0d1320; border: 1px solid var(--border);
      border-radius: 10px; padding: 8px 10px;
    }
    .copy-box code {
      flex: 1; font-size: 12px; color: #c7d6ec; word-break: break-all;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .history-grid { display: flex; flex-direction: column; gap: 10px; }
    .feed-card {
      background: var(--surface); border: 1px solid var(--border);
      border-radius: 13px; overflow: hidden; display: flex; flex-direction: column; position: relative;
    }
    .feed-card img {
      width: 100%; max-height: 240px; object-fit: contain; background: #090d16;
      border-bottom: 1px solid var(--border); display: block;
    }
    .feed-footer {
      display: flex; align-items: center; justify-content: space-between;
      gap: 8px; padding: 9px 11px;
    }
    .feed-actions { display: flex; align-items: center; gap: 5px; flex-shrink: 0; }
    .list { display: flex; flex-direction: column; gap: 8px; }
    .item {
      display: flex; align-items: center; gap: 10px;
      background: #0d1320; border: 1px solid var(--border); border-radius: 10px; padding: 8px;
    }
    .item img { width: 48px; height: 48px; border-radius: 8px; object-fit: cover; flex-shrink: 0; }
    .item-body { flex: 1; min-width: 0; }
    .item-title { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .item-sub { font-size: 11.5px; color: var(--muted); }
    .item-err { font-size: 11.5px; color: var(--red); margin-top: 2px; }
    .settings-view { display: flex; flex-direction: column; gap: 12px; }
    .settings-topbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .lightbox {
      position: fixed; inset: 0; z-index: 999; background: rgba(5,8,14,0.94);
      display: flex; flex-direction: column;
    }
    .lightbox-bar {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: max(12px, env(safe-area-inset-top)) 14px 10px;
      border-bottom: 1px solid var(--border);
    }
    .lightbox-stage {
      flex: 1; overflow: auto; display: flex; align-items: center; justify-content: center; padding: 14px;
    }
    .lightbox-stage img { max-width: 100%; max-height: 100%; object-fit: contain; transition: transform 0.18s ease; }
    .lightbox-stage img.zoomed { transform: scale(2); cursor: zoom-out; }
    .toast {
      position: fixed; bottom: max(18px, env(safe-area-inset-bottom)); left: 50%;
      transform: translateX(-50%); background: #1e293b; color: #f8fafc;
      border: 1px solid #334155; padding: 9px 14px; border-radius: 999px;
      font-size: 13px; font-weight: 600; z-index: 1000;
      max-width: calc(100vw - 32px); white-space: normal; text-align: center;
      box-shadow: 0 8px 24px rgba(0,0,0,0.45);
    }
    .hidden { display: none !important; }
    .steps { margin: 8px 0 0; padding-left: 20px; color: var(--muted); font-size: 13px; }
    .steps li { margin-bottom: 5px; }
    @media (min-width: 768px) {
      .app { max-width: 1080px; }
      .tabs { grid-template-columns: repeat(2, 1fr); }
      .tab-mobile-only { display: none !important; }
      .tab-phone-label { display: none; }
      .tab-tablet-label { display: inline; }
      .dashboard-layout.workspace-active {
        display: grid; grid-template-columns: 380px 1fr; gap: 16px; align-items: start;
      }
      .dashboard-layout.workspace-active #tab-send,
      .dashboard-layout.workspace-active #tab-history { display: flex !important; }
      .mobile-only-card { display: none !important; }
      .history-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
      .feed-card img { height: 175px; }
    }
  </style>
</head>
<body>
  <div class="app">
    <header class="header">
      <div class="brand">
        <img src="/icon-192.png" alt="ClipDrop" class="logo-img" />
        <div class="brand-meta">
          <h1>ClipDrop <span class="pill pill-slate" style="font-size:10.5px;">v${appVersion}</span></h1>
          <div class="status-row">
            <span id="statusPill" class="pill pill-slate">
              <span class="pill-dot"></span>
              <span id="statusText">Not Paired</span>
            </span>
            <span id="selfDeviceBadge" class="pill pill-slate" style="cursor:pointer;" title="Tap to rename device"></span>
          </div>
        </div>
      </div>
      <button id="settingsBtn" class="btn btn-icon" type="button" title="Settings" aria-label="Settings">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
      </button>
    </header>

    <!-- Offline Banner (shown whenever PC server is asleep or unreachable) -->
    <div id="offlineBanner" class="card hidden" style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:10px 12px; background:rgba(251,191,36,0.10); border-color:rgba(251,191,36,0.35);">
      <div style="min-width:0;">
        <div style="font-size:12.5px; font-weight:600; color:#fde68a;">PC Server Offline</div>
        <div class="muted" style="font-size:11.5px;">Showing cached history — waiting for your PC to come back online…</div>
      </div>
      <button id="retryConnectBtn" class="btn btn-sm btn-outline" type="button" style="flex-shrink:0;">Retry</button>
    </div>

    <!-- Settings Overlay -->
    <section id="settingsPanel" class="settings-view hidden" aria-label="Settings">
      <div class="settings-topbar">
        <button id="settingsBackBtn" class="btn btn-sm btn-outline" type="button">← Back</button>
        <strong>Settings</strong>
        <button id="settingsDoneBtn" class="btn btn-sm btn-primary" type="button">Done</button>
      </div>
      <div class="card">
        <h2>This Device's Name</h2>
        <div style="display:flex; gap:8px;">
          <input id="deviceNameInput" class="input" type="text" maxlength="48" placeholder="e.g. iPhone, iPad" autocomplete="off" />
          <button id="saveDeviceNameBtn" class="btn btn-primary" type="button">Save</button>
        </div>
      </div>
      <div id="settingsPairingCard" class="card hidden">
        <h2>Pairing Code</h2>
        <p class="muted" style="margin:0 0 10px;">Copy your pairing code to restore quickly after adding ClipDrop to your Home Screen.</p>
        <button id="copyPairingCodeBtn" class="btn btn-primary" type="button" style="width:100%;">Copy Pairing Code</button>
      </div>
      <div class="card" style="display:flex; justify-content:space-between; align-items:center;">
        <div>
          <div style="font-weight:600;">Unpair This Device</div>
          <div class="muted" style="font-size:12px;">Clears saved room token from this browser</div>
        </div>
        <button id="unpairBtn" class="btn btn-sm btn-danger" type="button">Unpair</button>
      </div>
    </section>

    <!-- Unpaired View -->
    <section id="unpairedView" class="card hidden">
      <h2>Pair with 6-Character PIN</h2>
      <p class="muted" style="margin:0 0 10px;">In ClipDrop on your Windows PC, click <strong>Show QR Code → Generate 6-Char PIN</strong> and enter it below:</p>
      <div style="display:flex; flex-direction:column; gap:10px;">
        <input id="pinInput" class="input pin-input" type="text" maxlength="6" placeholder="A7K9M2" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" />
        <button id="pinClaimBtn" class="btn btn-primary" type="button">Pair with PIN</button>
        <div id="pinError" class="muted" style="color:var(--red);"></div>
      </div>
      <div class="muted" style="text-align:center; margin:12px 0;">— or paste pairing code / link —</div>
      <div style="display:flex; flex-direction:column; gap:8px;">
        <input id="pairInput" class="input" type="text" placeholder="clipdrop:... or pairing URL" autocomplete="off" />
        <button id="pairConnectBtn" class="btn" type="button">Connect</button>
        <div id="pairError" class="muted" style="color:var(--red);"></div>
      </div>
    </section>

    <!-- Paired Main View -->
    <div id="pairedView" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
      <nav class="tabs">
        <button class="tab active" data-tab="send">
          <span class="tab-phone-label">Send</span>
          <span class="tab-tablet-label">Workspace</span>
        </button>
        <button class="tab tab-mobile-only" data-tab="history">History <span id="historyTabBadge"></span></button>
        <button class="tab" data-tab="shortcut">Shortcut</button>
      </nav>

      <div id="dashboardLayout" class="dashboard-layout workspace-active">
        <!-- SEND VIEW -->
        <section id="tab-send" style="display:flex; flex-direction:column; gap:12px;">
          <div class="card">
            <h2>Target Device</h2>
            <div id="targetPills" class="targets"></div>
          </div>

          <label id="dropZone" class="drop-zone">
            <input id="fileInput" type="file" accept="image/*" multiple class="hidden" />
            <div class="drop-icon" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
            </div>
            <div class="drop-title">Tap to Send Photos or Screenshots</div>
            <div class="drop-sub">Untouched original resolution over Local Wi-Fi</div>
          </label>

          <div style="display:flex; gap:8px;">
            <button id="smartPasteBtn" class="btn btn-primary" type="button" style="flex:2;">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></svg>
              Paste &amp; Send
            </button>
            <label class="btn" style="flex:1; cursor:pointer;">
              <input id="anyFileInput" type="file" multiple class="hidden" />
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
              Files
            </label>
          </div>

          <div class="card">
            <h2>Send Text or Link</h2>
            <div style="display:flex; flex-direction:column; gap:8px;">
              <textarea id="textDropInput" class="input" rows="2" placeholder="Paste a URL or text snippet…" style="resize:vertical; font-family:inherit;"></textarea>
              <button id="sendTextBtn" class="btn btn-primary" type="button">Send Text</button>
            </div>
          </div>

          <div id="transferProgressBox" class="card hidden" style="padding:10px 13px;">
            <div style="display:flex; justify-content:space-between; font-size:12.5px; margin-bottom:6px;">
              <span id="transferProgressLabel" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">Uploading…</span>
              <span id="transferProgressPct" style="color:var(--accent); font-weight:600;">0%</span>
            </div>
            <div style="height:6px; border-radius:99px; background:#1e293b; overflow:hidden;">
              <div id="transferProgressFill" style="width:0%; height:100%; background:var(--accent); transition:width 0.12s ease;"></div>
            </div>
          </div>

          <div id="uploadsCard" class="card hidden mobile-only-card">
            <h2>Recent Transfers</h2>
            <div id="uploadsList" class="list"></div>
          </div>
        </section>

        <!-- HISTORY VIEW -->
        <section id="tab-history" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
          <div class="card" style="display:flex; flex-direction:column; gap:10px;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
              <h2 style="margin:0;">History <span id="historyHeaderCount" class="muted" style="font-weight:500;"></span></h2>
              <div style="display:flex; gap:6px;">
                <button id="toggleSelectBtn" class="btn btn-sm btn-outline" type="button">Select</button>
                <button id="clearHistoryBtn" class="btn btn-sm" type="button">Clear</button>
              </div>
            </div>
            <div id="clearConfirmBar" class="hidden" style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding:8px 10px; border-radius:8px; background:rgba(248,113,113,0.10); border:1px solid rgba(248,113,113,0.35); flex-wrap:wrap;">
              <span id="clearConfirmText" style="font-size:12px; color:#fecaca;">Clear unpinned items?</span>
              <div style="display:flex; gap:6px;">
                <button id="confirmClearBtn" class="btn btn-sm btn-danger" type="button">Clear Unpinned</button>
                <button id="cancelClearBtn" class="btn btn-sm btn-outline" type="button">Cancel</button>
              </div>
            </div>
            <div id="selectActionBar" class="hidden" style="display:flex; align-items:center; justify-content:space-between; gap:6px; padding:8px 10px; border-radius:8px; background:rgba(56,189,248,0.10); border:1px solid rgba(56,189,248,0.35); flex-wrap:wrap;">
              <div style="display:flex; gap:6px;">
                <button id="selectAllBtn" class="btn btn-sm btn-outline" type="button">Select All</button>
                <button id="clearSelBtn" class="btn btn-sm btn-outline" type="button">Clear Selection</button>
              </div>
              <div style="display:flex; gap:6px;">
                <button id="deleteSelectedBtn" class="btn btn-sm btn-danger" type="button" disabled>Delete Selected (0)</button>
                <button id="cancelSelectBtn" class="btn btn-sm btn-outline" type="button">Cancel</button>
              </div>
            </div>
          </div>

          <div id="historyEmpty" class="card" style="text-align:center; padding:28px 14px;">
            <div style="font-weight:600; margin-bottom:4px;">No Transfers Yet</div>
            <div class="muted">Photos, files, and links sent over Local Wi-Fi will appear here automatically.</div>
          </div>
          <div id="historyList" class="history-grid"></div>
        </section>
      </div>

      <!-- SHORTCUT VIEW -->
      <section id="tab-shortcut" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
        <div class="card" style="display:flex; flex-direction:column; gap:12px;">
          <div>
            <h2 style="margin:0 0 4px;">iPhone Share Sheet Shortcut</h2>
            <p class="muted" style="margin:0;">
              Share full-resolution photos, files, or links directly from iOS over Local Wi-Fi in two steps:
            </p>
          </div>

          <div style="display:flex; flex-direction:column; gap:8px; padding:10px; border-radius:10px; background:var(--surface-2); border:1px solid var(--border);">
            <div style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.06em; color:var(--accent);">
              Step 1 — Copy Shortcut Endpoint
            </div>
            <button id="copyShortcutUrlBtn" class="btn btn-primary" type="button" style="width:100%;">
              Copy Shortcut Endpoint
            </button>
            <div class="copy-box" style="margin:0;">
              <code id="scShortcutUrl" style="word-break:break-all; white-space:pre-wrap; font-size:11px; line-height:1.4;"></code>
            </div>
            <button id="copyShortcutIpBtn" class="btn btn-sm btn-outline hidden" type="button" style="width:100%;">
              Copy Direct IPv4 Fallback
            </button>
          </div>

          <div style="display:flex; flex-direction:column; gap:8px; padding:10px; border-radius:10px; background:var(--surface-2); border:1px solid var(--border);">
            <div style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.06em; color:var(--accent);">
              Step 2 — Install Apple Shortcut
            </div>
            <a
              id="installAppleShortcutLink"
              class="btn"
              href="${APPLE_SHORTCUT_INSTALL_URL}"
              target="_blank"
              rel="noopener noreferrer"
              style="width:100%; text-decoration:none; box-sizing:border-box;"
            >
              Install Apple Shortcut ↗
            </a>
          </div>

          <ul class="steps" style="margin:0; padding-left:18px; display:flex; flex-direction:column; gap:6px; font-size:12.5px; color:var(--muted); line-height:1.45;">
            <li>Paste the copied URL when Shortcuts asks during setup.</li>
            <li>Tap <strong style="color:var(--text);">Always Allow</strong> on the first share (and keep <strong style="color:var(--text);">Local Network</strong> enabled for Shortcuts in iOS Settings).</li>
            <li>For full-resolution camera shots, enable <strong style="color:var(--text);">Settings → Shortcuts → Advanced → Allow Sharing Large Amounts of Data</strong>.</li>
          </ul>
        </div>

        <div class="card">
          <h2>Add to Home Screen</h2>
          <p class="muted" style="margin:0 0 10px;">
            In Safari, tap <strong>Share → Add to Home Screen</strong> for instant full-screen access. Copy your pairing code first if you want to paste it right back in:
          </p>
          <button id="copyPairingShortcutBtn" class="btn" type="button" style="width:100%;">Copy Pairing Code</button>
        </div>
      </section>
    </div>
  </div>

  <!-- Full-Screen Image Lightbox -->
  <div id="imgLightbox" class="lightbox hidden" role="dialog" aria-modal="true">
    <div class="lightbox-bar">
      <span id="lightboxTitle" class="muted" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">Double-tap to zoom</span>
      <button id="lightboxCloseBtn" class="btn btn-sm" type="button">✕ Close</button>
    </div>
    <div id="lightboxStage" class="lightbox-stage">
      <img id="lightboxImg" src="" alt="Preview" />
    </div>
  </div>

  <div id="toast" class="toast hidden"></div>

  <script>
    (() => {
      const STORAGE_KEY = "clipdrop_local_creds_v2";
      const DEVICE_ID_KEY = "clipdrop_device_id_v1";
      const DEVICE_NAME_KEY = "clipdrop_device_name_v1";
      const CACHED_HISTORY_KEY = "clipdrop_cached_history_v1";
      const PREFERRED_BASE_URL = ${preferredBaseJson};
      const DIRECT_IP_BASE_URL = ${directIpBaseJson};
      const $ = (id) => document.getElementById(id);

      let creds = null; // { roomId, token, deviceId }
      let ws = null;
      let reconnectAttempt = 0;
      let reconnectTimer = null;
      let pingTimer = null;
      let devices = [];
      let selectedTarget = "all";
      let activeTab = "send";
      let settingsOpen = false;
      let historyItems = [];
      let latestItemTs = 0;
      let selectMode = false;
      const selectedIds = new Set();
      const uploads = new Map();
      let isDispatchingFiles = false;

      const TRASH_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';

      function showToast(msg) {
        const el = $("toast");
        el.textContent = msg;
        el.classList.remove("hidden");
        clearTimeout(showToast._t);
        showToast._t = setTimeout(() => el.classList.add("hidden"), 2500);
      }

      async function copyText(text, label) {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
            showToast(label + " copied");
            return;
          }
        } catch {}
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        showToast(label + " copied");
      }

      function randomId(prefix) {
        const arr = new Uint8Array(6);
        crypto.getRandomValues(arr);
        return prefix + "_" + Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
      }

      function createTransferId() {
        if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
          return crypto.randomUUID();
        }
        return randomId("tx") + "_" + Date.now().toString(36);
      }

      function detectDeviceName() {
        const ua = navigator.userAgent || "";
        if (/iPad/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "iPad";
        if (/iPhone/i.test(ua)) return "iPhone";
        if (/Android/i.test(ua)) return "Android";
        return "Mobile Device";
      }

      function getDeviceName() {
        try {
          const saved = (localStorage.getItem(DEVICE_NAME_KEY) || "").trim();
          if (saved) return saved.slice(0, 48);
        } catch {}
        return detectDeviceName();
      }

      function getStableDeviceId() {
        try {
          let id = localStorage.getItem(DEVICE_ID_KEY);
          if (id && id.length >= 4) return id;
          id = randomId("mob");
          localStorage.setItem(DEVICE_ID_KEY, id);
          return id;
        } catch {
          return randomId("mob");
        }
      }

      function encodeBase64Url(str) {
        return btoa(unescape(encodeURIComponent(str))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
      }

      function decodeBase64Url(str) {
        let s = str.replace(/-/g, "+").replace(/_/g, "/");
        while (s.length % 4) s += "=";
        return decodeURIComponent(escape(atob(s)));
      }

      function buildPairingCode() {
        if (!creds) return "";
        return "clipdrop:" + encodeBase64Url(JSON.stringify({ r: location.origin, i: creds.roomId, t: creds.token }));
      }

      function getPreferredShortcutBase() {
        if (PREFERRED_BASE_URL) return PREFERRED_BASE_URL;
        return location.origin;
      }

      function buildShortcutUrl(baseOverride) {
        if (!creds) return "";
        const base = (baseOverride || getPreferredShortcutBase()).replace(/\\/+$/, "");
        return base + "/api/shortcut?room=" + encodeURIComponent(creds.roomId) + "&token=" + encodeURIComponent(creds.token);
      }

      function parsePairingString(raw) {
        const s = (raw || "").trim();
        if (!s) throw new Error("Paste a pairing code or link first");
        if (s.toLowerCase().startsWith("clipdrop:")) {
          const obj = JSON.parse(decodeBase64Url(s.slice(9).trim()));
          if (!obj.i || !obj.t) throw new Error("Invalid pairing code");
          return { roomId: obj.i, token: obj.t };
        }
        const url = new URL(s);
        const hash = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
        const params = new URLSearchParams(hash || url.search);
        const roomId = params.get("room");
        const token = params.get("token");
        if (!roomId || !token) throw new Error("Missing room or token in link");
        return { roomId, token };
      }

      function saveCreds(roomId, token) {
        const next = { roomId, token, deviceId: getStableDeviceId() };
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch {}
        creds = next;
        return next;
      }

      function loadInitialCreds() {
        if (location.hash && location.hash.length > 1) {
          const params = new URLSearchParams(location.hash.slice(1));
          const roomId = params.get("room");
          const token = params.get("token");
          if (roomId && token) {
            const next = saveCreds(roomId, token);
            history.replaceState(null, "", location.pathname);
            return next;
          }
        }
        try {
          const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
          if (saved && saved.roomId && saved.token) {
            saved.deviceId = getStableDeviceId();
            return saved;
          }
        } catch {}
        return null;
      }

      function authHeaders(extra) {
        return Object.assign(
          {
            Authorization: "Bearer " + creds.token,
            "X-Room-Id": creds.roomId,
            "X-Device-Id": creds.deviceId,
            "X-Device-Name": encodeURIComponent(getDeviceName()),
          },
          extra || {},
        );
      }

      function itemFileUrl(item) {
        if (!creds || !item || !item.fileUrl) return "";
        return item.fileUrl + "?room=" + encodeURIComponent(creds.roomId) + "&token=" + encodeURIComponent(creds.token);
      }

      function escapeHtml(s) {
        return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      }

      function formatBytes(n) {
        if (!n || n < 1024) return (n || 0) + " B";
        if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
        return (n / (1024 * 1024)).toFixed(2) + " MB";
      }

      function isHttpUrl(str) {
        try {
          const u = new URL((str || "").trim());
          return u.protocol === "https:" || u.protocol === "http:";
        } catch {
          return false;
        }
      }

      function setStatus(tone, text) {
        $("statusPill").className = "pill pill-" + tone;
        $("statusText").textContent = text;
      }

      function syncDeviceBadge() {
        $("selfDeviceBadge").textContent = getDeviceName();
      }

      function setSettingsOpen(open) {
        settingsOpen = Boolean(open);
        $("settingsPanel").classList.toggle("hidden", !settingsOpen);
        $("settingsPairingCard").classList.toggle("hidden", !creds);
        if (settingsOpen) {
          $("pairedView").classList.add("hidden");
          $("unpairedView").classList.add("hidden");
          $("deviceNameInput").value = getDeviceName();
          window.scrollTo(0, 0);
        } else {
          renderViews();
          if (creds) switchToTab(activeTab);
        }
      }

      function switchToTab(tab) {
        activeTab = tab || "send";
        const isShortcut = activeTab === "shortcut";
        document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === activeTab));
        $("dashboardLayout").classList.toggle("hidden", isShortcut);
        $("dashboardLayout").classList.toggle("workspace-active", !isShortcut);
        $("tab-shortcut").classList.toggle("hidden", !isShortcut);
        if (!isShortcut) {
          $("tab-send").classList.toggle("hidden", activeTab !== "send");
          $("tab-history").classList.toggle("hidden", activeTab !== "history");
        }
      }

      function renderViews() {
        $("settingsPairingCard").classList.toggle("hidden", !creds);
        if (!creds) {
          $("pairedView").classList.add("hidden");
          $("unpairedView").classList.toggle("hidden", settingsOpen);
          setStatus("slate", "Not Paired");
          return;
        }
        $("unpairedView").classList.add("hidden");
        $("pairedView").classList.toggle("hidden", settingsOpen);
        const prefBase = getPreferredShortcutBase();
        $("scShortcutUrl").textContent = buildShortcutUrl(prefBase);
        const showIpFallback = Boolean(DIRECT_IP_BASE_URL && DIRECT_IP_BASE_URL !== prefBase);
        $("copyShortcutIpBtn").classList.toggle("hidden", !showIpFallback);
        renderTargets();
      }

      function renderTargets() {
        const box = $("targetPills");
        box.innerHTML = "";
        const selfId = creds ? creds.deviceId : "";
        const others = devices.filter((d) => d.deviceId !== selfId);
        if (selectedTarget !== "all" && !others.some((d) => d.deviceId === selectedTarget)) {
          selectedTarget = "all";
        }
        const allBtn = document.createElement("button");
        allBtn.type = "button";
        allBtn.className = "target-pill" + (selectedTarget === "all" ? " selected" : "");
        allBtn.textContent = others.length > 0 ? "All Devices (" + others.length + ")" : "Windows PC";
        allBtn.onclick = () => { selectedTarget = "all"; renderTargets(); };
        box.appendChild(allBtn);

        for (const dev of others) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "target-pill" + (selectedTarget === dev.deviceId ? " selected" : "");
          const isOnline = dev.online !== false;
          const dot = document.createElement("span");
          dot.style.cssText =
            "display:inline-block; width:7px; height:7px; border-radius:50%; margin-right:6px; vertical-align:middle; background:" +
            (isOnline ? "var(--green)" : "#64748b") + ";";
          btn.appendChild(dot);
          btn.appendChild(document.createTextNode(dev.deviceName + (isOnline ? "" : " (Asleep)")));
          btn.onclick = () => { selectedTarget = dev.deviceId; renderTargets(); };
          box.appendChild(btn);
        }
      }

      function setTransferProgress(active, label, pct) {
        const box = $("transferProgressBox");
        box.classList.toggle("hidden", !active);
        if (active) {
          const clamped = Math.max(0, Math.min(100, Math.round(pct)));
          $("transferProgressLabel").textContent = label;
          $("transferProgressPct").textContent = clamped + "%";
          $("transferProgressFill").style.width = clamped + "%";
        }
      }

      function renderUploads() {
        const list = $("uploadsList");
        const entries = Array.from(uploads.values()).reverse().slice(0, 6);
        $("uploadsCard").classList.toggle("hidden", entries.length === 0);
        list.innerHTML = "";
        for (const u of entries) {
          const row = document.createElement("div");
          row.className = "item";
          if (u.previewUrl) {
            const img = document.createElement("img");
            img.src = u.previewUrl;
            row.appendChild(img);
          }
          const body = document.createElement("div");
          body.className = "item-body";
          body.innerHTML =
            '<div class="item-title">' + escapeHtml(u.filename) + "</div>" +
            '<div class="item-sub">' + formatBytes(u.size) + "</div>" +
            (u.error ? '<div class="item-err">' + escapeHtml(u.error) + "</div>" : "");
          const pill = document.createElement("span");
          pill.className = "pill pill-" + u.tone;
          pill.textContent = u.statusText;
          row.append(body, pill);
          list.appendChild(row);
        }
      }

      function openLightbox(src, title) {
        if (!src) return;
        const img = $("lightboxImg");
        img.src = src;
        img.classList.remove("zoomed");
        $("lightboxTitle").textContent = title || "Double-tap to zoom";
        $("imgLightbox").classList.remove("hidden");
      }

      function closeLightbox() {
        $("imgLightbox").classList.add("hidden");
        $("lightboxImg").classList.remove("zoomed");
      }

      function persistHistoryCache() {
        try {
          const compact = historyItems.slice(0, 40);
          localStorage.setItem(CACHED_HISTORY_KEY, JSON.stringify(compact));
        } catch {}
      }

      function loadHistoryCache() {
        try {
          const parsed = JSON.parse(localStorage.getItem(CACHED_HISTORY_KEY) || "[]");
          if (Array.isArray(parsed) && parsed.length > 0) {
            historyItems = parsed;
            latestItemTs = historyItems.reduce((mx, it) => Math.max(mx, it.createdAt || 0), 0);
            renderHistory();
          }
        } catch {}
      }

      function mergeItems(incoming, replaceAll) {
        if (replaceAll) {
          historyItems = incoming.slice();
        } else {
          const byId = new Map(historyItems.map((it) => [it.id, it]));
          for (const it of incoming) byId.set(it.id, it);
          historyItems = Array.from(byId.values());
        }
        historyItems.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        latestItemTs = historyItems.reduce((mx, it) => Math.max(mx, it.createdAt || 0), latestItemTs);
        persistHistoryCache();
        renderHistory();
      }

      async function fetchHistory(sinceTs) {
        if (!creds) return;
        try {
          const qs = sinceTs ? "?since=" + encodeURIComponent(String(sinceTs)) : "?limit=100";
          const res = await fetch("/api/items" + qs, { cache: "no-store", headers: authHeaders() });
          if (!res.ok) return;
          const data = await res.json();
          if (data && data.ok && Array.isArray(data.items)) {
            mergeItems(data.items, !sinceTs);
          }
        } catch {}
      }

      async function deleteItemsOnServer(ids) {
        if (!creds || !ids.length) return;
        try {
          if (ids.length === 1) {
            await fetch("/api/items/" + encodeURIComponent(ids[0]), { method: "DELETE", headers: authHeaders() });
          } else {
            await fetch("/api/items/delete", {
              method: "POST",
              headers: authHeaders({ "Content-Type": "application/json" }),
              body: JSON.stringify({ ids }),
            });
          }
          const set = new Set(ids);
          historyItems = historyItems.filter((it) => !set.has(it.id));
          for (const id of ids) selectedIds.delete(id);
          renderHistory();
          showToast(ids.length === 1 ? "Item deleted" : "Deleted " + ids.length + " items");
        } catch {
          showToast("Delete failed");
        }
      }

      async function togglePinOnServer(id) {
        if (!creds) return;
        try {
          const res = await fetch("/api/items/" + encodeURIComponent(id) + "/pin", {
            method: "POST",
            headers: authHeaders(),
          });
          if (!res.ok) return;
          const data = await res.json();
          if (data && data.item) mergeItems([data.item], false);
        } catch {}
      }

      function renderHistory() {
        const count = historyItems.length;
        $("historyTabBadge").textContent = count > 0 ? "(" + count + ")" : "";
        $("historyHeaderCount").textContent = count > 0 ? "(" + count + ")" : "";
        $("historyEmpty").classList.toggle("hidden", count > 0);
        $("toggleSelectBtn").textContent = selectMode ? "Done" : "Select";
        $("toggleSelectBtn").className = selectMode ? "btn btn-sm btn-primary" : "btn btn-sm btn-outline";
        $("selectActionBar").classList.toggle("hidden", !selectMode);
        $("deleteSelectedBtn").textContent = "Delete Selected (" + selectedIds.size + ")";
        $("deleteSelectedBtn").disabled = selectedIds.size === 0;

        const list = $("historyList");
        list.innerHTML = "";
        for (const item of historyItems) {
          const card = document.createElement("div");
          card.className = "feed-card";
          const checked = selectedIds.has(item.id);
          if (selectMode && checked) card.style.borderColor = "var(--accent)";

          if (selectMode) {
            const cbWrap = document.createElement("label");
            cbWrap.style.cssText = "position:absolute; top:8px; left:8px; z-index:4; background:rgba(10,14,22,0.86); border:1px solid var(--border); border-radius:6px; padding:4px 6px; display:inline-flex;";
            const cb = document.createElement("input");
            cb.type = "checkbox";
            cb.checked = checked;
            cb.style.cssText = "width:16px; height:16px; accent-color:var(--accent);";
            cb.onchange = (e) => {
              e.stopPropagation();
              if (cb.checked) selectedIds.add(item.id);
              else selectedIds.delete(item.id);
              renderHistory();
            };
            cbWrap.appendChild(cb);
            card.appendChild(cbWrap);
          }

          if (item.kind === "text") {
            const box = document.createElement("div");
            box.style.cssText = "padding:12px 14px; background:#090d16; font-size:13.5px; white-space:pre-wrap; word-break:break-word; max-height:160px; overflow-y:auto; border-bottom:1px solid var(--border); flex:1;";
            box.textContent = item.textContent || item.filename;
            card.appendChild(box);
          } else if (item.kind === "image") {
            const img = document.createElement("img");
            const fullUrl = itemFileUrl(item);
            img.src = item.thumbnailDataUrl || fullUrl;
            img.alt = item.filename || "Photo";
            img.style.cursor = selectMode ? "pointer" : "zoom-in";
            img.onclick = () => {
              if (selectMode) {
                if (selectedIds.has(item.id)) selectedIds.delete(item.id);
                else selectedIds.add(item.id);
                renderHistory();
              } else {
                openLightbox(fullUrl || img.src, item.filename);
              }
            };
            card.appendChild(img);
          } else {
            const tile = document.createElement("div");
            tile.style.cssText = "height:120px; padding:12px; background:#090d16; border-bottom:1px solid var(--border); display:flex; flex-direction:column; align-items:center; justify-content:center; gap:5px; text-align:center;";
            tile.innerHTML =
              '<div style="font-size:13px; font-weight:600; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + escapeHtml(item.filename) + "</div>" +
              '<div class="muted" style="font-size:11.5px;">' + formatBytes(item.byteLength) + "</div>";
            card.appendChild(tile);
          }

          const footer = document.createElement("div");
          footer.className = "feed-footer";
          const info = document.createElement("div");
          info.style.minWidth = "0";
          info.innerHTML =
            '<div style="font-weight:600; font-size:12.5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' +
            (item.pinned ? "★ " : "") + escapeHtml(item.fromDeviceName || "Device") +
            '</div><div class="muted" style="font-size:11px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' +
            escapeHtml(item.filename) + " • " + formatBytes(item.byteLength) +
            "</div>";

          const actions = document.createElement("div");
          actions.className = "feed-actions";

          const pinBtn = document.createElement("button");
          pinBtn.type = "button";
          pinBtn.className = "btn btn-sm btn-outline";
          pinBtn.style.cssText = "padding:5px 7px;" + (item.pinned ? "color:var(--amber); border-color:rgba(251,191,36,0.45);" : "");
          pinBtn.textContent = "★";
          pinBtn.title = item.pinned ? "Unpin" : "Pin favorite";
          pinBtn.onclick = (e) => { e.stopPropagation(); void togglePinOnServer(item.id); };
          actions.appendChild(pinBtn);

          if (item.kind === "text") {
            if (isHttpUrl(item.textContent)) {
              const a = document.createElement("a");
              a.href = item.textContent.trim();
              a.target = "_blank";
              a.rel = "noopener noreferrer";
              a.className = "btn btn-sm";
              a.style.textDecoration = "none";
              a.textContent = "Open ↗";
              actions.appendChild(a);
            }
            const cp = document.createElement("button");
            cp.type = "button";
            cp.className = "btn btn-sm btn-primary";
            cp.textContent = "Copy";
            cp.onclick = (e) => { e.stopPropagation(); void copyText(item.textContent || "", "Text"); };
            actions.appendChild(cp);
          } else {
            const dl = document.createElement("a");
            dl.href = itemFileUrl(item);
            dl.download = item.filename || "clipdrop-file";
            dl.className = "btn btn-sm btn-primary";
            dl.style.textDecoration = "none";
            dl.textContent = "Save";
            dl.onclick = (e) => e.stopPropagation();
            actions.appendChild(dl);
          }

          const trash = document.createElement("button");
          trash.type = "button";
          trash.className = "btn btn-sm btn-outline";
          trash.style.cssText = "padding:5px 7px; color:var(--red); border-color:rgba(248,113,113,0.35);";
          trash.innerHTML = TRASH_SVG;
          trash.title = "Delete item";
          trash.onclick = (e) => { e.stopPropagation(); void deleteItemsOnServer([item.id]); };
          actions.appendChild(trash);

          footer.append(info, actions);
          card.appendChild(footer);
          list.appendChild(card);
        }
      }

      function uploadFileViaXhr(file, transferId, onProgress) {
        return new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          let stallTimer = null;
          let settled = false;
          const finish = (fn, val) => {
            if (settled) return;
            settled = true;
            if (stallTimer) clearTimeout(stallTimer);
            fn(val);
          };
          const resetStall = () => {
            if (stallTimer) clearTimeout(stallTimer);
            stallTimer = setTimeout(() => {
              try { xhr.abort(); } catch {}
              finish(reject, new Error("Upload stalled > 60s"));
            }, 60000);
          };
          xhr.open("POST", "/api/upload", true);
          xhr.setRequestHeader("Authorization", "Bearer " + creds.token);
          xhr.setRequestHeader("X-Room-Id", creds.roomId);
          xhr.setRequestHeader("X-Target-Device", selectedTarget);
          xhr.setRequestHeader("X-Source", "mobile");
          xhr.setRequestHeader("X-Device-Id", creds.deviceId);
          xhr.setRequestHeader("X-Device-Name", encodeURIComponent(getDeviceName()));
          xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name || "photo.jpg"));
          xhr.setRequestHeader("X-Transfer-Id", transferId);
          xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
          xhr.upload.onprogress = (ev) => {
            resetStall();
            if (onProgress && ev.lengthComputable && ev.total > 0) {
              onProgress(ev.loaded / ev.total);
            }
          };
          xhr.onload = () => {
            let data = null;
            try { data = JSON.parse(xhr.responseText || "null"); } catch {}
            if (xhr.status >= 200 && xhr.status < 300 && data && data.ok !== false) {
              finish(resolve, data);
            } else {
              finish(reject, new Error((data && (data.error || data.message)) || ("HTTP " + xhr.status)));
            }
          };
          xhr.onerror = () => finish(reject, new Error("Network error uploading to PC"));
          xhr.onabort = () => finish(reject, new Error("Upload aborted"));
          resetStall();
          xhr.send(file);
        });
      }

      async function sendFiles(files) {
        const valid = files.filter((f) => f && f.size > 0);
        if (valid.length === 0 || !creds) return;
        if (isDispatchingFiles) {
          showToast("Upload already in progress…");
          return;
        }
        isDispatchingFiles = true;
        try {
          for (let i = 0; i < valid.length; i++) {
            const file = valid[i];
            const localId = randomId("up");
            const transferId = createTransferId();
            const isImg = (file.type || "").startsWith("image/");
            const previewUrl = isImg ? URL.createObjectURL(file) : "";
            uploads.set(localId, {
              filename: file.name || "file",
              size: file.size,
              previewUrl,
              tone: "slate",
              statusText: "Uploading…",
              error: "",
            });
            renderUploads();
            setTransferProgress(true, "Uploading " + (file.name || "file") + " (" + (i + 1) + "/" + valid.length + ")", (i / valid.length) * 100);
            try {
              const data = await uploadFileViaXhr(file, transferId, (frac) => {
                setTransferProgress(true, "Uploading " + (file.name || "file") + " (" + (i + 1) + "/" + valid.length + ")", ((i + frac) / valid.length) * 100);
              });
              const u = uploads.get(localId);
              if (u) {
                u.tone = "green";
                u.statusText = "Sent ✓";
                renderUploads();
              }
              if (data && data.item) mergeItems([data.item], false);
              showToast("Sent " + (file.name || "file") + " ✓");
            } catch (err) {
              const u = uploads.get(localId);
              const msg = err && err.message ? err.message : "Upload failed";
              if (u) {
                u.tone = "red";
                u.statusText = "Failed";
                u.error = msg;
                renderUploads();
              }
              showToast("Upload failed: " + msg);
            }
          }
        } finally {
          isDispatchingFiles = false;
          setTransferProgress(false, "", 0);
        }
      }

      async function sendTextDrop(rawText) {
        const text = (rawText || "").trim();
        if (!text || !creds) {
          showToast("Enter or paste text first");
          return;
        }
        try {
          const res = await fetch("/api/upload", {
            method: "POST",
            headers: authHeaders({
              "Content-Type": "application/json",
              "X-Source": "mobile",
              "X-Target-Device": selectedTarget,
              "X-Transfer-Id": createTransferId(),
            }),
            body: JSON.stringify({ text }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.ok) {
            if (data.item) mergeItems([data.item], false);
            showToast("Sent to PC ✓");
          } else {
            showToast(data.error || "Send failed");
          }
        } catch {
          showToast("Network error sending text");
        }
      }

      function connectWs() {
        if (!creds) return;
        clearTimeout(reconnectTimer);
        clearInterval(pingTimer);
        if (ws) { try { ws.close(1000, "Reconnecting"); } catch {} ws = null; }
        const proto = location.protocol === "https:" ? "wss:" : "ws:";
        const socket = new WebSocket(proto + "//" + location.host + "/ws?room=" + encodeURIComponent(creds.roomId));
        ws = socket;
        setStatus("amber", "Connecting…");

        socket.onopen = () => {
          if (ws !== socket) return;
          socket.send(JSON.stringify({
            type: "auth",
            token: creds.token,
            deviceId: creds.deviceId,
            deviceName: getDeviceName(),
            role: "mobile",
          }));
        };

        socket.onmessage = (ev) => {
          if (ws !== socket || typeof ev.data !== "string") return;
          if (ev.data === "pong") return;
          let msg;
          try { msg = JSON.parse(ev.data); } catch { return; }
          if (msg.type === "auth:ok") {
            reconnectAttempt = 0;
            devices = msg.devices || [];
            setStatus("green", "Connected");
            $("offlineBanner").classList.add("hidden");
            renderTargets();
            void fetchHistory(0);
            clearInterval(pingTimer);
            pingTimer = setInterval(() => {
              if (ws && ws.readyState === WebSocket.OPEN) ws.send("ping");
            }, 15000);
          } else if (msg.type === "auth:error") {
            setStatus("red", "Invalid Token");
            $("offlineBanner").classList.add("hidden");
            showToast("Token rejected — re-pair from PC");
          } else if (msg.type === "presence") {
            devices = msg.devices || [];
            renderTargets();
          } else if (msg.type === "item:added" || msg.type === "item:updated") {
            if (msg.item) mergeItems([msg.item], false);
          } else if (msg.type === "item:deleted") {
            const set = new Set(msg.ids || []);
            historyItems = historyItems.filter((it) => !set.has(it.id));
            for (const id of set) selectedIds.delete(id);
            persistHistoryCache();
            renderHistory();
          } else if (msg.type === "history:cleared") {
            void fetchHistory(0);
          }
        };

        socket.onclose = (ev) => {
          if (ws !== socket) return;
          ws = null;
          clearInterval(pingTimer);
          if (ev.code === 4003 || ev.code === 4001) { setStatus("red", "Unauthorized"); return; }
          if (ev.code === 4000) return;
          setStatus("amber", "Server Offline");
          $("offlineBanner").classList.remove("hidden");
          reconnectTimer = setTimeout(connectWs, Math.min(10000, 600 * Math.pow(2, reconnectAttempt++)));
        };
      }

      // Wire events
      document.querySelectorAll(".tab").forEach((btn) => {
        btn.addEventListener("click", () => switchToTab(btn.dataset.tab || "send"));
      });
      $("settingsBtn").addEventListener("click", () => setSettingsOpen(!settingsOpen));
      $("selfDeviceBadge").addEventListener("click", () => setSettingsOpen(true));
      $("settingsBackBtn").addEventListener("click", () => setSettingsOpen(false));
      $("settingsDoneBtn").addEventListener("click", () => setSettingsOpen(false));
      $("saveDeviceNameBtn").addEventListener("click", () => {
        const next = ($("deviceNameInput").value || "").trim().slice(0, 48) || detectDeviceName();
        try { localStorage.setItem(DEVICE_NAME_KEY, next); } catch {}
        syncDeviceBadge();
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "device:update", deviceName: next }));
        }
        showToast("Saved name: " + next);
      });
      $("copyPairingCodeBtn").addEventListener("click", () => void copyText(buildPairingCode(), "Pairing code"));
      $("copyPairingShortcutBtn").addEventListener("click", () => void copyText(buildPairingCode(), "Pairing code"));
      $("copyShortcutUrlBtn").addEventListener("click", async () => {
        const btn = $("copyShortcutUrlBtn");
        await copyText(buildShortcutUrl(), "Shortcut endpoint");
        const prev = btn.textContent;
        btn.textContent = "Copied! ✓";
        setTimeout(() => { btn.textContent = prev; }, 1800);
      });
      $("copyShortcutIpBtn").addEventListener("click", async () => {
        const btn = $("copyShortcutIpBtn");
        await copyText(buildShortcutUrl(DIRECT_IP_BASE_URL), "Direct IPv4 endpoint");
        const prev = btn.textContent;
        btn.textContent = "Copied IPv4! ✓";
        setTimeout(() => { btn.textContent = prev; }, 1800);
      });
      $("unpairBtn").addEventListener("click", () => {
        try { localStorage.removeItem(STORAGE_KEY); } catch {}
        creds = null;
        if (ws) { try { ws.close(1000, "Unpaired"); } catch {} ws = null; }
        setSettingsOpen(false);
        renderViews();
        showToast("Unpaired");
      });

      $("pinInput").addEventListener("input", (e) => {
        e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
      });
      $("pinClaimBtn").addEventListener("click", async () => {
        const pin = $("pinInput").value.trim().toUpperCase();
        $("pinError").textContent = "";
        if (pin.length !== 6) { $("pinError").textContent = "Enter the 6-character PIN from your PC."; return; }
        $("pinClaimBtn").disabled = true;
        try {
          const res = await fetch("/api/pin/claim", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pin }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) { $("pinError").textContent = data.error || "PIN invalid or expired"; return; }
          saveCreds(data.roomId, data.token);
          $("pinInput").value = "";
          renderViews();
          connectWs();
          showToast("Paired over Local Wi-Fi ✓");
        } catch {
          $("pinError").textContent = "Could not reach PC server";
        } finally {
          $("pinClaimBtn").disabled = false;
        }
      });
      $("pairConnectBtn").addEventListener("click", () => {
        $("pairError").textContent = "";
        try {
          const parsed = parsePairingString($("pairInput").value);
          saveCreds(parsed.roomId, parsed.token);
          $("pairInput").value = "";
          renderViews();
          connectWs();
          showToast("Paired over Local Wi-Fi ✓");
        } catch (err) {
          $("pairError").textContent = err.message || "Invalid pairing code";
        }
      });

      $("fileInput").addEventListener("change", (e) => {
        const picked = Array.from(e.target.files || []);
        e.target.value = "";
        void sendFiles(picked);
      });
      $("anyFileInput").addEventListener("change", (e) => {
        const picked = Array.from(e.target.files || []);
        e.target.value = "";
        void sendFiles(picked);
      });
      const dz = $("dropZone");
      dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
      dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
      dz.addEventListener("drop", (e) => {
        e.preventDefault();
        dz.classList.remove("dragover");
        void sendFiles(Array.from(e.dataTransfer?.files || []));
      });

      $("sendTextBtn").addEventListener("click", () => {
        const val = $("textDropInput").value;
        if (!val.trim()) { showToast("Type or paste text first"); return; }
        $("textDropInput").value = "";
        void sendTextDrop(val);
      });

      $("smartPasteBtn").addEventListener("click", async () => {
        if (!creds) return;
        if (navigator.clipboard && typeof navigator.clipboard.read === "function") {
          try {
            const items = await navigator.clipboard.read();
            const imgs = [];
            for (const it of items) {
              const imgType = it.types.find((t) => t.startsWith("image/"));
              if (imgType) {
                const blob = await it.getType(imgType);
                const ext = imgType.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
                imgs.push(new File([blob], "clipboard." + ext, { type: imgType }));
              }
            }
            if (imgs.length > 0) { await sendFiles(imgs); return; }
            for (const it of items) {
              if (it.types.includes("text/plain")) {
                const text = (await (await it.getType("text/plain")).text()).trim();
                if (text) { await sendTextDrop(text); return; }
              }
            }
          } catch {}
        }
        if (navigator.clipboard && typeof navigator.clipboard.readText === "function") {
          try {
            const txt = (await navigator.clipboard.readText() || "").trim();
            if (txt) { await sendTextDrop(txt); return; }
          } catch {}
        }
        showToast("Tap the text box below to paste, or use the photo picker");
        $("textDropInput").focus();
      });

      // History multi-select & guarded Clear Unpinned
      $("toggleSelectBtn").addEventListener("click", () => {
        selectMode = !selectMode;
        if (!selectMode) selectedIds.clear();
        $("clearConfirmBar").classList.add("hidden");
        renderHistory();
      });
      $("selectAllBtn").addEventListener("click", () => {
        for (const it of historyItems) selectedIds.add(it.id);
        renderHistory();
      });
      $("clearSelBtn").addEventListener("click", () => {
        selectedIds.clear();
        renderHistory();
      });
      $("cancelSelectBtn").addEventListener("click", () => {
        selectMode = false;
        selectedIds.clear();
        renderHistory();
      });
      $("deleteSelectedBtn").addEventListener("click", () => {
        const ids = Array.from(selectedIds);
        selectMode = false;
        selectedIds.clear();
        void deleteItemsOnServer(ids);
      });

      $("clearHistoryBtn").addEventListener("click", () => {
        const unpinned = historyItems.filter((it) => !it.pinned).length;
        const pinned = historyItems.length - unpinned;
        if (unpinned === 0) {
          showToast(pinned > 0 ? "All items are pinned" : "History is already empty");
          return;
        }
        selectMode = false;
        selectedIds.clear();
        $("clearConfirmText").textContent =
          "Remove " + unpinned + " unpinned item(s)?" + (pinned > 0 ? " (" + pinned + " pinned kept)" : "");
        $("confirmClearBtn").textContent = "Clear Unpinned (" + unpinned + ")";
        $("clearConfirmBar").classList.remove("hidden");
        renderHistory();
      });
      $("cancelClearBtn").addEventListener("click", () => $("clearConfirmBar").classList.add("hidden"));
      $("confirmClearBtn").addEventListener("click", async () => {
        $("clearConfirmBar").classList.add("hidden");
        if (!creds) return;
        try {
          const res = await fetch("/api/items/clear", { method: "POST", headers: authHeaders() });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.ok) {
            await fetchHistory(0);
            showToast("Cleared " + (data.removedCount || 0) + " unpinned item(s)");
          }
        } catch {
          showToast("Clear failed");
        }
      });

      $("lightboxCloseBtn").addEventListener("click", closeLightbox);
      $("lightboxStage").addEventListener("click", (e) => { if (e.target === $("lightboxStage")) closeLightbox(); });
      $("lightboxImg").addEventListener("dblclick", () => $("lightboxImg").classList.toggle("zoomed"));

      function handleResume() {
        if (!creds) return;
        void fetchHistory(latestItemTs);
        if (!ws || ws.readyState !== WebSocket.OPEN) connectWs();
      }
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") handleResume(); });
      window.addEventListener("pageshow", handleResume);
      window.addEventListener("focus", handleResume);
      window.addEventListener("online", handleResume);
      window.addEventListener("pagehide", () => {
        if (ws) { try { ws.close(1000, "pagehide"); } catch {} ws = null; }
      });

      $("retryConnectBtn").addEventListener("click", () => {
        reconnectAttempt = 0;
        connectWs();
        showToast("Retrying connection…");
      });

      // Boot: register offline Service Worker automatically in secure contexts (HTTPS / localhost)
      if (window.isSecureContext && "serviceWorker" in navigator) {
        navigator.serviceWorker.register("/sw.js").catch(() => {});
      }
      syncDeviceBadge();
      creds = loadInitialCreds();
      loadHistoryCache();
      renderViews();
      if (creds) connectWs();
    })();
  </script>
</body>
</html>`;
}
