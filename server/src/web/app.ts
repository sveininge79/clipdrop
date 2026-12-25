import type { WebGuiRenderOptions } from "./index";

/**
 * Dedicated Mobile PWA Client served at `/app` (and `/app/`).
 * Mobile-first dark-slate layout with live transfer feed, full-res photo/file uploads
 * (with client-generated JPEG preview thumbnails), text/link send, lightbox preview,
 * 1-click & bulk delete, 2-step Apple Shortcut setup, offline/reconnecting banner,
 * and an in-app Devices / + Add Device drawer scoped strictly to the user's own workspace.
 */
export function renderMobilePwaHtml(opts: WebGuiRenderOptions): string {
  const versionJson = JSON.stringify(opts.version);
  const shortcutInstallJson = JSON.stringify(opts.appleShortcutUrl);
  const publicOriginJson = JSON.stringify(opts.publicOrigin);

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
      --surface: #121826;
      --surface-2: #192234;
      --border: #253149;
      --text: #eef2f9;
      --muted: #8b98b2;
      --accent: #38bdf8;
      --green: #22c55e;
      --amber: #fbbf24;
      --red: #f87171;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      min-height: 100vh;
      padding-top: max(14px, env(safe-area-inset-top));
      padding-right: env(safe-area-inset-right, 0px);
      padding-bottom: max(16px, env(safe-area-inset-bottom));
      padding-left: env(safe-area-inset-left, 0px);
    }
    .app { max-width: 960px; margin: 0 auto; padding: 0 12px 48px; display: flex; flex-direction: column; gap: 12px; }
    .topbar {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 10px 14px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px;
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .logo { width: 32px; height: 32px; border-radius: 9px; display: block; }
    .title { font-size: 16px; font-weight: 700; letter-spacing: -0.02em; }
    .pill {
      display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px;
      font-size: 11.5px; font-weight: 600; border: 1px solid var(--border); background: var(--surface-2); color: var(--muted);
    }
    .pill-green { color: #22c55e; border-color: rgba(34,197,94,0.45); background: rgba(34,197,94,0.14); }
    .pill-amber { color: var(--amber); border-color: rgba(251,191,36,0.4); background: rgba(251,191,36,0.12); }
    .pill-red { color: var(--red); border-color: rgba(248,113,113,0.4); background: rgba(248,113,113,0.12); }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; display: inline-block; flex-shrink: 0; }
    .status-line { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; margin-top: 2px; }
    .status-online { color: #22c55e; font-weight: 600; }
    .status-offline { color: var(--muted); }
    .status-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
    .status-dot-online { background: #22c55e; box-shadow: 0 0 6px rgba(34,197,94,0.55); }
    .status-dot-offline { background: #64748b; }
    .nav { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
    .tab-btn {
      padding: 8px 10px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface);
      color: var(--muted); font-size: 12.5px; font-weight: 600; cursor: pointer; text-align: center;
    }
    .tab-btn.active { background: rgba(56,189,248,0.16); border-color: rgba(56,189,248,0.65); color: var(--accent); }
    .card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 14px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .card h2 { margin: 0; font-size: 14.5px; }
    .muted { color: var(--muted); font-size: 12px; }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .input, select {
      width: 100%; background: #0a0f18; color: var(--text); border: 1px solid var(--border);
      border-radius: 9px; padding: 9px 11px; font-size: 13.5px; font-family: inherit; outline: none;
    }
    .input:focus, select:focus { border-color: var(--accent); }
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      padding: 8px 13px; border-radius: 9px; border: 1px solid var(--border);
      background: var(--surface-2); color: var(--text); font-size: 12.5px; font-weight: 600;
      cursor: pointer; text-decoration: none; white-space: nowrap;
    }
    .btn:hover:not(:disabled) { border-color: rgba(56,189,248,0.6); }
    .btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .btn-primary { background: linear-gradient(135deg, #0ea5e9, #2563eb); border-color: rgba(56,189,248,0.7); color: #fff; }
    .btn-danger { background: rgba(248,113,113,0.14); border-color: rgba(248,113,113,0.45); color: #fecaca; }
    .btn-sm { padding: 5px 10px; font-size: 11.5px; border-radius: 7px; }
    .dropzone {
      border: 2px dashed #2e3e5e; border-radius: 14px; padding: 20px 14px; text-align: center;
      background: rgba(14, 165, 233, 0.05); cursor: pointer; transition: border-color 0.15s ease, background 0.15s ease;
    }
    .dropzone.dragover { border-color: var(--accent); background: rgba(56,189,248,0.14); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)); gap: 10px; }
    .item-card {
      background: #0d1320; border: 1px solid var(--border); border-radius: 12px; overflow: hidden;
      display: flex; flex-direction: column; position: relative;
    }
    .item-card.selected { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
    .item-thumb { width: 100%; height: 155px; object-fit: cover; background: #070a11; cursor: zoom-in; display: block; }
    .item-text { padding: 10px; background: #090d16; font-size: 12.5px; white-space: pre-wrap; word-break: break-word; min-height: 96px; max-height: 155px; overflow-y: auto; }
    .item-file { height: 130px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 10px; background: #090d16; text-align: center; }
    .item-meta { padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; border-top: 1px solid var(--border); }
    .item-name { font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .code-box {
      background: #080c14; border: 1px solid var(--border); border-radius: 9px; padding: 8px 10px;
      font-family: Consolas, "Cascadia Code", monospace; font-size: 11px; color: #7dd3fc;
      word-break: break-all; user-select: all;
    }
    .auth-wrap { max-width: 420px; margin: 24px auto; width: 100%; display: flex; flex-direction: column; gap: 12px; }
    .table-row {
      display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
      padding: 10px 12px; border-radius: 10px; background: #0b101b; border: 1px solid var(--border);
    }
    .lightbox {
      position: fixed; inset: 0; z-index: 60; background: rgba(5, 8, 15, 0.95);
      display: flex; flex-direction: column; padding: 14px; gap: 10px;
    }
    .lightbox-stage { flex: 1; display: flex; align-items: center; justify-content: center; overflow: auto; }
    .lightbox-stage img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 8px; }
    .toast {
      position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%); z-index: 80;
      background: #172033; color: #eef2f9; border: 1px solid rgba(56,189,248,0.5);
      padding: 8px 16px; border-radius: 999px; font-size: 12.5px; font-weight: 600;
      box-shadow: 0 10px 28px rgba(0,0,0,0.55); max-width: calc(100vw - 32px); text-align: center;
    }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="app">
    <header class="topbar">
      <div class="brand">
        <img src="/icon-192.png" alt="ClipDrop" class="logo" />
        <div class="title">ClipDrop</div>
      </div>
      <span id="connPill" class="pill"><span class="dot"></span><span id="connText">Reconnecting</span></span>
    </header>

    <!-- Not Connected / Reconnecting Banner -->
    <div id="offlineBanner" class="card hidden" style="flex-direction:row; align-items:center; justify-content:space-between; padding:10px 12px; background:rgba(251,191,36,0.10); border-color:rgba(251,191,36,0.35);">
      <div>
        <div style="font-weight:700; font-size:13px; color:#fde68a;">Not Connected / Reconnecting…</div>
        <div class="muted">Showing cached items until your ClipDrop server is reachable.</div>
      </div>
      <button id="retryWsBtn" class="btn btn-sm" type="button">Retry</button>
    </div>

    <!-- PAIR OR LOGIN VIEW -->
    <section id="authView" class="auth-wrap hidden">
      <div class="card">
        <h2>Pair This Device with 6-Char PIN</h2>
        <p class="muted" style="margin:0;">Enter the 6-character PIN from ClipDrop Desktop or Server Admin, or scan the QR code.</p>
        <div class="row">
          <input id="pairPinInput" class="input" type="text" maxlength="6" placeholder="ABC234" style="flex:1; text-transform:uppercase; letter-spacing:0.2em; font-weight:700; text-align:center;" />
          <button id="pairPinBtn" class="btn btn-primary" type="button">Pair</button>
        </div>
        <div id="pairPinError" class="muted" style="color:var(--red);"></div>
      </div>

      <div class="card">
        <h2>Or Sign In with Account</h2>
        <input id="loginUsername" class="input" type="text" placeholder="Username" autocomplete="username" />
        <input id="loginPassword" class="input" type="password" placeholder="Password" autocomplete="current-password" />
        <button id="loginSubmitBtn" class="btn btn-primary" type="button">Sign In</button>
        <div id="loginError" class="muted" style="color:var(--red);"></div>
      </div>
    </section>

    <!-- AUTHENTICATED MOBILE CLIENT -->
    <div id="mainView" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
      <nav class="nav">
        <button class="tab-btn active" data-tab="feed" type="button">Feed</button>
        <button class="tab-btn" data-tab="devices" type="button">Devices</button>
        <button class="tab-btn" data-tab="shortcut" type="button">Shortcut</button>
      </nav>

      <!-- FEED TAB -->
      <section id="tab-feed" style="display:flex; flex-direction:column; gap:12px;">
        <div class="card">
          <label id="dropZone" class="dropzone">
            <input id="filePicker" type="file" multiple class="hidden" />
            <div style="font-weight:700; font-size:14px; margin-bottom:4px;">Tap to Send Photos or Files (Full Original Quality)</div>
            <div class="muted">Zero resizing • Streams untouched originals directly to your server</div>
          </label>
          <div class="row">
            <input id="textInput" class="input" type="text" placeholder="Type or paste a link / text snippet…" style="flex:1;" />
            <button id="pasteSendBtn" class="btn btn-sm" type="button">Paste</button>
            <button id="sendTextBtn" class="btn btn-primary" type="button">Send</button>
          </div>
          <div id="uploadStatus" class="muted hidden"></div>
        </div>

        <div class="card">
          <div class="row" style="justify-content:space-between;">
            <h2>Live Feed <span id="feedCount" class="muted"></span></h2>
            <div class="row">
              <button id="selectToggleBtn" class="btn btn-sm" type="button">Select</button>
              <button id="bulkDeleteBtn" class="btn btn-sm btn-danger hidden" type="button" disabled>Delete (0)</button>
            </div>
          </div>
          <div id="feedEmpty" class="muted" style="text-align:center; padding:20px 0;">No items yet — send a photo, file, or link above.</div>
          <div id="feedGrid" class="grid"></div>
        </div>
      </section>

      <!-- DEVICES / + ADD DEVICE DRAWER TAB -->
      <section id="tab-devices" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
        <div class="card">
          <h2>+ Add Device to Your Workspace</h2>
          <p class="muted" style="margin:0;">Add another iPhone, iPad, Android, or Windows PC directly to your workspace.</p>
          <div class="row">
            <input id="newDeviceName" class="input" type="text" placeholder="Device name (e.g. iPad, Laptop)" style="flex:2; min-width:150px;" />
            <select id="newDeviceType" style="flex:1; min-width:130px;">
              <option value="iphone">iPhone / iPad</option>
              <option value="desktop">Windows PC</option>
              <option value="android">Android</option>
              <option value="browser">Browser</option>
              <option value="shortcut">Apple Shortcut</option>
            </select>
            <button id="addDeviceBtn" class="btn btn-primary" type="button">+ Add</button>
          </div>

          <div id="pairResultBox" class="card hidden" style="background:#0a0f18; border-color:rgba(56,189,248,0.45);">
            <div class="row" style="justify-content:space-between;">
              <strong id="pairResultTitle">Ready to Pair</strong>
              <button id="closePairResultBtn" class="btn btn-sm" type="button">Done</button>
            </div>
            <div class="row" style="align-items:flex-start; gap:14px;">
              <img id="pairQrImg" src="" alt="QR Code" style="width:160px; height:160px; border-radius:10px; background:#fff; padding:6px;" />
              <div style="flex:1; min-width:200px; display:flex; flex-direction:column; gap:7px;">
                <div class="muted">6-Char Pairing PIN (10 min):</div>
                <div id="pairPinDisplay" class="code-box" style="font-size:19px; letter-spacing:0.25em; font-weight:700; text-align:center;"></div>
                <div class="muted">Mobile PWA Link:</div>
                <div id="pairPwaLink" class="code-box"></div>
                <div class="row">
                  <button id="copyPairPinBtn" class="btn btn-sm" type="button">Copy PIN</button>
                  <button id="copyPairShortcutBtn" class="btn btn-primary btn-sm" type="button">Copy Shortcut URL</button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="card">
          <h2>Your Paired Devices</h2>
          <div id="devicesList" style="display:flex; flex-direction:column; gap:8px;"></div>
          <div style="padding-top:8px; border-top:1px solid var(--border); display:flex; justify-content:flex-end;">
            <button id="unpairDeviceBtn" class="btn btn-sm" type="button">Unpair This Device</button>
          </div>
        </div>
      </section>

      <!-- APPLE SHORTCUT TAB -->
      <section id="tab-shortcut" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
        <div class="card">
          <h2>iOS Share Sheet Shortcut (2 Steps)</h2>
          <p class="muted" style="margin:0;">Send full-resolution photos, screenshots, or files from anywhere in iOS directly to ClipDrop.</p>
          <div class="muted">1. Copy your personal Shortcut Endpoint:</div>
          <div id="shortcutEndpointBox" class="code-box">Pair a device to generate your Shortcut endpoint</div>
          <div class="row">
            <button id="copyShortcutBtn" class="btn btn-primary" type="button">1. Copy Shortcut Endpoint</button>
            <a class="btn" href="${escapeAttr(opts.appleShortcutUrl)}" target="_blank" rel="noopener noreferrer">2. Install Apple Shortcut ↗</a>
          </div>
          <ul class="muted" style="margin:4px 0 0 18px; padding:0; line-height:1.55;">
            <li>Paste the copied URL when Shortcuts asks during setup.</li>
            <li>Tap <strong>Always Allow</strong> on your first share (and allow Local Network access if on LAN).</li>
            <li>For large camera photos, enable <strong>Settings → Shortcuts → Advanced → Allow Sharing Large Amounts of Data</strong>.</li>
          </ul>
        </div>
      </section>
    </div>
  </div>

  <!-- Full-Res Lightbox -->
  <div id="lightbox" class="lightbox hidden">
    <div class="row" style="justify-content:space-between;">
      <strong id="lbTitle" style="font-size:13px;"></strong>
      <div class="row">
        <a id="lbDownload" class="btn btn-primary btn-sm" href="" download>Download Original</a>
        <button id="lbClose" class="btn btn-sm" type="button">✕ Close</button>
      </div>
    </div>
    <div id="lbStage" class="lightbox-stage">
      <img id="lbImg" src="" alt="Preview" />
    </div>
  </div>

  <div id="toast" class="toast hidden"></div>

  <script>
    (() => {
      const SERVER_VERSION = ${versionJson};
      const APPLE_SHORTCUT_URL = ${shortcutInstallJson};
      const INITIAL_ORIGIN = ${publicOriginJson};
      const CACHE_KEY = "clipdrop_pwa_history_cache_v2";
      const SHORTCUT_KEY = "clipdrop_pwa_shortcut_url_v2";

      const $ = (id) => document.getElementById(id);
      let me = null;
      let items = [];
      let devices = [];
      let selectMode = false;
      let selectedIds = new Set();
      let ws = null;
      let reconnectTimer = null;
      let reconnectAttempt = 0;
      let toastTimer = null;
      let lastPairShortcut = "";

      function showToast(msg) {
        const el = $("toast");
        el.textContent = msg;
        el.classList.remove("hidden");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.add("hidden"), 2500);
      }

      function formatBytes(n) {
        if (!n || n < 1024) return (n || 0) + " B";
        if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
        if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(2) + " MB";
        return (n / (1024 * 1024 * 1024)).toFixed(2) + " GB";
      }

      function setConn(tone, text) {
        $("connPill").className = "pill pill-" + tone;
        $("connText").textContent = text;
        $("offlineBanner").classList.toggle("hidden", tone === "green" || !me);
      }

      async function copyText(str, label) {
        try {
          await navigator.clipboard.writeText(str);
          showToast((label || "Copied") + " ✓");
        } catch {
          showToast("Copy failed — select and copy manually");
        }
      }

      function generateClientThumbnail(file) {
        return new Promise((resolve) => {
          if (!file || !(file.type || "").startsWith("image/")) { resolve(null); return; }
          const url = URL.createObjectURL(file);
          const img = new Image();
          img.onload = () => {
            try {
              const maxW = 320;
              const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
              const c = document.createElement("canvas");
              c.width = Math.max(1, Math.round(img.naturalWidth * scale));
              c.height = Math.max(1, Math.round(img.naturalHeight * scale));
              c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
              c.toBlob((blob) => {
                URL.revokeObjectURL(url);
                resolve(blob || null);
              }, "image/jpeg", 0.78);
            } catch {
              URL.revokeObjectURL(url);
              resolve(null);
            }
          };
          img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
          img.src = url;
        });
      }

      function switchTab(name) {
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
        ["feed", "devices", "shortcut"].forEach((t) => {
          $("tab-" + t).classList.toggle("hidden", t !== name);
        });
        if (name === "devices") void loadDevices();
      }

      function renderFeed() {
        $("feedCount").textContent = items.length ? "(" + items.length + ")" : "";
        $("feedEmpty").classList.toggle("hidden", items.length > 0);
        $("selectToggleBtn").textContent = selectMode ? "Done" : "Select";
        $("bulkDeleteBtn").classList.toggle("hidden", !selectMode);
        $("bulkDeleteBtn").textContent = "Delete (" + selectedIds.size + ")";
        $("bulkDeleteBtn").disabled = selectedIds.size === 0;

        const grid = $("feedGrid");
        grid.innerHTML = "";
        for (const it of items) {
          const card = document.createElement("div");
          card.className = "item-card" + (selectMode && selectedIds.has(it.id) ? " selected" : "");

          if (selectMode) {
            const cb = document.createElement("input");
            cb.type = "checkbox";
            cb.checked = selectedIds.has(it.id);
            cb.style.cssText = "position:absolute; top:8px; left:8px; width:18px; height:18px; z-index:3; accent-color:var(--accent);";
            cb.onchange = () => {
              if (cb.checked) selectedIds.add(it.id); else selectedIds.delete(it.id);
              renderFeed();
            };
            card.appendChild(cb);
          }

          if (it.kind === "text") {
            const div = document.createElement("div");
            div.className = "item-text";
            div.textContent = it.textContent || it.filename;
            card.appendChild(div);
          } else if (it.kind === "image") {
            const img = document.createElement("img");
            img.className = "item-thumb";
            img.loading = "lazy";
            img.src = it.thumbUrl || it.fileUrl;
            img.alt = it.filename;
            img.onclick = () => {
              $("lbTitle").textContent = it.filename + " (" + formatBytes(it.byteLength) + ")";
              $("lbImg").src = it.fileUrl;
              $("lbDownload").href = it.fileUrl;
              $("lbDownload").download = it.filename;
              $("lightbox").classList.remove("hidden");
            };
            card.appendChild(img);
          } else {
            const box = document.createElement("div");
            box.className = "item-file";
            box.innerHTML = '<strong style="font-size:12.5px; word-break:break-all;"></strong><span class="muted"></span>';
            box.querySelector("strong").textContent = it.filename;
            box.querySelector("span").textContent = formatBytes(it.byteLength);
            card.appendChild(box);
          }

          const meta = document.createElement("div");
          meta.className = "item-meta";
          const nameEl = document.createElement("div");
          nameEl.className = "item-name";
          nameEl.textContent = it.kind === "text" ? (it.textContent || "").slice(0, 60) : it.filename;
          const subEl = document.createElement("div");
          subEl.className = "muted";
          subEl.textContent = it.fromDeviceName + " • " + formatBytes(it.byteLength);
          const acts = document.createElement("div");
          acts.className = "row";

          if (it.kind === "text") {
            const cp = document.createElement("button");
            cp.className = "btn btn-sm";
            cp.textContent = "Copy";
            cp.onclick = () => void copyText(it.textContent || "", "Copied text");
            acts.appendChild(cp);
          } else {
            const dl = document.createElement("a");
            dl.className = "btn btn-sm";
            dl.href = it.fileUrl;
            dl.download = it.filename;
            dl.textContent = "Save";
            acts.appendChild(dl);
          }

          const del = document.createElement("button");
          del.className = "btn btn-sm btn-danger";
          del.textContent = "Delete";
          del.onclick = () => void deleteSingle(it.id);
          acts.appendChild(del);

          meta.append(nameEl, subEl, acts);
          card.appendChild(meta);
          grid.appendChild(card);
        }
      }

      async function loadHistory() {
        try {
          const res = await fetch("/api/history?limit=150", { cache: "no-store" });
          if (!res.ok) return;
          const data = await res.json();
          if (data.ok && Array.isArray(data.items)) {
            items = data.items;
            try { localStorage.setItem(CACHE_KEY, JSON.stringify(items.slice(0, 40))); } catch {}
            renderFeed();
          }
        } catch {}
      }

      async function loadDevices() {
        try {
          const res = await fetch("/api/devices", { cache: "no-store" });
          if (!res.ok) return;
          const data = await res.json();
          if (data.ok && Array.isArray(data.devices)) {
            devices = data.devices;
            // Update shortcut endpoint from current device (or first paired device)
            const selfDev = (me?.device && devices.find((x) => x.id === me.device.id)) || devices[0];
            if (selfDev?.shortcutEndpoint) {
              $("shortcutEndpointBox").textContent = selfDev.shortcutEndpoint;
              try { localStorage.setItem(SHORTCUT_KEY, selfDev.shortcutEndpoint); } catch {}
            }
            const list = $("devicesList");
            list.innerHTML = "";
            if (devices.length === 0) {
              list.innerHTML = '<div class="muted">No devices paired yet.</div>';
              return;
            }
            for (const d of devices) {
              const row = document.createElement("div");
              row.className = "table-row";
              const left = document.createElement("div");
              const titleEl = document.createElement("div");
              titleEl.style.cssText = "font-weight:600; font-size:13px;";
              titleEl.textContent = d.name + " (" + d.type + ")";
              const statusEl = document.createElement("div");
              statusEl.className = "status-line " + (d.online ? "status-online" : "status-offline");
              const dotEl = document.createElement("span");
              dotEl.className = "status-dot " + (d.online ? "status-dot-online" : "status-dot-offline");
              statusEl.append(dotEl, document.createTextNode(d.online ? "Online" : "Asleep / Offline"));
              left.append(titleEl, statusEl);
              const right = document.createElement("div");
              right.className = "row";

              const renBtn = document.createElement("button");
              renBtn.className = "btn btn-sm";
              renBtn.textContent = "Rename";
              renBtn.onclick = async () => {
                const next = prompt("New device name:", d.name);
                if (!next || !next.trim()) return;
                const r = await fetch("/api/devices/" + encodeURIComponent(d.id), {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ name: next.trim() }),
                });
                if (r.ok) { showToast("Renamed ✓"); void loadDevices(); }
              };
              const revBtn = document.createElement("button");
              revBtn.className = "btn btn-sm btn-danger";
              revBtn.textContent = "Revoke";
              revBtn.onclick = async () => {
                if (!confirm("Revoke " + d.name + "?")) return;
                const r = await fetch("/api/devices/" + encodeURIComponent(d.id), { method: "DELETE" });
                if (r.ok) { showToast("Device revoked"); void loadDevices(); }
              };
              right.append(renBtn, revBtn);
              row.append(left, right);
              list.appendChild(row);
            }
          }
        } catch {}
      }

      async function uploadFiles(fileList) {
        const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
        if (!files.length) return;
        $("uploadStatus").classList.remove("hidden");
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          $("uploadStatus").textContent = "Uploading " + f.name + " (" + (i + 1) + "/" + files.length + ")…";
          const thumb = await generateClientThumbnail(f);
          const fd = new FormData();
          fd.append("file", f, f.name);
          if (thumb) fd.append("thumbnail", thumb, "thumb.jpg");
          const res = await fetch("/api/upload", {
            method: "POST",
            headers: { "X-Transfer-Id": "pwa_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8) },
            body: fd,
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            showToast(data.error || "Upload failed");
          } else {
            showToast("Sent " + f.name + " ✓");
          }
        }
        $("uploadStatus").classList.add("hidden");
        void loadHistory();
      }

      async function sendTextValue(val) {
        const text = (val || "").trim();
        if (!text) return;
        const res = await fetch("/api/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        });
        if (res.ok) {
          $("textInput").value = "";
          showToast("Text sent ✓");
          void loadHistory();
        } else {
          showToast("Send failed");
        }
      }

      async function deleteSingle(id) {
        const res = await fetch("/api/history/" + encodeURIComponent(id), { method: "DELETE" });
        if (res.ok) {
          items = items.filter((it) => it.id !== id);
          selectedIds.delete(id);
          renderFeed();
          showToast("Deleted ✓");
        }
      }

      function connectWs() {
        if (!me) return;
        clearTimeout(reconnectTimer);
        if (ws) { try { ws.close(1000, "reconnect"); } catch {} ws = null; }
        const proto = location.protocol === "https:" ? "wss:" : "ws:";
        const sock = new WebSocket(proto + "//" + location.host + "/ws");
        ws = sock;
        setConn("amber", "Reconnecting…");
        sock.onmessage = (ev) => {
          if (ws !== sock || typeof ev.data !== "string") return;
          if (ev.data === "pong") return;
          let msg;
          try { msg = JSON.parse(ev.data); } catch { return; }
          if (msg.type === "auth:ok") {
            reconnectAttempt = 0;
            devices = msg.devices || [];
            setConn("green", "Connected");
            void loadHistory();
          } else if (msg.type === "presence") {
            devices = msg.devices || [];
          } else if (msg.type === "item_added" && msg.item) {
            items = [msg.item, ...items.filter((x) => x.id !== msg.item.id)];
            renderFeed();
          } else if (msg.type === "item_deleted" && Array.isArray(msg.ids)) {
            const delSet = new Set(msg.ids);
            items = items.filter((x) => !delSet.has(x.id));
            for (const id of delSet) selectedIds.delete(id);
            renderFeed();
          }
        };
        sock.onclose = () => {
          if (ws !== sock) return;
          ws = null;
          setConn("amber", "Offline");
          reconnectTimer = setTimeout(connectWs, Math.min(10000, 700 * Math.pow(2, reconnectAttempt++)));
        };
      }

      async function bootstrap() {
        // Auto-pair from ?pair=PIN or #pair=PIN
        const qs = new URLSearchParams(location.search);
        let pin = (qs.get("pair") || "").trim().toUpperCase();
        if (!pin && location.hash.startsWith("#pair=")) {
          pin = decodeURIComponent(location.hash.slice(6)).trim().toUpperCase();
        }
        if (pin.length === 6) {
          history.replaceState(null, "", "/app");
          try {
            const pr = await fetch("/api/pair", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ pin }),
            });
            const pd = await pr.json().catch(() => ({}));
            if (pr.ok && pd.ok) {
              if (pd.shortcutEndpoint) {
                try { localStorage.setItem(SHORTCUT_KEY, pd.shortcutEndpoint); } catch {}
              }
              showToast("Device paired ✓");
            } else {
              showToast(pd.error || "Pairing PIN expired");
            }
          } catch {}
        }

        // Load cached history immediately for instant offline render
        try {
          const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "[]");
          if (Array.isArray(cached) && cached.length > 0) {
            items = cached;
            renderFeed();
          }
          const savedSc = localStorage.getItem(SHORTCUT_KEY);
          if (savedSc) $("shortcutEndpointBox").textContent = savedSc;
        } catch {}

        try {
          const res = await fetch("/api/auth/me", { cache: "no-store" });
          const data = await res.json();

          if (!data.authenticated) {
            setConn("amber", "Offline");
            $("authView").classList.remove("hidden");
            $("mainView").classList.add("hidden");
            return;
          }

          me = data;
          $("authView").classList.add("hidden");
          $("mainView").classList.remove("hidden");

          void loadHistory();
          void loadDevices();
          connectWs();
        } catch {
          setConn("amber", "Offline");
          if (items.length > 0) {
            me = { offline: true };
            $("mainView").classList.remove("hidden");
          }
        }
      }

      // Event wiring
      document.querySelectorAll(".tab-btn").forEach((b) => {
        b.onclick = () => switchTab(b.dataset.tab);
      });

      $("pairPinBtn").onclick = async () => {
        $("pairPinError").textContent = "";
        const pin = $("pairPinInput").value.trim().toUpperCase();
        const res = await fetch("/api/pair", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pin }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { $("pairPinError").textContent = d.error || "Pairing failed"; return; }
        if (d.shortcutEndpoint) {
          try { localStorage.setItem(SHORTCUT_KEY, d.shortcutEndpoint); } catch {}
        }
        location.reload();
      };

      $("loginSubmitBtn").onclick = async () => {
        $("loginError").textContent = "";
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: $("loginUsername").value.trim(),
            password: $("loginPassword").value,
          }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { $("loginError").textContent = d.error || "Login failed"; return; }
        location.reload();
      };

      $("unpairDeviceBtn").onclick = async () => {
        if (!confirm("Unpair this device from ClipDrop?")) return;
        await fetch("/api/auth/logout", { method: "POST" });
        location.reload();
      };

      $("retryWsBtn").onclick = () => connectWs();

      const dz = $("dropZone");
      $("filePicker").onchange = (e) => {
        void uploadFiles(e.target.files);
        e.target.value = "";
      };
      dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("dragover"); };
      dz.ondragleave = () => dz.classList.remove("dragover");
      dz.ondrop = (e) => {
        e.preventDefault();
        dz.classList.remove("dragover");
        if (e.dataTransfer?.files?.length) void uploadFiles(e.dataTransfer.files);
      };

      $("sendTextBtn").onclick = () => void sendTextValue($("textInput").value);
      $("textInput").onkeydown = (e) => { if (e.key === "Enter") $("sendTextBtn").click(); };
      $("pasteSendBtn").onclick = async () => {
        try {
          if (navigator.clipboard?.read) {
            const clipItems = await navigator.clipboard.read();
            for (const ci of clipItems) {
              const imgType = ci.types.find((t) => t.startsWith("image/"));
              if (imgType) {
                const blob = await ci.getType(imgType);
                const ext = imgType.includes("png") ? ".png" : ".jpg";
                const f = new File([blob], "pasted_" + Date.now() + ext, { type: imgType });
                await uploadFiles([f]);
                return;
              }
            }
          }
          if (navigator.clipboard?.readText) {
            const t = await navigator.clipboard.readText();
            if (t && t.trim()) { await sendTextValue(t); return; }
          }
          showToast("Clipboard empty or unavailable on HTTP");
        } catch {
          showToast("Clipboard paste requires HTTPS or manual paste");
        }
      };

      $("selectToggleBtn").onclick = () => {
        selectMode = !selectMode;
        if (!selectMode) selectedIds.clear();
        renderFeed();
      };
      $("bulkDeleteBtn").onclick = async () => {
        const ids = Array.from(selectedIds);
        if (!ids.length) return;
        const res = await fetch("/api/history/bulk-delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ids }),
        });
        if (res.ok) {
          const delSet = new Set(ids);
          items = items.filter((it) => !delSet.has(it.id));
          selectedIds.clear();
          selectMode = false;
          renderFeed();
          showToast("Deleted " + ids.length + " item(s) ✓");
        }
      };

      $("addDeviceBtn").onclick = async () => {
        const name = $("newDeviceName").value.trim() || "New Device";
        const type = $("newDeviceType").value;
        const res = await fetch("/api/devices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, type }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.ok) { showToast(d.error || "Failed to add device"); return; }
        $("newDeviceName").value = "";
        $("pairResultTitle").textContent = "Pair: " + d.device.name;
        $("pairQrImg").src = d.qrDataUrl || "";
        $("pairPinDisplay").textContent = d.pin || "";
        $("pairPwaLink").textContent = d.pwaPairUrl || "";
        lastPairShortcut = d.shortcutEndpoint || "";
        $("pairResultBox").classList.remove("hidden");
        void loadDevices();
      };
      $("closePairResultBtn").onclick = () => $("pairResultBox").classList.add("hidden");
      $("copyPairPinBtn").onclick = () => void copyText($("pairPinDisplay").textContent || "", "PIN");
      $("copyPairShortcutBtn").onclick = () => void copyText(lastPairShortcut, "Shortcut endpoint");
      $("copyShortcutBtn").onclick = () => void copyText($("shortcutEndpointBox").textContent || "", "Shortcut endpoint");

      $("lbClose").onclick = () => $("lightbox").classList.add("hidden");
      $("lbStage").onclick = (e) => { if (e.target === $("lbStage")) $("lightbox").classList.add("hidden"); };

      // Register Service Worker ONLY on secure contexts (HTTPS / Tailscale Serve / localhost)
      if (window.isSecureContext && "serviceWorker" in navigator) {
        navigator.serviceWorker.register("/sw.js").catch(() => {});
      }

      void bootstrap();
    })();
  </script>
</body>
</html>`;
}

function escapeAttr(s: string): string {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
