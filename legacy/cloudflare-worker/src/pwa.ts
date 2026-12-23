/**
 * Self-contained Mobile PWA served directly from the Cloudflare Worker.
 * Zero external CDN dependencies; works on restricted networks (HTTPS/WSS 443).
 */

import { APP_VERSION } from "./version";

/**
 * Paste your public iCloud Shortcut link here once you create the 1-URL ClipDrop Shortcut on your iPhone.
 * Example: "https://www.icloud.com/shortcuts/0123456789abcdef0123456789abcdef"
 */
export const ICLOUD_SHORTCUT_URL = "https://www.icloud.com/shortcuts/REPLACE_WITH_YOUR_SHORTCUT_ID";

export const PWA_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192">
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

export const PWA_MANIFEST_JSON = JSON.stringify(
  {
    name: "ClipDrop",
    short_name: "ClipDrop",
    description: "Send screenshots, photos, and links straight to your Windows clipboard",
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
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any maskable",
      },
    ],
    share_target: {
      action: "/share-target",
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "title",
        text: "text",
        url: "url",
        files: [
          {
            name: "image",
            accept: ["image/*"],
          },
        ],
      },
    },
  },
  null,
  2,
);

export const PWA_SW_JS = `const SHARE_CACHE = "clipdrop-share-v1";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === "POST" && url.pathname === "/share-target") {
    event.respondWith(handleShareTarget(event.request));
  }
});

self.addEventListener("push", (event) => {
  let payload = {
    title: "ClipDrop",
    body: "New drop received",
    url: "/?view=history",
    dropId: "",
  };
  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        payload = { ...payload, ...parsed };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text) payload.body = text;
      } catch {}
    }
  }
  event.waitUntil(
    self.registration.showNotification(payload.title || "ClipDrop", {
      body: payload.body || "New drop received",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: payload.dropId ? "clipdrop-" + payload.dropId : "clipdrop-drop",
      renotify: true,
      data: { url: payload.url || "/?view=history" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/?view=history";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ("focus" in client) {
          client.postMessage({ type: "open_history" });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    }),
  );
});

async function handleShareTarget(request) {
  try {
    const formData = await request.formData();
    const files = formData.getAll("image").filter((f) => f && typeof f !== "string" && f.size > 0);
    const title = String(formData.get("title") || "").trim();
    const text = String(formData.get("text") || "").trim();
    const sharedUrl = String(formData.get("url") || "").trim();

    const cache = await caches.open(SHARE_CACHE);
    await cache.delete("/_share/meta");
    await cache.delete("/_share/file");

    if (files.length > 0) {
      const file = files[0];
      const buf = await file.arrayBuffer();
      await cache.put(
        "/_share/file",
        new Response(buf, {
          headers: { "Content-Type": file.type || "image/png" },
        }),
      );
      await cache.put(
        "/_share/meta",
        new Response(
          JSON.stringify({
            kind: "image",
            filename: file.name || "shared-image.png",
            mimeType: file.type || "image/png",
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
      );
    } else {
      const combinedText = sharedUrl || text || title;
      if (combinedText) {
        await cache.put(
          "/_share/meta",
          new Response(
            JSON.stringify({
              kind: "text",
              text: combinedText,
            }),
            { headers: { "Content-Type": "application/json" } },
          ),
        );
      }
    }
  } catch {
    // Redirect to app even if share parsing fails
  }
  return Response.redirect("/?shared=1", 303);
}
`;

