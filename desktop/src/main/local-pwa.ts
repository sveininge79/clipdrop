/**
 * Self-contained Local Mobile PWA served directly by the Windows desktop app over LAN Wi-Fi.
 * Intentionally self-contained inside `desktop/` (zero imports from `../worker`).
 * Handles plain HTTP on iOS Safari gracefully (clean fallback when navigator.clipboard is unavailable).
 */

export const LOCAL_PWA_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#6366f1"/>
    </linearGradient>
  </defs>
  <rect width="192" height="192" rx="44" fill="#0b0f17"/>
  <rect x="14" y="14" width="164" height="164" rx="34" fill="none" stroke="url(#g)" stroke-width="10"/>
  <rect x="54" y="52" width="84" height="96" rx="14" fill="none" stroke="#f1f5f9" stroke-width="10"/>
  <rect x="74" y="38" width="44" height="22" rx="8" fill="url(#g)"/>
  <circle cx="96" cy="104" r="14" fill="url(#g)"/>
</svg>`;

export const LOCAL_PWA_MANIFEST_JSON = JSON.stringify(
  {
    name: "ClipDrop (Local Wi-Fi)",
    short_name: "ClipDrop",
    description: "Send screenshots, photos, and links straight to your Windows clipboard over Wi-Fi",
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

export function renderLocalPwaHtml(version: string): string {
  return LOCAL_PWA_HTML.replace("__APP_VERSION__", version);
}

export const LOCAL_PWA_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1" />
  <meta name="theme-color" content="#0b0f17" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="ClipDrop" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />
  <title>ClipDrop — Local Wi-Fi</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0b0f17;
      --surface: #131926;
      --surface-2: #1a2233;
      --border: #253047;
      --text: #eef2f9;
      --muted: #8b98b2;
      --accent: #38bdf8;
      --accent-strong: #0ea5e9;
      --green: #34d399;
      --amber: #fbbf24;
      --red: #f87171;
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body {
      margin: 0; padding: 0; min-height: 100%;
      background: var(--bg); color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
      font-size: 15px;
    }
    body {
      padding-top: env(safe-area-inset-top);
      padding-bottom: calc(env(safe-area-inset-bottom) + 18px);
    }
    .app {
      max-width: 520px; margin: 0 auto; padding: 14px 16px 32px;
      display: flex; flex-direction: column; gap: 14px;
    }
    .header { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .brand { display: flex; align-items: center; gap: 10px; }
    .logo-img { width: 36px; height: 36px; border-radius: 10px; display: block; object-fit: cover; box-shadow: 0 2px 10px rgba(56, 189, 248, 0.28); }
    .brand h1 { margin: 0; font-size: 18px; letter-spacing: -0.02em; }
    .status-row { display: flex; align-items: center; gap: 6px; margin-top: 2px; flex-wrap: wrap; }
    .pill {
      display: inline-flex; align-items: center; gap: 5px;
      font-size: 11.5px; font-weight: 600; padding: 2px 8px; border-radius: 999px;
    }
    .pill-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
    .pill-green { background: rgba(52, 211, 153, 0.15); color: var(--green); }
    .pill-amber { background: rgba(251, 191, 36, 0.15); color: var(--amber); }
    .pill-red { background: rgba(248, 113, 113, 0.15); color: var(--red); }
    .pill-slate { background: rgba(139, 152, 178, 0.15); color: var(--muted); }
    .pill-blue { background: rgba(56, 189, 248, 0.15); color: var(--accent); }
    .btn {
      border: 1px solid var(--border); background: var(--surface-2); color: var(--text);
      border-radius: 10px; padding: 10px 14px; font-size: 13.5px; font-weight: 600; cursor: pointer;
    }
    .btn:active { transform: scale(0.98); }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-primary { background: var(--accent-strong); border-color: var(--accent-strong); color: #04131c; }
    .btn-sm { padding: 6px 10px; font-size: 12px; border-radius: 8px; }
    .btn-danger { background: rgba(248, 113, 113, 0.14); border-color: rgba(248, 113, 113, 0.35); color: var(--red); }
    .card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 14px; }
    .card h2 { margin: 0 0 8px; font-size: 14.5px; font-weight: 600; }
    .muted { color: var(--muted); font-size: 13px; line-height: 1.45; }
    .install-banner {
      display: flex; flex-direction: column; gap: 10px;
      background: linear-gradient(135deg, rgba(56, 189, 248, 0.12), rgba(99, 102, 241, 0.10));
      border: 1px solid rgba(56, 189, 248, 0.35); border-radius: 14px; padding: 12px 14px;
    }
    .install-banner-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .install-guide { border-top: 1px solid rgba(56, 189, 248, 0.25); padding-top: 10px; display: flex; flex-direction: column; gap: 8px; font-size: 13px; line-height: 1.45; }
    .tabs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 4px; }
    .tab { background: transparent; border: none; color: var(--muted); padding: 9px 6px; border-radius: 9px; font-size: 13px; font-weight: 600; cursor: pointer; }
    .tab.active { background: var(--surface-2); color: var(--accent); }
    .drop-zone {
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
      padding: 28px 18px; border: 2px dashed #2e3d5c; border-radius: 16px;
      background: linear-gradient(180deg, rgba(56, 189, 248, 0.06), rgba(99, 102, 241, 0.04));
      text-align: center; cursor: pointer;
    }
    .drop-icon { font-size: 32px; }
    .drop-title { font-size: 16px; font-weight: 700; }
    .list { display: flex; flex-direction: column; gap: 10px; }
    .item { display: flex; align-items: center; gap: 12px; background: var(--surface-2); border: 1px solid var(--border); border-radius: 12px; padding: 10px; }
    .item img { width: 54px; height: 54px; border-radius: 8px; object-fit: cover; background: #070a10; flex-shrink: 0; }
    .item-body { flex: 1; min-width: 0; }
    .item-title { font-size: 13.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .item-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
    .item-err { font-size: 11.5px; color: var(--red); margin-top: 3px; word-break: break-word; }
    .feed-card { background: var(--surface-2); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
    .feed-card img { width: 100%; max-height: 300px; object-fit: contain; background: #06090f; display: block; }
    .feed-footer { display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; gap: 10px; }
    .input { width: 100%; background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: 10px; padding: 11px 12px; font-size: 14px; outline: none; }
    .input:focus { border-color: var(--accent); }
    .pin-input { text-align: center; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 24px; font-weight: 700; letter-spacing: 0.28em; text-transform: uppercase; padding: 13px 12px; }
    .copy-box { display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 9px 11px; margin-top: 8px; }
    .copy-box code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #cbd5e1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .divider { text-align: center; color: var(--muted); font-size: 12px; margin: 12px 0; }
    .hidden { display: none !important; }
    .toast {
      position: fixed; bottom: calc(env(safe-area-inset-bottom) + 18px); left: 50%; transform: translateX(-50%);
      background: #1e293b; color: var(--text); border: 1px solid rgba(56, 189, 248, 0.55);
      border-radius: 14px; padding: 10px 16px; font-size: 13px; font-weight: 600; line-height: 1.35;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5); z-index: 120;
      max-width: calc(100vw - 32px); width: max-content; white-space: normal; text-align: center; box-sizing: border-box;
    }
    .seg-toggle { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 4px; }
    .seg-btn { background: transparent; border: none; color: var(--muted); padding: 9px 10px; border-radius: 9px; font-size: 13.5px; font-weight: 600; cursor: pointer; }
    .seg-btn.active { background: var(--accent-strong); color: #04131c; }
    .lightbox { position: fixed; inset: 0; z-index: 110; background: rgba(5, 8, 14, 0.96); display: flex; flex-direction: column; padding-top: env(safe-area-inset-top); padding-bottom: env(safe-area-inset-bottom); }
    .lightbox-bar { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; gap: 10px; }
    .lightbox-stage { flex: 1; overflow: auto; display: flex; align-items: center; justify-content: center; padding: 12px; touch-action: pinch-zoom; }
    .lightbox-stage img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 8px; transition: transform 0.18s ease; transform-origin: center center; }
    .lightbox-stage img.zoomed { transform: scale(2.2); cursor: zoom-out; }
  </style>
</head>
<body>
  <div class="app">
    <header class="header">
      <div class="brand">
        <img src="/icon-192.png" alt="ClipDrop" class="logo-img" />
        <div>
          <h1>ClipDrop <span style="font-size:11px; font-weight:600; color:var(--muted); margin-left:4px;">v__APP_VERSION__</span></h1>
          <div class="status-row" style="flex-wrap:wrap;">
            <span id="statusPill" class="pill pill-slate"><span class="pill-dot"></span><span id="statusText">Not Paired</span></span>
            <span class="pill pill-blue">Local Wi-Fi</span>
            <span id="selfDeviceBadge" class="pill pill-slate" style="cursor:pointer;" title="Tap to rename this device"></span>
          </div>
        </div>
      </div>
      <div style="display:flex; align-items:center; gap:6px;">
        <button id="copyPairingHeaderBtn" class="btn btn-sm hidden">Copy Code</button>
        <button id="deviceSettingsBtn" class="btn btn-sm" title="Device name &amp; settings" aria-label="Device Settings" style="padding:7px 9px;">⚙️</button>
      </div>
    </header>

    <section id="deviceSettingsPanel" class="card hidden">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
        <div style="display:flex; align-items:center; gap:7px;">
          <span id="deviceSettingsIcon" style="display:inline-flex; align-items:center;">📱</span>
          <h2 style="margin:0;">This Device's Name</h2>
        </div>
        <button id="closeDeviceSettingsBtn" class="btn btn-sm" type="button">Done</button>
      </div>
      <div style="display:flex; gap:8px;">
        <input id="deviceNameInput" class="input" type="text" maxlength="48" placeholder="e.g. iPad, My iPhone" autocomplete="off" />
        <button id="saveDeviceNameBtn" class="btn btn-primary" type="button" style="white-space:nowrap;">Save</button>
      </div>
      <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; gap:8px;">
        <span id="detectedDeviceHint" class="muted" style="font-size:12px;">Detected: Mobile Device</span>
        <button id="resetDeviceNameBtn" class="btn btn-sm" type="button" style="padding:4px 8px; font-size:11.5px;">Reset Default</button>
      </div>
    </section>

    <div id="iosInstallBanner" class="install-banner hidden">
      <div class="install-banner-top">
        <div>
          <div id="iosInstallBannerTitle" style="font-weight:700; font-size:13.5px;">Install on iPhone</div>
          <div class="muted" style="font-size:12px;">Add ClipDrop to your Home Screen for 1-tap access</div>
        </div>
        <button id="toggleInstallGuideBtn" class="btn btn-sm btn-primary">How to Install</button>
      </div>
      <div id="iosInstallGuide" class="install-guide hidden">
        <div><strong>Step 1:</strong> Tap Safari's <strong>Share</strong> button (square with up arrow) → <strong>Add to Home Screen</strong>.</div>
        <div><strong>Step 2:</strong> Open the Home Screen icon and enter a <strong>6-char PIN</strong> from your PC (or paste your pairing code).</div>
        <div id="installGuideCopyRow" class="hidden" style="display:flex; gap:8px;">
          <button id="copyCodeFromInstallBtn" class="btn btn-sm" style="flex:1;">Copy Pairing Code Now</button>
        </div>
      </div>
    </div>

    <section id="unpairedView" class="card hidden">
      <h2>Pair with 6-Character PIN</h2>
      <p class="muted">In ClipDrop on your Windows PC → <strong>Pair</strong> tab, click <strong>Generate 6-Char PIN</strong> and enter it below:</p>
      <div style="display:flex; flex-direction:column; gap:10px; margin-top:12px;">
        <input id="pinInput" class="input pin-input" type="text" maxlength="6" placeholder="A7K9M2" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" />
        <button id="pinClaimBtn" class="btn btn-primary">Pair with PIN</button>
        <div id="pinError" class="muted" style="color: var(--red);"></div>
      </div>
      <div class="divider">— or paste pairing code / link —</div>
      <div style="display:flex; flex-direction:column; gap:8px;">
        <input id="pairInput" class="input" type="text" placeholder="clipdrop:eyJyIjo... or pairing link" autocomplete="off" />
        <button id="pairConnectBtn" class="btn">Connect with Code</button>
        <div id="pairError" class="muted" style="color: var(--red);"></div>
      </div>
    </section>

    <div id="pairedView" class="hidden" style="display:flex; flex-direction:column; gap:14px;">
      <nav class="tabs">
        <button class="tab active" data-tab="send">Send</button>
        <button class="tab" data-tab="feed">From PC <span id="feedBadge"></span></button>
        <button class="tab" data-tab="shortcut">Shortcut</button>
      </nav>

      <section id="tab-send" style="display:flex; flex-direction:column; gap:12px;">
        <label id="dropZone" class="drop-zone">
          <input id="fileInput" type="file" accept="image/*" multiple class="hidden" />
          <div class="drop-icon">📸</div>
          <div class="drop-title">Tap to Send Photos or Screenshots</div>
          <div class="muted">Direct over Wi-Fi • Instant Ctrl+V on Windows</div>
        </label>

        <button id="smartPasteBtn" class="btn btn-primary" style="width:100%; padding:13px 14px; font-size:14.5px;">
          📋 Paste &amp; Send (Image or Text)
        </button>

        <div class="card">
          <h2>Send Text or Link</h2>
          <div style="display:flex; flex-direction:column; gap:8px;">
            <textarea id="textDropInput" class="input" rows="2" placeholder="Paste a URL or text snippet to send to your PC…" style="resize:vertical; font-family:inherit;"></textarea>
            <div style="display:flex; gap:8px;">
              <button id="pasteAndSendBtn" class="btn btn-primary" style="flex:1;">Paste &amp; Send</button>
              <button id="sendTextBtn" class="btn" style="flex:1;">Send Text</button>
            </div>
          </div>
        </div>

        <div id="uploadsCard" class="card hidden">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <h2 style="margin:0;">Recent Transfers</h2>
            <button id="clearUploadsHistoryBtn" class="btn btn-sm" type="button">Clear History</button>
          </div>
          <div id="uploadsList" class="list"></div>
        </div>
      </section>

      <section id="tab-feed" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
        <div id="feedHeaderBar" class="hidden" style="display:flex; justify-content:space-between; align-items:center;">
          <span class="muted">Saved locally on this phone</span>
          <button id="clearFeedHistoryBtn" class="btn btn-sm" type="button">Clear History</button>
        </div>
        <div id="feedEmpty" class="card" style="text-align:center; padding:28px 16px;">
          <div style="font-size:30px; margin-bottom:6px;">🖥️</div>
          <div style="font-weight:600; margin-bottom:4px;">No PC Drops Yet</div>
          <div class="muted">Take a screenshot with <strong>Win+Shift+S</strong> or click <strong>Send Clipboard</strong> on your PC to see it here live.</div>
        </div>
        <div id="feedList" class="list"></div>
      </section>

      <section id="tab-shortcut" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
        <div class="seg-toggle" role="tablist">
          <button id="osTabIos" class="seg-btn active" type="button">iOS</button>
          <button id="osTabAndroid" class="seg-btn" type="button">Android</button>
        </div>

        <div id="osPanelIos" style="display:flex; flex-direction:column; gap:12px;">
          <div class="card">
            <h2>1-URL Local Shortcut Link</h2>
            <p class="muted">No manual headers needed — paste this single URL into an iOS Shortcut:</p>
            <button id="copySingleDropLinkBtn" class="btn btn-primary" style="width:100%; margin-top:8px;">1. Copy My Drop Link</button>
          </div>
          <div class="card">
            <h2>Local iOS Shortcut Endpoint</h2>
            <div style="margin-top:8px; font-size:12px; font-weight:600; color:var(--muted);">1. POST Endpoint URL</div>
            <div class="copy-box"><code id="scUrl"></code><button id="copyScUrl" class="btn btn-sm">Copy</button></div>
            <div style="margin-top:10px; font-size:12px; font-weight:600; color:var(--muted);">2. Header: X-Room-Id</div>
            <div class="copy-box"><code id="scRoom"></code><button id="copyScRoom" class="btn btn-sm">Copy</button></div>
            <div style="margin-top:10px; font-size:12px; font-weight:600; color:var(--muted);">3. Header: Authorization</div>
            <div class="copy-box"><code>Bearer ••••••••••••••••</code><button id="copyScAuth" class="btn btn-sm">Copy</button></div>
          </div>
        </div>

        <div id="osPanelAndroid" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
          <div class="card">
            <h2>Android Share Menu</h2>
            <p class="muted">
              Android's native system Share Sheet requires HTTPS (via the optional free Cloudflare Relay). On Local Wi-Fi, you can still use Chrome's <strong>⋮ → Add to Home screen</strong> for quick 1-tap uploads.
            </p>
          </div>
        </div>
        <div class="card" style="display:flex; justify-content:space-between; align-items:center;">
          <div>
            <div style="font-weight:600; font-size:13.5px;">Clear Local History</div>
            <div class="muted" style="font-size:12px;">Deletes saved transfers &amp; PC snips (keeps pairing)</div>
          </div>
          <button id="clearAllHistoryBtn" class="btn btn-sm" type="button">Clear History</button>
        </div>

        <div class="card" style="display:flex; justify-content:space-between; align-items:center;">
          <div>
            <div style="font-weight:600; font-size:13.5px;">Unpair This Device</div>
            <div class="muted" style="font-size:12px;">Clears saved room token from this browser</div>
          </div>
          <button id="unpairBtn" class="btn btn-sm btn-danger">Unpair</button>
        </div>
      </section>
    </div>
  </div>

  <div id="imgLightbox" class="lightbox hidden" role="dialog" aria-modal="true">
    <div class="lightbox-bar">
      <span id="lightboxTitle" class="muted" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">Double-tap or pinch to zoom</span>
      <button id="lightboxCloseBtn" class="btn btn-sm">✕ Close</button>
    </div>
    <div id="lightboxStage" class="lightbox-stage">
      <img id="lightboxImg" src="" alt="Preview" />
    </div>
  </div>

  <div id="toast" class="toast hidden"></div>

  <script>
    (() => {
      const STORAGE_KEY = "clipdrop_local_creds_v1";
      const DEVICE_ID_KEY = "clipdrop_device_id_v1";
      const DEVICE_NAME_KEY = "clipdrop_device_name_v1";
      const HISTORY_DB_NAME = "clipdrop-history-db";
      const HISTORY_STORE_NAME = "items";
      const MAX_HISTORY_RECORDS = 50;
      const enc = new TextEncoder();
      const dec = new TextDecoder();

      let creds = null;
      let ws = null;
      let reconnectAttempt = 0;
      let reconnectTimer = null;
      let pingTimer = null;
      const uploads = new Map();
      const feedItems = [];
      const inFlight = new Map();

      const $ = (id) => document.getElementById(id);

      function showToast(msg) {
        const el = $("toast");
        el.textContent = msg;
        el.classList.remove("hidden");
        clearTimeout(showToast._t);
        showToast._t = setTimeout(() => el.classList.add("hidden"), 2500);
      }

      async function copyText(text, label) {
        try {
          if (navigator.clipboard && window.isSecureContext) {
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
        ta.focus();
        ta.select();
        try { document.execCommand("copy"); showToast(label + " copied"); } catch { showToast("Long-press to copy"); }
        ta.remove();
      }

      function randomId(prefix) {
        const arr = new Uint8Array(6);
        if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(arr);
        else for (let i = 0; i < 6; i++) arr[i] = Math.floor(Math.random() * 256);
        return prefix + "_" + Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
      }

      const TABLET_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px;"><rect x="4" y="2" width="16" height="20" rx="2" ry="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>';

      function detectDefaultDeviceName() {
        const ua = navigator.userAgent || "";
        if (/iPad/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "iPad";
        if (/iPhone/i.test(ua)) return "iPhone";
        if (/Android/i.test(ua)) return "Android";
        return "Mobile Device";
      }

      function getDeviceIconHtml(name) {
        return /ipad|tablet|\\btab\\b/i.test(name || "") ? TABLET_ICON_SVG : "📱";
      }

      function getDeviceName() {
        try {
          const saved = (localStorage.getItem(DEVICE_NAME_KEY) || "").trim();
          if (saved) return saved.slice(0, 48);
        } catch {}
        return detectDefaultDeviceName();
      }

      function saveDeviceName(raw) {
        const cleaned = (raw || "").trim().slice(0, 48) || detectDefaultDeviceName();
        try { localStorage.setItem(DEVICE_NAME_KEY, cleaned); } catch {}
        return cleaned;
      }

      function syncDeviceNameUI() {
        const name = getDeviceName();
        const detected = detectDefaultDeviceName();
        const badge = $("selfDeviceBadge");
        if (badge) badge.innerHTML = getDeviceIconHtml(name) + " " + escapeHtml(name);
        const iconEl = $("deviceSettingsIcon");
        if (iconEl) iconEl.innerHTML = getDeviceIconHtml(name);
        const inputEl = $("deviceNameInput");
        if (inputEl && document.activeElement !== inputEl) inputEl.value = name;
        const hintEl = $("detectedDeviceHint");
        if (hintEl) hintEl.textContent = "Auto-detected: " + detected;
        const installTitle = $("iosInstallBannerTitle");
        if (installTitle && (detected === "iPad" || detected === "iPhone")) {
          installTitle.textContent = "Install on " + detected;
        }
      }

      function getStableDeviceId() {
        try {
          let id = localStorage.getItem(DEVICE_ID_KEY);
          if (id && /^[a-zA-Z0-9_-]{4,64}$/.test(id)) return id;
          id = randomId("ios");
          localStorage.setItem(DEVICE_ID_KEY, id);
          return id;
        } catch { return randomId("ios"); }
      }

      function encodeBase64Url(str) {
        const bytes = enc.encode(str);
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return btoa(bin).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
      }

      function decodeBase64Url(b64) {
        const norm = b64.replace(/-/g, "+").replace(/_/g, "/");
        const pad = norm.length % 4 === 0 ? "" : "=".repeat(4 - (norm.length % 4));
        const bin = atob(norm + pad);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return dec.decode(bytes);
      }

      function buildPairingCode() {
        if (!creds) return "";
        return "clipdrop:" + encodeBase64Url(JSON.stringify({ r: location.origin, i: creds.roomId, t: creds.token }));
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
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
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

      function isHttpUrl(str) {
        try { const u = new URL((str || "").trim()); return u.protocol === "https:" || u.protocol === "http:"; }
        catch { return false; }
      }

      function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      }

      function setStatus(tone, text) {
        $("statusPill").className = "pill pill-" + tone;
        $("statusText").textContent = text;
      }

      function selectOsTab(os) {
        const isAndroid = os === "android";
        $("osTabIos").classList.toggle("active", !isAndroid);
        $("osTabAndroid").classList.toggle("active", isAndroid);
        $("osPanelIos").classList.toggle("hidden", isAndroid);
        $("osPanelAndroid").classList.toggle("hidden", !isAndroid);
      }

      function openLightbox(src, title) {
        if (!src) return;
        const img = $("lightboxImg");
        img.src = src;
        img.classList.remove("zoomed");
        $("lightboxTitle").textContent = title || "Double-tap or pinch to zoom";
        $("imgLightbox").classList.remove("hidden");
      }

      function closeLightbox() {
        $("imgLightbox").classList.add("hidden");
        $("lightboxImg").classList.remove("zoomed");
      }

      function setupIosInstallBanner() {
        const isStandalone = window.navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches;
        const ua = navigator.userAgent || "";
        const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
        const isAndroid = /Android/i.test(ua);
        if (!isStandalone && isIos) $("iosInstallBanner").classList.remove("hidden");
        selectOsTab(isAndroid ? "android" : "ios");
      }

      function renderViews() {
        if (!creds) {
          $("unpairedView").classList.remove("hidden");
          $("pairedView").classList.add("hidden");
          $("copyPairingHeaderBtn").classList.add("hidden");
          $("installGuideCopyRow").classList.add("hidden");
          setStatus("slate", "Not Paired");
          return;
        }
        $("unpairedView").classList.add("hidden");
        $("pairedView").classList.remove("hidden");
        $("copyPairingHeaderBtn").classList.remove("hidden");
        $("installGuideCopyRow").classList.remove("hidden");
        $("scUrl").textContent = location.origin + "/api/drop";
        $("scRoom").textContent = creds.roomId;
      }

      function renderUploads() {
        const list = $("uploadsList");
        const entries = Array.from(uploads.values()).reverse();
        if (entries.length === 0) { $("uploadsCard").classList.add("hidden"); return; }
        $("uploadsCard").classList.remove("hidden");
        list.innerHTML = "";
        for (const u of entries) {
          const row = document.createElement("div");
          row.className = "item";
          if (u.previewUrl) {
            const img = document.createElement("img");
            img.src = u.previewUrl;
            img.style.cursor = "zoom-in";
            img.onclick = () => openLightbox(u.previewUrl, u.filename);
            row.appendChild(img);
          } else {
            const iconBox = document.createElement("div");
            iconBox.style.cssText = "width:54px;height:54px;border-radius:8px;background:#0d1320;border:1px solid var(--border);display:grid;place-items:center;font-size:22px;flex-shrink:0;";
            iconBox.textContent = u.isUrl ? "🔗" : "📝";
            row.appendChild(iconBox);
          }
          const body = document.createElement("div");
          body.className = "item-body";
          const title = document.createElement("div");
          title.className = "item-title";
          title.textContent = u.filename;
          const sub = document.createElement("div");
          sub.className = "item-sub";
          sub.textContent = u.subtitle || (Math.max(1, Math.round(u.size / 1024)) + " KB");
          body.append(title, sub);
          if (u.errorDetail) {
            const errEl = document.createElement("div");
            errEl.className = "item-err";
            errEl.textContent = u.errorDetail;
            body.appendChild(errEl);
          }
          const badge = document.createElement("span");
          badge.className = "pill pill-" + u.tone;
          badge.textContent = u.statusText;
          row.append(body, badge);
          list.appendChild(row);
        }
      }

      function openHistoryDb() {
        return new Promise((resolve) => {
          if (!("indexedDB" in window)) { resolve(null); return; }
          try {
            const req = indexedDB.open(HISTORY_DB_NAME, 1);
            req.onupgradeneeded = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains(HISTORY_STORE_NAME)) db.createObjectStore(HISTORY_STORE_NAME, { keyPath: "id" });
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
          } catch { resolve(null); }
        });
      }

      async function saveHistoryRecord(record) {
        const db = await openHistoryDb();
        if (!db) return;
        try {
          await new Promise((resolve) => {
            const tx = db.transaction(HISTORY_STORE_NAME, "readwrite");
            const store = tx.objectStore(HISTORY_STORE_NAME);
            store.put(record);
            const allReq = store.getAll();
            allReq.onsuccess = () => {
              const all = (allReq.result || []).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
              if (all.length > MAX_HISTORY_RECORDS) {
                for (const old of all.slice(0, all.length - MAX_HISTORY_RECORDS)) store.delete(old.id);
              }
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          });
        } catch {}
      }

      async function restorePersistedHistory() {
        const db = await openHistoryDb();
        if (!db) return;
        try {
          const records = await new Promise((resolve) => {
            const tx = db.transaction(HISTORY_STORE_NAME, "readonly");
            const req = tx.objectStore(HISTORY_STORE_NAME).getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => resolve([]);
          });
          records.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
          for (const rec of records) {
            if (rec.bucket === "feed") {
              if (feedItems.some((f) => f.id === rec.id)) continue;
              feedItems.unshift({ id: rec.id, kind: rec.kind || "image", textContent: rec.textContent || "", fromDeviceName: rec.fromDeviceName || "Windows PC", filename: rec.filename || "snip.png", mimeType: rec.mimeType || "image/png", createdAt: rec.createdAt || Date.now(), blob: rec.blob || null, url: rec.blob ? URL.createObjectURL(rec.blob) : "" });
            } else if (rec.bucket === "upload") {
              uploads.set(rec.id, { filename: rec.filename || "photo.png", size: rec.size || 0, subtitle: rec.subtitle || "", isUrl: Boolean(rec.isUrl), previewUrl: rec.blob ? URL.createObjectURL(rec.blob) : "", tone: rec.tone || "green", statusText: rec.statusText || "Copied ✓", errorDetail: rec.errorDetail || "" });
            }
          }
          renderUploads();
          renderFeed();
        } catch {}
      }

      async function clearPersistedHistory() {
        for (const item of feedItems) { if (item.url) URL.revokeObjectURL(item.url); }
        feedItems.length = 0;
        for (const u of uploads.values()) { if (u.previewUrl) URL.revokeObjectURL(u.previewUrl); }
        uploads.clear();
        const db = await openHistoryDb();
        if (db) {
          try {
            await new Promise((resolve) => {
              const tx = db.transaction(HISTORY_STORE_NAME, "readwrite");
              tx.objectStore(HISTORY_STORE_NAME).clear();
              tx.oncomplete = () => resolve();
              tx.onerror = () => resolve();
            });
          } catch {}
        }
        renderUploads();
        renderFeed();
        showToast("History cleared");
      }

      function renderFeed() {
        $("feedBadge").textContent = feedItems.length > 0 ? "(" + feedItems.length + ")" : "";
        $("feedEmpty").classList.toggle("hidden", feedItems.length > 0);
        $("feedHeaderBar").classList.toggle("hidden", feedItems.length === 0);
        const list = $("feedList");
        list.innerHTML = "";
        for (const item of feedItems) {
          const card = document.createElement("div");
          card.className = "feed-card";
          if (item.kind === "text") {
            const box = document.createElement("div");
            box.style.cssText = "padding:12px 14px; background:#0b101b; font-size:13.5px; line-height:1.45; word-break:break-word; max-height:180px; overflow-y:auto; white-space:pre-wrap; border-bottom:1px solid var(--border);";
            box.textContent = item.textContent;
            card.appendChild(box);
            const footer = document.createElement("div");
            footer.className = "feed-footer";
            const info = document.createElement("div");
            info.innerHTML = '<div style="font-weight:600; font-size:13.5px;">💻 ' + escapeHtml(item.fromDeviceName) + '</div><div class="muted" style="font-size:12px;">' + new Date(item.createdAt).toLocaleTimeString() + '</div>';
            const actions = document.createElement("div");
            actions.style.cssText = "display:flex; gap:6px;";
            if (isHttpUrl(item.textContent)) {
              const a = document.createElement("a");
              a.href = item.textContent.trim(); a.target = "_blank"; a.rel = "noopener noreferrer";
              a.className = "btn btn-sm"; a.style.textDecoration = "none"; a.textContent = "Open Link";
              actions.appendChild(a);
            }
            const copyBtn = document.createElement("button");
            copyBtn.className = "btn btn-sm btn-primary"; copyBtn.textContent = "Copy";
            copyBtn.onclick = () => copyText(item.textContent, "Text");
            actions.appendChild(copyBtn);
            footer.append(info, actions);
            card.appendChild(footer);
            list.appendChild(card);
            continue;
          }
          const img = document.createElement("img");
          img.src = item.url;
          img.style.cursor = "zoom-in";
          img.onclick = () => openLightbox(item.url, item.filename || item.fromDeviceName);
          const footer = document.createElement("div");
          footer.className = "feed-footer";
          const info = document.createElement("div");
          info.innerHTML = '<div style="font-weight:600; font-size:13.5px;">💻 ' + escapeHtml(item.fromDeviceName) + '</div><div class="muted" style="font-size:12px;">' + new Date(item.createdAt).toLocaleTimeString() + '</div>';
          const saveBtn = document.createElement("button");
          saveBtn.className = "btn btn-sm btn-primary"; saveBtn.textContent = "Save / Share";
          saveBtn.onclick = async () => {
            try {
              const file = new File([item.blob], item.filename || "clipdrop-snip.png", { type: item.mimeType || "image/png" });
              if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], title: "ClipDrop Snip" });
                return;
              }
            } catch (e) { if (e && e.name === "AbortError") return; }
            const a = document.createElement("a");
            a.href = item.url; a.download = item.filename || "clipdrop-snip.png"; a.click();
          };
          footer.append(info, saveBtn);
          card.append(img, footer);
          list.appendChild(card);
        }
      }

      function decodeChunkFrame(buf) {
        if (buf.byteLength < 10) return null;
        const b = new Uint8Array(buf);
        if (b[0] !== 0x43 || b[1] !== 0x44 || b[2] !== 1 || b[3] !== 1) return null;
        const idLen = b[4];
        const headerLen = 5 + idLen + 4;
        if (idLen === 0 || buf.byteLength < headerLen) return null;
        const dropId = dec.decode(b.subarray(5, 5 + idLen));
        const view = new DataView(buf);
        const off = 5 + idLen;
        return { dropId, chunkIndex: view.getUint16(off, false), totalChunks: view.getUint16(off + 2, false), payload: b.subarray(headerLen) };
      }

      function connectWs() {
        if (!creds) return;
        clearTimeout(reconnectTimer); clearInterval(pingTimer);
        if (ws) { try { ws.close(1000, "Reconnecting"); } catch {} ws = null; }
        const proto = location.protocol === "https:" ? "wss:" : "ws:";
        const url = proto + "//" + location.host + "/ws?room=" + encodeURIComponent(creds.roomId);
        setStatus("slate", "Connecting…");
        const socket = new WebSocket(url);
        socket.binaryType = "arraybuffer";
        ws = socket;

        socket.onopen = () => {
          if (ws !== socket) return;
          socket.send(JSON.stringify({ type: "auth", token: creds.token, deviceId: creds.deviceId, deviceName: getDeviceName(), role: "mobile" }));
        };

        socket.onmessage = (ev) => {
          if (ws !== socket) return;
          if (typeof ev.data !== "string") {
            const frame = decodeChunkFrame(ev.data);
            if (!frame) return;
            const entry = inFlight.get(frame.dropId);
            if (!entry) return;
            if (!entry.chunks[frame.chunkIndex]) entry.received += 1;
            entry.chunks[frame.chunkIndex] = new Uint8Array(frame.payload);
            return;
          }
          if (ev.data === "pong") return;
          let msg;
          try { msg = JSON.parse(ev.data); } catch { return; }
          if (msg.type === "auth:ok") {
            reconnectAttempt = 0;
            setStatus("green", "Connected");
            clearInterval(pingTimer);
            pingTimer = setInterval(() => { if (ws && ws.readyState === WebSocket.OPEN) ws.send("ping"); }, 25000);
          } else if (msg.type === "auth:error") {
            setStatus("red", "Invalid Token");
            showToast("Token rejected — re-pair from PC");
          } else if (msg.type === "drop:start") {
            inFlight.set(msg.dropId, { meta: msg, chunks: new Array(msg.totalChunks), received: 0 });
          } else if (msg.type === "drop:end") {
            const entry = inFlight.get(msg.dropId);
            inFlight.delete(msg.dropId);
            if (!entry || entry.received !== entry.chunks.length) return;
            if (feedItems.some((f) => f.id === entry.meta.dropId)) return;
            const mime = (entry.meta.mimeType || "image/png").toLowerCase();
            const createdAt = entry.meta.createdAt || Date.now();
            if (mime.startsWith("text/")) {
              const totalLen = entry.chunks.reduce((s, c) => s + c.byteLength, 0);
              const combined = new Uint8Array(totalLen);
              let off = 0;
              for (const c of entry.chunks) { combined.set(c, off); off += c.byteLength; }
              const item = { id: entry.meta.dropId, kind: "text", textContent: dec.decode(combined), fromDeviceName: entry.meta.fromDeviceName || "Windows PC", createdAt };
              feedItems.unshift(item);
              if (feedItems.length > MAX_HISTORY_RECORDS) feedItems.pop();
              void saveHistoryRecord({ ...item, bucket: "feed" });
              renderFeed();
              showToast("New text from " + item.fromDeviceName);
              return;
            }
            const blob = new Blob(entry.chunks, { type: entry.meta.mimeType || "image/png" });
            const url = URL.createObjectURL(blob);
            const item = { id: entry.meta.dropId, kind: "image", fromDeviceName: entry.meta.fromDeviceName || "Windows PC", filename: entry.meta.filename || "snip.png", mimeType: entry.meta.mimeType || "image/png", createdAt, blob, url };
            feedItems.unshift(item);
            if (feedItems.length > MAX_HISTORY_RECORDS) { const r = feedItems.pop(); if (r && r.url) URL.revokeObjectURL(r.url); }
            void saveHistoryRecord({ id: item.id, bucket: "feed", kind: "image", fromDeviceName: item.fromDeviceName, filename: item.filename, mimeType: item.mimeType, createdAt, blob });
            renderFeed();
            showToast("New snip from " + item.fromDeviceName);
          }
        };

        socket.onclose = (ev) => {
          if (ws !== socket) return;
          ws = null; clearInterval(pingTimer);
          if (ev.code === 4003 || ev.code === 4001) { setStatus("red", "Unauthorized"); return; }
          if (ev.code === 4000) return;
          setStatus("amber", "Reconnecting…");
          reconnectTimer = setTimeout(connectWs, Math.min(15000, 600 * Math.pow(2, reconnectAttempt++)));
        };
      }

      function createTransferId() {
        if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
          return crypto.randomUUID();
        }
        return randomId("tx") + "_" + Date.now().toString(36);
      }

      function uploadFileViaXhr(file, transferId, dropId, onProgress) {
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
              finish(reject, new Error("Upload timed out (stalled > 45s)"));
            }, 45000);
          };
          xhr.open("POST", "/api/drop", true);
          xhr.withCredentials = false;
          xhr.setRequestHeader("Authorization", "Bearer " + creds.token);
          xhr.setRequestHeader("X-Room-Id", creds.roomId);
          xhr.setRequestHeader("X-Source", "mobile");
          xhr.setRequestHeader("X-Device-Id", creds.deviceId);
          xhr.setRequestHeader("X-Device-Name", encodeURIComponent(getDeviceName()));
          xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name || "photo.png"));
          xhr.setRequestHeader("X-Transfer-Id", transferId);
          xhr.setRequestHeader("X-Drop-Id", dropId);
          xhr.setRequestHeader("X-Original-Size", String(file.size || 0));
          xhr.setRequestHeader("X-Image-Resized", "0");
          xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
          xhr.upload.onprogress = (ev) => {
            resetStall();
            if (onProgress && ev.lengthComputable && ev.total > 0) {
              onProgress(Math.round((ev.loaded / ev.total) * 100));
            }
          };
          xhr.onload = () => {
            let data = null;
            try { data = JSON.parse(xhr.responseText || "null"); } catch {}
            finish(resolve, { ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, data });
          };
          xhr.onerror = () => finish(reject, new Error("Wi-Fi network error"));
          xhr.onabort = () => finish(reject, new Error("Upload aborted"));
          resetStall();
          xhr.send(file);
        });
      }

      let isDispatchingLocalFiles = false;
      async function sendFiles(files) {
        const valid = files.filter((f) => f && f.size > 0);
        if (valid.length === 0 || !creds) return;
        if (isDispatchingLocalFiles) {
          showToast("Upload already in progress…");
          return;
        }
        isDispatchingLocalFiles = true;
        try {
          for (const file of valid) {
            const localId = randomId("up");
            const transferId = createTransferId();
            uploads.set(localId, { filename: file.name || "photo.png", size: file.size, previewUrl: URL.createObjectURL(file), tone: "slate", statusText: "Uploading…", errorDetail: "" });
            renderUploads();
            let res;
            try {
              res = await uploadFileViaXhr(file, transferId, localId, (pct) => {
                const u = uploads.get(localId);
                if (u) {
                  u.statusText = "Uploading " + pct + "%…";
                  renderUploads();
                }
              });
            } catch (err) {
              const u = uploads.get(localId);
              if (u) { u.tone = "red"; u.statusText = "Failed"; u.errorDetail = err && err.message ? err.message : "Wi-Fi error"; renderUploads(); }
              continue;
            }
            // Post-upload UI & IndexedDB updates strictly isolated from network catch
            try {
              const u = uploads.get(localId); if (!u) continue;
              const data = res.data;
              if (res.ok && data && data.status === "delivered") {
                u.tone = "green";
                u.statusText = "Sent via Local Wi-Fi (Full Res) ✓";
                showToast("Sent via Local Wi-Fi (Full Res) ✓");
              } else {
                u.tone = "red"; u.statusText = "Failed"; u.errorDetail = (data && (data.error || data.message)) || ("HTTP " + res.status);
              }
              renderUploads();
              void saveHistoryRecord({ id: localId, bucket: "upload", kind: "image", filename: u.filename, size: u.size, tone: u.tone, statusText: u.statusText, errorDetail: u.errorDetail, createdAt: Date.now(), blob: file });
            } catch {}
          }
        } finally {
          isDispatchingLocalFiles = false;
        }
      }

      async function sendTextDrop(rawText) {
        const text = (rawText || "").trim();
        if (!text || !creds) { showToast("Enter or paste text first"); return; }
        const localId = randomId("txt");
        const isUrl = isHttpUrl(text);
        uploads.set(localId, { filename: text.length > 60 ? text.slice(0, 60) + "…" : text, size: text.length, subtitle: isUrl ? "Link" : text.length + " chars", isUrl, previewUrl: "", tone: "slate", statusText: "Sending…", errorDetail: "" });
        renderUploads();
        try {
          const res = await fetch("/api/drop", {
            method: "POST",
            headers: {
              Authorization: "Bearer " + creds.token,
              "X-Room-Id": creds.roomId,
              "X-Source": "mobile",
              "X-Device-Id": creds.deviceId,
              "X-Device-Name": encodeURIComponent(getDeviceName()),
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ text }),
          });
          let data = null; try { data = await res.json(); } catch {}
          const u = uploads.get(localId); if (!u) return;
          if (res.ok && data && data.status === "delivered") {
            const names = (data.deliveredTo || []).map((a) => a.deviceName).join(", ");
            u.tone = "green"; u.statusText = names ? "Copied to " + names + " ✓" : "Copied ✓";
          } else {
            u.tone = "red"; u.statusText = "Failed"; u.errorDetail = (data && (data.error || data.message)) || ("HTTP " + res.status);
          }
          renderUploads();
          void saveHistoryRecord({ id: localId, bucket: "upload", kind: "text", filename: u.filename, size: u.size, subtitle: u.subtitle, isUrl: u.isUrl, tone: u.tone, statusText: u.statusText, errorDetail: u.errorDetail, createdAt: Date.now() });
        } catch (err) {
          const u = uploads.get(localId);
          if (u) { u.tone = "red"; u.statusText = "Failed"; u.errorDetail = err && err.message ? err.message : "Wi-Fi error"; renderUploads(); }
        }
      }

      document.querySelectorAll(".tab").forEach((btn) => {
        btn.addEventListener("click", () => {
          const target = btn.dataset.tab;
          document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b === btn));
          ["send", "feed", "shortcut"].forEach((name) => $("tab-" + name).classList.toggle("hidden", name !== target));
        });
      });

      $("toggleInstallGuideBtn").addEventListener("click", () => {
        const isHidden = $("iosInstallGuide").classList.toggle("hidden");
        $("toggleInstallGuideBtn").textContent = isHidden ? "How to Install" : "Hide Guide";
      });

      $("pinInput").addEventListener("input", (e) => {
        e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
      });

      $("pinClaimBtn").addEventListener("click", async () => {
        const pin = $("pinInput").value.trim().toUpperCase();
        $("pinError").textContent = "";
        if (pin.length !== 6) { $("pinError").textContent = "Enter the 6-character PIN from your PC."; return; }
        $("pinClaimBtn").disabled = true; $("pinClaimBtn").textContent = "Pairing…";
        try {
          const res = await fetch("/api/pin/claim", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }) });
          const data = await res.json();
          if (!res.ok || !data.ok) { $("pinError").textContent = data.error || "PIN invalid or expired"; return; }
          saveCreds(data.roomId, data.token);
          $("pinInput").value = "";
          renderViews(); connectWs(); showToast("Paired over Wi-Fi ✓");
        } catch (err) {
          $("pinError").textContent = err && err.message ? err.message : "Could not reach PC";
        } finally {
          $("pinClaimBtn").disabled = false; $("pinClaimBtn").textContent = "Pair with PIN";
        }
      });

      $("pairConnectBtn").addEventListener("click", () => {
        $("pairError").textContent = "";
        try {
          const parsed = parsePairingString($("pairInput").value);
          saveCreds(parsed.roomId, parsed.token);
          $("pairInput").value = "";
          renderViews(); connectWs(); showToast("Paired over Wi-Fi ✓");
        } catch (err) { $("pairError").textContent = err.message || "Invalid pairing code"; }
      });

      $("osTabIos").addEventListener("click", () => selectOsTab("ios"));
      $("osTabAndroid").addEventListener("click", () => selectOsTab("android"));
      $("lightboxCloseBtn").addEventListener("click", closeLightbox);
      $("lightboxStage").addEventListener("click", (e) => { if (e.target === $("lightboxStage")) closeLightbox(); });
      let lastTap = 0;
      $("lightboxImg").addEventListener("click", () => {
        const now = Date.now();
        if (now - lastTap < 320) $("lightboxImg").classList.toggle("zoomed");
        lastTap = now;
      });
      $("lightboxImg").addEventListener("dblclick", () => { $("lightboxImg").classList.toggle("zoomed"); });

      function applyDeviceRename(newNameRaw) {
        const nextName = saveDeviceName(newNameRaw);
        syncDeviceNameUI();
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "device:update", deviceName: nextName }));
        } else if (creds) {
          connectWs();
        }
        showToast("Device name saved: " + nextName + " ✓");
      }

      $("deviceSettingsBtn").addEventListener("click", () => {
        const panel = $("deviceSettingsPanel");
        const nowHidden = panel.classList.toggle("hidden");
        if (!nowHidden) { $("deviceNameInput").value = getDeviceName(); $("deviceNameInput").focus(); }
      });
      $("selfDeviceBadge").addEventListener("click", () => {
        $("deviceSettingsPanel").classList.remove("hidden");
        $("deviceNameInput").value = getDeviceName();
        $("deviceNameInput").focus();
      });
      $("closeDeviceSettingsBtn").addEventListener("click", () => { $("deviceSettingsPanel").classList.add("hidden"); });
      $("saveDeviceNameBtn").addEventListener("click", () => { applyDeviceRename($("deviceNameInput").value); $("deviceSettingsPanel").classList.add("hidden"); });
      $("deviceNameInput").addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); applyDeviceRename($("deviceNameInput").value); $("deviceSettingsPanel").classList.add("hidden"); }
      });
      $("resetDeviceNameBtn").addEventListener("click", () => {
        try { localStorage.removeItem(DEVICE_NAME_KEY); } catch {}
        const def = detectDefaultDeviceName();
        $("deviceNameInput").value = def;
        applyDeviceRename(def);
      });

      $("copyPairingHeaderBtn").addEventListener("click", () => copyText(buildPairingCode(), "Pairing code"));
      $("copyCodeFromInstallBtn").addEventListener("click", () => copyText(buildPairingCode(), "Pairing code"));
      $("copySingleDropLinkBtn").addEventListener("click", () => creds && copyText(location.origin + "/api/drop?room=" + encodeURIComponent(creds.roomId) + "&token=" + encodeURIComponent(creds.token), "Drop link"));
      $("copyScUrl").addEventListener("click", () => copyText(location.origin + "/api/drop", "Endpoint URL"));
      $("copyScRoom").addEventListener("click", () => creds && copyText(creds.roomId, "X-Room-Id"));
      $("copyScAuth").addEventListener("click", () => creds && copyText("Bearer " + creds.token, "Authorization header"));
      $("clearUploadsHistoryBtn").addEventListener("click", () => void clearPersistedHistory());
      $("clearFeedHistoryBtn").addEventListener("click", () => void clearPersistedHistory());
      $("clearAllHistoryBtn").addEventListener("click", () => void clearPersistedHistory());
      $("unpairBtn").addEventListener("click", () => { localStorage.removeItem(STORAGE_KEY); creds = null; if (ws) { try { ws.close(1000, "Unpaired"); } catch {} ws = null; } renderViews(); showToast("Unpaired"); });

      $("sendTextBtn").addEventListener("click", () => {
        const val = $("textDropInput").value;
        if (!val.trim()) { showToast("Type or paste text first"); return; }
        $("textDropInput").value = "";
        void sendTextDrop(val);
      });

      async function smartPasteAndSend() {
        if (!creds) { showToast("Pair your phone first"); return; }
        // Plain HTTP on iOS/Android restricts navigator.clipboard.read() — fall back gracefully
        if (!window.isSecureContext || !navigator.clipboard) {
          showToast("Direct clipboard paste needs HTTPS — use photo picker or paste text below");
          $("textDropInput").focus();
          return;
        }
        if (typeof navigator.clipboard.read === "function") {
          try {
            const items = await navigator.clipboard.read();
            const pastedFiles = [];
            for (const item of items) {
              const imgType = item.types.find((t) => t.startsWith("image/"));
              if (imgType) {
                const blob = await item.getType(imgType);
                const ext = imgType.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
                pastedFiles.push(new File([blob], "clipboard." + ext, { type: imgType }));
              }
            }
            if (pastedFiles.length > 0) { await sendFiles(pastedFiles); return; }
            for (const item of items) {
              if (item.types.includes("text/plain")) {
                const text = (await (await item.getType("text/plain")).text()).trim();
                if (text) { await sendTextDrop(text); return; }
              }
            }
            showToast("Clipboard has no image or text");
            return;
          } catch (err) {
            if (err && err.name === "NotAllowedError") {
              showToast("Clipboard permission denied — use photo picker or paste text below");
              return;
            }
          }
        }
        if (typeof navigator.clipboard.readText === "function") {
          try {
            const clipText = (await navigator.clipboard.readText() || "").trim();
            if (clipText) { await sendTextDrop(clipText); return; }
          } catch {}
        }
        showToast("Tap the box below → Paste → Send Text");
        $("textDropInput").focus();
      }

      $("smartPasteBtn").addEventListener("click", () => { void smartPasteAndSend(); });
      $("pasteAndSendBtn").addEventListener("click", () => { void smartPasteAndSend(); });

      $("fileInput").addEventListener("change", (e) => {
        const picked = Array.from(e.target.files || []);
        e.target.value = "";
        void sendFiles(picked);
      });

      function handleLocalResume() {
        if (!creds) return;
        if (!ws || ws.readyState !== WebSocket.OPEN) connectWs();
      }
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") handleLocalResume();
      });
      window.addEventListener("pageshow", handleLocalResume);
      window.addEventListener("focus", handleLocalResume);
      window.addEventListener("online", handleLocalResume);
      window.addEventListener("pagehide", () => { if (ws) { try { ws.close(1000, "pagehide"); } catch {} ws = null; } });

      syncDeviceNameUI();
      setupIosInstallBanner();
      creds = loadInitialCreds();
      renderViews();
      void restorePersistedHistory();
      if (creds) connectWs();
    })();
  </script>
</body>
</html>`;