export const PWA_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, maximum-scale=1" />
  <meta name="theme-color" content="#0b0f17" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="ClipDrop" />
  <link rel="manifest" href="/manifest.json" />
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" href="/icon-192.png" type="image/png" sizes="192x192" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />
  <title>ClipDrop</title>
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
      margin: 0;
      padding: 0;
      min-height: 100%;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
      font-size: 15px;
    }
    body {
      padding-top: env(safe-area-inset-top);
      padding-bottom: calc(env(safe-area-inset-bottom) + 18px);
    }
    .app {
      max-width: 520px;
      margin: 0 auto;
      padding: 12px 14px 28px;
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
    .brand { display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1; }
    .brand-meta { min-width: 0; flex: 1; }
    .logo-img {
      width: 34px; height: 34px; border-radius: 9px;
      display: block; object-fit: cover; flex-shrink: 0;
      box-shadow: 0 2px 10px rgba(56, 189, 248, 0.28);
    }
    .brand h1 { margin: 0; font-size: 17px; letter-spacing: -0.02em; line-height: 1.2; }
    .status-row {
      display: flex; align-items: center; gap: 6px; margin-top: 3px;
      flex-wrap: nowrap; min-width: 0;
    }
    .pill {
      display: inline-flex; align-items: center; gap: 5px;
      font-size: 11.5px; font-weight: 600; padding: 2px 8px; border-radius: 999px;
      white-space: nowrap; flex-shrink: 0;
    }
    .pill-truncate {
      flex-shrink: 1; min-width: 0; max-width: 150px;
      overflow: hidden; text-overflow: ellipsis;
    }
    .pill-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex-shrink: 0; }
    .pill-green { background: rgba(52, 211, 153, 0.15); color: var(--green); }
    .pill-blue { background: rgba(56, 189, 248, 0.15); color: var(--accent); }
    .pill-amber { background: rgba(251, 191, 36, 0.15); color: var(--amber); }
    .pill-red { background: rgba(248, 113, 113, 0.15); color: var(--red); }
    .pill-slate { background: rgba(139, 152, 178, 0.15); color: var(--muted); }
    .header-actions { display: flex; gap: 6px; flex-shrink: 0; }
    .icon-svg {
      display: inline-block; vertical-align: -2px; flex-shrink: 0;
    }
    .btn {
      border: 1px solid var(--border);
      background: var(--surface-2);
      color: var(--text);
      border-radius: 10px;
      padding: 10px 14px;
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .btn:active { transform: scale(0.98); }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .btn-primary {
      background: var(--accent-strong);
      border-color: var(--accent-strong);
      color: #04131c;
    }
    .btn-outline {
      background: transparent;
      border-color: var(--border);
      color: var(--muted);
    }
    .btn-outline:hover { color: var(--text); border-color: #3a4a6b; }
    .btn-icon {
      width: 36px; height: 36px; padding: 0; border-radius: 10px;
      display: inline-flex; align-items: center; justify-content: center;
    }
    .btn-icon.active {
      border-color: var(--accent);
      background: rgba(56, 189, 248, 0.16);
      color: var(--accent);
    }
    .btn-sm { padding: 6px 10px; font-size: 12px; border-radius: 8px; }
    .btn-danger {
      background: rgba(248, 113, 113, 0.14);
      border-color: rgba(248, 113, 113, 0.35);
      color: var(--red);
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 12px 14px;
    }
    .card h2 { margin: 0 0 8px; font-size: 14px; font-weight: 600; }
    .settings-view {
      display: flex; flex-direction: column; gap: 12px;
      min-height: calc(100vh - 110px);
    }
    .settings-topbar {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding-bottom: 10px; border-bottom: 1px solid var(--border);
    }
    .settings-section-title {
      display: inline-flex; align-items: center; gap: 7px;
      font-weight: 600; font-size: 13.5px; color: var(--text);
    }
    .muted { color: var(--muted); font-size: 13px; line-height: 1.45; }
    .install-banner {
      display: flex;
      flex-direction: column;
      gap: 10px;
      background: linear-gradient(135deg, rgba(56, 189, 248, 0.12), rgba(99, 102, 241, 0.10));
      border: 1px solid rgba(56, 189, 248, 0.35);
      border-radius: 14px;
      padding: 12px 14px;
    }
    .install-banner-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .install-guide {
      border-top: 1px solid rgba(56, 189, 248, 0.25);
      padding-top: 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      font-size: 13px;
      line-height: 1.45;
    }
    .tabs {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 6px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 4px;
    }
    .tab {
      background: transparent; border: none; color: var(--muted);
      padding: 9px 6px; border-radius: 9px; font-size: 13px; font-weight: 600; cursor: pointer;
    }
    .tab.active { background: var(--surface-2); color: var(--accent); }
    .targets { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
    .target-pill {
      border: 1px solid var(--border); background: var(--surface-2); color: var(--text);
      border-radius: 999px; padding: 7px 12px; font-size: 13px; font-weight: 500;
      cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
    }
    .target-pill.selected {
      border-color: var(--accent); background: rgba(56, 189, 248, 0.16); color: var(--accent);
    }
    .target-pill.paused { opacity: 0.65; }
    .target-pill.asleep { opacity: 0.8; border-style: dashed; }
    .status-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
    .status-dot-online { background: var(--green); box-shadow: 0 0 6px rgba(52, 211, 153, 0.55); }
    .status-dot-asleep { background: #64748b; }
    .settings-divider { border-top: 1px solid var(--border); margin: 12px 0; }
    .known-device-row {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 7px 10px; border-radius: 10px; background: var(--bg); border: 1px solid var(--border);
      font-size: 13px;
    }
    .diag-list { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
    .diag-row {
      display: flex; align-items: flex-start; gap: 8px;
      padding: 7px 9px; border-radius: 9px; background: var(--bg); border: 1px solid var(--border);
      font-size: 12px; line-height: 1.35;
    }
    .diag-badge {
      width: 19px; height: 19px; border-radius: 999px; flex-shrink: 0;
      display: inline-flex; align-items: center; justify-content: center;
      font-size: 11px; font-weight: 700; margin-top: 1px;
    }
    .diag-pass { background: rgba(52, 211, 153, 0.18); color: var(--green); }
    .diag-warn { background: rgba(251, 191, 36, 0.18); color: var(--amber); }
    .diag-fail { background: rgba(248, 113, 113, 0.18); color: var(--red); }
    .drop-zone {
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 5px; padding: 16px 14px; border: 2px dashed #2e3d5c; border-radius: 14px;
      background: linear-gradient(180deg, rgba(56, 189, 248, 0.06), rgba(99, 102, 241, 0.04));
      text-align: center; cursor: pointer;
    }
    .drop-zone.dragover { border-color: var(--accent); background: rgba(56, 189, 248, 0.12); }
    .drop-icon {
      width: 36px; height: 36px; border-radius: 10px;
      background: rgba(56, 189, 248, 0.12); color: var(--accent);
      display: inline-flex; align-items: center; justify-content: center;
    }
    .drop-title { font-size: 14.5px; font-weight: 700; }
    .drop-sub { font-size: 12px; color: var(--muted); line-height: 1.3; }
    .list { display: flex; flex-direction: column; gap: 10px; }
    .item {
      display: flex; align-items: center; gap: 12px;
      background: var(--surface-2); border: 1px solid var(--border);
      border-radius: 12px; padding: 10px;
    }
    .item img {
      width: 54px; height: 54px; border-radius: 8px; object-fit: cover;
      background: #070a10; flex-shrink: 0;
    }
    .item-body { flex: 1; min-width: 0; }
    .item-title {
      font-size: 13.5px; font-weight: 600;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .item-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }
    .item-err { font-size: 11.5px; color: var(--red); margin-top: 3px; word-break: break-word; }
    .feed-card {
      background: var(--surface-2); border: 1px solid var(--border);
      border-radius: 12px; overflow: hidden;
    }
    .feed-card img {
      width: 100%; max-height: 300px; object-fit: contain;
      background: #06090f; display: block;
    }
    .feed-footer {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 12px; gap: 10px;
    }
    .input {
      width: 100%; background: var(--bg); color: var(--text);
      border: 1px solid var(--border); border-radius: 10px;
      padding: 11px 12px; font-size: 14px; outline: none;
    }
    .input:focus { border-color: var(--accent); }
    .pin-input {
      text-align: center;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 24px;
      font-weight: 700;
      letter-spacing: 0.28em;
      text-transform: uppercase;
      padding: 13px 12px;
    }
    .copy-box {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      background: var(--bg); border: 1px solid var(--border);
      border-radius: 10px; padding: 9px 11px; margin-top: 8px;
    }
    .copy-box code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 12px; color: #cbd5e1;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .steps { margin: 8px 0 0; padding-left: 18px; color: var(--muted); font-size: 13px; line-height: 1.55; }
    .steps li { margin-bottom: 4px; }
    .divider {
      text-align: center; color: var(--muted); font-size: 12px;
      margin: 12px 0; position: relative;
    }
    .hidden { display: none !important; }
    .toast {
      position: fixed; bottom: calc(env(safe-area-inset-bottom) + 18px);
      left: 50%; transform: translateX(-50%);
      background: #1e293b; color: var(--text);
      border: 1px solid rgba(56, 189, 248, 0.55);
      border-radius: 14px; padding: 10px 16px;
      font-size: 13px; font-weight: 600; line-height: 1.35;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
      z-index: 120;
      max-width: calc(100vw - 32px);
      width: max-content;
      white-space: normal;
      text-align: center;
      box-sizing: border-box;
    }
    .seg-toggle {
      display: grid; grid-template-columns: 1fr 1fr; gap: 6px;
      background: var(--surface); border: 1px solid var(--border);
      border-radius: 12px; padding: 4px;
    }
    .seg-btn {
      background: transparent; border: none; color: var(--muted);
      padding: 9px 10px; border-radius: 9px; font-size: 13.5px; font-weight: 600; cursor: pointer;
    }
    .seg-btn.active { background: var(--accent-strong); color: #04131c; }
    .lightbox {
      position: fixed; inset: 0; z-index: 110;
      background: rgba(5, 8, 14, 0.96);
      display: flex; flex-direction: column;
      padding-top: env(safe-area-inset-top);
      padding-bottom: env(safe-area-inset-bottom);
    }
    .lightbox-bar {
      display: flex; align-items: center; justify-content: space-between;
      padding: 12px 16px; gap: 10px;
    }
    .lightbox-stage {
      flex: 1; overflow: auto; display: flex; align-items: center; justify-content: center;
      padding: 12px; touch-action: pinch-zoom;
    }
    .lightbox-stage img {
      max-width: 100%; max-height: 100%; object-fit: contain;
      border-radius: 8px; transition: transform 0.18s ease;
      transform-origin: center center;
    }
    .lightbox-stage img.zoomed {
      transform: scale(2.2);
      cursor: zoom-out;
    }
    .history-filter-bar {
      display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
    }
    .history-filter-pill {
      flex: 1; min-width: 78px;
      display: inline-flex; align-items: center; justify-content: center; gap: 5px;
      padding: 7px 10px; border-radius: 999px;
      border: 1px solid var(--border); background: var(--surface-2); color: var(--muted);
      font-size: 12.5px; font-weight: 600; cursor: pointer;
    }
    .history-filter-pill.active {
      background: rgba(56, 189, 248, 0.16); border-color: rgba(56, 189, 248, 0.65); color: #e0f2fe;
    }
    .history-filter-count {
      font-size: 11px; padding: 0 5px; border-radius: 999px;
      background: rgba(148, 163, 184, 0.16); color: inherit;
    }
    .history-filter-pill.active .history-filter-count {
      background: rgba(56, 189, 248, 0.25); color: #7dd3fc;
    }
    .history-grid {
      display: flex; flex-direction: column; gap: 10px;
    }
    .feed-card {
      background: var(--surface-2); border: 1px solid var(--border);
      border-radius: 12px; overflow: hidden; display: flex; flex-direction: column;
    }
    .feed-card img {
      width: 100%; height: 220px; object-fit: cover;
      background: #06090f; display: block;
    }
    .feed-actions {
      display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end;
    }
    .dashboard-layout {
      display: flex; flex-direction: column; gap: 12px;
    }
    .tab-tablet-label { display: none; }
    @media (min-width: 768px) {
      .app {
        max-width: 1100px;
        min-height: 100vh;
        padding: 18px 24px 36px;
      }
      .tabs {
        grid-template-columns: repeat(2, minmax(120px, 180px));
        justify-content: flex-start;
        width: fit-content;
      }
      .tab-mobile-only { display: none !important; }
      .tab-phone-label { display: none; }
      .tab-tablet-label { display: inline; }
      .dashboard-layout.workspace-active {
        display: grid;
        grid-template-columns: minmax(340px, 410px) minmax(0, 1fr);
        gap: 18px;
        align-items: start;
      }
      .dashboard-layout.workspace-active #tab-send,
      .dashboard-layout.workspace-active #tab-history {
        display: flex !important;
      }
      .mobile-only-card { display: none !important; }
      .history-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(225px, 1fr));
        gap: 12px;
      }
      .feed-card img {
        height: 175px;
      }
    }
  </style>
</head>
<body>
  <div class="app">
    <header class="header">
      <div class="brand">
        <img src="/icon-192.png" alt="ClipDrop" class="logo-img" />
        <div class="brand-meta">
          <h1>ClipDrop <span style="font-size:11px; font-weight:600; color:var(--muted); margin-left:4px;">v${APP_VERSION}</span></h1>
          <div class="status-row">
            <span id="statusPill" class="pill pill-slate" title="Tap to check or retry Local Wi-Fi P2P">
              <span class="pill-dot"></span>
              <span id="statusText">Not Paired</span>
            </span>
            <span id="selfDeviceBadge" class="pill pill-slate pill-truncate" style="cursor:pointer;" title="Tap to open Settings &amp; rename this device"></span>
          </div>
        </div>
      </div>
      <div class="header-actions">
        <button id="deviceSettingsBtn" class="btn btn-icon" type="button" title="Settings" aria-label="Settings">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
        </button>
      </div>
    </header>

    <!-- Dedicated Full-View Settings Overlay (hides main page underneath) -->
    <section id="deviceSettingsPanel" class="settings-view hidden" aria-label="Settings">
      <div class="settings-topbar">
        <button id="settingsBackBtn" class="btn btn-sm btn-outline" type="button">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
          Back
        </button>
        <div style="display:flex; align-items:center; gap:7px; font-weight:700; font-size:15px;">
          <span id="deviceSettingsIcon" style="display:inline-flex; align-items:center; color:var(--accent);"></span>
          <span>Settings</span>
        </div>
        <button id="closeDeviceSettingsBtn" class="btn btn-sm btn-primary" type="button">Done</button>
      </div>

      <!-- Device Name -->
      <div class="card">
        <div class="settings-section-title" style="margin-bottom:8px;">This Device's Name</div>
        <div style="display:flex; gap:8px;">
          <input id="deviceNameInput" class="input" type="text" maxlength="48" placeholder="e.g. iPad, My iPhone" autocomplete="off" />
          <button id="saveDeviceNameBtn" class="btn btn-primary" type="button" style="white-space:nowrap;">Save</button>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:8px; gap:8px;">
          <span id="detectedDeviceHint" class="muted" style="font-size:12px;">Detected: Mobile Device</span>
          <button id="resetDeviceNameBtn" class="btn btn-sm btn-outline" type="button" style="padding:4px 8px; font-size:11.5px;">Reset Default</button>
        </div>
      </div>

      <!-- Pairing & Room -->
      <div id="settingsPairingSection" class="card hidden">
        <div class="settings-section-title" style="margin-bottom:6px;">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
          Pairing &amp; Room
        </div>
        <div class="muted" style="font-size:12px; margin-bottom:10px;">
          Copy your room credentials to pair another device or restore after adding to Home Screen.
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button id="copyPairingSettingsBtn" class="btn btn-sm btn-primary" type="button" style="flex:1;">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            Copy Pairing Code
          </button>
          <button id="copyPairingLinkSettingsBtn" class="btn btn-sm" type="button" style="flex:1;">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>
            Copy Pairing Link
          </button>
        </div>
      </div>

      <!-- Zero-Config iOS / iPadOS / Android Web Push Notifications -->
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
          <div>
            <div class="settings-section-title">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
              Push Notifications
            </div>
            <div id="pushStatusHint" class="muted" style="font-size:12px; margin-top:2px;">Get notified on your lock screen when drops arrive while asleep</div>
          </div>
          <button id="pushToggleBtn" class="btn btn-sm btn-primary" type="button" style="white-space:nowrap;">Enable</button>
        </div>
        <div id="iosPushHomeScreenHint" class="muted hidden" style="margin-top:8px; font-size:12px; color:var(--amber); background:rgba(251,191,36,0.10); border:1px solid rgba(251,191,36,0.3); border-radius:8px; padding:7px 9px;">
          Add ClipDrop to your Home Screen first to enable iOS Push Notifications.
        </div>
      </div>

      <!-- Photo Quality -->
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
          <div>
            <div class="settings-section-title">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
              Original Quality (Full Res)
            </div>
            <div id="originalQualityHint" class="muted" style="font-size:12px; margin-top:2px;">ON — sends untouched original photos over Local Wi-Fi &amp; Chunked Cloud Relay</div>
          </div>
          <button id="originalQualityToggleBtn" class="btn btn-sm btn-primary" type="button" style="white-space:nowrap;">ON</button>
        </div>
      </div>

      <!-- System Health Diagnostics -->
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div class="settings-section-title">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>
            System Health
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button id="runSystemCheckBtn" class="btn btn-sm btn-primary" type="button">Run System Check</button>
            <button id="testLocalWifiBtn" class="btn btn-sm" type="button">Test Local Wi-Fi</button>
            <button id="sendTestPushBtn" class="btn btn-sm" type="button">Send Test Push</button>
          </div>
        </div>
        <div id="diagResultsList" class="diag-list hidden"></div>
        <div id="diagReportActions" class="hidden" style="margin-top:8px; display:flex; justify-content:flex-end;">
          <button id="copyDiagReportBtn" class="btn btn-sm btn-outline" type="button">Copy Diagnostic Report</button>
        </div>
      </div>

      <!-- Known Devices List (Forget old/stale devices) -->
      <div class="card">
        <div class="settings-section-title" style="margin-bottom:8px;">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>
          Known Devices in Room
        </div>
        <div id="knownDevicesList" style="display:flex; flex-direction:column; gap:6px;"></div>
      </div>
    </section>

    <!-- Android Native Install Banner (shown when beforeinstallprompt fires) -->
    <div id="androidInstallBanner" class="install-banner hidden">
      <div class="install-banner-top">
        <div>
          <div style="font-weight:700; font-size:13.5px;">Install ClipDrop App</div>
          <div class="muted" style="font-size:12px;">Appears automatically in your Android Share menu once installed</div>
        </div>
        <button id="androidInstallBtn" class="btn btn-sm btn-primary">Install App</button>
      </div>
    </div>

    <!-- iOS "Install on iPhone" Banner (auto-hidden when already standalone) -->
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
        <div><strong>Step 2:</strong> Open the new Home Screen icon and enter a <strong>6-char PIN</strong> from your PC (or paste your pairing code).</div>
        <div id="installGuideCopyRow" class="hidden" style="display:flex; gap:8px; margin-top:2px;">
          <button id="copyCodeFromInstallBtn" class="btn btn-sm" style="flex:1;">Copy Pairing Code Now</button>
        </div>
      </div>
    </div>

    <!-- Unpaired View -->
    <section id="unpairedView" class="card hidden">
      <h2>Pair with 6-Character PIN</h2>
      <p class="muted">
        In the Windows tray app → <strong>Pair</strong> tab, click <strong>Generate 6-Char PIN</strong> and enter it below (valid 5 min):
      </p>
      <div style="display:flex; flex-direction:column; gap:10px; margin-top:12px;">
        <input id="pinInput" class="input pin-input" type="text" maxlength="6" placeholder="A7K9M2" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false" />
        <button id="pinClaimBtn" class="btn btn-primary">Pair with PIN</button>
        <div id="pinError" class="muted" style="color: var(--red);"></div>
      </div>

      <div class="divider">— or paste full pairing code / link —</div>

      <div style="display:flex; flex-direction:column; gap:8px;">
        <input id="pairInput" class="input" type="text" placeholder="clipdrop:eyJyIjo... or pairing link" autocomplete="off" />
        <button id="pairConnectBtn" class="btn">Connect with Code</button>
        <div id="pairError" class="muted" style="color: var(--red);"></div>
      </div>
    </section>

    <!-- Paired Main View -->
    <div id="pairedView" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
      <!-- Clean Full-Width Single-Line Route Mode Bar -->
      <div style="display:flex; flex-direction:column; gap:5px;">
        <div class="seg-toggle" role="radiogroup" aria-label="Transport mode" style="display:grid; grid-template-columns:repeat(3, 1fr); gap:4px; padding:3px; width:100%;">
          <button id="modeBtnAuto" class="seg-btn active" type="button" data-mode="auto" style="white-space:nowrap; padding:7px 6px; font-size:12.5px;" title="Auto — Local Wi-Fi first, Cloud Relay fallback">Auto</button>
          <button id="modeBtnLocal" class="seg-btn" type="button" data-mode="local" style="white-space:nowrap; padding:7px 6px; font-size:12.5px;" title="Local Wi-Fi only — full resolution, no Cloud fallback">Local Wi-Fi</button>
          <button id="modeBtnCloud" class="seg-btn" type="button" data-mode="cloud" style="white-space:nowrap; padding:7px 6px; font-size:12.5px;" title="Cloud Relay / 5G — skips Local Wi-Fi">Cloud (5G)</button>
        </div>
        <div id="routeStatusRow" style="display:flex; align-items:center; justify-content:space-between; padding:0 4px; font-size:11.5px; color:var(--muted); gap:8px;">
          <span style="display:inline-flex; align-items:center; gap:6px; min-width:0; overflow:hidden;">
            <span id="lanReachDot" class="status-dot status-dot-asleep"></span>
            <span id="routeStatusText" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">Checking route…</span>
          </span>
          <span style="display:inline-flex; align-items:center; gap:6px; flex-shrink:0;">
            <button id="retryLanBtn" type="button" class="btn btn-sm btn-outline" style="padding:2px 7px; font-size:10.5px; line-height:1.3;" title="Clear cached LAN state and re-probe Desktop">↻ Retry LAN</button>
            <span id="routeQualityChip" style="font-size:11px; color:var(--accent); font-weight:600;">Full Res</span>
          </span>
        </div>
      </div>

      <nav class="tabs">
        <button class="tab active" data-tab="send">
          <span class="tab-phone-label">Send</span>
          <span class="tab-tablet-label">Workspace</span>
        </button>
        <button class="tab tab-mobile-only" data-tab="history">History <span id="historyTabBadge"></span></button>
        <button class="tab" data-tab="shortcut">Shortcut</button>
      </nav>

      <div id="dashboardLayout" class="dashboard-layout workspace-active">
        <!-- SEND PANEL (Left Column on iPad / Tablet) -->
        <section id="tab-send" style="display:flex; flex-direction:column; gap:12px;">
          <div class="card">
            <h2>Target Device</h2>
            <div id="targetPills" class="targets"></div>
          </div>

          <div id="localModeAlertBox" class="card hidden" style="border-color:rgba(251,191,36,0.45); background:rgba(251,191,36,0.08); display:flex; flex-direction:column; gap:8px;">
            <div id="localModeAlertText" style="font-size:12.5px; color:#fde68a; line-height:1.45;"></div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button id="localRetryBtn" class="btn btn-sm btn-primary" type="button">Retry Local</button>
              <button id="localSendCloudBtn" class="btn btn-sm" type="button">Send via Cloud</button>
              <a id="localDirectPageLink" class="btn btn-sm btn-outline hidden" href="#" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">Open Direct LAN Page ↗</a>
              <button id="localAlertDismissBtn" class="btn btn-sm btn-outline" type="button">Dismiss</button>
            </div>
          </div>

          <label id="dropZone" class="drop-zone">
            <input id="fileInput" type="file" accept="image/*" multiple class="hidden" />
            <div class="drop-icon" aria-hidden="true">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
            </div>
            <div id="dropZoneTitle" class="drop-title">Tap to Send Photos or Screenshots</div>
            <div class="drop-sub">Photos, screenshots, or batch uploads</div>
          </label>

          <div style="display:flex; gap:8px;">
            <button id="smartPasteBtn" class="btn btn-primary" style="flex:2; padding:11px 12px; font-size:13.5px;">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></svg>
              <span id="smartPasteLabel">Paste &amp; Send</span>
            </button>
            <label class="btn" style="flex:1; padding:11px 10px; font-size:13.5px; cursor:pointer;">
              <input id="anyFileInput" type="file" multiple class="hidden" />
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
              Files
            </label>
          </div>

          <div class="card">
            <h2>Send Text or Link</h2>
            <div style="display:flex; flex-direction:column; gap:8px;">
              <textarea id="textDropInput" class="input" rows="2" placeholder="Paste a URL or text snippet to send to your devices…" style="resize:vertical; font-family:inherit; padding:9px 11px;"></textarea>
              <div style="display:flex; gap:8px;">
                <button id="pasteIntoTextBtn" class="btn btn-outline" type="button" style="flex:0 0 auto; padding:9px 12px;">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></svg>
                  Paste
                </button>
                <button id="sendTextBtn" class="btn btn-primary" type="button" style="flex:1; padding:9px 14px;">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
                  <span id="sendTextLabel">Send Text</span>
                </button>
              </div>
            </div>
          </div>

          <div id="transferProgressBox" class="card hidden" style="padding:10px 14px;">
            <div style="display:flex; justify-content:space-between; font-size:12.5px; margin-bottom:6px;">
              <span id="transferProgressLabel" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">Sending…</span>
              <span id="transferProgressPct" style="color:var(--accent); font-weight:600;">0%</span>
            </div>
            <div style="height:6px; border-radius:99px; background:#1e293b; overflow:hidden;">
              <div id="transferProgressFill" style="width:0%; height:100%; background:var(--accent); transition:width 0.12s ease;"></div>
            </div>
          </div>

          <div id="uploadsCard" class="card hidden mobile-only-card">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
              <h2 style="margin:0;">Recent Transfers</h2>
              <button id="clearUploadsHistoryBtn" class="btn btn-sm" type="button">Clear History</button>
            </div>
            <div id="uploadsList" class="list"></div>
          </div>
        </section>

        <!-- UNIFIED PERSISTENT HISTORY PANEL (Right Column on iPad / Tablet) -->
        <section id="tab-history" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
          <div class="card" style="display:flex; flex-direction:column; gap:10px;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
              <div>
                <h2 style="margin:0;">History <span id="historyHeaderCount" class="muted" style="font-weight:500;"></span></h2>
                <div class="muted" style="font-size:12px;">Saved locally in IndexedDB &amp; synced with your room</div>
              </div>
              <div style="display:flex; gap:6px; align-items:center;">
                <button id="toggleHistorySelectBtn" class="btn btn-sm btn-outline" type="button">Select</button>
                <button id="clearFeedHistoryBtn" class="btn btn-sm" type="button">Clear</button>
              </div>
            </div>
            <div id="historyClearConfirmBar" class="hidden" style="display:flex; align-items:center; justify-content:space-between; gap:8px; padding:8px 10px; border-radius:8px; background:rgba(248,113,113,0.10); border:1px solid rgba(248,113,113,0.35); flex-wrap:wrap;">
              <span id="historyClearConfirmText" style="font-size:12px; color:#fecaca;">Remove all history items?</span>
              <div style="display:flex; gap:6px;">
                <button id="confirmClearHistoryBtn" class="btn btn-sm btn-danger" type="button">Clear All</button>
                <button id="cancelClearHistoryBtn" class="btn btn-sm btn-outline" type="button">Cancel</button>
              </div>
            </div>
            <div id="historySelectBar" class="hidden" style="display:flex; align-items:center; justify-content:space-between; gap:6px; padding:8px 10px; border-radius:8px; background:rgba(56,189,248,0.10); border:1px solid rgba(56,189,248,0.35); flex-wrap:wrap;">
              <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button id="histSelectAllBtn" class="btn btn-sm btn-outline" type="button">Select All</button>
                <button id="histClearSelBtn" class="btn btn-sm btn-outline" type="button">Clear Selection</button>
              </div>
              <div style="display:flex; gap:6px;">
                <button id="histDeleteSelectedBtn" class="btn btn-sm btn-danger" type="button" disabled>Delete Selected (0)</button>
                <button id="histCancelSelectBtn" class="btn btn-sm btn-outline" type="button">Cancel</button>
              </div>
            </div>
            <div class="history-filter-bar" role="tablist" aria-label="Filter history">
              <button id="histFilterAll" class="history-filter-pill active" type="button" data-filter="all">
                All <span id="histCountAll" class="history-filter-count">0</span>
              </button>
              <button id="histFilterReceived" class="history-filter-pill" type="button" data-filter="received">
                Received <span id="histCountReceived" class="history-filter-count">0</span>
              </button>
              <button id="histFilterSent" class="history-filter-pill" type="button" data-filter="sent">
                Sent <span id="histCountSent" class="history-filter-count">0</span>
              </button>
            </div>
          </div>
          <div id="historyEmpty" class="card" style="text-align:center; padding:32px 16px;">
            <div style="color:var(--muted); margin-bottom:8px; display:inline-flex;" aria-hidden="true">
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>
            </div>
            <div id="historyEmptyTitle" style="font-weight:600; margin-bottom:4px;">No Drops Yet</div>
            <div id="historyEmptySub" class="muted">Photos, files, text, and Windows <strong>Win+Shift+S</strong> snips sent between your devices will appear here automatically.</div>
          </div>
          <div id="historyList" class="history-grid"></div>
        </section>
      </div>

      <!-- SHORTCUT & PLATFORM SETUP TAB -->
      <section id="tab-shortcut" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
        <div class="seg-toggle" role="tablist" aria-label="Choose mobile platform">
          <button id="osTabIos" class="seg-btn active" type="button">iOS</button>
          <button id="osTabAndroid" class="seg-btn" type="button">Android</button>
        </div>

        <!-- iOS PANEL -->
        <div id="osPanelIos" style="display:flex; flex-direction:column; gap:12px;">
          <div class="card">
            <h2>iPhone Share Sheet Shortcut (1-URL Setup)</h2>
            <p class="muted">
              Share any photo, screenshot, or link straight from the iPhone Share Sheet with a single URL — no manual headers required.
            </p>
            <div style="margin-top:8px; font-size:12px; color:#cbd5e1; background:rgba(56,189,248,0.08); border:1px solid rgba(56,189,248,0.28); border-radius:8px; padding:8px 10px; line-height:1.45;">
              <strong>Routing note:</strong> Posting to your Cloudflare Worker URL always routes through <strong>Cloud Relay</strong> (works everywhere on 5G &amp; Wi-Fi). For full-speed <strong>Local Wi-Fi</strong> on home Wi-Fi, try the Desktop LAN endpoint below first and fall back to the Cloud link when away.
            </div>
            <div style="display:flex; flex-direction:column; gap:8px; margin-top:10px;">
              <button id="copySingleDropLinkBtn" class="btn btn-primary" style="width:100%;">
                1. Copy Cloud Relay Drop Link (Works Everywhere)
              </button>
              <button id="copyLanDropLinkBtn" class="btn" style="width:100%;">
                Copy Local Wi-Fi Drop Link (Home LAN Only)
              </button>
              <button id="addIphoneShortcutBtn" class="btn btn-outline" style="width:100%;">
                2. Add iPhone Shortcut ↗
              </button>
              <div id="iosShortcutPlaceholderNote" class="muted hidden" style="font-size:12px; color:var(--amber); background:rgba(251,191,36,0.10); border:1px solid rgba(251,191,36,0.3); border-radius:8px; padding:8px 10px;">
                Placeholder link active: create your 1-URL Shortcut in Apple Shortcuts using the copy buttons above, then paste your iCloud Shortcut link into <code>ICLOUD_SHORTCUT_URL</code> in <code>worker/src/pwa.ts</code>.
              </div>
            </div>
            <div style="margin-top:10px; font-size:11.5px; font-weight:600; color:var(--muted);">Cloud Relay URL</div>
            <div class="copy-box" style="margin-top:4px;">
              <code id="scSingleUrl"></code>
            </div>
            <div style="margin-top:10px; font-size:11.5px; font-weight:600; color:var(--muted);">Local Wi-Fi URL (Optional Local-First in Shortcuts)</div>
            <div class="copy-box" style="margin-top:4px;">
              <code id="scLanSingleUrl"></code>
            </div>
            <ol class="steps" style="margin-top:8px; font-size:12px;">
              <li>In Apple Shortcuts, use <strong>Get Contents of URL</strong> (<code>GET &lt;Local-IP&gt;:47821/health</code>) or post directly to the <strong>Local Wi-Fi URL</strong> first.</li>
              <li>If the local check fails (away from home), post to the <strong>Cloud Relay URL</strong> instead.</li>
            </ol>
          </div>

          <div class="card">
            <h2>Add to Home Screen Handoff</h2>
            <p class="muted">
              iOS Safari doesn't share storage with Home Screen PWAs. Copy your pairing code below — or enter a <strong>6-char PIN</strong> from your PC after opening the Home Screen icon.
            </p>
            <button id="copyPairingCardBtn" class="btn btn-primary" style="width:100%; margin-top:10px;">
              Copy Pairing Code
            </button>
          </div>

          <div class="card">
            <h2>Manual Shortcut / Webhook Details</h2>
            <div style="margin-top:10px; font-size:12px; font-weight:600; color:var(--muted);">POST Endpoint URL</div>
            <div class="copy-box">
              <code id="scUrl"></code>
              <button id="copyScUrl" class="btn btn-sm">Copy</button>
            </div>

            <div style="margin-top:10px; font-size:12px; font-weight:600; color:var(--muted);">Header: X-Room-Id</div>
            <div class="copy-box">
              <code id="scRoom"></code>
              <button id="copyScRoom" class="btn btn-sm">Copy</button>
            </div>

            <div style="margin-top:10px; font-size:12px; font-weight:600; color:var(--muted);">Header: Authorization (Bearer Token)</div>
            <div class="copy-box">
              <code id="scAuth">Bearer ••••••••••••••••</code>
              <button id="copyScAuth" class="btn btn-sm">Copy</button>
            </div>
          </div>
        </div>

        <!-- ANDROID PANEL -->
        <div id="osPanelAndroid" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
          <div class="card">
            <h2>Android System Share Menu</h2>
            <p class="muted">
              Install ClipDrop as a Chrome app (over HTTPS / Cloudflare Relay) and it will automatically appear in your Android system <strong>Share</strong> menu for photos, screenshots, and links.
            </p>
            <button id="androidInstallCardBtn" class="btn btn-primary hidden" style="width:100%; margin-top:10px;">
              Install ClipDrop App
            </button>
            <div id="androidManualSteps" style="margin-top:10px;">
              <ol class="steps">
                <li>Open this page in <strong>Google Chrome</strong> on Android.</li>
                <li>Tap the <strong>⋮</strong> menu (top-right) → <strong>Install app</strong> (or <strong>Add to Home screen</strong>).</li>
                <li>From any app (Gallery, Chrome, Photos), tap <strong>Share → ClipDrop</strong> to send straight to your PC.</li>
              </ol>
            </div>
          </div>
        </div>

        <div class="card" style="display:flex; justify-content:space-between; align-items:center;">
          <div>
            <div style="font-weight:600; font-size:13.5px;">Clear Local History</div>
            <div class="muted" style="font-size:12px;">Deletes saved From PC &amp; Recent Transfers (keeps pairing)</div>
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

  <!-- Full-Screen Image Lightbox -->
  <div id="imgLightbox" class="lightbox hidden" role="dialog" aria-modal="true">
    <div class="lightbox-bar">
      <span id="lightboxTitle" class="muted" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">Double-tap or pinch to zoom</span>
      <button id="lightboxCloseBtn" class="btn btn-sm" aria-label="Close">✕ Close</button>
    </div>
    <div id="lightboxStage" class="lightbox-stage">
      <img id="lightboxImg" src="" alt="Preview" />
    </div>
  </div>

  <div id="toast" class="toast hidden"></div>

  <script>
    (() => {
      const STORAGE_KEY = "clipdrop_pwa_creds_v1";
      const DEVICE_ID_KEY = "clipdrop_device_id_v1";
      const DEVICE_NAME_KEY = "clipdrop_device_name_v1";
      const ORIGINAL_QUALITY_KEY = "clipdrop_original_quality_v1";
      const FULLRES_MIGRATED_KEY = "clipdrop_fullres_migrated_v29";
      const TRANSPORT_MODE_KEY = "clipdrop_transport_mode_v1";
      try {
        if (localStorage.getItem(FULLRES_MIGRATED_KEY) !== "1") {
          localStorage.setItem(ORIGINAL_QUALITY_KEY, "1");
          localStorage.setItem(FULLRES_MIGRATED_KEY, "1");
        }
      } catch {}
      const SHARE_CACHE = "clipdrop-share-v1";
      const HISTORY_DB_NAME = "clipdrop-history-db";
      const HISTORY_STORE_NAME = "items";
      const MAX_HISTORY_RECORDS = 30;
      const ICLOUD_SHORTCUT_URL = "${ICLOUD_SHORTCUT_URL}";
      const enc = new TextEncoder();
      const dec = new TextDecoder();

      let creds = null; // { roomId, token, deviceId }
      let deferredInstallPrompt = null;
      let ws = null;
      let reconnectAttempt = 0;
      let reconnectTimer = null;
      let pingTimer = null;
      let devices = [];
      let selectedTarget = "all";
      let historyFilter = "all"; // "all" | "received" | "sent"
      let activeTab = "send";
      let settingsOpen = false;
      let iosBannerEligible = false;
      let androidBannerEligible = false;
      let connState = "unpaired"; // "unpaired" | "connecting" | "connected" | "reconnecting" | "error"
      let connErrorLabel = "";
      const uploads = new Map();
      const historyItems = [];
      const inFlight = new Map();
      // WebRTC Local LAN P2P peers: desktopDeviceId -> { pc, dc, open, connecting, remoteDescSet, pendingIce, timer, pendingAcks }
      const lanPeers = new Map();
      const RTC_CHUNK_SIZE = 64 * 1024;
      const RTC_LAN_TIMEOUT_MS = 8000;
      const RTC_CONFIG = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
      let lastRtcStep = "idle";
      let diagPingWaiter = null;
      let lastDiagChecks = [];
      const WS_RELAY_CHUNK_SIZE = 512 * 1024; // 512 KB chunks for full-res Cloud Relay streaming
      const WS_CHUNKED_THRESHOLD_BYTES = 1500000; // Stream > 1.5 MiB via chunked WS relay
      const MAX_WS_RELAY_BYTES = 25 * 1024 * 1024; // Matches RoomDO MAX_DROP_BYTES
      const LAN_HEALTH_TIMEOUT_MS = 5000;
      const LAN_UPLOAD_STALL_TIMEOUT_MS = 45000; // Generous 45s timeout reset on every progress event
      const pendingWsDropWaiters = new Map();
      const wsOpenWaiters = [];

      // Transport mode ("auto" | "local" | "cloud") & stabilized Local Wi-Fi reachability state
      let transportMode = "auto";
      try {
        const savedMode = localStorage.getItem(TRANSPORT_MODE_KEY);
        if (savedMode === "auto" || savedMode === "local" || savedMode === "cloud") {
          transportMode = savedMode;
        }
      } catch {}
      let cachedLanUrl = "";
      let lanReachState = "unknown"; // "unknown" | "reachable" | "unreachable"
      let lanConsecutiveFailures = 0;
      let lanLastProbedAt = 0;
      let lanProbeInFlight = null;
      let lastLanErrorDetail = "";
      let activeLanUploads = 0;
      let isDispatchingFiles = false;
      let pendingLocalRetryFiles = null;
      let historySelectMode = false;
      const selectedHistoryIds = new Set();

      const TRASH_ICON_SVG = '<svg class="icon-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';

      function createTransferId() {
        if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
          return crypto.randomUUID();
        }
        return randomId("tx") + "_" + Date.now().toString(36);
      }

      /** Single source of truth for BOTH the top header pill and the route status line. */
      function getUnifiedRouteStatus() {
        const hasRtcLan = getActiveLanPeersForTarget().length > 0;
        const lanDirectOk = lanReachState === "reachable";

        if (transportMode === "cloud") {
          return {
            headerTone: "blue",
            headerLabel: "Cloud Only",
            dotClass: "status-dot",
            dotColor: "var(--accent)",
            routeText: "Cloud Only — skipping Local Wi-Fi",
          };
        }
        if (hasRtcLan || lanDirectOk) {
          return {
            headerTone: "green",
            headerLabel: "Local Wi-Fi",
            dotClass: "status-dot status-dot-online",
            dotColor: "",
            routeText: hasRtcLan
              ? "LAN Ready (WebRTC P2P)"
              : "LAN Ready (" + (cachedLanUrl || "Local Wi-Fi") + ")",
          };
        }
        if (lanReachState === "unreachable") {
          return {
            headerTone: transportMode === "local" ? "amber" : "green",
            headerLabel: transportMode === "local" ? "LAN Offline" : "Cloud (5G)",
            dotClass: "status-dot status-dot-asleep",
            dotColor: transportMode === "local" ? "var(--amber)" : "",
            routeText:
              (lastLanErrorDetail ? "LAN failed: " + lastLanErrorDetail : "LAN Unreachable") +
              (transportMode === "local" ? "" : " — using Cloud Relay"),
          };
        }
        return {
          headerTone: "green",
          headerLabel: "Cloud (5G)",
          dotClass: "status-dot status-dot-asleep",
          dotColor: "",
          routeText: cachedLanUrl
            ? "Probing LAN (" + cachedLanUrl + ")…"
            : "Cloud Relay active (no LAN PC advertised)",
        };
      }

      function updateLanReachDot() {
        const dot = $("lanReachDot");
        const txt = $("routeStatusText");
        const qChip = $("routeQualityChip");
        const st = getUnifiedRouteStatus();
        if (dot) {
          dot.className = st.dotClass;
          dot.style.background = st.dotColor || "";
          dot.title = st.routeText;
        }
        if (txt) txt.textContent = st.routeText;
        if (qChip) {
          const fullRes = isOriginalQualityEnabled();
          qChip.textContent = fullRes ? "Full Res" : "Compressed >4MB";
          qChip.style.color = fullRes ? "var(--accent)" : "var(--muted)";
        }
      }

      function syncTransportModeUi() {
        $("retryLanBtn").addEventListener("click", async () => {
        lanConsecutiveFailures = 0;
        lanReachState = "unknown";
        lastLanErrorDetail = "";
        updateLanReachDot();
        renderStatusPill();
        showToast("Re-probing Local Wi-Fi…");
        const st = await probeLanHealth(true);
        if (transportMode !== "cloud") attemptLanPeeringForOnlinePcs();
        showToast(st === "reachable" ? "Local Wi-Fi reachable ✓" : (lastLanErrorDetail || "LAN unreachable"));
      });

      ["modeBtnAuto", "modeBtnLocal", "modeBtnCloud"].forEach((id) => {
          const el = $(id);
          if (el) el.classList.toggle("active", el.dataset.mode === transportMode);
        });
        updateLanReachDot();
        renderStatusPill();
      }

      function setTransportMode(nextMode) {
        if (nextMode !== "auto" && nextMode !== "local" && nextMode !== "cloud") return;
        transportMode = nextMode;
        try { localStorage.setItem(TRANSPORT_MODE_KEY, nextMode); } catch {}
        hideLocalModeAlert();
        syncTransportModeUi();
        if (nextMode === "cloud") {
          showToast("Transport: Cloud Relay / 5G (skips Local Wi-Fi)");
        } else if (nextMode === "local") {
          showToast("Transport: Local Wi-Fi Only (Full Res)");
          void probeLanHealth(true);
        } else {
          showToast("Transport: Auto (Local Wi-Fi → Cloud fallback)");
          void probeLanHealth(true);
        }
      }

      function showLocalModeAlert(message, retryFiles) {
        pendingLocalRetryFiles = retryFiles || null;
        const box = $("localModeAlertBox");
        const txt = $("localModeAlertText");
        const directLink = $("localDirectPageLink");
        if (!box || !txt) return;
        txt.textContent = message;
        if (directLink) {
          if (location.protocol === "https:" && cachedLanUrl && creds) {
            directLink.href =
              cachedLanUrl.replace(/\\/+$/, "") +
              "/#room=" + encodeURIComponent(creds.roomId) +
              "&token=" + encodeURIComponent(creds.token);
            directLink.classList.remove("hidden");
          } else {
            directLink.classList.add("hidden");
          }
        }
        box.classList.remove("hidden");
      }

      function hideLocalModeAlert() {
        const box = $("localModeAlertBox");
        if (box) box.classList.add("hidden");
      }

      function syncCachedLanUrlFromDevices() {
        const targetDesktop =
          selectedTarget !== "all"
            ? devices.find((d) => d.deviceId === selectedTarget && d.online !== false && d.role === "desktop" && d.localUrl)
            : null;
        const anyDesktop =
          targetDesktop ||
          devices.find((d) => d.online !== false && d.role === "desktop" && typeof d.localUrl === "string" && d.localUrl.length > 0);
        const nextUrl = anyDesktop && anyDesktop.localUrl ? anyDesktop.localUrl.replace(/\\/+$/, "") : "";
        if (nextUrl && nextUrl !== cachedLanUrl) {
          cachedLanUrl = nextUrl;
          lanConsecutiveFailures = 0;
          lanReachState = "unknown";
          lanLastProbedAt = 0;
          if (transportMode !== "cloud") {
            void probeLanHealth(true);
          }
        } else if (!nextUrl && !anyDesktop) {
          // Keep last known cachedLanUrl briefly until probe confirms unreachable
        }
        updateLanReachDot();
      }

      async function probeLanHealth(force) {
        if (transportMode === "cloud") return lanReachState;
        if (activeLanUploads > 0) return lanReachState; // Never mark LAN offline or interrupt active upload
        syncCachedLanUrlFromDevices();
        if (!cachedLanUrl) {
          lanReachState = "unreachable";
          updateLanReachDot();
          return lanReachState;
        }
        const now = Date.now();
        if (!force && lanReachState === "reachable" && now - lanLastProbedAt < 15000) {
          return lanReachState;
        }
        if (lanProbeInFlight) return await lanProbeInFlight;

        lanProbeInFlight = (async () => {
          const probeUrl = cachedLanUrl + "/health";
          const t0 = performance.now();
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), LAN_HEALTH_TIMEOUT_MS);
          try {
            const res = await fetch(probeUrl, { cache: "no-store", signal: controller.signal });
            const elapsed = Math.max(1, Math.round(performance.now() - t0));
            lanLastProbedAt = Date.now();
            if (res.ok) {
              lanConsecutiveFailures = 0;
              lanReachState = "reachable";
              lastLanErrorDetail = "";
            } else {
              lanConsecutiveFailures += 1;
              lastLanErrorDetail = "HTTP " + res.status + " (" + elapsed + "ms, " + probeUrl + ")";
              if (lanConsecutiveFailures >= 2) lanReachState = "unreachable";
            }
          } catch (err) {
            lanLastProbedAt = Date.now();
            const elapsed = Math.max(1, Math.round(performance.now() - t0));
            const errName = (err && err.name) || "Error";
            const errMsg = (err && err.message) || "Fetch failed";
            lastLanErrorDetail = errName + ": " + errMsg + " (" + elapsed + "ms, " + probeUrl + ")";
            lanConsecutiveFailures += 1;
            if (lanConsecutiveFailures >= 2) {
              lanReachState = "unreachable";
            }
          } finally {
            clearTimeout(timer);
            lanProbeInFlight = null;
            updateLanReachDot();
            renderStatusPill();
          }
          return lanReachState;
        })();

        return await lanProbeInFlight;
      }

      function ensureWsOpen(timeoutMs) {
        if (ws && ws.readyState === WebSocket.OPEN) return Promise.resolve(true);
        if (!creds) return Promise.resolve(false);
        return new Promise((resolve) => {
          const timer = setTimeout(() => {
            const idx = wsOpenWaiters.indexOf(onReady);
            if (idx >= 0) wsOpenWaiters.splice(idx, 1);
            resolve(Boolean(ws && ws.readyState === WebSocket.OPEN));
          }, timeoutMs || 5000);
          const onReady = (ok) => {
            clearTimeout(timer);
            resolve(ok);
          };
          wsOpenWaiters.push(onReady);
          if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
            connectWs();
          }
        });
      }

      function uploadViaLocalHttpXhr(lanBaseUrl, transferId, dropId, blob, meta, onProgress) {
        return new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          const targetUrl = lanBaseUrl.replace(/\\/+$/, "") + "/api/drop";
          const t0 = performance.now();
          let stallTimer = null;
          let settled = false;
          let anyBytesUploaded = false;
          activeLanUploads += 1;

          const finish = (fn, val) => {
            if (settled) return;
            settled = true;
            if (stallTimer) clearTimeout(stallTimer);
            activeLanUploads = Math.max(0, activeLanUploads - 1);
            fn(val);
          };

          const makeErr = (code, msg) => {
            const elapsed = Math.max(1, Math.round(performance.now() - t0));
            const err = new Error(msg);
            err.code = code;
            err.httpStatus = xhr.status || 0;
            err.elapsedMs = elapsed;
            err.targetUrl = targetUrl;
            err.anyBytesUploaded = anyBytesUploaded;
            err.rawDetail =
              code + ": " + msg +
              (xhr.status ? " (HTTP " + xhr.status + ")" : "") +
              " [" + elapsed + "ms, " + targetUrl + "]";
            lastLanErrorDetail = err.rawDetail;
            return err;
          };

          const resetStallTimer = () => {
            if (stallTimer) clearTimeout(stallTimer);
            stallTimer = setTimeout(() => {
              try { xhr.abort(); } catch {}
              finish(reject, makeErr("LAN_TIMEOUT", "Upload stalled > 45s"));
            }, LAN_UPLOAD_STALL_TIMEOUT_MS);
          };

          xhr.open("POST", targetUrl, true);
          xhr.withCredentials = false;
          xhr.setRequestHeader("Authorization", "Bearer " + creds.token);
          xhr.setRequestHeader("X-Room-Id", creds.roomId);
          xhr.setRequestHeader("X-Target-Device", meta.targetDeviceId || selectedTarget);
          xhr.setRequestHeader("X-Source", "mobile");
          xhr.setRequestHeader("X-Device-Id", creds.deviceId);
          xhr.setRequestHeader("X-Device-Name", encodeHeaderValue(getDeviceName()));
          xhr.setRequestHeader("X-Filename", encodeHeaderValue(meta.filename || "photo.jpg"));
          xhr.setRequestHeader("X-Transfer-Id", transferId);
          xhr.setRequestHeader("X-Drop-Id", dropId);
          xhr.setRequestHeader("X-Original-Size", String(meta.originalByteLength || blob.size || 0));
          xhr.setRequestHeader("X-Image-Resized", meta.wasResized ? "1" : "0");
          xhr.setRequestHeader("Content-Type", meta.mimeType || "application/octet-stream");

          xhr.upload.onprogress = (ev) => {
            if (ev.loaded > 0) anyBytesUploaded = true;
            resetStallTimer();
            if (onProgress && ev.lengthComputable && ev.total > 0) {
              onProgress(ev.loaded / ev.total);
            }
          };

          xhr.onload = () => {
            let parsed = null;
            try { parsed = JSON.parse(xhr.responseText || "null"); } catch {}
            if (xhr.status >= 200 && xhr.status < 300 && parsed && parsed.ok !== false) {
              lanConsecutiveFailures = 0;
              lanReachState = "reachable";
              lastLanErrorDetail = "";
              updateLanReachDot();
              finish(resolve, parsed);
            } else {
              finish(
                reject,
                makeErr(
                  "LAN_HTTP_ERROR",
                  (parsed && (parsed.error || parsed.message)) || ("HTTP " + xhr.status),
                ),
              );
            }
          };

          xhr.onerror = () => {
            finish(
              reject,
              makeErr(
                anyBytesUploaded ? "LAN_NETWORK_ERROR" : "LAN_UNREACHABLE",
                anyBytesUploaded ? "Network dropped mid-upload" : "XHR network error (check LAN/TLS/CORS)",
              ),
            );
          };

          xhr.onabort = () => {
            finish(reject, makeErr("LAN_ABORT", "Upload aborted"));
          };

          resetStallTimer();
          xhr.send(blob);
        });
      }

      function isOriginalQualityEnabled() {
        try {
          return localStorage.getItem(ORIGINAL_QUALITY_KEY) !== "0";
        } catch {
          return true;
        }
      }

      function syncOriginalQualityUi() {
        const enabled = isOriginalQualityEnabled();
        const btn = $("originalQualityToggleBtn");
        const hint = $("originalQualityHint");
        if (btn) {
          btn.textContent = enabled ? "ON" : "OFF";
          btn.className = enabled ? "btn btn-sm btn-primary" : "btn btn-sm btn-outline";
        }
        if (hint) {
          hint.textContent = enabled
            ? "ON — sends untouched original photos over Local Wi-Fi & Chunked Cloud Relay"
            : "OFF — compresses photos > 4 MiB before sending over Cloud Relay";
        }
      }

      function classifyLanFallbackReason(lanError) {
        if (transportMode === "cloud") return "Manual Cloud mode";
        const onlineDesktops = devices.filter(
          (d) => d.online !== false && d.role === "desktop" && !d.paused,
        );
        if (onlineDesktops.length === 0) return "No online LAN PC";
        if (lanError) {
          if (lanError.rawDetail) return lanError.rawDetail;
          if (lanError.code === "LAN_TIMEOUT") return "LAN timeout";
          if (lanError.code === "LAN_ABORT") return "LAN upload aborted";
          if (lanError.anyBytesUploaded) return "LAN upload interrupted";
          if (lanError.message) return lanError.message;
        }
        if (lastLanErrorDetail) return lastLanErrorDetail;
        if (lastRtcStep && lastRtcStep.indexOf("timeout") !== -1) return "LAN timeout";
        return "LAN unreachable";
      }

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
          await navigator.clipboard.writeText(text);
          showToast(label + " copied");
        } catch {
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
      }

      function randomId(prefix) {
        const arr = new Uint8Array(6);
        crypto.getRandomValues(arr);
        return prefix + "_" + Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
      }

      const TABLET_ICON_SVG = '<svg class="icon-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="2" ry="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>';
      const PHONE_ICON_SVG = '<svg class="icon-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2" ry="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>';
      const DESKTOP_ICON_SVG = '<svg class="icon-svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>';
      const BELL_ICON_SVG = '<svg class="icon-svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>';
      const LINK_ICON_SVG = '<svg class="icon-svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
      const TEXT_ICON_SVG = '<svg class="icon-svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';
      const IMAGE_ICON_SVG = '<svg class="icon-svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';
      const FILE_ICON_SVG = '<svg class="icon-svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
      const LOADER_ICON_SVG = '<svg class="icon-svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>';

      function detectPlatform() {
        const ua = navigator.userAgent || "";
        if (/iPad/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
          return "ipados";
        }
        if (/iPhone|iPod/i.test(ua)) return "ios";
        if (/Android/i.test(ua)) return "android";
        return "mobile";
      }

      function detectDefaultDeviceName() {
        const ua = navigator.userAgent || "";
        if (/iPad/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
          return "iPad";
        }
        if (/iPhone/i.test(ua)) return "iPhone";
        if (/Android/i.test(ua)) return "Android";
        return "Mobile Device";
      }

      function isTabletName(name) {
        return /ipad|tablet|\\btab\\b/i.test(name || "");
      }

      function getDeviceIconHtml(name) {
        return isTabletName(name) ? TABLET_ICON_SVG : PHONE_ICON_SVG;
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
        if (badge) {
          badge.innerHTML =
            getDeviceIconHtml(name) +
            '<span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' +
            escapeHtml(name) +
            "</span>";
        }
        const iconEl = $("deviceSettingsIcon");
        if (iconEl) iconEl.innerHTML = getDeviceIconHtml(name);
        const inputEl = $("deviceNameInput");
        if (inputEl && document.activeElement !== inputEl) {
          inputEl.value = name;
        }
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
        } catch {
          return randomId("ios");
        }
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
        return "clipdrop:" + encodeBase64Url(JSON.stringify({
          r: location.origin,
          i: creds.roomId,
          t: creds.token,
        }));
      }

      function buildPairingLink() {
        if (!creds) return "";
        return (
          location.origin +
          "/#room=" +
          encodeURIComponent(creds.roomId) +
          "&token=" +
          encodeURIComponent(creds.token)
        );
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
            // Migrate to stable deviceId if needed
            const stableId = getStableDeviceId();
            if (saved.deviceId !== stableId) {
              saved.deviceId = stableId;
              localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
            }
            return saved;
          }
        } catch {}
        return null;
      }

      function selectOsTab(os) {
        const isAndroidTab = os === "android";
        $("osTabIos").classList.toggle("active", !isAndroidTab);
        $("osTabAndroid").classList.toggle("active", isAndroidTab);
        $("osPanelIos").classList.toggle("hidden", isAndroidTab);
        $("osPanelAndroid").classList.toggle("hidden", !isAndroidTab);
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

      function syncInstallBannersVisibility() {
        $("iosInstallBanner").classList.toggle("hidden", settingsOpen || !iosBannerEligible);
        $("androidInstallBanner").classList.toggle("hidden", settingsOpen || !androidBannerEligible);
      }

      function setupPlatformInstallUI() {
        const isStandalone =
          window.navigator.standalone === true ||
          window.matchMedia("(display-mode: standalone)").matches;
        const ua = navigator.userAgent || "";
        const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
        const isAndroid = /Android/i.test(ua);

        if (!isStandalone && isIos) {
          iosBannerEligible = true;
          syncInstallBannersVisibility();
        }
        selectOsTab(isAndroid ? "android" : "ios");

        if (!ICLOUD_SHORTCUT_URL || ICLOUD_SHORTCUT_URL.includes("REPLACE_WITH_YOUR_SHORTCUT_ID")) {
          $("iosShortcutPlaceholderNote").classList.remove("hidden");
        }

        window.addEventListener("beforeinstallprompt", (e) => {
          e.preventDefault();
          deferredInstallPrompt = e;
          if (!isStandalone) {
            androidBannerEligible = true;
            syncInstallBannersVisibility();
            $("androidInstallCardBtn").classList.remove("hidden");
          }
        });

        window.addEventListener("appinstalled", () => {
          deferredInstallPrompt = null;
          androidBannerEligible = false;
          syncInstallBannersVisibility();
          $("androidInstallCardBtn").classList.add("hidden");
          showToast("ClipDrop installed — now in your Share menu ✓");
        });
      }

      function buildLanDropUrl() {
        if (!creds) return "";
        const base = cachedLanUrl || "http://<PC-LAN-IP>:47821";
        return (
          base.replace(/\\/+$/, "") +
          "/api/drop?room=" +
          encodeURIComponent(creds.roomId) +
          "&token=" +
          encodeURIComponent(creds.token)
        );
      }

      function buildSingleDropUrl() {
        if (!creds) return "";
        return (
          location.origin +
          "/api/drop?room=" +
          encodeURIComponent(creds.roomId) +
          "&token=" +
          encodeURIComponent(creds.token)
        );
      }

      async function processPendingAndroidShare() {
        const params = new URLSearchParams(location.search);
        if (params.get("shared") !== "1") return;
        history.replaceState(null, "", location.pathname);
        if (!creds) {
          showToast("Pair ClipDrop first to receive shared items");
          return;
        }
        if (!("caches" in window)) return;
        try {
          const cache = await caches.open(SHARE_CACHE);
          const metaRes = await cache.match("/_share/meta");
          if (!metaRes) return;
          const meta = await metaRes.json();
          await cache.delete("/_share/meta");

          if (meta.kind === "image") {
            const fileRes = await cache.match("/_share/file");
            await cache.delete("/_share/file");
            if (!fileRes) return;
            const blob = await fileRes.blob();
            const file = new File([blob], meta.filename || "shared-image.png", {
              type: meta.mimeType || blob.type || "image/png",
            });
            await sendFiles([file]);
            showToast("Sent to PC! ✓");
          } else if (meta.kind === "text" && meta.text) {
            await sendTextDrop(meta.text);
            showToast("Sent to PC! ✓");
          }
        } catch {
          showToast("Could not read shared item");
        }
      }

      function renderStatusPill() {
        const pill = $("statusPill");
        const txt = $("statusText");
        if (!pill || !txt) return;
        if (!creds || connState === "unpaired") {
          pill.className = "pill pill-slate";
          pill.style.cursor = "default";
          txt.textContent = "Not Paired";
          return;
        }
        if (connState === "connected" && ws && ws.readyState === WebSocket.OPEN) {
          const st = getUnifiedRouteStatus();
          pill.className = "pill pill-" + st.headerTone;
          pill.style.cursor = "pointer";
          txt.textContent = st.headerLabel;
          return;
        }
        if (connState === "reconnecting") {
          pill.className = "pill pill-amber";
          pill.style.cursor = "default";
          txt.textContent = "Reconnecting…";
          return;
        }
        if (connState === "error") {
          pill.className = "pill pill-red";
          pill.style.cursor = "default";
          txt.textContent = connErrorLabel || "Disconnected";
          return;
        }
        pill.className = "pill pill-slate";
        pill.style.cursor = "default";
        txt.textContent = "Connecting…";
      }

      function setStatus(tone, text) {
        if (tone === "green") {
          connState = "connected";
          connErrorLabel = "";
        } else if (tone === "amber") {
          connState = "reconnecting";
          connErrorLabel = "";
        } else if (tone === "red") {
          connState = "error";
          connErrorLabel = text || "Error";
        } else if (text === "Not Paired") {
          connState = "unpaired";
          connErrorLabel = "";
        } else {
          connState = "connecting";
          connErrorLabel = "";
        }
        renderStatusPill();
      }

      function setSettingsOpen(open, focusNameInput) {
        settingsOpen = Boolean(open);
        $("deviceSettingsPanel").classList.toggle("hidden", !settingsOpen);
        $("deviceSettingsBtn").classList.toggle("active", settingsOpen);
        $("settingsPairingSection").classList.toggle("hidden", !creds);
        if (settingsOpen) {
          $("pairedView").classList.add("hidden");
          $("unpairedView").classList.add("hidden");
          syncInstallBannersVisibility();
          $("deviceNameInput").value = getDeviceName();
          window.scrollTo(0, 0);
          if (focusNameInput) {
            $("deviceNameInput").focus();
          }
        } else {
          renderViews();
          syncInstallBannersVisibility();
          if (creds) switchToTab(activeTab);
        }
      }

      function renderViews() {
        $("settingsPairingSection").classList.toggle("hidden", !creds);
        if (!creds) {
          $("pairedView").classList.add("hidden");
          $("unpairedView").classList.toggle("hidden", settingsOpen);
          $("installGuideCopyRow").classList.add("hidden");
          setStatus("slate", "Not Paired");
          return;
        }
        $("unpairedView").classList.add("hidden");
        $("pairedView").classList.toggle("hidden", settingsOpen);
        $("installGuideCopyRow").classList.remove("hidden");
        $("scUrl").textContent = location.origin + "/api/drop";
        $("scRoom").textContent = creds.roomId;
        $("scSingleUrl").textContent = location.origin + "/api/drop?room=" + creds.roomId + "&token=••••••••";
        const lanEl = $("scLanSingleUrl");
        if (lanEl) {
          const base = cachedLanUrl || "http://<PC-LAN-IP>:47821";
          lanEl.textContent = base.replace(/\\/+$/, "") + "/api/drop?room=" + creds.roomId + "&token=••••••••";
        }
        renderTargets();
        renderStatusPill();
      }

      function updateTransportBadge() {
        renderStatusPill();
        updateLanReachDot();
      }

      function getActiveLanPeersForTarget() {
        const openPeers = [];
        for (const [peerId, peer] of lanPeers) {
          if (peer.open && peer.dc && peer.dc.readyState === "open") {
            if (selectedTarget === "all" || selectedTarget === peerId) {
              openPeers.push({ peerId, peer });
            }
          }
        }
        return openPeers;
      }

      function closeLanPeer(peerId) {
        const peer = lanPeers.get(peerId);
        if (!peer) return;
        clearTimeout(peer.timer);
        try { if (peer.dc) peer.dc.close(); } catch {}
        try { if (peer.pc) peer.pc.close(); } catch {}
        for (const [, waiter] of peer.pendingAcks) {
          waiter.reject(new Error("LAN channel closed"));
        }
        peer.pendingAcks.clear();
        lanPeers.delete(peerId);
        updateTransportBadge();
      }

      function closeAllLanPeers() {
        for (const peerId of Array.from(lanPeers.keys())) {
          closeLanPeer(peerId);
        }
      }

      async function tryLanPeer(desktopId) {
        if (typeof RTCPeerConnection === "undefined") return;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        const existing = lanPeers.get(desktopId);
        if (existing && (existing.open || existing.connecting)) return;

        closeLanPeer(desktopId);
        const pc = new RTCPeerConnection(RTC_CONFIG);
        const dc = pc.createDataChannel("clipdrop-lan", { ordered: true });
        dc.binaryType = "arraybuffer";

        const peer = {
          pc,
          dc,
          open: false,
          connecting: true,
          remoteDescSet: false,
          pendingIce: [],
          pendingAcks: new Map(),
          timer: setTimeout(() => {
            if (!peer.open) {
              lastRtcStep = "timeout (" + pc.iceConnectionState + ")";
              console.log("[ClipDrop RTC]", lastRtcStep);
              closeLanPeer(desktopId);
            }
          }, RTC_LAN_TIMEOUT_MS),
        };
        lanPeers.set(desktopId, peer);
        lastRtcStep = "offer creating";

        pc.onicecandidate = (ev) => {
          if (!ev.candidate || !ws || ws.readyState !== WebSocket.OPEN) return;
          console.log("[ClipDrop RTC] tx ice:", ev.candidate.type || "cand");
          ws.send(JSON.stringify({
            type: "rtc-ice",
            targetDeviceId: desktopId,
            candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate,
          }));
        };

        pc.oniceconnectionstatechange = () => {
          const st = pc.iceConnectionState;
          lastRtcStep = "ice: " + st;
          console.log("[ClipDrop RTC] iceConnectionState ->", st);
          if (st === "failed" || st === "closed") {
            closeLanPeer(desktopId);
          } else if (st === "disconnected") {
            peer.open = false;
            updateTransportBadge();
          }
        };

        dc.onopen = () => {
          peer.open = true;
          peer.connecting = false;
          clearTimeout(peer.timer);
          lastRtcStep = "dc open (LAN)";
          console.log("[ClipDrop RTC] DataChannel OPEN for", desktopId);
          updateTransportBadge();
        };

        dc.onclose = () => {
          lastRtcStep = "dc closed";
          closeLanPeer(desktopId);
        };

        dc.onmessage = (ev) => {
          if (typeof ev.data !== "string") return;
          let msg;
          try { msg = JSON.parse(ev.data); } catch { return; }
          if (msg.type === "drop:ack" && msg.dropId) {
            const waiter = peer.pendingAcks.get(msg.dropId);
            if (waiter) {
              peer.pendingAcks.delete(msg.dropId);
              waiter.resolve(msg);
            }
          }
        };

        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          if (ws && ws.readyState === WebSocket.OPEN) {
            lastRtcStep = "offer sent";
            console.log("[ClipDrop RTC] rtc-offer sent ->", desktopId);
            ws.send(JSON.stringify({
              type: "rtc-offer",
              targetDeviceId: desktopId,
              sdp: offer.sdp,
            }));
          }
        } catch (err) {
          lastRtcStep = "offer err";
          console.log("[ClipDrop RTC] offer error:", err);
          closeLanPeer(desktopId);
        }
      }

      function attemptLanPeeringForOnlinePcs() {
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        const onlineDesktopIds = new Set(
          devices
            .filter((d) => d.online !== false && d.role === "desktop" && !d.paused)
            .map((d) => d.deviceId),
        );
        for (const peerId of Array.from(lanPeers.keys())) {
          if (!onlineDesktopIds.has(peerId)) closeLanPeer(peerId);
        }
        for (const desktopId of onlineDesktopIds) {
          void tryLanPeer(desktopId);
        }
        updateTransportBadge();
      }

      async function handleIncomingRtcSignal(msg) {
        const fromId = msg.fromDeviceId;
        if (!fromId) return;
        const peer = lanPeers.get(fromId);
        if (!peer) return;
        try {
          if (msg.type === "rtc-answer" && msg.sdp) {
            lastRtcStep = "answer received";
            console.log("[ClipDrop RTC] rtc-answer received <-", fromId);
            await peer.pc.setRemoteDescription({ type: "answer", sdp: msg.sdp });
            peer.remoteDescSet = true;
            for (const cand of peer.pendingIce) {
              try { await peer.pc.addIceCandidate(cand); } catch {}
            }
            peer.pendingIce = [];
          } else if (msg.type === "rtc-ice" && msg.candidate) {
            if (!peer.remoteDescSet) {
              peer.pendingIce.push(msg.candidate);
              return;
            }
            await peer.pc.addIceCandidate(msg.candidate);
          }
        } catch (err) {
          console.log("[ClipDrop RTC] signal error:", err);
        }
      }

      async function sendViaLanPeer(peer, dropId, transferId, meta, rawBytes, onChunkProgress) {
        const dc = peer.dc;
        if (!dc || dc.readyState !== "open") throw new Error("LAN channel not open");
        const totalChunks = Math.max(1, Math.ceil(rawBytes.byteLength / RTC_CHUNK_SIZE));
        activeLanUploads += 1;
        try {
          const ackPromise = new Promise((resolve, reject) => {
            const t = setTimeout(() => {
              peer.pendingAcks.delete(dropId);
              const err = new Error("LAN ACK timeout");
              err.code = "LAN_TIMEOUT";
              err.anyBytesUploaded = true;
              reject(err);
            }, LAN_UPLOAD_STALL_TIMEOUT_MS);
            peer.pendingAcks.set(dropId, {
              resolve: (v) => { clearTimeout(t); resolve(v); },
              reject: (e) => { clearTimeout(t); reject(e); },
            });
          });

          dc.send(JSON.stringify({
            type: "drop:start",
            dropId,
            transferId,
            mimeType: meta.mimeType,
            byteLength: rawBytes.byteLength,
            totalChunks,
            filename: meta.filename,
            source: "mobile",
            fromDeviceId: creds.deviceId,
            fromDeviceName: getDeviceName(),
            createdAt: Date.now(),
          }));

          let sentBytes = 0;
          for (let offset = 0; offset < rawBytes.byteLength; offset += RTC_CHUNK_SIZE) {
            // Simple backpressure so large 50MB+ original files never overflow WebRTC buffer
            while (dc.bufferedAmount > 4 * 1024 * 1024) {
              await new Promise((r) => setTimeout(r, 15));
              if (dc.readyState !== "open") {
                const err = new Error("LAN channel closed");
                err.code = "LAN_ABORT";
                err.anyBytesUploaded = sentBytes > 0;
                throw err;
              }
            }
            const slice = rawBytes.subarray(offset, Math.min(offset + RTC_CHUNK_SIZE, rawBytes.byteLength));
            dc.send(slice);
            sentBytes += slice.byteLength;
            if (onChunkProgress) onChunkProgress(sentBytes / Math.max(1, rawBytes.byteLength));
          }

          dc.send(JSON.stringify({ type: "drop:end", dropId }));
          return await ackPromise;
        } finally {
          activeLanUploads = Math.max(0, activeLanUploads - 1);
        }
      }

      async function acquireWakeLock() {
        try {
          if ("wakeLock" in navigator && navigator.wakeLock && navigator.wakeLock.request) {
            return await navigator.wakeLock.request("screen");
          }
        } catch {}
        return null;
      }

      function setTransferProgress(active, label, pct) {
        const box = $("transferProgressBox");
        if (!box) return;
        box.classList.toggle("hidden", !active);
        if (active) {
          const clamped = Math.max(0, Math.min(100, Math.round(pct)));
          $("transferProgressLabel").textContent = label;
          $("transferProgressPct").textContent = clamped + "%";
          $("transferProgressFill").style.width = clamped + "%";
        }
      }

      function getOtherKnownDevices() {
        const selfId = creds ? creds.deviceId : "";
        return devices.filter((d) => d.deviceId !== selfId);
      }

      function renderKnownDevicesInSettings() {
        const box = $("knownDevicesList");
        if (!box) return;
        const others = getOtherKnownDevices();
        box.innerHTML = "";
        if (others.length === 0) {
          box.innerHTML = '<div class="muted" style="font-size:12px;">No other paired devices yet.</div>';
          return;
        }
        for (const dev of others) {
          const isOnline = dev.online !== false;
          const row = document.createElement("div");
          row.className = "known-device-row";

          const left = document.createElement("div");
          left.style.cssText = "display:flex; align-items:center; gap:7px; min-width:0;";
          const iconHtml = dev.role === "desktop" ? DESKTOP_ICON_SVG : getDeviceIconHtml(dev.deviceName);
          left.innerHTML =
            '<span class="status-dot ' + (isOnline ? "status-dot-online" : "status-dot-asleep") + '"></span>' +
            '<span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:500; display:inline-flex; align-items:center; gap:5px;">' +
            iconHtml + " " + escapeHtml(dev.deviceName) +
            '</span><span class="muted" style="font-size:11.5px; display:inline-flex; align-items:center; gap:4px;">' +
            (isOnline ? "Online" : "Asleep") + (dev.hasPushSubscription ? " " + BELL_ICON_SVG : "") +
            "</span>";

          const forgetBtn = document.createElement("button");
          forgetBtn.type = "button";
          forgetBtn.className = "btn btn-sm";
          forgetBtn.style.cssText = "padding:3px 8px; font-size:11.5px;";
          forgetBtn.title = "Forget " + dev.deviceName;
          forgetBtn.textContent = "× Forget";
          forgetBtn.onclick = () => void forgetDevice(dev.deviceId, dev.deviceName);

          row.append(left, forgetBtn);
          box.appendChild(row);
        }
      }

      async function forgetDevice(deviceId, deviceName) {
        if (!creds || !deviceId) return;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: "device:forget", deviceId }));
        } else {
          try {
            await fetch("/api/devices/forget", {
              method: "POST",
              headers: {
                Authorization: "Bearer " + creds.token,
                "X-Room-Id": creds.roomId,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ deviceId }),
            });
          } catch {}
        }
        devices = devices.filter((d) => d.deviceId !== deviceId);
        renderTargets();
        showToast("Forgot " + deviceName);
      }

      function renderTargets() {
        const container = $("targetPills");
        const others = getOtherKnownDevices();
        if (selectedTarget !== "all" && !others.some((d) => d.deviceId === selectedTarget)) {
          selectedTarget = "all";
        }

        const onlineCount = others.filter((d) => d.online !== false && !(d.role === "desktop" && d.paused)).length;
        const asleepCount = others.filter((d) => d.online === false).length;
        container.innerHTML = "";

        const allBtn = document.createElement("button");
        allBtn.className = "target-pill" + (selectedTarget === "all" ? " selected" : "");
        allBtn.textContent =
          others.length > 0
            ? "All Devices (" + others.length + ")"
            : "All Devices";
        allBtn.onclick = () => { selectedTarget = "all"; renderTargets(); updateTransportBadge(); };
        container.appendChild(allBtn);

        for (const dev of others) {
          const isOnline = dev.online !== false;
          const isPaused = isOnline && dev.role === "desktop" && dev.paused;
          const btn = document.createElement("button");
          btn.className =
            "target-pill" +
            (selectedTarget === dev.deviceId ? " selected" : "") +
            (isPaused ? " paused" : "") +
            (!isOnline ? " asleep" : "");
          const dotHtml = '<span class="status-dot ' + (isOnline ? "status-dot-online" : "status-dot-asleep") + '"></span>';
          const iconHtml = dev.role === "desktop" ? DESKTOP_ICON_SVG : getDeviceIconHtml(dev.deviceName);
          const suffix = isPaused ? " (Paused)" : !isOnline ? " (Asleep)" + (dev.hasPushSubscription ? " " + BELL_ICON_SVG : "") : "";
          btn.innerHTML = dotHtml + " " + iconHtml + " " + escapeHtml(dev.deviceName) + suffix;
          btn.onclick = () => { selectedTarget = dev.deviceId; renderTargets(); updateTransportBadge(); };
          container.appendChild(btn);
        }

        if (others.length === 0) {
          const hint = document.createElement("div");
          hint.className = "muted";
          hint.style.width = "100%";
          hint.textContent = "Drops are saved to room history & sync automatically when another device opens.";
          container.appendChild(hint);
        } else if (onlineCount === 0 && asleepCount > 0) {
          const hint = document.createElement("div");
          hint.className = "muted";
          hint.style.width = "100%";
          hint.textContent = "Selected devices are asleep — drops will queue in room history & trigger Push notifications.";
          container.appendChild(hint);
        }

        renderKnownDevicesInSettings();
      }

      function renderUploads() {
        const list = $("uploadsList");
        const entries = Array.from(uploads.values()).reverse();
        if (entries.length === 0) {
          $("uploadsCard").classList.add("hidden");
          return;
        }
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
            iconBox.style.cssText = "width:54px;height:54px;border-radius:8px;background:#0d1320;border:1px solid var(--border);display:grid;place-items:center;color:var(--accent);flex-shrink:0;";
            iconBox.innerHTML = u.isUrl ? LINK_ICON_SVG : TEXT_ICON_SVG;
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

      function isHttpUrl(str) {
        try {
          const u = new URL((str || "").trim());
          return u.protocol === "https:" || u.protocol === "http:";
        } catch {
          return false;
        }
      }

      function openHistoryDb() {
        return new Promise((resolve) => {
          if (!("indexedDB" in window)) { resolve(null); return; }
          try {
            const req = indexedDB.open(HISTORY_DB_NAME, 1);
            req.onupgradeneeded = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains(HISTORY_STORE_NAME)) {
                db.createObjectStore(HISTORY_STORE_NAME, { keyPath: "id" });
              }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
          } catch { resolve(null); }
        });
      }

      function encodeHeaderValue(val) {
        return encodeURIComponent(String(val || ""));
      }

      function getSelectedTargetLabel() {
        if (selectedTarget === "all") return "All Devices";
        const match = devices.find((d) => d.deviceId === selectedTarget);
        return match ? match.deviceName : "Device";
      }

      const CLOUD_COMPRESS_THRESHOLD_BYTES = 4 * 1024 * 1024; // Only compress on Cloud Relay if > 4 MiB

      async function optimizeImageForCloud(file) {
        try {
          const mime = (file.type || "").toLowerCase();
          if (!mime.startsWith("image/") || mime === "image/gif" || mime === "image/svg+xml") {
            return { file, compressed: false };
          }
          // Only compress when actually exceeding Cloud threshold; keep smaller photos untouched
          if (file.size <= CLOUD_COMPRESS_THRESHOLD_BYTES) {
            return { file, compressed: false };
          }
          if (typeof createImageBitmap !== "function") {
            return { file, compressed: false };
          }
          const bmp = await createImageBitmap(file);
          const maxDim = 2560;
          const scale = bmp.width > maxDim || bmp.height > maxDim
            ? Math.min(maxDim / bmp.width, maxDim / bmp.height)
            : 1;
          const w = Math.max(1, Math.round(bmp.width * scale));
          const h = Math.max(1, Math.round(bmp.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) { bmp.close(); return { file, compressed: false }; }
          ctx.drawImage(bmp, 0, 0, w, h);
          bmp.close();
          const jpegBlob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.90));
          if (!jpegBlob || jpegBlob.size >= file.size) {
            return { file, compressed: false };
          }
          const baseName = (file.name || "photo").replace(/\\.[^.]+$/, "");
          return {
            file: new File([jpegBlob], baseName + ".jpg", { type: "image/jpeg" }),
            compressed: true,
          };
        } catch {
          return { file, compressed: false };
        }
      }

      async function saveHistoryRecord(record) {
        const db = await openHistoryDb();
        if (!db) return;
        try {
          // Materialize Blob/File into a plain ArrayBuffer before IndexedDB tx (fixes iOS Safari DataCloneError on picker Files)
          let blobBytes = record.blobBytes || null;
          if (!blobBytes && record.blob && typeof record.blob.arrayBuffer === "function") {
            try {
              blobBytes = await record.blob.arrayBuffer();
            } catch {
              blobBytes = null;
            }
          }
          const storable = {
            id: record.id,
            direction: record.direction,
            kind: record.kind,
            filename: record.filename,
            mimeType: record.mimeType,
            textContent: record.textContent || "",
            fromDeviceName: record.fromDeviceName || "",
            fromRole: record.fromRole || "mobile",
            targetName: record.targetName || "",
            size: record.size || 0,
            tone: record.tone || "green",
            statusText: record.statusText || "",
            errorDetail: record.errorDetail || "",
            createdAt: record.createdAt || Date.now(),
            blobBytes,
          };
          await new Promise((resolve) => {
            const tx = db.transaction(HISTORY_STORE_NAME, "readwrite");
            const store = tx.objectStore(HISTORY_STORE_NAME);
            store.put(storable);
            const allReq = store.getAll();
            allReq.onsuccess = () => {
              const all = (allReq.result || []).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
              if (all.length > MAX_HISTORY_RECORDS) {
                const excess = all.slice(0, all.length - MAX_HISTORY_RECORDS);
                for (const old of excess) store.delete(old.id);
              }
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          });
        } catch {}
      }

      async function deleteHistoryRecordFromDb(id) {
        const db = await openHistoryDb();
        if (!db || !id) return;
        try {
          await new Promise((resolve) => {
            const tx = db.transaction(HISTORY_STORE_NAME, "readwrite");
            tx.objectStore(HISTORY_STORE_NAME).delete(id);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          });
        } catch {}
      }

      function replaceHistoryItemId(oldId, newId, patch) {
        const idx = historyItems.findIndex((h) => h.id === oldId);
        if (idx >= 0) {
          const prev = historyItems[idx];
          const updated = { ...prev, ...patch, id: newId };
          if (oldId !== newId) {
            historyItems.splice(idx, 1);
            void deleteHistoryRecordFromDb(oldId);
          }
          upsertHistoryItem(updated, true);
        } else {
          upsertHistoryItem({ id: newId, ...patch }, true);
        }
      }

      function upsertHistoryItem(item, persist = true) {
        const existingIdx = historyItems.findIndex((h) => h.id === item.id);
        if (existingIdx >= 0) {
          const prev = historyItems[existingIdx];
          if (prev.url && item.url && prev.url !== item.url) {
            try { URL.revokeObjectURL(prev.url); } catch {}
          }
          historyItems[existingIdx] = { ...prev, ...item };
        } else {
          historyItems.unshift(item);
        }
        historyItems.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        while (historyItems.length > MAX_HISTORY_RECORDS) {
          const evicted = historyItems.pop();
          if (evicted && evicted.url) {
            try { URL.revokeObjectURL(evicted.url); } catch {}
          }
        }
        if (persist) {
          const rec = historyItems.find((h) => h.id === item.id);
          if (rec) {
            void saveHistoryRecord({
              id: rec.id,
              direction: rec.direction,
              kind: rec.kind,
              filename: rec.filename,
              mimeType: rec.mimeType,
              textContent: rec.textContent || "",
              fromDeviceName: rec.fromDeviceName || "",
              fromRole: rec.fromRole || "mobile",
              targetName: rec.targetName || "",
              size: rec.size || 0,
              tone: rec.tone || "green",
              statusText: rec.statusText || "",
              errorDetail: rec.errorDetail || "",
              createdAt: rec.createdAt || Date.now(),
              blob: rec.blob || null,
              blobBytes: rec.blobBytes || null,
            });
          }
        }
        renderHistory();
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
          records.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
          for (const rec of records.slice(0, MAX_HISTORY_RECORDS)) {
            if (!rec || !rec.id) continue;
            if (historyItems.some((h) => h.id === rec.id)) continue;
            // Support migrating older bucket ("feed" | "upload") records seamlessly
            const direction =
              rec.direction === "sent" || rec.direction === "received"
                ? rec.direction
                : rec.bucket === "upload"
                  ? "sent"
                  : "received";
            const blob =
              rec.blobBytes instanceof ArrayBuffer
                ? new Blob([rec.blobBytes], { type: rec.mimeType || "application/octet-stream" })
                : rec.blob || null;
            const url = blob ? URL.createObjectURL(blob) : "";
            const kind =
              rec.kind === "text" || rec.kind === "file"
                ? rec.kind
                : rec.mimeType && !String(rec.mimeType).startsWith("image/") && !blob
                  ? "file"
                  : "image";
            historyItems.push({
              id: rec.id,
              direction,
              kind,
              filename: rec.filename || (kind === "text" ? "clip.txt" : "drop.png"),
              mimeType: rec.mimeType || (kind === "text" ? "text/plain" : "image/png"),
              textContent: rec.textContent || (kind === "text" ? rec.filename || "" : ""),
              fromDeviceName: rec.fromDeviceName || (direction === "sent" ? getDeviceName() : "Device"),
              fromRole: rec.fromRole || (direction === "sent" ? "mobile" : "desktop"),
              targetName: rec.targetName || "",
              size: rec.size || (blob ? blob.size : 0),
              tone: rec.tone || "green",
              statusText: rec.statusText || "",
              errorDetail: rec.errorDetail || "",
              createdAt: rec.createdAt || Date.now(),
              blob,
              blobBytes: rec.blobBytes || null,
              url,
            });
          }
          historyItems.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
          renderHistory();
        } catch {}
      }

      async function fetchCachedHistoryBlob(itemId) {
        if (!creds) return;
        try {
          const res = await fetch("/api/history/" + encodeURIComponent(itemId), {
            headers: {
              Authorization: "Bearer " + creds.token,
              "X-Room-Id": creds.roomId,
            },
          });
          if (!res.ok) return;
          const blob = await res.blob();
          const existing = historyItems.find((h) => h.id === itemId);
          if (!existing) return;
          const url = URL.createObjectURL(blob);
          upsertHistoryItem({
            id: itemId,
            blob,
            url,
            size: blob.size,
            loadingBlob: false,
          }, true);
        } catch {
          const existing = historyItems.find((h) => h.id === itemId);
          if (existing) {
            existing.loadingBlob = false;
            renderHistory();
          }
        }
      }

      let lastHttpHistoryPullAt = 0;

      function sendDropReceiptAck(dropId) {
        if (!creds || !dropId) return;
        const payload = {
          type: "drop:ack",
          dropId,
          status: "saved",
          deviceId: creds.deviceId,
          deviceName: getDeviceName(),
        };
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify(payload));
            return;
          } catch {}
        }
        void fetch("/api/drop/ack", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + creds.token,
            "X-Room-Id": creds.roomId,
            "X-Device-Id": creds.deviceId,
            "X-Device-Name": encodeHeaderValue(getDeviceName()),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            dropId,
            deviceId: creds.deviceId,
            deviceName: getDeviceName(),
          }),
        }).catch(() => {});
      }

      async function pullRoomHistoryHttp(force) {
        if (!creds) return;
        const now = Date.now();
        if (!force && now - lastHttpHistoryPullAt < 1200) return;
        lastHttpHistoryPullAt = now;
        try {
          const res = await fetch("/api/history", {
            cache: "no-store",
            headers: {
              Authorization: "Bearer " + creds.token,
              "X-Room-Id": creds.roomId,
              "X-Device-Id": creds.deviceId,
            },
          });
          if (!res.ok) return;
          const data = await res.json();
          if (data && data.ok && Array.isArray(data.items)) {
            syncRoomHistoryFromServer(data.items);
          }
        } catch {
          // ignore transient offline pull errors
        }
      }

      function handleDropDeliveredReceipt(dropId, deliveredTo, byDeviceName) {
        if (!dropId) return;
        const names =
          Array.isArray(deliveredTo) && deliveredTo.length > 0
            ? deliveredTo.map((r) => r.deviceName).filter(Boolean).join(", ")
            : byDeviceName || "Device";
        const nextStatus = "Delivered to " + names + " ✓";

        // Update Recent Transfers card if present
        let updatedUpload = false;
        for (const [k, u] of uploads.entries()) {
          if (k === dropId || u.serverDropId === dropId) {
            u.tone = "green";
            u.statusText = nextStatus;
            u.errorDetail = "";
            updatedUpload = true;
          }
        }
        if (updatedUpload) renderUploads();

        // Update unified History & IndexedDB
        const existing = historyItems.find((h) => h.id === dropId);
        if (existing) {
          upsertHistoryItem({
            id: dropId,
            tone: "green",
            statusText: nextStatus,
            errorDetail: "",
          }, true);
        }
      }

      function syncRoomHistoryFromServer(serverItems) {
        if (!Array.isArray(serverItems) || !creds) return;
        const toFetch = [];
        for (const s of serverItems) {
          if (!s || !s.id) continue;
          const direction =
            s.direction === "sent" || s.direction === "received"
              ? s.direction
              : s.fromDeviceId === creds.deviceId
                ? "sent"
                : "received";
          const receipts = Array.isArray(s.deliveredTo) ? s.deliveredTo : [];
          const deliveredNames = receipts.map((r) => r.deviceName).filter(Boolean).join(", ");
          const alreadyAckedByMe = receipts.some((r) => r.deviceId === creds.deviceId);

          // If this is a received drop not yet acknowledged by this device, send ACK so sender flips Queued -> Delivered
          if (direction === "received" && !alreadyAckedByMe) {
            sendDropReceiptAck(s.id);
          }

          const existing = historyItems.find((h) => h.id === s.id);
          if (existing) {
            if (direction === "sent" && deliveredNames) {
              const deliveredLabel = "Delivered to " + deliveredNames + " ✓";
              if (existing.statusText !== deliveredLabel || existing.tone !== "green") {
                handleDropDeliveredReceipt(s.id, receipts, deliveredNames);
              }
            }
            if (s.hasBlob && s.kind !== "text" && !existing.blob && !existing.loadingBlob) {
              existing.loadingBlob = true;
              toFetch.push(s.id);
            }
            continue;
          }

          const needsBlob = Boolean(s.hasBlob && s.kind !== "text");
          const sentStatus = deliveredNames ? "Delivered to " + deliveredNames + " ✓" : "Synced ✓";
          upsertHistoryItem({
            id: s.id,
            direction,
            kind: s.kind || "image",
            filename: s.filename || "drop",
            mimeType: s.mimeType || "application/octet-stream",
            textContent: s.textContent || "",
            fromDeviceName: s.fromDeviceName || (s.fromRole === "desktop" ? "Windows PC" : "Mobile Device"),
            fromRole: s.fromRole || "mobile",
            size: s.byteLength || 0,
            tone: "green",
            statusText: direction === "sent" ? sentStatus : "",
            errorDetail: "",
            createdAt: s.createdAt || Date.now(),
            blob: null,
            url: "",
            loadingBlob: needsBlob,
          }, !needsBlob);
          if (needsBlob) toFetch.push(s.id);
        }
        for (const id of toFetch) {
          void fetchCachedHistoryBlob(id);
        }
      }

      async function deleteHistoryItemsByIds(ids) {
        if (!Array.isArray(ids) || ids.length === 0) return;
        const idSet = new Set(ids);
        for (let i = historyItems.length - 1; i >= 0; i--) {
          const it = historyItems[i];
          if (idSet.has(it.id)) {
            if (it.url) {
              try { URL.revokeObjectURL(it.url); } catch {}
            }
            historyItems.splice(i, 1);
            selectedHistoryIds.delete(it.id);
          }
        }
        for (const [k, u] of uploads.entries()) {
          if (idSet.has(k) || (u.serverDropId && idSet.has(u.serverDropId))) {
            if (u.previewUrl) {
              try { URL.revokeObjectURL(u.previewUrl); } catch {}
            }
            uploads.delete(k);
          }
        }
        const db = await openHistoryDb();
        if (db) {
          try {
            await new Promise((resolve) => {
              const tx = db.transaction(HISTORY_STORE_NAME, "readwrite");
              const st = tx.objectStore(HISTORY_STORE_NAME);
              for (const id of idSet) st.delete(id);
              tx.oncomplete = () => resolve();
              tx.onerror = () => resolve();
            });
          } catch {}
        }
        renderUploads();
        renderHistory();
        showToast(idSet.size === 1 ? "Item deleted" : "Deleted " + idSet.size + " items");
      }

      async function clearPersistedHistory() {
        for (const item of historyItems) {
          if (item.url) {
            try { URL.revokeObjectURL(item.url); } catch {}
          }
        }
        historyItems.length = 0;
        for (const u of uploads.values()) {
          if (u.previewUrl) {
            try { URL.revokeObjectURL(u.previewUrl); } catch {}
          }
        }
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
        if (ws && ws.readyState === WebSocket.OPEN) {
          try { ws.send(JSON.stringify({ type: "history:clear" })); } catch {}
        }
        renderUploads();
        renderHistory();
        showToast("History cleared");
      }

      async function copyImageBlobToClipboard(blob) {
        if (!blob) {
          showToast("Image not available locally");
          return;
        }
        if (!window.isSecureContext || !navigator.clipboard || typeof navigator.clipboard.write !== "function" || typeof ClipboardItem === "undefined") {
          showToast("Tap Save to copy/share on this browser");
          return;
        }
        try {
          let pngBlob = blob;
          if (blob.type !== "image/png") {
            const bmp = await createImageBitmap(blob);
            const canvas = document.createElement("canvas");
            canvas.width = bmp.width;
            canvas.height = bmp.height;
            canvas.getContext("2d").drawImage(bmp, 0, 0);
            pngBlob = await new Promise((res) => canvas.toBlob(res, "image/png"));
          }
          if (!pngBlob) throw new Error("Encode failed");
          await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
          showToast("Image copied ✓");
        } catch {
          showToast("Tap Save / Share to save image");
        }
      }

      async function saveOrShareHistoryBlob(item) {
        if (!item.blob || !item.url) {
          showToast("File unavailable locally");
          return;
        }
        try {
          const file = new File([item.blob], item.filename || "clipdrop-file", {
            type: item.mimeType || item.blob.type || "application/octet-stream",
          });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: item.filename || "ClipDrop" });
            return;
          }
        } catch (e) {
          if (e && e.name === "AbortError") return;
        }
        const a = document.createElement("a");
        a.href = item.url;
        a.download = item.filename || "clipdrop-file";
        a.click();
      }

      function renderHistory() {
        const allCount = historyItems.length;
        const recvCount = historyItems.filter((h) => h.direction !== "sent").length;
        const sentCount = historyItems.filter((h) => h.direction === "sent").length;

        $("historyTabBadge").textContent = allCount > 0 ? "(" + allCount + ")" : "";
        $("historyHeaderCount").textContent = allCount > 0 ? "(" + allCount + ")" : "";
        $("histCountAll").textContent = String(allCount);
        $("histCountReceived").textContent = String(recvCount);
        $("histCountSent").textContent = String(sentCount);

        ["all", "received", "sent"].forEach((f) => {
          const el = $("histFilter" + f.charAt(0).toUpperCase() + f.slice(1));
          if (el) el.classList.toggle("active", historyFilter === f);
        });

        const visible = historyItems.filter((h) => {
          if (historyFilter === "received") return h.direction !== "sent";
          if (historyFilter === "sent") return h.direction === "sent";
          return true;
        });

        const selectBtn = $("toggleHistorySelectBtn");
        if (selectBtn) {
          selectBtn.textContent = historySelectMode ? "Done" : "Select";
          selectBtn.className = historySelectMode ? "btn btn-sm btn-primary" : "btn btn-sm btn-outline";
        }
        const selectBar = $("historySelectBar");
        if (selectBar) selectBar.classList.toggle("hidden", !historySelectMode);
        const delSelBtn = $("histDeleteSelectedBtn");
        if (delSelBtn) {
          delSelBtn.textContent = "Delete Selected (" + selectedHistoryIds.size + ")";
          delSelBtn.disabled = selectedHistoryIds.size === 0;
        }

        $("historyEmpty").classList.toggle("hidden", visible.length > 0);
        if (visible.length === 0) {
          $("historyEmptyTitle").textContent =
            historyFilter === "received"
              ? "No Received Drops Yet"
              : historyFilter === "sent"
                ? "No Sent Drops Yet"
                : "No Drops Yet";
          $("historyEmptySub").textContent =
            historyFilter === "sent"
              ? "Photos, files, and links you send from this device will appear here."
              : "Photos, files, text, and Windows Win+Shift+S snips sent between your devices will appear here automatically.";
        }

        const list = $("historyList");
        list.innerHTML = "";
        for (const item of visible) {
          const card = document.createElement("div");
          card.className = "feed-card";
          card.style.position = "relative";
          const isChecked = selectedHistoryIds.has(item.id);
          if (historySelectMode && isChecked) {
            card.style.borderColor = "var(--accent)";
          }

          if (historySelectMode) {
            const cbWrap = document.createElement("label");
            cbWrap.style.cssText = "position:absolute; top:8px; left:8px; z-index:4; background:rgba(10,14,22,0.86); border:1px solid var(--border); border-radius:6px; padding:4px 6px; display:inline-flex; align-items:center; cursor:pointer;";
            const cb = document.createElement("input");
            cb.type = "checkbox";
            cb.checked = isChecked;
            cb.style.cssText = "width:16px; height:16px; accent-color:var(--accent); cursor:pointer;";
            cb.onchange = (ev) => {
              ev.stopPropagation();
              if (cb.checked) selectedHistoryIds.add(item.id);
              else selectedHistoryIds.delete(item.id);
              renderHistory();
            };
            cbWrap.appendChild(cb);
            card.appendChild(cbWrap);
          }

          const buildTrashBtn = () => {
            const trashBtn = document.createElement("button");
            trashBtn.type = "button";
            trashBtn.className = "btn btn-sm btn-outline";
            trashBtn.style.cssText = "padding:5px 7px; color:#f87171; border-color:rgba(248,113,113,0.35);";
            trashBtn.title = "Delete item";
            trashBtn.setAttribute("aria-label", "Delete item");
            trashBtn.innerHTML = TRASH_ICON_SVG;
            trashBtn.onclick = (ev) => {
              ev.stopPropagation();
              void deleteHistoryItemsByIds([item.id]);
            };
            return trashBtn;
          };

          const senderIcon =
            item.fromRole === "desktop" ? DESKTOP_ICON_SVG : getDeviceIconHtml(item.fromDeviceName);
          const dirBadge =
            item.direction === "sent"
              ? '<span class="pill pill-' + escapeHtml(item.tone || "green") + '" style="font-size:10.5px; padding:1px 6px;">' + escapeHtml(item.statusText || "Sent") + "</span>"
              : '<span class="pill pill-blue" style="font-size:10.5px; padding:1px 6px;">Received</span>';

          if (item.kind === "text") {
            const textBox = document.createElement("div");
            textBox.style.cssText = "padding:12px 14px; background:#0b101b; font-size:13.5px; line-height:1.45; word-break:break-word; max-height:165px; overflow-y:auto; white-space:pre-wrap; border-bottom:1px solid var(--border); flex:1;";
            textBox.textContent = item.textContent || item.filename;
            card.appendChild(textBox);

            const footer = document.createElement("div");
            footer.className = "feed-footer";
            const info = document.createElement("div");
            info.style.minWidth = "0";
            info.innerHTML =
              '<div style="font-weight:600; font-size:13px; display:flex; align-items:center; gap:5px; flex-wrap:wrap;"><span>' +
              senderIcon + " " + escapeHtml(item.fromDeviceName) +
              "</span> " + dirBadge + '</div><div class="muted" style="font-size:11.5px; margin-top:2px;">' +
              new Date(item.createdAt).toLocaleTimeString() +
              "</div>";

            const actions = document.createElement("div");
            actions.className = "feed-actions";
            if (isHttpUrl(item.textContent)) {
              const openLink = document.createElement("a");
              openLink.href = item.textContent.trim();
              openLink.target = "_blank";
              openLink.rel = "noopener noreferrer";
              openLink.className = "btn btn-sm";
              openLink.style.textDecoration = "none";
              openLink.textContent = "Open ↗";
              actions.appendChild(openLink);
            }
            const copyBtn = document.createElement("button");
            copyBtn.className = "btn btn-sm btn-primary";
            copyBtn.textContent = "Copy";
            copyBtn.onclick = () => copyText(item.textContent || item.filename, "Text");
            actions.appendChild(copyBtn);
            actions.appendChild(buildTrashBtn());

            footer.append(info, actions);
            card.appendChild(footer);
            list.appendChild(card);
            continue;
          }

          if (item.kind === "image" && item.url) {
            const img = document.createElement("img");
            img.src = item.url;
            img.alt = item.filename || "Drop image";
            img.style.cursor = historySelectMode ? "pointer" : "zoom-in";
            img.onclick = () => {
              if (historySelectMode) {
                if (selectedHistoryIds.has(item.id)) selectedHistoryIds.delete(item.id);
                else selectedHistoryIds.add(item.id);
                renderHistory();
              } else {
                openLightbox(item.url, item.filename || item.fromDeviceName);
              }
            };
            card.appendChild(img);
          } else {
            const fileTile = document.createElement("div");
            fileTile.style.cssText = "height:140px; padding:14px; background:#0b101b; border-bottom:1px solid var(--border); display:flex; flex-direction:column; align-items:center; justify-content:center; gap:6px; text-align:center;";
            fileTile.innerHTML =
              '<div style="color:var(--muted); display:inline-flex;">' + (item.loadingBlob ? LOADER_ICON_SVG : item.kind === "image" ? IMAGE_ICON_SVG : FILE_ICON_SVG) + "</div>" +
              '<div style="font-size:12.5px; font-weight:600; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + escapeHtml(item.filename) + "</div>" +
              '<div class="muted" style="font-size:11.5px;">' + (item.loadingBlob ? "Loading preview…" : Math.max(1, Math.round((item.size || 0) / 1024)) + " KB") + "</div>";
            card.appendChild(fileTile);
          }

          const footer = document.createElement("div");
          footer.className = "feed-footer";
          const info = document.createElement("div");
          info.style.minWidth = "0";
          info.innerHTML =
            '<div style="font-weight:600; font-size:13px; display:flex; align-items:center; gap:5px; flex-wrap:wrap;"><span>' +
            senderIcon + " " + escapeHtml(item.fromDeviceName) +
            "</span> " + dirBadge + '</div><div class="muted" style="font-size:11.5px; margin-top:2px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' +
            escapeHtml(item.filename) + " • " + new Date(item.createdAt).toLocaleTimeString() +
            "</div>";

          const actions = document.createElement("div");
          actions.className = "feed-actions";
          if (item.kind === "image" && item.blob) {
            const copyBtn = document.createElement("button");
            copyBtn.className = "btn btn-sm";
            copyBtn.textContent = "Copy";
            copyBtn.onclick = () => void copyImageBlobToClipboard(item.blob);
            actions.appendChild(copyBtn);
          }
          if (item.blob && item.url) {
            const saveBtn = document.createElement("button");
            saveBtn.className = "btn btn-sm btn-primary";
            saveBtn.textContent = "Save";
            saveBtn.onclick = () => void saveOrShareHistoryBlob(item);
            actions.appendChild(saveBtn);
          }
          actions.appendChild(buildTrashBtn());

          footer.append(info, actions);
          card.appendChild(footer);
          list.appendChild(card);
        }
      }

      function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      }

      function encodeChunkFrame(dropId, chunkIndex, totalChunks, payload) {
        const idBytes = enc.encode(dropId);
        const headerLen = 5 + idBytes.byteLength + 4;
        const out = new Uint8Array(headerLen + payload.byteLength);
        out[0] = 0x43; // 'C'
        out[1] = 0x44; // 'D'
        out[2] = 1;
        out[3] = 1;
        out[4] = idBytes.byteLength;
        out.set(idBytes, 5);
        const view = new DataView(out.buffer);
        const off = 5 + idBytes.byteLength;
        view.setUint16(off, chunkIndex, false);
        view.setUint16(off + 2, totalChunks, false);
        out.set(payload, headerLen);
        return out;
      }

      async function sendViaChunkedRelayWs(dropId, meta, rawBytes, onChunkProgress) {
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          throw new Error("Cloud Relay WebSocket not open");
        }
        const totalChunks = Math.max(1, Math.ceil(rawBytes.byteLength / WS_RELAY_CHUNK_SIZE));
        const statusPromise = new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            pendingWsDropWaiters.delete(dropId);
            resolve({ status: "sent_unacked", dropId, message: "Relayed in chunks, awaiting confirmation" });
          }, 15000);
          pendingWsDropWaiters.set(dropId, {
            resolve: (msg) => { clearTimeout(timer); resolve(msg); },
            reject: (err) => { clearTimeout(timer); reject(err); },
          });
        });

        ws.send(JSON.stringify({
          type: "drop:start",
          dropId,
          transferId: meta.transferId,
          originalByteLength: meta.originalByteLength,
          wasResized: Boolean(meta.wasResized),
          mimeType: meta.mimeType,
          byteLength: rawBytes.byteLength,
          totalChunks,
          filename: meta.filename,
          targetDeviceId: meta.targetDeviceId,
          source: "mobile",
          transportNote: meta.transportNote,
          batchId: meta.batchId,
          batchIndex: meta.batchIndex,
          batchTotal: meta.batchTotal,
        }));

        let sentBytes = 0;
        for (let i = 0; i < totalChunks; i++) {
          if (!ws || ws.readyState !== WebSocket.OPEN) {
            pendingWsDropWaiters.delete(dropId);
            throw new Error("Cloud Relay WebSocket closed during chunk stream");
          }
          while (ws.bufferedAmount > 4 * 1024 * 1024) {
            await new Promise((r) => setTimeout(r, 15));
            if (!ws || ws.readyState !== WebSocket.OPEN) {
              pendingWsDropWaiters.delete(dropId);
              throw new Error("Cloud Relay WebSocket closed during backpressure");
            }
          }
          const start = i * WS_RELAY_CHUNK_SIZE;
          const end = Math.min(start + WS_RELAY_CHUNK_SIZE, rawBytes.byteLength);
          const slice = rawBytes.subarray(start, end);
          ws.send(encodeChunkFrame(dropId, i, totalChunks, slice));
          sentBytes += slice.byteLength;
          if (onChunkProgress) onChunkProgress(sentBytes / Math.max(1, rawBytes.byteLength));
        }

        ws.send(JSON.stringify({ type: "drop:end", dropId }));
        return await statusPromise;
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
        return {
          dropId,
          chunkIndex: view.getUint16(off, false),
          totalChunks: view.getUint16(off + 2, false),
          payload: b.subarray(headerLen),
        };
      }

      function connectWs() {
        if (!creds) return;
        clearTimeout(reconnectTimer);
        clearInterval(pingTimer);
        if (ws) {
          try { ws.close(1000, "Reconnecting"); } catch {}
          ws = null;
        }

        const proto = location.protocol === "https:" ? "wss:" : "ws:";
        const url = proto + "//" + location.host + "/ws?room=" + encodeURIComponent(creds.roomId);
        setStatus("slate", "Connecting…");

        const socket = new WebSocket(url);
        socket.binaryType = "arraybuffer";
        ws = socket;

        socket.onopen = () => {
          if (ws !== socket) return;
          socket.send(JSON.stringify({
            type: "auth",
            token: creds.token,
            deviceId: creds.deviceId,
            deviceName: getDeviceName(),
            role: "mobile",
            platform: detectPlatform(),
          }));
        };

        socket.onmessage = (ev) => {
          if (ws !== socket) return;
          if (typeof ev.data !== "string") {
            const handleBin = (buf) => {
              const frame = decodeChunkFrame(buf);
              if (!frame) return;
              const entry = inFlight.get(frame.dropId);
              if (!entry) return;
              if (!entry.chunks[frame.chunkIndex]) entry.received += 1;
              entry.chunks[frame.chunkIndex] = new Uint8Array(frame.payload);
            };
            if (ev.data instanceof ArrayBuffer) {
              handleBin(ev.data);
            } else if (ev.data && typeof ev.data.arrayBuffer === "function") {
              void ev.data.arrayBuffer().then(handleBin);
            }
            return;
          }

          if (ev.data === "pong") return;
          let msg;
          try { msg = JSON.parse(ev.data); } catch { return; }

          if (msg.type === "auth:ok") {
            reconnectAttempt = 0;
            devices = msg.devices || [];
            setStatus("green", "Connected");
            renderTargets();
            syncCachedLanUrlFromDevices();
            while (wsOpenWaiters.length > 0) {
              const fn = wsOpenWaiters.shift();
              try { fn(true); } catch {}
            }
            if (transportMode !== "cloud") {
              attemptLanPeeringForOnlinePcs();
              void probeLanHealth(false);
            }
            clearInterval(pingTimer);
            pingTimer = setInterval(() => {
              if (ws && ws.readyState === WebSocket.OPEN) ws.send("ping");
            }, 25000);
          } else if (msg.type === "auth:error") {
            setStatus("red", "Invalid Token");
            showToast("Room token rejected — re-pair from PC");
          } else if (msg.type === "presence") {
            devices = msg.devices || [];
            renderTargets();
            syncCachedLanUrlFromDevices();
            if (transportMode !== "cloud") {
              attemptLanPeeringForOnlinePcs();
            }
          } else if (msg.type === "history_sync") {
            syncRoomHistoryFromServer(msg.items || []);
          } else if (msg.type === "drop:status") {
            const waiter = pendingWsDropWaiters.get(msg.dropId);
            if (waiter) {
              pendingWsDropWaiters.delete(msg.dropId);
              waiter.resolve(msg);
            }
          } else if (msg.type === "drop:delivered") {
            handleDropDeliveredReceipt(msg.dropId, msg.deliveredTo, msg.byDeviceName);
            if (msg.byDeviceName) {
              showToast("Delivered to " + msg.byDeviceName + " ✓");
            }
          } else if (msg.type === "diag:pong") {
            if (diagPingWaiter) {
              const resolve = diagPingWaiter;
              diagPingWaiter = null;
              resolve(msg);
            }
          } else if (msg.type === "rtc-answer" || msg.type === "rtc-ice") {
            void handleIncomingRtcSignal(msg);
          } else if (msg.type === "drop:start") {
            inFlight.set(msg.dropId, {
              meta: msg,
              chunks: new Array(msg.totalChunks),
              received: 0,
            });
          } else if (msg.type === "drop:end") {
            const entry = inFlight.get(msg.dropId);
            inFlight.delete(msg.dropId);
            if (!entry || entry.received !== entry.chunks.length) return;
            // Ignore any accidental self-echo
            if (creds && entry.meta.fromDeviceId === creds.deviceId) return;
            // Always send ACK back to the relay so iPhone <-> iPad / PC confirms delivery immediately
            sendDropReceiptAck(entry.meta.dropId);
            // Deduplicate replayed items by ID on WebSocket reconnect
            const existingRec = historyItems.find((h) => h.id === entry.meta.dropId);
            if (existingRec && (existingRec.kind === "text" || existingRec.blob)) return;
            const mime = (entry.meta.mimeType || "image/png").toLowerCase();
            const createdAt = entry.meta.createdAt || Date.now();
            const fromRole = entry.meta.source === "desktop" ? "desktop" : "mobile";
            const fromName = entry.meta.fromDeviceName || (fromRole === "desktop" ? "Windows PC" : "Mobile Device");
            if (mime.startsWith("text/")) {
              const totalLen = entry.chunks.reduce((s, c) => s + c.byteLength, 0);
              const combined = new Uint8Array(totalLen);
              let off = 0;
              for (const c of entry.chunks) { combined.set(c, off); off += c.byteLength; }
              const textContent = dec.decode(combined);
              upsertHistoryItem({
                id: entry.meta.dropId,
                direction: "received",
                kind: "text",
                filename: entry.meta.filename || "clip.txt",
                mimeType: entry.meta.mimeType || "text/plain; charset=utf-8",
                textContent,
                fromDeviceName: fromName,
                fromRole,
                size: totalLen,
                createdAt,
                blob: null,
                url: "",
              }, true);
              showToast("New text from " + fromName);
              return;
            }
            const isImg = mime.startsWith("image/");
            const blob = new Blob(entry.chunks, { type: entry.meta.mimeType || "application/octet-stream" });
            const url = URL.createObjectURL(blob);
            upsertHistoryItem({
              id: entry.meta.dropId,
              direction: "received",
              kind: isImg ? "image" : "file",
              fromDeviceName: fromName,
              fromRole,
              filename: entry.meta.filename || (isImg ? "drop.png" : "file"),
              mimeType: entry.meta.mimeType || "application/octet-stream",
              size: blob.size,
              createdAt,
              blob,
              url,
              loadingBlob: false,
            }, true);
            showToast((isImg ? "New photo from " : "New file from ") + fromName);
          }
        };

        socket.onclose = (ev) => {
          if (ws !== socket) return;
          ws = null;
          clearInterval(pingTimer);
          updateTransportBadge();
          if (ev.code === 4003 || ev.code === 4001) {
            setStatus("red", "Unauthorized");
            return;
          }
          if (ev.code === 4000) {
            // Replaced by newer tab/session
            return;
          }
          setStatus("amber", "Reconnecting…");
          const delay = Math.min(15000, 600 * Math.pow(2, reconnectAttempt++));
          reconnectTimer = setTimeout(connectWs, delay);
        };
      }

      /**
       * Uses authenticated HTTPS POST /api/drop for Mobile PWA uploads.
       * This is immune to iOS Safari suspending WebSockets while the native Photos picker is open,
       * avoids FileList clearing races, and returns explicit PC clipboard ACK or error feedback.
       */
      async function sendFiles(files, modeOverride) {
        const valid = files.filter((f) => f && f.size > 0);
        if (valid.length === 0) return;
        if (!creds) {
          showToast("Pair your iPhone first");
          return;
        }
        if (isDispatchingFiles) {
          showToast("Upload already in progress…");
          return;
        }
        isDispatchingFiles = true;

        const effectiveMode = modeOverride || transportMode;
        hideLocalModeAlert();

        // Pre-send LAN probe if Auto or Local mode and cached LAN state is stale or offline
        if (effectiveMode !== "cloud" && (lanReachState !== "reachable" || Date.now() - lanLastProbedAt > 30000)) {
          await probeLanHealth(true);
        }

        const wakeLock = await acquireWakeLock();
        const batchId = valid.length > 1 ? randomId("batch") : undefined;
        try {
          for (let idx = 0; idx < valid.length; idx++) {
            const file = valid[idx];
            const localId = randomId("up");
            const transferId = createTransferId();
            setTransferProgress(
              true,
              "Sending " + (file.name || "file") + " (" + (idx + 1) + "/" + valid.length + ")",
              (idx / valid.length) * 100,
            );
            const inferredMime =
              file.type ||
              (/\\.(png|jpe?g|webp|gif|heic|heif|bmp)$/i.test(file.name || "")
                ? "image/jpeg"
                : "application/octet-stream");
            const isImg = inferredMime.startsWith("image/");
            const targetLabel = getSelectedTargetLabel();
            // Materialize bytes upfront so iOS Safari IndexedDB + preview stay valid even after picker closes
            const rawBytes = new Uint8Array(await file.arrayBuffer());
            const localBlob = new Blob([rawBytes], { type: inferredMime });
            const previewUrl = isImg ? URL.createObjectURL(localBlob) : "";
            const createdAt = Date.now();

            uploads.set(localId, {
              filename: file.name || "file",
              size: file.size,
              previewUrl,
              tone: "slate",
              statusText: "Sending…",
              errorDetail: "",
            });
            renderUploads();

            // Write direction:"sent" to History + IndexedDB IMMEDIATELY so sent items always appear right away
            upsertHistoryItem({
              id: localId,
              direction: "sent",
              kind: isImg ? "image" : "file",
              filename: file.name || "file",
              mimeType: inferredMime,
              fromDeviceName: getDeviceName(),
              fromRole: "mobile",
              targetName: targetLabel,
              size: rawBytes.byteLength,
              tone: "slate",
              statusText: "Sending to " + targetLabel + "…",
              errorDetail: "",
              createdAt,
              blob: localBlob,
              blobBytes: rawBytes.buffer.slice(0),
              url: previewUrl || URL.createObjectURL(localBlob),
            }, true);

            // 1. Local Wi-Fi Transport (Auto & Local modes only; skipped completely in Cloud mode)
            let lanSucceeded = false;
            let lanDeliveredNames = [];
            let lanError = null;
            const otherDevices = getOtherKnownDevices();
            const hasNonLanTargets =
              effectiveMode === "auto" &&
              selectedTarget === "all" &&
              otherDevices.some((d) => d.role === "mobile");

            if (effectiveMode !== "cloud") {
              const activeLan = getActiveLanPeersForTarget();
              // 1a. Try open WebRTC DataChannel first (works even from https:// PWA)
              if (activeLan.length > 0) {
                try {
                  for (const { peer } of activeLan) {
                    const ack = await sendViaLanPeer(
                      peer,
                      localId,
                      transferId,
                      { mimeType: inferredMime, filename: file.name || "file" },
                      rawBytes,
                      (frac) => {
                        setTransferProgress(
                          true,
                          "Local Wi-Fi: " + (file.name || "file") + " (" + (idx + 1) + "/" + valid.length + ")",
                          ((idx + frac) / valid.length) * 100,
                        );
                      },
                    );
                    if (ack && ack.status === "error") {
                      const err = new Error(ack.error || "PC rejected drop");
                      err.code = "LAN_REJECTED";
                      err.anyBytesUploaded = true;
                      throw err;
                    }
                    if (ack && ack.deviceName) lanDeliveredNames.push(ack.deviceName);
                  }
                  lanSucceeded = true;
                } catch (err) {
                  lanError = err;
                  lanDeliveredNames = [];
                }
              }

              // 1b. If WebRTC didn't deliver, try direct Local Wi-Fi HTTP XHR (progress-aware 45s timeout)
              if (!lanSucceeded && cachedLanUrl) {
                try {
                  const lanRes = await uploadViaLocalHttpXhr(
                    cachedLanUrl,
                    transferId,
                    localId,
                    localBlob,
                    {
                      mimeType: inferredMime,
                      filename: file.name || "file",
                      targetDeviceId: selectedTarget,
                      originalByteLength: rawBytes.byteLength,
                      wasResized: false,
                    },
                    (frac) => {
                      setTransferProgress(
                        true,
                        "Local Wi-Fi: " + (file.name || "file") + " (" + (idx + 1) + "/" + valid.length + ")",
                        ((idx + frac) / valid.length) * 100,
                      );
                    },
                  );
                  if (lanRes && Array.isArray(lanRes.deliveredTo)) {
                    lanDeliveredNames = lanRes.deliveredTo.map((d) => d.deviceName).filter(Boolean);
                  }
                  lanSucceeded = true;
                } catch (err) {
                  lanError = err;
                  lanDeliveredNames = [];
                }
              }
            }

            // Strictly isolate post-upload UI/IndexedDB updates OUTSIDE the LAN fallback try/catch
            if (lanSucceeded && !hasNonLanTargets) {
              try {
                const u = uploads.get(localId);
                if (u) {
                  u.tone = "green";
                  u.statusText = "Sent via Local Wi-Fi (Full Res) ✓";
                  renderUploads();
                  upsertHistoryItem({
                    id: localId,
                    tone: u.tone,
                    statusText: u.statusText,
                    errorDetail: "",
                  }, true);
                }
                showToast(
                  lanDeliveredNames.length
                    ? "Sent via Local Wi-Fi (Full Res) → " + lanDeliveredNames.join(", ") + " ✓"
                    : "Sent via Local Wi-Fi (Full Res) ✓",
                );
                setTransferProgress(true, "Sent " + (idx + 1) + "/" + valid.length, ((idx + 1) / valid.length) * 100);
              } catch {}
              continue;
            }

            // Strict Local-Only Mode: NEVER auto-fall back to Cloud Relay; show raw error + Retry / Send via Cloud banner
            if (effectiveMode === "local" && !lanSucceeded) {
              const reason = classifyLanFallbackReason(lanError);
              const detailMsg = "Local Wi-Fi failed: " + reason + ". Tap Retry Local or Send via Cloud.";
              const u = uploads.get(localId);
              if (u) {
                u.tone = "amber";
                u.statusText = "Local Failed (" + reason + ")";
                u.errorDetail = detailMsg;
                renderUploads();
              }
              upsertHistoryItem({
                id: localId,
                tone: "amber",
                statusText: "Local Failed (" + reason + ")",
                errorDetail: detailMsg,
              }, true);
              showLocalModeAlert(detailMsg, valid.slice(idx));
              showToast("Local Wi-Fi failed: " + reason);
              break;
            }

            // 2. Cloudflare Relay: Full-Resolution Chunked WS Streaming (> 1.5 MiB) or HTTPS POST /api/drop
            try {
              const origQuality = isOriginalQualityEnabled();
              const fallbackReason = classifyLanFallbackReason(lanError);
              const cloudOpt =
                isImg && !origQuality
                  ? await optimizeImageForCloud(file)
                  : { file: localBlob, compressed: false };
              const cloudFile = cloudOpt.file;
              const wasCompressed = cloudOpt.compressed;
              const cloudFilename = (cloudFile && cloudFile.name) || file.name || (isImg ? "photo.jpg" : "file");
              const cloudMime = (cloudFile && cloudFile.type) || inferredMime;
              const cloudTag = wasCompressed
                ? "Cloud Relay (Compressed • " + fallbackReason + ")"
                : "Cloud Relay (Full Res • " + fallbackReason + ")";

              let resOk = false;
              let resStatus = 200;
              let data = null;

              const needsChunkedStream =
                !wasCompressed &&
                rawBytes.byteLength > WS_CHUNKED_THRESHOLD_BYTES &&
                rawBytes.byteLength <= MAX_WS_RELAY_BYTES;

              if (needsChunkedStream) {
                // Wait briefly for WebSocket reconnect (e.g. after returning from iOS Photos picker)
                const wsReady = await ensureWsOpen(5000);
                if (wsReady && ws && ws.readyState === WebSocket.OPEN) {
                  try {
                    const streamDropId = randomId("drop");
                    const wsStatus = await sendViaChunkedRelayWs(
                      streamDropId,
                      {
                        transferId,
                        originalByteLength: rawBytes.byteLength,
                        wasResized: false,
                        mimeType: cloudMime,
                        filename: cloudFilename,
                        targetDeviceId: selectedTarget,
                        transportNote: fallbackReason,
                        batchId,
                        batchIndex: batchId ? idx : undefined,
                        batchTotal: batchId ? valid.length : undefined,
                      },
                      rawBytes,
                      (frac) => {
                        setTransferProgress(
                          true,
                          "Full-Res Relay: " + cloudFilename + " (" + (idx + 1) + "/" + valid.length + ")",
                          ((idx + frac) / valid.length) * 100,
                        );
                      },
                    );
                    data = {
                      ok: wsStatus.status !== "error",
                      status: wsStatus.status || "delivered",
                      dropId: streamDropId,
                      deliveredTo: wsStatus.deliveredTo,
                      queuedDeviceNames: wsStatus.queuedDeviceNames,
                      message: wsStatus.message,
                      error: wsStatus.status === "error" ? wsStatus.message : undefined,
                    };
                    resOk = wsStatus.status === "delivered";
                    resStatus = wsStatus.status === "delivered" ? 200 : wsStatus.status === "error" ? 502 : 202;
                  } catch {
                    data = null;
                  }
                }
              }

              if (!data) {
                const headers = {
                  Authorization: "Bearer " + creds.token,
                  "X-Room-Id": creds.roomId,
                  "X-Target-Device": selectedTarget,
                  "X-Source": "mobile",
                  "X-Device-Id": creds.deviceId,
                  "X-Device-Name": encodeHeaderValue(getDeviceName()),
                  "X-Filename": encodeHeaderValue(cloudFilename),
                  "X-Transport-Note": encodeHeaderValue(fallbackReason),
                  "X-Transfer-Id": transferId,
                  "X-Original-Size": String(rawBytes.byteLength),
                  "X-Image-Resized": wasCompressed ? "1" : "0",
                  "Content-Type": cloudMime,
                };
                if (batchId) {
                  headers["X-Batch-Id"] = batchId;
                  headers["X-Batch-Index"] = String(idx);
                  headers["X-Batch-Total"] = String(valid.length);
                }

                const res = await fetch("/api/drop", {
                  method: "POST",
                  headers,
                  body: cloudFile,
                });
                resOk = res.ok;
                resStatus = res.status;
                try { data = await res.json(); } catch {}
              }

              const u = uploads.get(localId);
              if (!u) continue;

              if (resOk && data && data.status === "delivered") {
                u.tone = "green";
                u.statusText =
                  lanDeliveredNames.length > 0
                    ? "Sent via Local Wi-Fi (Full Res) + Cloud ✓"
                    : "Sent via " + cloudTag + " ✓";
                showToast(u.statusText);
              } else if (resStatus === 202 && data && data.status === "queued") {
                const qNames = Array.isArray(data.queuedDeviceNames) ? data.queuedDeviceNames : [];
                u.tone = lanDeliveredNames.length > 0 ? "green" : "blue";
                u.statusText =
                  lanDeliveredNames.length > 0
                    ? "Sent via Local Wi-Fi (Full Res) + Queued ✓"
                    : qNames.length
                      ? "Queued via " + cloudTag + " ✓"
                      : "Saved via " + cloudTag + " ✓";
                showToast(
                  qNames.length
                    ? "Queued for " + qNames.join(", ") + " via " + cloudTag + " ✓"
                    : "Saved to room history via " + cloudTag + " ✓",
                );
              } else if (resStatus === 202 && data && data.status === "sent_unacked") {
                u.tone = "amber";
                u.statusText = "Sent via " + cloudTag;
                u.errorDetail = data.message || "Target did not confirm within 8s";
                showToast("Sent via " + cloudTag + " (awaiting confirmation)");
              } else {
                u.tone = "red";
                u.statusText = "Failed";
                u.errorDetail = (data && (data.error || data.message)) || ("HTTP " + resStatus);
                showToast("Send failed: " + u.errorDetail);
              }
              const finalId = (data && data.dropId) || localId;
              u.serverDropId = finalId;
              renderUploads();
              replaceHistoryItemId(localId, finalId, {
                tone: u.tone,
                statusText: u.statusText,
                errorDetail: u.errorDetail,
              });
              setTransferProgress(true, "Sent " + (idx + 1) + "/" + valid.length, ((idx + 1) / valid.length) * 100);
            } catch (err) {
              const errMsg = err && err.message ? err.message : "Network upload error";
              const u = uploads.get(localId);
              if (u) {
                u.tone = "red";
                u.statusText = "Failed";
                u.errorDetail = errMsg;
                renderUploads();
              }
              upsertHistoryItem({
                id: localId,
                tone: "red",
                statusText: "Failed",
                errorDetail: errMsg,
              }, true);
              showToast("Send failed: " + errMsg);
            }
          }
        } finally {
          isDispatchingFiles = false;
          setTransferProgress(false, "", 0);
          if (wakeLock) {
            try { await wakeLock.release(); } catch {}
          }
        }
      }

      async function sendTextDrop(rawText) {
        const text = (rawText || "").trim();
        if (!text) {
          showToast("Enter or paste text first");
          return;
        }
        if (!creds) {
          showToast("Pair your iPhone first");
          return;
        }
        const localId = randomId("txt");
        const isUrl = isHttpUrl(text);
        const targetLabel = getSelectedTargetLabel();
        const shortName = text.length > 60 ? text.slice(0, 60) + "…" : text;
        uploads.set(localId, {
          filename: shortName,
          size: text.length,
          subtitle: isUrl ? "Link" : text.length + " chars",
          isUrl,
          previewUrl: "",
          tone: "slate",
          statusText: "Sending…",
          errorDetail: "",
        });
        renderUploads();

        // Write direction:"sent" to History + IndexedDB IMMEDIATELY
        upsertHistoryItem({
          id: localId,
          direction: "sent",
          kind: "text",
          filename: shortName,
          mimeType: "text/plain; charset=utf-8",
          textContent: text,
          fromDeviceName: getDeviceName(),
          fromRole: "mobile",
          targetName: targetLabel,
          size: text.length,
          tone: "slate",
          statusText: "Sending to " + targetLabel + "…",
          errorDetail: "",
          createdAt: Date.now(),
          blob: null,
          url: "",
        }, true);

        try {
          const res = await fetch("/api/drop", {
            method: "POST",
            headers: {
              Authorization: "Bearer " + creds.token,
              "X-Room-Id": creds.roomId,
              "X-Target-Device": selectedTarget,
              "X-Source": "mobile",
              "X-Device-Id": creds.deviceId,
              "X-Device-Name": encodeHeaderValue(getDeviceName()),
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ text }),
          });
          let data = null;
          try { data = await res.json(); } catch {}
          const u = uploads.get(localId);
          if (!u) return;

          if (res.ok && data && data.status === "delivered") {
            const names = (data.deliveredTo || []).map((a) => a.deviceName).join(", ");
            u.tone = "green";
            u.statusText = names ? "Sent to " + names + " ✓" : "Delivered ✓";
            showToast(u.statusText);
          } else if (res.status === 202 && data && data.status === "queued") {
            const qNames = Array.isArray(data.queuedDeviceNames) ? data.queuedDeviceNames : [];
            u.tone = "blue";
            u.statusText = qNames.length
              ? "Queued for " + qNames.join(", ") + " ✓"
              : "Saved to Room ✓";
            showToast(
              qNames.length
                ? "Queued for " + qNames.join(", ") + " (Asleep — will sync on open) ✓"
                : "Saved to room history — will sync on open ✓",
            );
          } else {
            u.tone = "red";
            u.statusText = "Failed";
            u.errorDetail = (data && (data.error || data.message)) || ("HTTP " + res.status);
            showToast("Send failed: " + u.errorDetail);
          }
          const finalId = (data && data.dropId) || localId;
          u.serverDropId = finalId;
          renderUploads();
          replaceHistoryItemId(localId, finalId, {
            tone: u.tone,
            statusText: u.statusText,
            errorDetail: u.errorDetail,
          });
        } catch (err) {
          const errMsg = err && err.message ? err.message : "Network error";
          const u = uploads.get(localId);
          if (u) {
            u.tone = "red";
            u.statusText = "Failed";
            u.errorDetail = errMsg;
            renderUploads();
          }
          upsertHistoryItem({
            id: localId,
            tone: "red",
            statusText: "Failed",
            errorDetail: errMsg,
          }, true);
          showToast("Send failed: " + errMsg);
        }
      }

      function switchToTab(target) {
        activeTab = target || "send";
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

      // Wire UI events
      document.querySelectorAll(".tab").forEach((btn) => {
        btn.addEventListener("click", () => {
          switchToTab(btn.dataset.tab || "send");
        });
      });

      document.querySelectorAll(".history-filter-pill").forEach((btn) => {
        btn.addEventListener("click", () => {
          historyFilter = btn.dataset.filter || "all";
          renderHistory();
        });
      });

      $("toggleInstallGuideBtn").addEventListener("click", () => {
        const guide = $("iosInstallGuide");
        const isHidden = guide.classList.toggle("hidden");
        $("toggleInstallGuideBtn").textContent = isHidden ? "How to Install" : "Hide Guide";
      });

      $("pinInput").addEventListener("input", (e) => {
        e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
      });

      $("pinClaimBtn").addEventListener("click", async () => {
        const pin = $("pinInput").value.trim().toUpperCase();
        $("pinError").textContent = "";
        if (pin.length !== 6) {
          $("pinError").textContent = "Enter the 6-character PIN shown in ClipDrop on your PC.";
          return;
        }
        $("pinClaimBtn").disabled = true;
        $("pinClaimBtn").textContent = "Pairing…";
        try {
          const res = await fetch("/api/pin/claim", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pin }),
          });
          const data = await res.json();
          if (!res.ok || !data.ok) {
            $("pinError").textContent = data.error || "PIN invalid or expired";
            return;
          }
          saveCreds(data.roomId, data.token);
          $("pinInput").value = "";
          renderViews();
          connectWs();
          showToast("Paired to Sync Room ✓");
        } catch (err) {
          $("pinError").textContent = err && err.message ? err.message : "Could not reach relay";
        } finally {
          $("pinClaimBtn").disabled = false;
          $("pinClaimBtn").textContent = "Pair with PIN";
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
          showToast("Paired to Sync Room ✓");
        } catch (err) {
          $("pairError").textContent = err.message || "Invalid pairing code";
        }
      });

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
        setSettingsOpen(!settingsOpen, false);
      });
      $("selfDeviceBadge").addEventListener("click", () => {
        setSettingsOpen(true, true);
      });
      $("settingsBackBtn").addEventListener("click", () => {
        setSettingsOpen(false, false);
      });
      $("closeDeviceSettingsBtn").addEventListener("click", () => {
        setSettingsOpen(false, false);
      });
      $("saveDeviceNameBtn").addEventListener("click", () => {
        applyDeviceRename($("deviceNameInput").value);
      });
      $("deviceNameInput").addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          applyDeviceRename($("deviceNameInput").value);
        }
      });
      $("resetDeviceNameBtn").addEventListener("click", () => {
        try { localStorage.removeItem(DEVICE_NAME_KEY); } catch {}
        const def = detectDefaultDeviceName();
        $("deviceNameInput").value = def;
        applyDeviceRename(def);
      });

      $("copyPairingSettingsBtn").addEventListener("click", () => copyText(buildPairingCode(), "Pairing code"));
      $("copyPairingLinkSettingsBtn").addEventListener("click", () => copyText(buildPairingLink(), "Pairing link"));
      $("copyPairingCardBtn").addEventListener("click", () => copyText(buildPairingCode(), "Pairing code"));
      $("copyCodeFromInstallBtn").addEventListener("click", () => copyText(buildPairingCode(), "Pairing code"));
      $("copySingleDropLinkBtn").addEventListener("click", () => copyText(buildSingleDropUrl(), "Cloud Drop link"));
      $("copyLanDropLinkBtn").addEventListener("click", () => {
        if (!cachedLanUrl) {
          showToast("No PC LAN URL detected yet — copied template");
        }
        void copyText(buildLanDropUrl(), "Local Wi-Fi Drop link");
      });
      $("addIphoneShortcutBtn").addEventListener("click", () => {
        if (!ICLOUD_SHORTCUT_URL || ICLOUD_SHORTCUT_URL.includes("REPLACE_WITH_YOUR_SHORTCUT_ID")) {
          showToast("Copy your Drop Link above, then paste your iCloud Shortcut URL in worker/src/pwa.ts");
          return;
        }
        window.open(ICLOUD_SHORTCUT_URL, "_blank", "noopener,noreferrer");
      });
      async function triggerAndroidInstall() {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        androidBannerEligible = false;
        syncInstallBannersVisibility();
        $("androidInstallCardBtn").classList.add("hidden");
      }

      $("osTabIos").addEventListener("click", () => selectOsTab("ios"));
      $("osTabAndroid").addEventListener("click", () => selectOsTab("android"));
      $("lightboxCloseBtn").addEventListener("click", closeLightbox);
      $("lightboxStage").addEventListener("click", (e) => {
        if (e.target === $("lightboxStage")) closeLightbox();
      });
      let lastTap = 0;
      $("lightboxImg").addEventListener("click", () => {
        const now = Date.now();
        if (now - lastTap < 320) {
          $("lightboxImg").classList.toggle("zoomed");
        }
        lastTap = now;
      });
      $("lightboxImg").addEventListener("dblclick", () => {
        $("lightboxImg").classList.toggle("zoomed");
      });

      $("androidInstallBtn").addEventListener("click", () => void triggerAndroidInstall());
      $("androidInstallCardBtn").addEventListener("click", () => void triggerAndroidInstall());
      $("copyScUrl").addEventListener("click", () => copyText(location.origin + "/api/drop", "Endpoint URL"));
      $("copyScRoom").addEventListener("click", () => creds && copyText(creds.roomId, "X-Room-Id"));
      $("copyScAuth").addEventListener("click", () => creds && copyText("Bearer " + creds.token, "Authorization header"));

      $("statusPill").addEventListener("click", () => {
        if (!creds || connState !== "connected" || !ws || ws.readyState !== WebSocket.OPEN) return;
        if (getActiveLanPeersForTarget().length > 0) {
          showToast("Local Wi-Fi P2P active (Full Res) ✓");
          return;
        }
        closeAllLanPeers();
        attemptLanPeeringForOnlinePcs();
        showToast("Retrying Local Wi-Fi P2P… (" + lastRtcStep + ")");
      });

      $("clearUploadsHistoryBtn").addEventListener("click", () => void clearPersistedHistory());
      $("clearFeedHistoryBtn").addEventListener("click", () => {
        if (historyItems.length === 0) return;
        $("historyClearConfirmText").textContent = "Remove all " + historyItems.length + " history item(s)?";
        $("confirmClearHistoryBtn").textContent = "Clear All (" + historyItems.length + ")";
        $("historyClearConfirmBar").classList.remove("hidden");
      });
      $("cancelClearHistoryBtn").addEventListener("click", () => {
        $("historyClearConfirmBar").classList.add("hidden");
      });
      $("confirmClearHistoryBtn").addEventListener("click", () => {
        $("historyClearConfirmBar").classList.add("hidden");
        historySelectMode = false;
        selectedHistoryIds.clear();
        void clearPersistedHistory();
      });
      $("toggleHistorySelectBtn").addEventListener("click", () => {
        historySelectMode = !historySelectMode;
        if (!historySelectMode) selectedHistoryIds.clear();
        $("historyClearConfirmBar").classList.add("hidden");
        renderHistory();
      });
      $("histSelectAllBtn").addEventListener("click", () => {
        const visible = historyItems.filter((h) => {
          if (historyFilter === "received") return h.direction !== "sent";
          if (historyFilter === "sent") return h.direction === "sent";
          return true;
        });
        for (const h of visible) selectedHistoryIds.add(h.id);
        renderHistory();
      });
      $("histClearSelBtn").addEventListener("click", () => {
        selectedHistoryIds.clear();
        renderHistory();
      });
      $("histCancelSelectBtn").addEventListener("click", () => {
        historySelectMode = false;
        selectedHistoryIds.clear();
        renderHistory();
      });
      $("histDeleteSelectedBtn").addEventListener("click", () => {
        const toDel = Array.from(selectedHistoryIds);
        historySelectMode = false;
        selectedHistoryIds.clear();
        void deleteHistoryItemsByIds(toDel);
      });
      $("clearAllHistoryBtn").addEventListener("click", () => void clearPersistedHistory());

      $("unpairBtn").addEventListener("click", () => {
        localStorage.removeItem(STORAGE_KEY);
        creds = null;
        if (ws) { try { ws.close(1000, "Unpaired"); } catch {} ws = null; }
        renderViews();
        showToast("Unpaired");
      });

      $("sendTextBtn").addEventListener("click", () => {
        const val = $("textDropInput").value;
        if (!val.trim()) {
          showToast("Type or paste text first");
          return;
        }
        $("textDropInput").value = "";
        void sendTextDrop(val);
      });

      async function smartPasteAndSend() {
        if (!creds) {
          showToast("Pair your phone first");
          return;
        }
        if (!window.isSecureContext || !navigator.clipboard) {
          showToast("Direct clipboard read requires HTTPS — use photo picker or paste text below");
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
            if (pastedFiles.length > 0) {
              await sendFiles(pastedFiles);
              return;
            }
            for (const item of items) {
              if (item.types.includes("text/plain")) {
                const textBlob = await item.getType("text/plain");
                const text = (await textBlob.text()).trim();
                if (text) {
                  await sendTextDrop(text);
                  return;
                }
              }
            }
            showToast("Clipboard has no image or text");
            return;
          } catch (err) {
            if (err && err.name === "NotAllowedError") {
              showToast("Clipboard permission denied — tap Paste when prompted or use picker");
              return;
            }
          }
        }
        if (typeof navigator.clipboard.readText === "function") {
          try {
            const clipText = (await navigator.clipboard.readText() || "").trim();
            if (clipText) {
              await sendTextDrop(clipText);
              return;
            }
            showToast("Clipboard has no text");
            return;
          } catch {}
        }
        showToast("Tap inside the box below to paste text, or use the photo picker");
        $("textDropInput").focus();
      }

      $("smartPasteBtn").addEventListener("click", () => {
        void smartPasteAndSend();
      });

      $("pasteIntoTextBtn").addEventListener("click", async () => {
        const input = $("textDropInput");
        if (!window.isSecureContext || !navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
          showToast("Tap inside the box to paste text");
          input.focus();
          return;
        }
        try {
          const clipText = await navigator.clipboard.readText();
          if (!clipText || !clipText.trim()) {
            showToast("Clipboard has no text");
            input.focus();
            return;
          }
          input.value = clipText;
          input.focus();
          showToast("Pasted into text box");
        } catch (err) {
          if (err && err.name === "NotAllowedError") {
            showToast("Tap Paste when prompted, or paste directly in the box");
          } else {
            showToast("Tap inside the box to paste text");
          }
          input.focus();
        }
      });

      // Snapshot FileList BEFORE resetting input.value (fixes iOS Safari FileList invalidation!)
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

      function handleAppResume() {
        if (!creds) return;
        // Immediately pull any drops missed while iOS suspended the PWA
        void pullRoomHistoryHttp(false);
        if (transportMode !== "cloud") {
          void probeLanHealth(true);
        }
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          connectWs();
        } else if (transportMode !== "cloud") {
          attemptLanPeeringForOnlinePcs();
        }
      }

      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
          handleAppResume();
        }
      });

      window.addEventListener("pageshow", () => {
        handleAppResume();
      });

      window.addEventListener("focus", () => {
        handleAppResume();
      });

      window.addEventListener("online", () => {
        if (creds) {
          void pullRoomHistoryHttp(true);
          if (transportMode !== "cloud") {
            void probeLanHealth(true);
          }
          if (!ws || ws.readyState !== WebSocket.OPEN) connectWs();
          else if (transportMode !== "cloud") {
            closeAllLanPeers();
            attemptLanPeeringForOnlinePcs();
          }
        }
      });

      window.addEventListener("pagehide", () => {
        closeAllLanPeers();
        if (ws) {
          try { ws.close(1000, "pagehide"); } catch {}
          ws = null;
        }
      });

      // Zero-Config Web Push Subscription Management (iOS / iPadOS / Android)
      let pushSubscribed = false;

      function urlBase64ToUint8Array(base64String) {
        const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
        const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
        const rawData = atob(base64);
        const outputArray = new Uint8Array(rawData.length);
        for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
        return outputArray;
      }

      function updatePushToggleUi(state, detail) {
        const btn = $("pushToggleBtn");
        const hint = $("pushStatusHint");
        const iosHint = $("iosPushHomeScreenHint");
        const isStandalone =
          window.navigator.standalone === true ||
          window.matchMedia("(display-mode: standalone)").matches;
        const ua = navigator.userAgent || "";
        const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

        if (iosHint) {
          iosHint.classList.toggle("hidden", !(isIos && !isStandalone));
        }
        if (!btn || !hint) return;

        if (state === "unsupported") {
          btn.disabled = true;
          btn.className = "btn btn-sm";
          btn.textContent = "Unavailable";
          hint.textContent = detail || "Requires Home Screen PWA or Push-capable browser";
        } else if (state === "loading") {
          btn.disabled = true;
          btn.textContent = "Working…";
        } else if (state === "on") {
          pushSubscribed = true;
          btn.disabled = false;
          btn.className = "btn btn-sm";
          btn.textContent = "Disable";
          hint.textContent = detail || "Enabled ✓ — lock-screen alerts active while asleep";
        } else {
          pushSubscribed = false;
          btn.disabled = false;
          btn.className = "btn btn-sm btn-primary";
          btn.textContent = "Enable";
          hint.textContent = detail || "Get notified on your lock screen when drops arrive while asleep";
        }
      }

      async function syncPushSubscriptionState(reuploadIfSubscribed) {
        if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") {
          updatePushToggleUi("unsupported");
          return;
        }
        try {
          const reg = await navigator.serviceWorker.ready;
          const existing = await reg.pushManager.getSubscription();
          if (existing) {
            updatePushToggleUi("on");
            if (reuploadIfSubscribed && creds) {
              void fetch("/api/push/subscribe", {
                method: "POST",
                headers: {
                  Authorization: "Bearer " + creds.token,
                  "X-Room-Id": creds.roomId,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({
                  deviceId: creds.deviceId,
                  deviceName: getDeviceName(),
                  platform: detectPlatform(),
                  role: "mobile",
                  subscription: existing.toJSON(),
                }),
              }).catch(() => {});
            }
          } else {
            updatePushToggleUi("off");
          }
        } catch {
          updatePushToggleUi("off");
        }
      }

      async function togglePushNotifications() {
        if (!creds) {
          showToast("Pair this device first");
          return;
        }
        const isStandalone =
          window.navigator.standalone === true ||
          window.matchMedia("(display-mode: standalone)").matches;
        const ua = navigator.userAgent || "";
        const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
        if (isIos && !isStandalone) {
          updatePushToggleUi("off", "Add ClipDrop to your Home Screen first to enable iOS Push Notifications.");
          showToast("Add ClipDrop to Home Screen first");
          return;
        }
        if (!("serviceWorker" in navigator) || !("PushManager" in window) || typeof Notification === "undefined") {
          updatePushToggleUi("unsupported");
          showToast("Push notifications not supported in this browser");
          return;
        }

        updatePushToggleUi("loading");
        try {
          const reg = await navigator.serviceWorker.ready;
          if (pushSubscribed) {
            const existing = await reg.pushManager.getSubscription();
            if (existing) await existing.unsubscribe();
            await fetch("/api/push/subscribe", {
              method: "POST",
              headers: {
                Authorization: "Bearer " + creds.token,
                "X-Room-Id": creds.roomId,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                deviceId: creds.deviceId,
                deviceName: getDeviceName(),
                platform: detectPlatform(),
                role: "mobile",
                subscription: null,
              }),
            });
            updatePushToggleUi("off");
            showToast("Push notifications disabled");
            return;
          }

          const perm = await Notification.requestPermission();
          if (perm !== "granted") {
            updatePushToggleUi("off", "Permission denied — enable Notifications in device Settings");
            showToast("Notification permission not granted");
            return;
          }

          const keyRes = await fetch("/api/push/vapid-public-key", {
            headers: {
              Authorization: "Bearer " + creds.token,
              "X-Room-Id": creds.roomId,
            },
          });
          const keyData = await keyRes.json();
          if (!keyRes.ok || !keyData.ok || !keyData.publicKey) {
            throw new Error(keyData.error || "Could not fetch VAPID key");
          }

          let sub = await reg.pushManager.getSubscription();
          if (!sub) {
            sub = await reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
            });
          }

          const saveRes = await fetch("/api/push/subscribe", {
            method: "POST",
            headers: {
              Authorization: "Bearer " + creds.token,
              "X-Room-Id": creds.roomId,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              deviceId: creds.deviceId,
              deviceName: getDeviceName(),
              platform: detectPlatform(),
              role: "mobile",
              subscription: sub.toJSON(),
            }),
          });
          if (!saveRes.ok) {
            throw new Error("Could not save push subscription");
          }

          updatePushToggleUi("on");
          showToast("Push notifications enabled ✓");
        } catch (err) {
          updatePushToggleUi("off", err && err.message ? err.message : "Could not enable Push");
          showToast(err && err.message ? err.message : "Push setup failed");
        }
      }

      $("pushToggleBtn").addEventListener("click", () => {
        void togglePushNotifications();
      });

      // System Health Diagnostics (Relay, WS/SQLite diag:ping, IndexedDB, Web Push, Test Push)
      function renderDiagChecks(checks) {
        lastDiagChecks = checks;
        const box = $("diagResultsList");
        const actions = $("diagReportActions");
        if (!box) return;
        box.classList.remove("hidden");
        if (actions) actions.classList.remove("hidden");
        box.innerHTML = "";
        for (const c of checks) {
          const row = document.createElement("div");
          row.className = "diag-row";
          const symbol = c.status === "pass" ? "✓" : c.status === "warn" ? "!" : "✕";
          row.innerHTML =
            '<span class="diag-badge diag-' + c.status + '">' + symbol + "</span>" +
            '<div style="flex:1; min-width:0;">' +
            '<div style="font-weight:600; color:var(--text);">' + escapeHtml(c.name) +
            (c.latencyMs !== undefined ? ' <span class="muted" style="font-weight:500;">(' + c.latencyMs + " ms)</span>" : "") +
            "</div>" +
            '<div class="muted" style="font-size:11.5px; word-break:break-word;">' + escapeHtml(c.detail) + "</div>" +
            "</div>";
          box.appendChild(row);
        }
      }

      function sendWsDiagPing(timeoutMs) {
        return new Promise((resolve, reject) => {
          if (!ws || ws.readyState !== WebSocket.OPEN) {
            reject(new Error("WebSocket not connected"));
            return;
          }
          const ts = Date.now();
          const timer = setTimeout(() => {
            diagPingWaiter = null;
            reject(new Error("Timed out waiting for diag:pong"));
          }, timeoutMs || 4500);
          diagPingWaiter = (pong) => {
            clearTimeout(timer);
            resolve({ ...pong, rttMs: Math.max(1, Date.now() - ts) });
          };
          ws.send(JSON.stringify({ type: "diag:ping", ts }));
        });
      }

      async function runPwaSystemCheck() {
        const btn = $("runSystemCheckBtn");
        if (btn) { btn.disabled = true; btn.textContent = "Checking…"; }
        const checks = [];

        // 1. Cloudflare Relay GET /health
        try {
          const t0 = performance.now();
          const res = await fetch("/health", { cache: "no-store" });
          const rttMs = Math.max(1, Math.round(performance.now() - t0));
          const data = await res.json();
          if (res.ok && data && data.ok) {
            const verMatch = data.version === "${APP_VERSION}";
            checks.push({
              name: "Cloudflare Relay",
              status: verMatch ? "pass" : "warn",
              latencyMs: rttMs,
              detail: verMatch
                ? "Reachable • Worker v" + data.version + " matches PWA"
                : "Reachable • Worker v" + (data.version || "?") + " (PWA v${APP_VERSION} — reload to sync)",
            });
          } else {
            checks.push({ name: "Cloudflare Relay", status: "fail", latencyMs: rttMs, detail: "HTTP " + res.status });
          }
        } catch (err) {
          checks.push({
            name: "Cloudflare Relay",
            status: "fail",
            detail: err && err.message ? err.message : "Could not reach /health",
          });
        }

        // 2. Room WebSocket & SQLite (diag:ping -> diag:pong)
        if (!creds) {
          checks.push({ name: "Room WebSocket & SQLite", status: "warn", detail: "Device not paired to a room yet" });
        } else {
          try {
            const pong = await sendWsDiagPing(4500);
            checks.push({
              name: "Room WebSocket & SQLite",
              status: "pass",
              latencyMs: pong.rttMs,
              detail:
                "Live DO • " +
                pong.historyCount + " cached drops • " +
                pong.knownDevicesCount + " known devices • VAPID " +
                (pong.vapidReady ? "ready" : "on-demand") +
                (pong.lastPushStatus ? " • Last push: " + pong.lastPushStatus : ""),
            });
          } catch (err) {
            checks.push({
              name: "Room WebSocket & SQLite",
              status: "fail",
              detail: err && err.message ? err.message : "WebSocket ping failed",
            });
          }
        }

        // 3. Local IndexedDB Read/Write Check
        try {
          const t0 = performance.now();
          const db = await openHistoryDb();
          if (!db) throw new Error("IndexedDB unavailable");
          const sentinelId = "__clipdrop_diag__";
          await new Promise((resolve, reject) => {
            const tx = db.transaction(HISTORY_STORE_NAME, "readwrite");
            const store = tx.objectStore(HISTORY_STORE_NAME);
            store.put({ id: sentinelId, createdAt: 0, kind: "diag" });
            const getReq = store.get(sentinelId);
            getReq.onsuccess = () => {
              if (!getReq.result || getReq.result.id !== sentinelId) {
                reject(new Error("Read-back mismatch"));
              }
              store.delete(sentinelId);
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error || new Error("IndexedDB transaction error"));
          });
          const rttMs = Math.max(1, Math.round(performance.now() - t0));
          checks.push({
            name: "Local IndexedDB",
            status: "pass",
            latencyMs: rttMs,
            detail: "Read/write OK • " + historyItems.length + " items loaded locally",
          });
        } catch (err) {
          checks.push({
            name: "Local IndexedDB",
            status: "fail",
            detail: err && err.message ? err.message : "IndexedDB read/write failed",
          });
        }

        // 4. Web Push Readiness
        try {
          const isStandalone =
            window.navigator.standalone === true ||
            window.matchMedia("(display-mode: standalone)").matches;
          const ua = navigator.userAgent || "";
          const isIos = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
          const hasSw = "serviceWorker" in navigator;
          const hasPush = "PushManager" in window && typeof Notification !== "undefined";
          const perm = typeof Notification !== "undefined" ? Notification.permission : "unsupported";
          let swActive = false;
          let hasSub = false;
          if (hasSw) {
            const reg = await navigator.serviceWorker.getRegistration();
            swActive = Boolean(reg && reg.active);
            if (reg && hasPush) {
              const sub = await reg.pushManager.getSubscription();
              hasSub = Boolean(sub);
            }
          }

          if (isIos && !isStandalone) {
            checks.push({
              name: "Web Push Readiness",
              status: "warn",
              detail: "Open from Home Screen icon to enable iOS Web Push (SW " + (swActive ? "active" : "inactive") + ")",
            });
          } else if (!hasSw || !hasPush) {
            checks.push({
              name: "Web Push Readiness",
              status: "fail",
              detail: "Push API not supported in this browser",
            });
          } else if (perm === "granted" && swActive && hasSub) {
            checks.push({
              name: "Web Push Readiness",
              status: "pass",
              detail: "Ready • SW active • Permission granted • Subscription saved",
            });
          } else {
            checks.push({
              name: "Web Push Readiness",
              status: "warn",
              detail:
                "SW " + (swActive ? "active" : "pending") +
                " • Permission: " + perm +
                " • Subscribed: " + (hasSub ? "yes" : "no"),
            });
          }
        } catch (err) {
          checks.push({
            name: "Web Push Readiness",
            status: "fail",
            detail: err && err.message ? err.message : "Push check error",
          });
        }

        renderDiagChecks(checks);
        if (btn) { btn.disabled = false; btn.textContent = "Run System Check"; }
      }

      async function sendTestPushCheck() {
        if (!creds) {
          showToast("Pair this device first");
          return;
        }
        const btn = $("sendTestPushBtn");
        if (btn) { btn.disabled = true; btn.textContent = "Sending…"; }
        try {
          const t0 = performance.now();
          const res = await fetch("/api/push/test", {
            method: "POST",
            headers: {
              Authorization: "Bearer " + creds.token,
              "X-Room-Id": creds.roomId,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ deviceId: creds.deviceId }),
          });
          const rttMs = Math.max(1, Math.round(performance.now() - t0));
          const data = await res.json().catch(() => ({}));
          const pushRow = {
            name: "Test Push Delivery",
            status: res.ok && data.ok ? "pass" : "fail",
            latencyMs: rttMs,
            detail: res.ok && data.ok
              ? "Accepted by push service (HTTP " + data.status + ") ✓"
              : (data && data.error) || ("Push failed (HTTP " + res.status + ")"),
          };
          const merged = lastDiagChecks.filter((c) => c.name !== "Test Push Delivery");
          merged.push(pushRow);
          renderDiagChecks(merged);
          showToast(pushRow.status === "pass" ? "Test push sent ✓" : pushRow.detail);
          if (data && data.expired) {
            updatePushToggleUi("off", data.error);
          }
        } catch (err) {
          const msg = err && err.message ? err.message : "Test push network error";
          showToast(msg);
        } finally {
          if (btn) { btn.disabled = false; btn.textContent = "Send Test Push"; }
        }
      }

      function buildRedactedDiagReport() {
        const isStandalone =
          window.navigator.standalone === true ||
          window.matchMedia("(display-mode: standalone)").matches;
        const lines = [
          "ClipDrop Mobile PWA Diagnostic Report",
          "Version: v${APP_VERSION}",
          "Platform: " + detectPlatform() + " (Standalone: " + (isStandalone ? "yes" : "no") + ")",
          "Device: " + getDeviceName(),
          "Relay URL: [REDACTED]",
          "Room / Token: [REDACTED]",
          "Timestamp: " + new Date().toISOString(),
          "---",
        ];
        for (const c of lastDiagChecks) {
          const tag = c.status === "pass" ? "[PASS]" : c.status === "warn" ? "[WARN]" : "[FAIL]";
          const lat = c.latencyMs !== undefined ? " (" + c.latencyMs + " ms)" : "";
          lines.push(tag + " " + c.name + lat + ": " + c.detail);
        }
        return lines.join("\\n");
      }

      async function testLocalWifiConnection() {
        const btn = $("testLocalWifiBtn");
        if (btn) { btn.disabled = true; btn.textContent = "Testing…"; }
        const lanPc = devices.find(
          (d) => d.online !== false && d.role === "desktop" && typeof d.localUrl === "string" && d.localUrl.length > 0,
        );
        let row;
        if (!lanPc || !lanPc.localUrl) {
          row = {
            name: "Local Wi-Fi Direct Ping",
            status: "warn",
            detail: "No online PC is advertising a Local Wi-Fi URL right now (WebRTC state: " + lastRtcStep + ")",
          };
        } else {
          const targetUrl = lanPc.localUrl.replace(/\\/+$/, "") + "/health";
          const t0 = performance.now();
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 2500);
          try {
            const res = await fetch(targetUrl, { cache: "no-store", signal: controller.signal });
            const rttMs = Math.max(1, Math.round(performance.now() - t0));
            if (res.ok) {
              row = {
                name: "Local Wi-Fi Direct Ping",
                status: "pass",
                latencyMs: rttMs,
                detail: "Reachable on LAN (" + lanPc.deviceName + " at " + lanPc.localUrl + ")",
              };
            } else {
              row = {
                name: "Local Wi-Fi Direct Ping",
                status: "warn",
                latencyMs: rttMs,
                detail: "HTTP " + res.status + " from " + lanPc.localUrl,
              };
            }
          } catch (err) {
            const rttMs = Math.max(1, Math.round(performance.now() - t0));
            const errName = (err && err.name) || "Error";
            const errMsg = (err && err.message) || "Fetch failed";
            const tlsNote =
              location.protocol === "https:" && lanPc.localUrl.startsWith("http://")
                ? " (note: https:// page targeting http:// LAN — set Local HTTPS URL in Desktop Settings or use Direct LAN Page)"
                : "";
            row = {
              name: "Local Wi-Fi Direct Ping",
              status: errName === "AbortError" ? "warn" : "fail",
              latencyMs: rttMs,
              detail: errName + ": " + errMsg + " (" + rttMs + "ms, " + targetUrl + ")" + tlsNote,
            };
          } finally {
            clearTimeout(timer);
          }
        }
        const merged = lastDiagChecks.filter((c) => c.name !== "Local Wi-Fi Direct Ping");
        merged.push(row);
        renderDiagChecks(merged);
        showToast(row.status === "pass" ? "Local Wi-Fi reachable ✓" : row.detail);
        if (btn) { btn.disabled = false; btn.textContent = "Test Local Wi-Fi"; }
      }

      $("retryLanBtn").addEventListener("click", async () => {
        lanConsecutiveFailures = 0;
        lanReachState = "unknown";
        lastLanErrorDetail = "";
        updateLanReachDot();
        renderStatusPill();
        showToast("Re-probing Local Wi-Fi…");
        const st = await probeLanHealth(true);
        if (transportMode !== "cloud") attemptLanPeeringForOnlinePcs();
        showToast(st === "reachable" ? "Local Wi-Fi reachable ✓" : (lastLanErrorDetail || "LAN unreachable"));
      });

      ["modeBtnAuto", "modeBtnLocal", "modeBtnCloud"].forEach((id) => {
        const el = $(id);
        if (el) {
          el.addEventListener("click", () => {
            setTransportMode(el.dataset.mode || "auto");
          });
        }
      });
      $("localRetryBtn").addEventListener("click", () => {
        const toRetry = pendingLocalRetryFiles;
        hideLocalModeAlert();
        if (toRetry && toRetry.length > 0) {
          void sendFiles(toRetry, "local");
        } else {
          void probeLanHealth(true);
        }
      });
      $("localSendCloudBtn").addEventListener("click", () => {
        const toSend = pendingLocalRetryFiles;
        hideLocalModeAlert();
        if (toSend && toSend.length > 0) {
          void sendFiles(toSend, "cloud");
        }
      });
      $("localAlertDismissBtn").addEventListener("click", () => {
        pendingLocalRetryFiles = null;
        hideLocalModeAlert();
      });

      $("originalQualityToggleBtn").addEventListener("click", () => {
        const next = !isOriginalQualityEnabled();
        try { localStorage.setItem(ORIGINAL_QUALITY_KEY, next ? "1" : "0"); } catch {}
        syncOriginalQualityUi();
        showToast(next ? "Original Quality (Full Res) ON ✓" : "Cloud compression (> 4 MiB) enabled");
      });

      $("runSystemCheckBtn").addEventListener("click", () => {
        void runPwaSystemCheck();
      });
      $("testLocalWifiBtn").addEventListener("click", () => {
        void testLocalWifiConnection();
      });
      $("sendTestPushBtn").addEventListener("click", () => {
        void sendTestPushCheck();
      });
      $("copyDiagReportBtn").addEventListener("click", () => {
        void copyText(buildRedactedDiagReport(), "Redacted diagnostic report");
      });

      // Register Service Worker for Web Push + Android Share Target
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.register("/sw.js").catch(() => {});
        navigator.serviceWorker.addEventListener("message", (event) => {
          if (event.data && event.data.type === "open_history") {
            activeTab = "history";
            if (settingsOpen) setSettingsOpen(false, false);
            else switchToTab("history");
          }
        });
      }

      // Boot
      syncDeviceNameUI();
      syncOriginalQualityUi();
      syncTransportModeUi();
      setupPlatformInstallUI();
      creds = loadInitialCreds();
      renderViews();
      void restorePersistedHistory();
      void syncPushSubscriptionState(true);
      if (new URLSearchParams(location.search).get("view") === "history") {
        switchToTab("history");
        history.replaceState(null, "", location.pathname);
      }
      if (creds) {
        connectWs();
        void pullRoomHistoryHttp(true);
        void processPendingAndroidShare();
      }
    })();
  </script>
</body>
</html>`;
