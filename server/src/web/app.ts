import type { WebGuiRenderOptions } from "./index";

/**
 * Modern iOS / Material 3 Dark-Mode Mobile PWA Client served at `/app` (and `/app/`).
 * - Omits `black-translucent` & uses `min-height: 100vh` so iOS reserves Dynamic Island cleanly.
 * - Minimalist single-row header (ClipDrop logo + live status pill).
 * - Floating frosted bottom dock (Feed / Devices / Shortcut) + detached circular `+` button.
 * - Slide-up frosted "Send to Workspace" sheet with 1-tap Paste Image (HTTPS) + HTTP paste fallback.
 * - Full-View Photo Mode (fullscreen lightbox with pinch/double-tap zoom, pan, swipe nav/close,
 *   pre-cached Blob Web Share, Copy, and Delete — strictly view-only, no editor).
 * - Devices tab with native iOS green Push Notifications switch, green online dots, + Add Device modal,
 *   and subtle Unpair link.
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
  <meta name="apple-mobile-web-app-title" content="ClipDrop" />
  <link rel="manifest" href="/manifest.webmanifest" />
  <link rel="icon" href="/favicon.ico" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <title>ClipDrop</title>
  <style>
    :root {
      --bg: #0b0f17;
      --card: #131926;
      --surface-2: #1b2436;
      --border: rgba(255, 255, 255, 0.08);
      --border-strong: rgba(255, 255, 255, 0.14);
      --text: #f1f5f9;
      --muted: #8b98b2;
      --accent: #38bdf8;
      --blue: #2563eb;
      --green: #22c55e;
      --amber: #fbbf24;
      --red: #f87171;
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body {
      margin: 0;
      padding: 0;
      background: #0b0f17;
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
      min-height: 100vh;
      overscroll-behavior-y: contain;
    }
    body {
      padding-top: max(10px, env(safe-area-inset-top));
      padding-right: max(14px, env(safe-area-inset-right));
      padding-bottom: calc(96px + env(safe-area-inset-bottom));
      padding-left: max(14px, env(safe-area-inset-left));
    }
    .app {
      max-width: 780px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    /* Minimalist Top Header */
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 2px 4px;
      background: #0b0f17;
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .logo { width: 32px; height: 32px; border-radius: 9px; display: block; box-shadow: 0 2px 10px rgba(56,189,248,0.22); }
    .title { font-size: 18px; font-weight: 700; letter-spacing: -0.025em; }
    .pill {
      display: inline-flex; align-items: center; gap: 6px; padding: 5px 11px; border-radius: 999px;
      font-size: 11.5px; font-weight: 600; border: 1px solid var(--border); background: var(--card); color: var(--muted);
    }
    .pill-green { color: #22c55e; border-color: rgba(34,197,94,0.4); background: rgba(34,197,94,0.14); }
    .pill-amber { color: var(--amber); border-color: rgba(251,191,36,0.38); background: rgba(251,191,36,0.12); }
    .pill-red { color: var(--red); border-color: rgba(248,113,113,0.38); background: rgba(248,113,113,0.12); }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; display: inline-block; flex-shrink: 0; }

    /* Filter Pills Row */
    .filter-bar {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
    }
    .filter-pills {
      display: flex; gap: 6px; overflow-x: auto; scrollbar-width: none; padding: 2px 0;
    }
    .filter-pills::-webkit-scrollbar { display: none; }
    .filter-pill {
      padding: 6px 13px; border-radius: 999px; border: 1px solid var(--border);
      background: var(--card); color: var(--muted); font-size: 12.5px; font-weight: 600;
      cursor: pointer; white-space: nowrap; transition: all 0.15s ease;
    }
    .filter-pill.active {
      background: rgba(56,189,248,0.18); border-color: rgba(56,189,248,0.55); color: var(--accent);
    }

    /* Layered Charcoal Cards */
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 14px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .card h2 { margin: 0; font-size: 14.5px; font-weight: 700; letter-spacing: -0.01em; }
    .muted { color: var(--muted); font-size: 12px; line-height: 1.45; }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .input, select {
      width: 100%; background: #0a0f18; color: var(--text); border: 1px solid var(--border-strong);
      border-radius: 11px; padding: 10px 12px; font-size: 14px; font-family: inherit; outline: none;
    }
    .input:focus, select:focus { border-color: var(--accent); }
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      padding: 10px 14px; border-radius: 11px; border: 1px solid var(--border-strong);
      background: var(--surface-2); color: var(--text); font-size: 13px; font-weight: 600;
      cursor: pointer; text-decoration: none; white-space: nowrap;
    }
    .btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .btn-primary { background: linear-gradient(135deg, #0ea5e9, #2563eb); border-color: rgba(56,189,248,0.65); color: #fff; }
    .btn-danger { background: rgba(248,113,113,0.14); border-color: rgba(248,113,113,0.4); color: #fecaca; }
    .btn-sm { padding: 6px 11px; font-size: 12px; border-radius: 9px; }
    .icon-act {
      width: 32px; height: 32px; border-radius: 9px; border: 1px solid var(--border);
      background: rgba(255,255,255,0.03); color: var(--muted);
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer; text-decoration: none;
    }
    .icon-act:active { background: rgba(56,189,248,0.16); color: var(--accent); }
    .icon-act-danger:active { background: rgba(248,113,113,0.18); color: var(--red); }

    /* Feed Grid & List Views */
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    @media (min-width: 640px) {
      .grid { grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); }
    }
    .feed-list { display: flex; flex-direction: column; gap: 8px; }
    .item-card {
      background: var(--card); border: 1px solid var(--border); border-radius: 16px; overflow: hidden;
      display: flex; flex-direction: column; position: relative;
    }
    .item-card.selected { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
    .item-thumb {
      width: 100%; height: 164px; object-fit: cover; background: #070a11; cursor: pointer; display: block;
    }
    .item-text {
      padding: 12px; background: #0e1420; font-size: 13px; white-space: pre-wrap; word-break: break-word;
      min-height: 92px; max-height: 164px; overflow-y: auto; line-height: 1.45; color: var(--text); text-decoration: none; display: block;
    }
    .item-link-body { color: #7dd3fc; }
    .item-file {
      height: 128px; display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 7px; padding: 12px; background: #0e1420; text-align: center; cursor: pointer;
    }
    .item-meta {
      padding: 9px 10px; display: flex; align-items: center; justify-content: space-between; gap: 6px;
      border-top: 1px solid var(--border);
    }
    .item-info { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
    .item-name { font-size: 12.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .item-sub { font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .item-acts { display: flex; gap: 4px; flex-shrink: 0; }

    /* Horizontal List View Row */
    .list-row {
      background: var(--card); border: 1px solid var(--border); border-radius: 14px;
      padding: 9px 10px; display: flex; align-items: center; gap: 10px; position: relative;
    }
    .list-row.selected { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
    .list-thumb {
      width: 48px; height: 48px; border-radius: 10px; object-fit: cover; background: #0a0f18;
      flex-shrink: 0; cursor: pointer; display: block;
    }
    .list-badge {
      width: 48px; height: 48px; border-radius: 10px; background: #0e1420; border: 1px solid var(--border);
      display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; cursor: pointer;
      color: var(--accent); text-decoration: none;
    }
    .list-main {
      min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px;
      text-decoration: none; color: inherit; cursor: pointer;
    }
    .list-title {
      font-size: 13px; font-weight: 600; color: var(--text);
      word-break: break-word; line-height: 1.3;
      display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
    }
    .list-title-link { color: #7dd3fc; }
    .list-sub { font-size: 11px; color: var(--muted); }

    /* In-App File / PDF Viewer Modal */
    .file-viewer {
      position: fixed; inset: 0; z-index: 1000;
      background: #0b0f17;
      display: flex; flex-direction: column;
    }
    .fv-topbar {
      padding: max(12px, env(safe-area-inset-top)) max(12px, env(safe-area-inset-right)) 10px max(12px, env(safe-area-inset-left));
      background: #131926; border-bottom: 1px solid var(--border-strong);
      display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-shrink: 0;
    }
    .fv-title-wrap { min-width: 0; flex: 1; text-align: center; }
    .fv-name { font-size: 13px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fv-size { font-size: 11px; color: var(--muted); }
    .fv-body {
      flex: 1; min-height: 0; display: flex; flex-direction: column;
      padding-bottom: env(safe-area-inset-bottom, 0px);
      background: #0b0f17;
    }
    .fv-frame {
      flex: 1; width: 100%; height: 100%; border: none; background: #fff;
    }
    .fv-fallback {
      flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 12px; padding: 24px; text-align: center;
    }

    /* Floating Frosted Bottom Dock + Detached + Button */
    .dock-wrap {
      position: fixed;
      left: max(14px, env(safe-area-inset-left));
      right: max(14px, env(safe-area-inset-right));
      bottom: max(14px, env(safe-area-inset-bottom));
      z-index: 90;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 12px;
      pointer-events: none;
    }
    .dock-capsule {
      pointer-events: auto;
      display: grid;
      grid-template-columns: repeat(3, minmax(76px, 1fr));
      gap: 4px;
      padding: 6px;
      border-radius: 999px;
      background: rgba(19, 25, 38, 0.78);
      border: 1px solid rgba(255, 255, 255, 0.1);
      backdrop-filter: blur(20px);
      -webkit-backdrop-filter: blur(20px);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
    }
    .dock-tab {
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
      padding: 6px 12px; border-radius: 999px; border: none; background: transparent;
      color: var(--muted); font-size: 10.5px; font-weight: 600; cursor: pointer;
      transition: background 0.15s ease, color 0.15s ease;
    }
    .dock-tab.active {
      background: rgba(56, 189, 248, 0.18);
      color: var(--accent);
    }
    .fab-plus {
      pointer-events: auto;
      width: 56px; height: 56px; border-radius: 50%; border: 1px solid rgba(125,211,252,0.55);
      background: linear-gradient(135deg, #38bdf8, #2563eb);
      color: #fff; display: inline-flex; align-items: center; justify-content: center;
      cursor: pointer; flex-shrink: 0;
      box-shadow: 0 8px 26px rgba(14, 165, 233, 0.5), 0 0 18px rgba(56, 189, 248, 0.35);
      transition: transform 0.12s ease;
    }
    .fab-plus:active { transform: scale(0.94); }

    /* Slide-Up "Send to Workspace" Bottom Sheet */
    .sheet-backdrop {
      position: fixed; inset: 0; z-index: 200;
      background: rgba(3, 6, 12, 0.68);
      backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
      display: flex; align-items: flex-end; justify-content: center;
    }
    .sheet {
      width: 100%; max-width: 540px;
      background: rgba(19, 25, 38, 0.94);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-bottom: none;
      border-radius: 24px 24px 0 0;
      padding: 10px 16px max(20px, env(safe-area-inset-bottom));
      backdrop-filter: blur(24px); -webkit-backdrop-filter: blur(24px);
      display: flex; flex-direction: column; gap: 12px;
      box-shadow: 0 -16px 40px rgba(0, 0, 0, 0.6);
      transform: translateY(0); transition: transform 0.2s ease;
    }
    .sheet-handle {
      width: 40px; height: 4px; border-radius: 999px; background: rgba(255,255,255,0.22);
      margin: 0 auto 2px;
    }
    .sheet-tile-primary {
      width: 100%; padding: 15px 16px; border-radius: 16px;
      border: 1px solid rgba(56,189,248,0.55);
      background: linear-gradient(135deg, rgba(14,165,233,0.28), rgba(37,99,235,0.28));
      color: #e0f2fe; font-size: 14.5px; font-weight: 700;
      display: flex; align-items: center; justify-content: center; gap: 10px; cursor: pointer;
    }
    .sheet-tiles { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .sheet-tile {
      padding: 15px 12px; border-radius: 16px; border: 1px solid var(--border-strong);
      background: rgba(255,255,255,0.04); color: var(--text);
      font-size: 13.5px; font-weight: 600;
      display: flex; flex-direction: column; align-items: center; gap: 7px; cursor: pointer;
    }
    .sheet-tile:active { background: rgba(56,189,248,0.14); border-color: rgba(56,189,248,0.5); }
    .paste-box {
      min-height: 46px; padding: 11px 12px; border-radius: 12px;
      border: 1.5px dashed rgba(56,189,248,0.55); background: rgba(14,165,233,0.08);
      color: var(--accent); font-size: 12.5px; text-align: center; outline: none;
    }
    .paste-box:empty::before { content: attr(data-placeholder); color: var(--muted); }
    .send-input-wrap {
      display: flex; align-items: center; gap: 8px;
      background: #0a0f18; border: 1px solid var(--border-strong); border-radius: 999px;
      padding: 5px 6px 5px 14px;
    }
    .send-input-wrap input {
      flex: 1; background: transparent; border: none; color: var(--text); font-size: 14px; outline: none;
    }
    .send-arrow-btn {
      width: 36px; height: 36px; border-radius: 50%; border: none;
      background: linear-gradient(135deg, #0ea5e9, #2563eb); color: #fff;
      display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0;
    }

    /* Native iOS Switch (Push Notifications) */
    .ios-switch {
      position: relative; display: inline-block; width: 48px; height: 28px; flex-shrink: 0;
    }
    .ios-switch input { opacity: 0; width: 0; height: 0; }
    .ios-slider {
      position: absolute; inset: 0; border-radius: 999px; cursor: pointer;
      background: #334155; transition: background 0.2s ease;
    }
    .ios-slider::before {
      content: ""; position: absolute; width: 22px; height: 22px; left: 3px; top: 3px;
      border-radius: 50%; background: #fff; box-shadow: 0 2px 5px rgba(0,0,0,0.35);
      transition: transform 0.2s ease;
    }
    .ios-switch input:checked + .ios-slider { background: #22c55e; }
    .ios-switch input:checked + .ios-slider::before { transform: translateX(20px); }

    /* Devices List & Green Online Dots */
    .table-row {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 11px 12px; border-radius: 13px; background: #0e1420; border: 1px solid var(--border);
    }
    .status-line { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; margin-top: 2px; }
    .status-online { color: #22c55e; font-weight: 600; }
    .status-offline { color: var(--muted); }
    .status-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; flex-shrink: 0; }
    .status-dot-online { background: #22c55e; box-shadow: 0 0 8px rgba(34,197,94,0.65); }
    .status-dot-offline { background: #64748b; }
    .code-box {
      background: #080c14; border: 1px solid var(--border); border-radius: 10px; padding: 9px 11px;
      font-family: Consolas, "Cascadia Code", monospace; font-size: 11.5px; color: #7dd3fc;
      word-break: break-all; user-select: all;
    }
    .unpair-link {
      background: transparent; border: none; color: var(--red); font-size: 12.5px; font-weight: 600;
      cursor: pointer; padding: 8px 12px; align-self: center; opacity: 0.85;
    }

    /* Floating In-App Arrival Pill */
    .arrival-pill {
      position: fixed;
      top: max(12px, env(safe-area-inset-top));
      left: 50%; transform: translateX(-50%);
      z-index: 300;
      max-width: calc(100vw - 28px);
      display: flex; align-items: center; gap: 10px;
      padding: 8px 12px 8px 9px; border-radius: 999px;
      background: rgba(19, 25, 38, 0.88);
      border: 1px solid rgba(56, 189, 248, 0.5);
      backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.6);
      cursor: pointer;
    }
    .arrival-thumb {
      width: 32px; height: 32px; border-radius: 50%; object-fit: cover; background: #0a0f18; flex-shrink: 0;
    }

    /* Full-View Photo Mode (Fullscreen Lightbox — View Only, NO Editor) */
    .viewer {
      position: fixed; inset: 0; z-index: 1000;
      background: #000;
      display: flex; flex-direction: column;
      touch-action: none;
      user-select: none;
    }
    .viewer-hud-top {
      position: absolute; top: 0; left: 0; right: 0; z-index: 10;
      padding: max(12px, env(safe-area-inset-top)) max(14px, env(safe-area-inset-right)) 12px max(14px, env(safe-area-inset-left));
      background: linear-gradient(to bottom, rgba(0,0,0,0.82), rgba(0,0,0,0));
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      transition: opacity 0.2s ease;
    }
    .viewer-hud-bottom {
      position: absolute; bottom: 0; left: 0; right: 0; z-index: 10;
      padding: 12px max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
      display: flex; justify-content: center;
      transition: opacity 0.2s ease;
    }
    .viewer.hud-hidden .viewer-hud-top,
    .viewer.hud-hidden .viewer-hud-bottom { opacity: 0; pointer-events: none; }
    .viewer-bar-glass {
      display: flex; align-items: center; gap: 10px;
      padding: 8px 14px; border-radius: 999px;
      background: rgba(19, 25, 38, 0.78);
      border: 1px solid rgba(255, 255, 255, 0.14);
      backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px);
    }
    .viewer-btn {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 8px 14px; border-radius: 999px; border: none;
      background: rgba(255,255,255,0.08); color: #f8fafc;
      font-size: 13px; font-weight: 600; cursor: pointer; text-decoration: none;
    }
    .viewer-btn-primary { background: linear-gradient(135deg, #0ea5e9, #2563eb); color: #fff; }
    .viewer-btn-danger { background: rgba(248,113,113,0.2); color: #fecaca; }
    .viewer-stage {
      flex: 1; width: 100%; height: 100%;
      display: flex; align-items: center; justify-content: center;
      overflow: hidden; position: relative;
    }
    .viewer-stage img {
      max-width: 100%; max-height: 100%; object-fit: contain;
      transform-origin: center center;
      will-change: transform;
      pointer-events: none;
    }

    /* Modal (Add Device QR/PIN) */
    .modal-backdrop {
      position: fixed; inset: 0; z-index: 250;
      background: rgba(3, 6, 12, 0.74);
      backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
      display: flex; align-items: center; justify-content: center; padding: 16px;
    }
    .modal {
      width: 100%; max-width: 440px; max-height: 88vh; overflow-y: auto;
      background: var(--card); border: 1px solid var(--border-strong); border-radius: 20px;
      padding: 16px; display: flex; flex-direction: column; gap: 12px;
    }

    .auth-wrap { max-width: 420px; margin: 18px auto; width: 100%; display: flex; flex-direction: column; gap: 12px; }
    .toast {
      position: fixed; bottom: calc(88px + env(safe-area-inset-bottom)); left: 50%; transform: translateX(-50%); z-index: 1200;
      background: rgba(23, 32, 51, 0.94); color: #f1f5f9; border: 1px solid rgba(56,189,248,0.5);
      padding: 8px 16px; border-radius: 999px; font-size: 12.5px; font-weight: 600;
      box-shadow: 0 10px 28px rgba(0,0,0,0.55); max-width: calc(100vw - 28px); text-align: center;
      backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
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

    <!-- Offline / Reconnecting Banner -->
    <div id="offlineBanner" class="card hidden" style="flex-direction:row; align-items:center; justify-content:space-between; padding:10px 12px; background:rgba(251,191,36,0.10); border-color:rgba(251,191,36,0.35);">
      <div>
        <div style="font-weight:700; font-size:12.5px; color:#fde68a;">Reconnecting…</div>
        <div class="muted">Showing cached items until your ClipDrop hub is reachable.</div>
      </div>
      <button id="retryWsBtn" class="btn btn-sm" type="button">Retry</button>
    </div>

    <!-- PAIR OR LOGIN VIEW -->
    <section id="authView" class="auth-wrap hidden">
      <div class="card">
        <h2>Pair This Device with 6-Char PIN</h2>
        <p class="muted" style="margin:0;">Enter the 6-character PIN from ClipDrop Desktop or Admin, or scan the QR code.</p>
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

    <!-- AUTHENTICATED MOBILE WORKSPACE -->
    <div id="mainView" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
      <!-- FEED TAB -->
      <section id="tab-feed" style="display:flex; flex-direction:column; gap:12px;">
        <div class="filter-bar">
          <div class="filter-pills">
            <button class="filter-pill active" data-filter="all" type="button">All</button>
            <button class="filter-pill" data-filter="photos" type="button">Photos</button>
            <button class="filter-pill" data-filter="links" type="button">Links</button>
            <button class="filter-pill" data-filter="files" type="button">Files</button>
          </div>
          <div class="row" style="gap:6px; flex-wrap:nowrap;">
            <button id="viewModeBtn" class="icon-act" type="button" title="Switch List / Boxes View" aria-label="Switch List / Boxes View"></button>
            <button id="selectToggleBtn" class="btn btn-sm" type="button">Select</button>
            <button id="bulkDeleteBtn" class="btn btn-sm btn-danger hidden" type="button" disabled>Delete (0)</button>
          </div>
        </div>

        <div id="uploadStatus" class="card hidden" style="padding:10px 12px; color:var(--accent); font-size:12.5px; font-weight:600;"></div>
        <div id="feedEmpty" class="card muted" style="text-align:center; padding:32px 16px;">
          No items yet — tap the blue <strong>+</strong> button below to send a photo, file, or link.
        </div>
        <div id="feedGrid" class="grid"></div>
      </section>

      <!-- DEVICES TAB -->
      <section id="tab-devices" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
        <div class="card">
          <div class="row" style="justify-content:space-between; flex-wrap:nowrap;">
            <div style="min-width:0;">
              <h2 style="margin-bottom:2px;">Push Notifications</h2>
              <div id="pushHint" class="muted">Alert when files arrive</div>
            </div>
            <label class="ios-switch" aria-label="Enable Push Notifications">
              <input id="pushToggleInput" type="checkbox" />
              <span class="ios-slider"></span>
            </label>
          </div>
        </div>

        <div class="card">
          <h2>Paired Devices</h2>
          <div id="devicesList" style="display:flex; flex-direction:column; gap:8px;"></div>
          <button id="openAddDeviceBtn" class="btn" type="button" style="width:100%; margin-top:4px;">+ Add Device</button>
        </div>

        <button id="unpairDeviceBtn" class="unpair-link" type="button">Unpair This Device</button>
      </section>

      <!-- SHORTCUT TAB -->
      <section id="tab-shortcut" class="hidden" style="display:flex; flex-direction:column; gap:12px;">
        <div class="card">
          <h2>iOS Share Sheet Shortcut (2 Steps)</h2>
          <p class="muted" style="margin:0;">Send full-resolution photos, screenshots, or files from anywhere in iOS directly to ClipDrop.</p>
          <div class="muted">1. Copy your personal Shortcut Endpoint:</div>
          <div id="shortcutEndpointBox" class="code-box">Pair a device to generate your Shortcut endpoint</div>
          <div class="row">
            <button id="copyShortcutBtn" class="btn btn-primary btn-sm" type="button">1. Copy Shortcut Endpoint</button>
            <a class="btn btn-sm" href="${escapeAttr(opts.appleShortcutUrl)}" target="_blank" rel="noopener noreferrer">2. Install Apple Shortcut ↗</a>
          </div>
          <ul class="muted" style="margin:4px 0 0 18px; padding:0; line-height:1.55;">
            <li>Paste the copied URL when Shortcuts asks during setup.</li>
            <li>Tap <strong>Always Allow</strong> on your first share (and keep Local Network enabled on LAN).</li>
            <li>For large camera shots, enable <strong>Settings → Shortcuts → Advanced → Allow Sharing Large Amounts of Data</strong>.</li>
          </ul>
        </div>
      </section>
    </div>
  </div>

  <!-- Floating Frosted Bottom Dock + Detached Circular + Action Button -->
  <div id="dockWrap" class="dock-wrap hidden">
    <nav class="dock-capsule" aria-label="Main navigation">
      <button class="dock-tab active" data-tab="feed" type="button">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" />
          <rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" />
        </svg>
        <span>Feed</span>
      </button>
      <button class="dock-tab" data-tab="devices" type="button">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect x="5" y="2" width="14" height="20" rx="2" /><line x1="12" y1="18" x2="12.01" y2="18" />
        </svg>
        <span>Devices</span>
      </button>
      <button class="dock-tab" data-tab="shortcut" type="button">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
        </svg>
        <span>Shortcut</span>
      </button>
    </nav>
    <button id="fabPlusBtn" class="fab-plus" type="button" aria-label="Send to Workspace">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
        <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
      </svg>
    </button>
  </div>

  <!-- Slide-Up "Send to Workspace" Bottom Sheet -->
  <div id="sendSheetBackdrop" class="sheet-backdrop hidden">
    <div id="sendSheet" class="sheet">
      <div class="sheet-handle"></div>
      <div style="display:flex; align-items:center; justify-content:space-between;">
        <strong style="font-size:15px;">Send to Workspace</strong>
        <button id="closeSendSheetBtn" class="icon-act" type="button" aria-label="Close">✕</button>
      </div>

      <input id="photoPicker" type="file" accept="image/*" multiple class="hidden" />
      <input id="filePicker" type="file" accept="*/*" multiple class="hidden" />

      <div style="display:flex; flex-direction:column; gap:5px;">
        <div class="muted" style="font-size:11.5px; font-weight:600;">Send to:</div>
        <div id="sendTargetChips" class="filter-pills"></div>
      </div>

      <button id="pasteImageTile" class="sheet-tile-primary" type="button">
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
          <rect x="8" y="2" width="8" height="4" rx="1" />
        </svg>
        Paste Image
      </button>

      <div id="httpPasteWrap" class="hidden" style="display:flex; flex-direction:column; gap:5px;">
        <div
          id="httpPasteBox"
          class="paste-box"
          contenteditable="true"
          inputmode="none"
          data-placeholder="Tap & Hold → Paste Photo Here"
        ></div>
        <div class="muted" style="font-size:11px; text-align:center;">
          Tip: Open ClipDrop over HTTPS (Tailscale Serve) to enable instant 1-tap paste.
        </div>
      </div>

      <div class="sheet-tiles">
        <button id="pickPhotosTile" class="sheet-tile" type="button">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" />
          </svg>
          <span>Photos</span>
        </button>
        <button id="pickFilesTile" class="sheet-tile" type="button">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" />
          </svg>
          <span>Files</span>
        </button>
      </div>

      <div class="send-input-wrap">
        <input id="textInput" type="text" placeholder="Send link or note..." />
        <button id="sendTextBtn" class="send-arrow-btn" type="button" aria-label="Send text">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
            <line x1="12" y1="19" x2="12" y2="5" /><polyline points="5 12 12 5 19 12" />
          </svg>
        </button>
      </div>
    </div>
  </div>

  <!-- + Add Device Modal -->
  <div id="addDeviceModal" class="modal-backdrop hidden">
    <div class="modal">
      <div class="row" style="justify-content:space-between;">
        <strong style="font-size:15px;">+ Add Device</strong>
        <button id="closeAddDeviceBtn" class="icon-act" type="button">✕</button>
      </div>
      <input id="newDeviceName" class="input" type="text" placeholder="Device name (e.g. iPad, Laptop)" />
      <select id="newDeviceType">
        <option value="iphone">iPhone / iPad</option>
        <option value="desktop">Windows PC</option>
        <option value="android">Android</option>
        <option value="browser">Browser</option>
        <option value="shortcut">Apple Shortcut</option>
      </select>
      <button id="addDeviceSubmitBtn" class="btn btn-primary" type="button">Generate QR &amp; 6-Char PIN</button>

      <div id="pairResultBox" class="hidden" style="display:flex; flex-direction:column; gap:9px; padding-top:8px; border-top:1px solid var(--border);">
        <div style="display:flex; justify-content:center;">
          <img id="pairQrImg" src="" alt="QR Code" style="width:176px; height:176px; border-radius:12px; background:#fff; padding:6px;" />
        </div>
        <div id="pairPinDisplay" class="code-box" style="font-size:21px; letter-spacing:0.25em; font-weight:700; text-align:center;"></div>
        <div id="pairPwaLink" class="code-box"></div>
        <div class="row">
          <button id="copyPairPinBtn" class="btn btn-sm" type="button" style="flex:1;">Copy PIN</button>
          <button id="copyPairShortcutBtn" class="btn btn-primary btn-sm" type="button" style="flex:1;">Copy Shortcut URL</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Floating In-App Arrival Pill -->
  <div id="arrivalPill" class="arrival-pill hidden" role="button" tabindex="0">
    <img id="arrivalThumb" class="arrival-thumb hidden" src="" alt="" />
    <div style="min-width:0;">
      <div id="arrivalTitle" style="font-size:12.5px; font-weight:700; color:#f1f5f9; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">New item</div>
      <div id="arrivalSub" style="font-size:11px; color:#7dd3fc; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">Tap to view</div>
    </div>
  </div>

  <!-- Full-View Photo Mode (Fullscreen Lightbox — View Only, NO Editor) -->
  <div id="photoViewer" class="viewer hidden">
    <div class="viewer-hud-top">
      <div style="min-width:0; flex:1;">
        <div id="pvName" style="font-size:13.5px; font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;"></div>
        <div id="pvMeta" style="font-size:11.5px; color:#cbd5e1;"></div>
      </div>
      <div class="row" style="gap:8px; flex-wrap:nowrap;">
        <span id="pvIndex" class="pill" style="background:rgba(0,0,0,0.55); border-color:rgba(255,255,255,0.2); color:#fff;">1 / 1</span>
        <button id="pvCloseBtn" class="viewer-btn" type="button" style="padding:8px 11px;">✕</button>
      </div>
    </div>
    <div id="pvStage" class="viewer-stage">
      <img id="pvImg" src="" alt="Full resolution preview" />
    </div>
    <div class="viewer-hud-bottom">
      <div class="viewer-bar-glass">
        <button id="pvShareBtn" class="viewer-btn viewer-btn-primary" type="button">Share / Save</button>
        <button id="pvCopyBtn" class="viewer-btn" type="button">Copy</button>
        <button id="pvDeleteBtn" class="viewer-btn viewer-btn-danger" type="button">Delete</button>
      </div>
    </div>
  </div>

  <!-- In-App File / PDF Viewer Modal (Prevents iOS Standalone PDF Trap) -->
  <div id="fileViewer" class="file-viewer hidden">
    <div class="fv-topbar">
      <button id="fvCloseBtn" class="btn btn-sm" type="button">✕ Close</button>
      <div class="fv-title-wrap">
        <div id="fvName" class="fv-name"></div>
        <div id="fvSize" class="fv-size"></div>
      </div>
      <div class="row" style="gap:6px; flex-wrap:nowrap;">
        <button id="fvShareBtn" class="btn btn-primary btn-sm" type="button">Save / Share</button>
        <a id="fvExternalBtn" class="icon-act" href="#" target="_blank" rel="noopener noreferrer" title="Open in Browser">↗</a>
      </div>
    </div>
    <div id="fvBody" class="fv-body">
      <iframe id="fvFrame" class="fv-frame hidden" title="File preview"></iframe>
      <div id="fvFallback" class="fv-fallback hidden">
        <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="1.7"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
        <strong id="fvFallbackName" style="font-size:14px; word-break:break-all;"></strong>
        <div id="fvFallbackNote" class="muted">Tap Save / Share or Open External (↗) above to save this file.</div>
      </div>
    </div>
  </div>

  <!-- Manual Copy Fallback Sheet (only if both clipboard API and execCommand fail) -->
  <div id="copyFallbackModal" class="modal-backdrop hidden">
    <div class="modal">
      <div class="row" style="justify-content:space-between;">
        <strong style="font-size:14.5px;">Tap Copy</strong>
        <button id="closeCopyFallbackBtn" class="icon-act" type="button">✕</button>
      </div>
      <textarea id="copyFallbackText" class="input" rows="4" readonly style="font-size:14px;"></textarea>
      <button id="copyFallbackSelectBtn" class="btn btn-primary btn-sm" type="button">Select All</button>
    </div>
  </div>

  <div id="toast" class="toast hidden"></div>

  <script>
    (() => {
      const SERVER_VERSION = ${versionJson};
      const APPLE_SHORTCUT_URL = ${shortcutInstallJson};
      const INITIAL_ORIGIN = ${publicOriginJson};
      const CACHE_KEY = "clipdrop_pwa_history_cache_v3";
      const SHORTCUT_KEY = "clipdrop_pwa_shortcut_url_v3";
      let lastSeq = 0;

      function getLastSeqStorageKey() {
        const devPart = me?.device?.id || me?.user?.id || "anon";
        return "clipdrop_pwa_last_seq_v1:" + location.host + ":" + devPart;
      }

      function loadStoredLastSeq() {
        try {
          const n = Number(localStorage.getItem(getLastSeqStorageKey()) || "0");
          return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
        } catch {
          return 0;
        }
      }

      function persistLastSeq(seq) {
        if (!Number.isFinite(seq) || seq < 0) return;
        const next = Math.max(lastSeq, Math.floor(seq));
        lastSeq = next;
        try { localStorage.setItem(getLastSeqStorageKey(), String(next)); } catch {}
      }

      function sendAck(upToSeq, itemIds) {
        if (Number.isFinite(upToSeq) && upToSeq >= 0) persistLastSeq(upToSeq);
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: "ack", upToSeq: lastSeq, itemIds }));
            return;
          } catch {}
        }
        fetch("/api/history/ack", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ upToSeq: lastSeq, itemIds }),
        }).catch(() => {});
      }

      function showGroupedArrivalPill(missed) {
        if (!Array.isArray(missed) || missed.length === 0) return;
        if (missed.length === 1) {
          showArrivalPill(missed[0]);
          return;
        }
        const newest = missed[missed.length - 1];
        lastArrivalItem = newest;
        $("arrivalTitle").textContent = missed.length + " new items while away";
        $("arrivalSub").textContent = "Latest from " + (newest.fromDeviceName || "another device");
        const th = $("arrivalThumb");
        if (newest.kind === "image" && (newest.thumbUrl || newest.fileUrl)) {
          th.src = newest.thumbUrl || newest.fileUrl;
          th.classList.remove("hidden");
        } else {
          th.classList.add("hidden");
        }
        $("arrivalPill").classList.remove("hidden");
        unreadCount += missed.length;
        if (typeof navigator.setAppBadge === "function") navigator.setAppBadge(unreadCount).catch(() => {});
        clearTimeout(arrivalTimer);
        arrivalTimer = setTimeout(() => $("arrivalPill").classList.add("hidden"), 6000);
      }

      const $ = (id) => document.getElementById(id);
      let me = null;
      let items = [];
      let devices = [];
      let activeFilter = "all";
      let selectedTargetIds = new Set(); // empty = All Devices
      let feedViewMode = "list";
      try {
        const savedView = localStorage.getItem("clipdrop_feed_view");
        if (savedView === "grid" || savedView === "list") feedViewMode = savedView;
      } catch {}
      let selectMode = false;
      let selectedIds = new Set();
      let ws = null;
      let reconnectTimer = null;
      let reconnectAttempt = 0;
      let toastTimer = null;
      let arrivalTimer = null;
      let lastArrivalItem = null;
      let unreadCount = 0;
      let lastPairShortcut = "";
      let swRegistration = null;

      // In-App File / PDF Viewer state
      let fvItem = null;
      let fvBlob = null;
      let fvFileObj = null;
      let fvObjectUrl = null;

      // Full-View Photo Mode state
      let viewerPhotos = [];
      let viewerIdx = -1;
      let viewerBlob = null;
      let viewerObjectUrl = null;
      let pvScale = 1;
      let pvTx = 0;
      let pvTy = 0;
      let lastTapTs = 0;
      let singleTapTimer = null;

      function showToast(msg) {
        const el = $("toast");
        el.textContent = msg;
        el.classList.remove("hidden");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.add("hidden"), 2500);
      }

      function clearAppBadge() {
        unreadCount = 0;
        if (typeof navigator.clearAppBadge === "function") navigator.clearAppBadge().catch(() => {});
      }

      function formatBytes(n) {
        if (!n || n < 1024) return (n || 0) + " B";
        if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
        if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(2) + " MB";
        return (n / (1024 * 1024 * 1024)).toFixed(2) + " GB";
      }

      function timeAgo(ts) {
        const diff = Math.max(0, Math.floor((Date.now() - (ts || Date.now())) / 1000));
        if (diff < 60) return "Just now";
        if (diff < 3600) return Math.floor(diff / 60) + "m ago";
        if (diff < 86400) return Math.floor(diff / 3600) + "h ago";
        return Math.floor(diff / 86400) + "d ago";
      }

      function setConn(tone, text) {
        $("connPill").className = "pill pill-" + tone;
        $("connText").textContent = text;
        $("offlineBanner").classList.toggle("hidden", tone === "green" || !me);
      }

      /**
       * Detects explicit http(s):// URLs AND bare domains like vg.no, www.vg.no, example.com/path.
       * Normalizes bare domains to https://<text>. Returns null if text is not a single URL.
       */
      function normalizeExternalUrl(raw) {
        const text = String(raw || "").trim();
        if (!text || /\\s/.test(text) || text.length > 2048) return null;
        if (/^https?:\\/\\/[^\\s/$.?#].[^\\s]*$/i.test(text)) {
          try {
            const u = new URL(text);
            if (u.protocol === "http:" || u.protocol === "https:") return u.toString();
          } catch {}
          return null;
        }
        if (/^(?:www\\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\\.[a-z]{2,24}(?::\\d{1,5})?(?:\\/[^\\s]*)?$/i.test(text)) {
          try {
            return new URL("https://" + text).toString();
          } catch {}
        }
        return null;
      }

      function execCommandCopyIos(text) {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("contenteditable", "true");
        ta.readOnly = false;
        ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px;width:2em;height:2em;padding:0;border:none;outline:none;";
        document.body.appendChild(ta);
        let ok = false;
        try {
          ta.focus({ preventScroll: true });
          const range = document.createRange();
          range.selectNodeContents(ta);
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(range);
          }
          ta.setSelectionRange(0, text.length);
          ok = document.execCommand("copy");
        } catch {
          ok = false;
        } finally {
          ta.remove();
        }
        return ok;
      }

      function openCopyFallbackSheet(text) {
        const ta = $("copyFallbackText");
        ta.value = text;
        $("copyFallbackModal").classList.remove("hidden");
        setTimeout(() => {
          ta.focus();
          ta.select();
          ta.setSelectionRange(0, text.length);
        }, 40);
      }

      /**
       * Invoked SYNCHRONOUSLY inside tap handlers (never after an await) so iOS Safari
       * and standalone PWAs accept clipboard writes on both HTTPS and plain HTTP.
       */
      function copyTextReliable(raw, label) {
        const text = String(raw || "");
        if (!text) return;
        const okMsg = (label || "Copied") + " ✓";
        if (window.isSecureContext && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          navigator.clipboard.writeText(text).then(
            () => showToast(okMsg),
            () => {
              if (execCommandCopyIos(text)) showToast(okMsg);
              else openCopyFallbackSheet(text);
            }
          );
          return;
        }
        if (execCommandCopyIos(text)) {
          showToast(okMsg);
        } else {
          openCopyFallbackSheet(text);
        }
      }

      function copyText(str, label) {
        copyTextReliable(str, label);
      }

      function urlBase64ToUint8Array(base64String) {
        const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
        const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
        const rawData = atob(base64);
        const out = new Uint8Array(rawData.length);
        for (let i = 0; i < rawData.length; i++) out[i] = rawData.charCodeAt(i);
        return out;
      }

      function isIosDevice() {
        return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
          (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      }

      function isStandalonePwa() {
        return Boolean(window.matchMedia?.("(display-mode: standalone)")?.matches || navigator.standalone);
      }

      function getFilteredItems() {
        if (activeFilter === "photos") return items.filter((it) => it.kind === "image");
        if (activeFilter === "links") return items.filter((it) => it.kind === "text");
        if (activeFilter === "files") return items.filter((it) => it.kind === "file");
        return items;
      }

      function showArrivalPill(item) {
        lastArrivalItem = item;
        const kindLabel = item.kind === "image" ? "photo" : item.kind === "text" ? "link/note" : "file";
        $("arrivalTitle").textContent = "New " + kindLabel + " from " + (item.fromDeviceName || "another device");
        $("arrivalSub").textContent = item.kind === "text" ? (item.textContent || "").slice(0, 48) : (item.filename || "Tap to view");
        const th = $("arrivalThumb");
        if (item.kind === "image" && (item.thumbUrl || item.fileUrl)) {
          th.src = item.thumbUrl || item.fileUrl;
          th.classList.remove("hidden");
        } else {
          th.classList.add("hidden");
        }
        $("arrivalPill").classList.remove("hidden");
        unreadCount += 1;
        if (typeof navigator.setAppBadge === "function") navigator.setAppBadge(unreadCount).catch(() => {});
        clearTimeout(arrivalTimer);
        arrivalTimer = setTimeout(() => $("arrivalPill").classList.add("hidden"), 5500);
      }

      async function refreshPushUi() {
        const toggle = $("pushToggleInput");
        const hint = $("pushHint");
        const iosNeedsInstall = isIosDevice() && !isStandalonePwa();

        if (!window.isSecureContext || !("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
          toggle.checked = false;
          hint.textContent = "HTTPS (Tailscale Serve) + Add to Home Screen enables lock-screen push.";
          return;
        }
        if (iosNeedsInstall) {
          toggle.checked = false;
          hint.textContent = "On iOS, HTTPS (Tailscale Serve) + Add to Home Screen enables lock-screen push.";
          return;
        }
        try {
          const reg = swRegistration || (await navigator.serviceWorker.ready);
          const sub = await reg.pushManager.getSubscription();
          toggle.checked = Boolean(sub && Notification.permission === "granted");
          hint.textContent = toggle.checked
            ? "Alerts active for incoming files"
            : Notification.permission === "denied"
              ? "Blocked in iOS / browser Settings"
              : "Alert when files arrive";
        } catch {
          toggle.checked = false;
        }
      }

      function generateClientThumbnail(file) {
        return new Promise((resolve) => {
          if (!file || !(file.type || "").startsWith("image/")) { resolve(null); return; }
          const url = URL.createObjectURL(file);
          const img = new Image();
          img.onload = () => {
            try {
              const maxW = 360;
              const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
              const c = document.createElement("canvas");
              c.width = Math.max(1, Math.round(img.naturalWidth * scale));
              c.height = Math.max(1, Math.round(img.naturalHeight * scale));
              c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
              c.toBlob((blob) => { URL.revokeObjectURL(url); resolve(blob || null); }, "image/jpeg", 0.8);
            } catch { URL.revokeObjectURL(url); resolve(null); }
          };
          img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
          img.src = url;
        });
      }

      function switchTab(name) {
        document.querySelectorAll(".dock-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
        ["feed", "devices", "shortcut"].forEach((t) => {
          $("tab-" + t).classList.toggle("hidden", t !== name);
        });
        if (name === "feed") clearAppBadge();
        if (name === "devices") { void loadDevices(); void refreshPushUi(); }
      }

      function isHeicItem(it) {
        const m = String(it?.mimeType || "").toLowerCase();
        const f = String(it?.filename || "").toLowerCase();
        return m.includes("heic") || m.includes("heif") || f.endsWith(".heic") || f.endsWith(".heif");
      }

      function renderSendTargetChips() {
        const wrap = $("sendTargetChips");
        if (!wrap) return;
        wrap.innerHTML = "";
        const selfId = me?.device?.id || "";
        const others = (devices || []).filter((d) => d.id !== selfId);

        const allBtn = document.createElement("button");
        allBtn.type = "button";
        allBtn.className = "filter-pill" + (selectedTargetIds.size === 0 ? " active" : "");
        allBtn.textContent = (selectedTargetIds.size === 0 ? "✓ " : "") + "All";
        allBtn.onclick = () => {
          selectedTargetIds.clear();
          renderSendTargetChips();
        };
        wrap.appendChild(allBtn);

        for (const d of others) {
          const isChecked = selectedTargetIds.has(d.id);
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "filter-pill" + (isChecked ? " active" : "");
          btn.textContent = (isChecked ? "✓ " : "") + d.name;
          btn.onclick = () => {
            if (selectedTargetIds.has(d.id)) selectedTargetIds.delete(d.id);
            else selectedTargetIds.add(d.id);
            renderSendTargetChips();
          };
          wrap.appendChild(btn);
        }
      }

      function openSendSheet() {
        renderSendTargetChips();
        $("sendSheetBackdrop").classList.remove("hidden");
      }
      function closeSendSheet() {
        $("sendSheetBackdrop").classList.add("hidden");
        $("httpPasteWrap").classList.add("hidden");
      }

      function updateViewModeButton() {
        const btn = $("viewModeBtn");
        if (!btn) return;
        if (feedViewMode === "list") {
          btn.title = "Switch to Boxes (Grid) View";
          btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
        } else {
          btn.title = "Switch to List View";
          btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>';
        }
      }

      // -----------------------------------------------------------------------
      // In-App File / PDF Viewer & Gesture-Safe Download / Share
      // -----------------------------------------------------------------------
      function closeFileViewer() {
        $("fileViewer").classList.add("hidden");
        $("fvFrame").src = "about:blank";
        $("fvFrame").classList.add("hidden");
        $("fvFallback").classList.add("hidden");
        if (fvObjectUrl) {
          URL.revokeObjectURL(fvObjectUrl);
          fvObjectUrl = null;
        }
        fvItem = null;
        fvBlob = null;
        fvFileObj = null;
      }

      function isPreviewableFile(item) {
        const m = String(item?.mimeType || "").toLowerCase();
        const f = String(item?.filename || "").toLowerCase();
        return m === "application/pdf" || f.endsWith(".pdf") || m.startsWith("text/");
      }

      async function openFileViewer(item) {
        if (!item) return;
        closeFileViewer();
        fvItem = item;
        const dlUrl = (item.fileUrl || ("/api/files/" + encodeURIComponent(item.id))) + "?download=1";
        $("fvName").textContent = item.filename || "File";
        $("fvSize").textContent = formatBytes(item.byteLength) + " · Loading…";
        $("fvExternalBtn").href = dlUrl;
        $("fvFallbackName").textContent = item.filename || "File";
        $("fileViewer").classList.remove("hidden");

        try {
          const res = await fetch(item.fileUrl || ("/api/files/" + encodeURIComponent(item.id)), { cache: "no-store" });
          if (!res.ok || fvItem?.id !== item.id) return;
          const blob = await res.blob();
          if (fvItem?.id !== item.id) return;
          fvBlob = blob;
          fvFileObj = new File([blob], item.filename || "file", {
            type: blob.type || item.mimeType || "application/octet-stream",
          });
          fvObjectUrl = URL.createObjectURL(blob);
          $("fvSize").textContent = formatBytes(blob.size || item.byteLength);
          if (isPreviewableFile(item)) {
            $("fvFrame").src = fvObjectUrl;
            $("fvFrame").classList.remove("hidden");
            $("fvFallback").classList.add("hidden");
          } else {
            $("fvFrame").classList.add("hidden");
            $("fvFallback").classList.remove("hidden");
          }
        } catch {
          $("fvSize").textContent = formatBytes(item.byteLength);
          $("fvFallback").classList.remove("hidden");
        }
      }

      function triggerAttachmentDownload(item) {
        const url = (item.fileUrl || ("/api/files/" + encodeURIComponent(item.id))) + "?download=1";
        const a = document.createElement("a");
        a.href = url;
        a.download = item.filename || "download";
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
      }

      async function handleFileSaveOrShare(item, preCachedFile) {
        if (!item) return;
        const iosStandalone = isIosDevice() && isStandalonePwa();
        const canUseWebShareFiles = typeof navigator.share === "function" && typeof navigator.canShare === "function";

        if (preCachedFile && canUseWebShareFiles) {
          try {
            if (navigator.canShare({ files: [preCachedFile] })) {
              await navigator.share({ files: [preCachedFile], title: item.filename || "ClipDrop File" });
              return;
            }
          } catch (err) {
            if (err && err.name === "AbortError") return;
          }
        }

        if (iosStandalone) {
          if (window.isSecureContext && canUseWebShareFiles) {
            try {
              const res = await fetch(item.fileUrl || ("/api/files/" + encodeURIComponent(item.id)), { cache: "no-store" });
              if (res.ok) {
                const blob = await res.blob();
                const file = new File([blob], item.filename || "file", {
                  type: blob.type || item.mimeType || "application/octet-stream",
                });
                if (navigator.canShare({ files: [file] })) {
                  await navigator.share({ files: [file], title: item.filename || "ClipDrop File" });
                  return;
                }
              }
            } catch (err) {
              if (err && err.name === "AbortError") return;
            }
          }
          // Plain HTTP iOS standalone fallback: NEVER hijack top window; open #fileViewer with permanent Close button
          if ($("fileViewer").classList.contains("hidden")) {
            void openFileViewer(item);
          } else {
            showToast("Tap ↗ above to download in Safari");
          }
          return;
        }

        triggerAttachmentDownload(item);
      }

      function buildActionButtons(it) {
        const acts = document.createElement("div");
        acts.className = "item-acts";

        if (it.kind === "text") {
          const cp = document.createElement("button");
          cp.className = "icon-act";
          cp.type = "button";
          cp.title = "Copy";
          cp.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
          cp.onclick = (e) => {
            e.stopPropagation();
            e.preventDefault();
            copyTextReliable(it.textContent || "", "Copied");
          };
          acts.appendChild(cp);
        } else {
          const dl = document.createElement("button");
          dl.className = "icon-act";
          dl.type = "button";
          dl.title = "Save / Share";
          dl.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
          dl.onclick = (e) => {
            e.stopPropagation();
            e.preventDefault();
            void handleFileSaveOrShare(it, null);
          };
          acts.appendChild(dl);
        }

        const del = document.createElement("button");
        del.className = "icon-act icon-act-danger";
        del.type = "button";
        del.title = "Delete";
        del.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';
        del.onclick = (e) => {
          e.stopPropagation();
          e.preventDefault();
          void deleteSingle(it.id);
        };
        acts.appendChild(del);
        return acts;
      }

      function renderFeed() {
        const list = getFilteredItems();
        $("feedEmpty").classList.toggle("hidden", list.length > 0);
        $("selectToggleBtn").textContent = selectMode ? "Done" : "Select";
        $("bulkDeleteBtn").classList.toggle("hidden", !selectMode);
        $("bulkDeleteBtn").textContent = "Delete (" + selectedIds.size + ")";
        $("bulkDeleteBtn").disabled = selectedIds.size === 0;
        updateViewModeButton();

        const container = $("feedGrid");
        container.className = feedViewMode === "list" ? "feed-list" : "grid";
        container.innerHTML = "";

        for (const it of list) {
          const extUrl = it.kind === "text" ? normalizeExternalUrl(it.textContent || "") : null;

          if (feedViewMode === "list") {
            const row = document.createElement("div");
            row.className = "list-row" + (selectMode && selectedIds.has(it.id) ? " selected" : "");

            if (selectMode) {
              const cb = document.createElement("input");
              cb.type = "checkbox";
              cb.checked = selectedIds.has(it.id);
              cb.style.cssText = "width:18px; height:18px; flex-shrink:0; accent-color:var(--accent);";
              cb.onchange = () => {
                if (cb.checked) selectedIds.add(it.id); else selectedIds.delete(it.id);
                renderFeed();
              };
              row.appendChild(cb);
            }

            if (it.kind === "image" && !isHeicItem(it)) {
              const img = document.createElement("img");
              img.className = "list-thumb";
              img.loading = "lazy";
              img.src = it.thumbUrl || it.fileUrl;
              img.alt = it.filename;
              img.onerror = () => {
                const ph = document.createElement("div");
                ph.className = "list-badge";
                ph.style.cssText = "font-size:10px; font-weight:700;";
                ph.textContent = "IMG";
                ph.onclick = () => void openFileViewer(it);
                img.replaceWith(ph);
              };
              img.onclick = () => openPhotoViewer(it.id);
              row.appendChild(img);
            } else if (it.kind === "image" && isHeicItem(it)) {
              const badge = document.createElement("div");
              badge.className = "list-badge";
              badge.style.cssText = "font-size:10px; font-weight:700; color:#38bdf8;";
              badge.textContent = "HEIC";
              badge.onclick = () => void openFileViewer(it);
              row.appendChild(badge);
            } else if (extUrl) {
              const badge = document.createElement("a");
              badge.className = "list-badge";
              badge.href = extUrl;
              badge.target = "_blank";
              badge.rel = "noopener noreferrer";
              badge.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>';
              row.appendChild(badge);
            } else {
              const badge = document.createElement("div");
              badge.className = "list-badge";
              badge.innerHTML = it.kind === "text"
                ? '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="17" y1="10" x2="3" y2="10"/><line x1="21" y1="6" x2="3" y2="6"/><line x1="21" y1="14" x2="3" y2="14"/><line x1="17" y1="18" x2="3" y2="18"/></svg>'
                : '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
              if (it.kind === "file") badge.onclick = () => void openFileViewer(it);
              row.appendChild(badge);
            }

            let mainEl;
            if (extUrl) {
              mainEl = document.createElement("a");
              mainEl.className = "list-main";
              mainEl.href = extUrl;
              mainEl.target = "_blank";
              mainEl.rel = "noopener noreferrer";
            } else {
              mainEl = document.createElement("div");
              mainEl.className = "list-main";
              if (it.kind === "image" && !isHeicItem(it)) mainEl.onclick = () => openPhotoViewer(it.id);
              else if (it.kind === "file" || isHeicItem(it)) mainEl.onclick = () => void openFileViewer(it);
            }

            const titleEl = document.createElement("div");
            titleEl.className = "list-title" + (extUrl ? " list-title-link" : "");
            titleEl.textContent = it.kind === "text" ? ((it.textContent || it.filename) + (extUrl ? " ↗" : "")) : it.filename;
            const subEl = document.createElement("div");
            subEl.className = "list-sub";
            subEl.textContent = (it.fromDeviceName || "Device") + " · " + formatBytes(it.byteLength) + " · " + timeAgo(it.createdAt);
            mainEl.append(titleEl, subEl);

            row.append(mainEl, buildActionButtons(it));
            container.appendChild(row);
            continue;
          }

          // Boxes (Grid) View
          const card = document.createElement("div");
          card.className = "item-card" + (selectMode && selectedIds.has(it.id) ? " selected" : "");

          if (selectMode) {
            const cb = document.createElement("input");
            cb.type = "checkbox";
            cb.checked = selectedIds.has(it.id);
            cb.style.cssText = "position:absolute; top:9px; left:9px; width:19px; height:19px; z-index:3; accent-color:var(--accent);";
            cb.onchange = () => {
              if (cb.checked) selectedIds.add(it.id); else selectedIds.delete(it.id);
              renderFeed();
            };
            card.appendChild(cb);
          }

          if (it.kind === "text") {
            if (extUrl) {
              const a = document.createElement("a");
              a.className = "item-text item-link-body";
              a.href = extUrl;
              a.target = "_blank";
              a.rel = "noopener noreferrer";
              a.textContent = (it.textContent || it.filename) + " ↗";
              card.appendChild(a);
            } else {
              const div = document.createElement("div");
              div.className = "item-text";
              div.textContent = it.textContent || it.filename;
              card.appendChild(div);
            }
          } else if (it.kind === "image" && !isHeicItem(it)) {
            const img = document.createElement("img");
            img.className = "item-thumb";
            img.loading = "lazy";
            img.src = it.thumbUrl || it.fileUrl;
            img.alt = it.filename;
            img.onerror = () => {
              const box = document.createElement("div");
              box.className = "item-file";
              box.innerHTML = '<span class="pill" style="color:#38bdf8; border-color:rgba(56,189,248,0.45);">HEIC · Full Original</span><span class="muted"></span>';
              box.querySelector(".muted").textContent = formatBytes(it.byteLength);
              box.onclick = () => void openFileViewer(it);
              img.replaceWith(box);
            };
            img.onclick = () => openPhotoViewer(it.id);
            card.appendChild(img);
          } else if (it.kind === "image" && isHeicItem(it)) {
            const box = document.createElement("div");
            box.className = "item-file";
            box.innerHTML = '<span class="pill" style="color:#38bdf8; border-color:rgba(56,189,248,0.45);">HEIC · Full Original</span><strong style="font-size:12px; word-break:break-all;"></strong><span class="muted"></span>';
            box.querySelector("strong").textContent = it.filename;
            box.querySelector(".muted").textContent = formatBytes(it.byteLength);
            box.onclick = () => void openFileViewer(it);
            card.appendChild(box);
          } else {
            const box = document.createElement("div");
            box.className = "item-file";
            box.innerHTML = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg><strong style="font-size:12px; word-break:break-all;"></strong><span class="muted"></span>';
            box.querySelector("strong").textContent = it.filename;
            box.querySelector("span").textContent = formatBytes(it.byteLength);
            box.onclick = () => void openFileViewer(it);
            card.appendChild(box);
          }

          const meta = document.createElement("div");
          meta.className = "item-meta";
          const info = document.createElement("div");
          info.className = "item-info";
          const nameEl = document.createElement("div");
          nameEl.className = "item-name";
          nameEl.textContent = it.kind === "text" ? (it.textContent || "").slice(0, 40) : it.filename;
          const subEl = document.createElement("div");
          subEl.className = "item-sub";
          subEl.textContent = (it.fromDeviceName || "Device") + " · " + formatBytes(it.byteLength) + " · " + timeAgo(it.createdAt);
          info.append(nameEl, subEl);

          meta.append(info, buildActionButtons(it));
          card.appendChild(meta);
          container.appendChild(card);
        }
      }

      // -----------------------------------------------------------------------
      // Full-View Photo Mode (View-Only Lightbox with Touch Gestures & Web Share)
      // -----------------------------------------------------------------------
      function applyViewerTransform() {
        $("pvImg").style.transform = "translate3d(" + pvTx + "px," + pvTy + "px,0) scale(" + pvScale + ")";
      }

      function resetViewerZoom() {
        pvScale = 1;
        pvTx = 0;
        pvTy = 0;
        applyViewerTransform();
      }

      function revokeViewerObjectUrl() {
        if (viewerObjectUrl) {
          URL.revokeObjectURL(viewerObjectUrl);
          viewerObjectUrl = null;
        }
        viewerBlob = null;
      }

      function closePhotoViewer() {
        $("photoViewer").classList.add("hidden");
        $("photoViewer").classList.remove("hud-hidden");
        resetViewerZoom();
        revokeViewerObjectUrl();
        viewerIdx = -1;
      }

      async function renderViewerAt(index) {
        if (index < 0 || index >= viewerPhotos.length) {
          closePhotoViewer();
          return;
        }
        viewerIdx = index;
        const item = viewerPhotos[viewerIdx];
        resetViewerZoom();
        revokeViewerObjectUrl();

        $("pvName").textContent = item.filename || "Photo";
        $("pvMeta").textContent = formatBytes(item.byteLength) + " · Loading full res…";
        $("pvIndex").textContent = (viewerIdx + 1) + " / " + viewerPhotos.length;
        const img = $("pvImg");
        img.src = item.thumbUrl || item.fileUrl;
        $("photoViewer").classList.remove("hidden");

        // Pre-fetch full-resolution original into cached Blob + ObjectURL for instant Web Share
        try {
          const res = await fetch(item.fileUrl, { cache: "no-store" });
          if (!res.ok || viewerPhotos[viewerIdx]?.id !== item.id) return;
          const blob = await res.blob();
          if (viewerPhotos[viewerIdx]?.id !== item.id) return;
          viewerBlob = blob;
          const objUrl = URL.createObjectURL(blob);
          viewerObjectUrl = objUrl;
          img.onload = () => {
            if (viewerPhotos[viewerIdx]?.id !== item.id) return;
            const dims = img.naturalWidth && img.naturalHeight
              ? img.naturalWidth + " × " + img.naturalHeight + " · "
              : "";
            $("pvMeta").textContent = dims + formatBytes(blob.size || item.byteLength);
          };
          img.src = objUrl;
        } catch {
          $("pvMeta").textContent = formatBytes(item.byteLength);
        }
      }

      function openPhotoViewer(itemId) {
        viewerPhotos = getFilteredItems().filter((it) => it.kind === "image");
        const idx = viewerPhotos.findIndex((it) => it.id === itemId);
        if (idx < 0) return;
        void renderViewerAt(idx);
      }

      // Touch gestures: double-tap zoom, pinch-to-zoom, pan, horizontal swipe nav, vertical swipe close
      (function bindViewerGestures() {
        const stage = $("pvStage");
        let startX = 0, startY = 0, lastX = 0, lastY = 0;
        let pinching = false, startDist = 0, startScale = 1;
        let dragging = false, moved = false;

        function dist(t1, t2) {
          return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        }

        stage.addEventListener("touchstart", (e) => {
          if (e.touches.length === 2) {
            pinching = true;
            dragging = false;
            startDist = dist(e.touches[0], e.touches[1]);
            startScale = pvScale;
          } else if (e.touches.length === 1) {
            pinching = false;
            dragging = true;
            moved = false;
            startX = lastX = e.touches[0].clientX;
            startY = lastY = e.touches[0].clientY;
          }
        }, { passive: true });

        stage.addEventListener("touchmove", (e) => {
          if (pinching && e.touches.length === 2) {
            const d = dist(e.touches[0], e.touches[1]);
            pvScale = Math.max(1, Math.min(4, startScale * (d / (startDist || 1))));
            if (pvScale <= 1.02) { pvScale = 1; pvTx = 0; pvTy = 0; }
            applyViewerTransform();
          } else if (dragging && e.touches.length === 1) {
            const dx = e.touches[0].clientX - lastX;
            const dy = e.touches[0].clientY - lastY;
            if (Math.hypot(e.touches[0].clientX - startX, e.touches[0].clientY - startY) > 8) moved = true;
            lastX = e.touches[0].clientX;
            lastY = e.touches[0].clientY;
            if (pvScale > 1) {
              pvTx += dx;
              pvTy += dy;
              applyViewerTransform();
            }
          }
        }, { passive: true });

        stage.addEventListener("touchend", (e) => {
          if (pinching && e.touches.length < 2) {
            pinching = false;
            return;
          }
          if (!dragging) return;
          dragging = false;
          const totalDx = lastX - startX;
          const totalDy = lastY - startY;

          if (moved && pvScale <= 1.02) {
            if (totalDy > 90 && Math.abs(totalDy) > Math.abs(totalDx)) {
              closePhotoViewer();
              return;
            }
            if (Math.abs(totalDx) > 55 && Math.abs(totalDx) > Math.abs(totalDy)) {
              if (totalDx < 0 && viewerIdx < viewerPhotos.length - 1) void renderViewerAt(viewerIdx + 1);
              else if (totalDx > 0 && viewerIdx > 0) void renderViewerAt(viewerIdx - 1);
              return;
            }
          }

          if (!moved) {
            const now = Date.now();
            if (now - lastTapTs < 280) {
              clearTimeout(singleTapTimer);
              lastTapTs = 0;
              if (pvScale > 1.1) {
                resetViewerZoom();
              } else {
                const rect = stage.getBoundingClientRect();
                const cx = startX - (rect.left + rect.width / 2);
                const cy = startY - (rect.top + rect.height / 2);
                pvScale = 2.5;
                pvTx = -cx * 0.9;
                pvTy = -cy * 0.9;
                applyViewerTransform();
              }
            } else {
              lastTapTs = now;
              singleTapTimer = setTimeout(() => {
                $("photoViewer").classList.toggle("hud-hidden");
              }, 260);
            }
          }
        }, { passive: true });
      })();

      $("pvCloseBtn").onclick = () => closePhotoViewer();

      $("pvShareBtn").onclick = async () => {
        const item = viewerPhotos[viewerIdx];
        if (!item) return;
        const blob = viewerBlob;
        if (blob && typeof navigator.share === "function") {
          try {
            const file = new File([blob], item.filename || "photo.jpg", { type: blob.type || item.mimeType || "image/jpeg" });
            if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
              await navigator.share({ files: [file], title: item.filename || "ClipDrop Photo" });
              return;
            }
          } catch (err) {
            if (err && err.name === "AbortError") return;
          }
        }
        // Fallback: direct download link
        const a = document.createElement("a");
        a.href = viewerObjectUrl || item.fileUrl;
        a.download = item.filename || "photo.jpg";
        document.body.appendChild(a);
        a.click();
        a.remove();
      };

      $("pvCopyBtn").onclick = async () => {
        const item = viewerPhotos[viewerIdx];
        if (!item || !viewerBlob) { showToast("Image still loading…"); return; }
        if (!window.isSecureContext || !navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
          showToast("Copy image requires HTTPS (Tailscale Serve)");
          return;
        }
        try {
          let pngBlob = viewerBlob;
          if (pngBlob.type !== "image/png") {
            const bmpUrl = URL.createObjectURL(pngBlob);
            pngBlob = await new Promise((resolve, reject) => {
              const im = new Image();
              im.onload = () => {
                const c = document.createElement("canvas");
                c.width = im.naturalWidth;
                c.height = im.naturalHeight;
                c.getContext("2d").drawImage(im, 0, 0);
                c.toBlob((b) => { URL.revokeObjectURL(bmpUrl); b ? resolve(b) : reject(new Error("PNG encode failed")); }, "image/png");
              };
              im.onerror = () => { URL.revokeObjectURL(bmpUrl); reject(new Error("Load failed")); };
              im.src = bmpUrl;
            });
          }
          await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
          showToast("Copied photo ✓");
        } catch {
          showToast("Could not copy photo on this browser");
        }
      };

      $("pvDeleteBtn").onclick = async () => {
        const item = viewerPhotos[viewerIdx];
        if (!item) return;
        const ok = await deleteSingle(item.id);
        if (!ok) return;
        viewerPhotos = viewerPhotos.filter((p) => p.id !== item.id);
        if (viewerPhotos.length === 0) {
          closePhotoViewer();
        } else {
          void renderViewerAt(Math.min(viewerIdx, viewerPhotos.length - 1));
        }
      };

      // -----------------------------------------------------------------------
      // Data Loaders & Upload / Delete
      // -----------------------------------------------------------------------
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
              const isSelf = Boolean(me?.device && d.id === me.device.id);
              const row = document.createElement("div");
              row.className = "table-row";

              const left = document.createElement("div");
              left.style.cssText = "display:flex; align-items:center; gap:10px; min-width:0;";
              const ico = document.createElement("div");
              ico.style.cssText = "color:var(--muted); display:flex; align-items:center;";
              ico.innerHTML = d.type === "desktop"
                ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>'
                : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>';

              const textCol = document.createElement("div");
              textCol.style.cssText = "min-width:0;";
              const titleEl = document.createElement("div");
              titleEl.style.cssText = "font-weight:600; font-size:13.5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;";
              titleEl.textContent = d.name;
              const statusEl = document.createElement("div");
              statusEl.className = "status-line " + (d.online || isSelf ? "status-online" : "status-offline");
              const dotEl = document.createElement("span");
              dotEl.className = "status-dot " + (d.online || isSelf ? "status-dot-online" : "status-dot-offline");
              const statusLabel = isSelf ? "This device · Online" : d.online ? "Online" : ("Asleep · " + timeAgo(d.lastSeenAt));
              statusEl.append(dotEl, document.createTextNode(statusLabel));
              textCol.append(titleEl, statusEl);
              left.append(ico, textCol);

              const right = document.createElement("div");
              right.className = "row";
              right.style.cssText = "gap:5px; flex-wrap:nowrap;";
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
        closeSendSheet();
        switchTab("feed");
        $("uploadStatus").classList.remove("hidden");
        const targetsArr = Array.from(selectedTargetIds);
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          $("uploadStatus").textContent = "Uploading " + f.name + " (" + (i + 1) + "/" + files.length + ")…";
          const thumb = await generateClientThumbnail(f);
          const fd = new FormData();
          fd.append("file", f, f.name);
          if (thumb) fd.append("thumbnail", thumb, "thumb.jpg");
          if (targetsArr.length > 0) fd.append("targetDeviceIds", JSON.stringify(targetsArr));
          const headers = { "X-Transfer-Id": "pwa_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8) };
          if (targetsArr.length > 0) headers["X-Target-Device-Ids"] = targetsArr.join(",");
          const res = await fetch("/api/upload", {
            method: "POST",
            headers,
            body: fd,
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            showToast(data.error || "Upload failed");
          } else {
            showToast("Uploaded " + f.name + " ✓");
          }
        }
        $("uploadStatus").classList.add("hidden");
        void loadHistory();
      }

      async function sendTextValue(val) {
        const text = (val || "").trim();
        if (!text) return;
        const targetsArr = Array.from(selectedTargetIds);
        const payload = targetsArr.length > 0 ? { text, targetDeviceIds: targetsArr } : { text };
        const res = await fetch("/api/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          $("textInput").value = "";
          closeSendSheet();
          switchTab("feed");
          showToast("Sent ✓");
          void loadHistory();
        } else {
          showToast("Send failed");
        }
      }

      async function handleClipboardDataPaste(clipboardData) {
        if (!clipboardData) return false;
        const pastedFiles = [];
        if (clipboardData.files && clipboardData.files.length > 0) {
          for (const f of Array.from(clipboardData.files)) {
            if (f && f.size > 0) pastedFiles.push(f);
          }
        }
        if (pastedFiles.length === 0 && clipboardData.items) {
          for (const ci of Array.from(clipboardData.items)) {
            if (ci.kind === "file") {
              const f = ci.getAsFile();
              if (f && f.size > 0) pastedFiles.push(f);
            }
          }
        }
        if (pastedFiles.length > 0) {
          await uploadFiles(pastedFiles);
          return true;
        }
        const plain = clipboardData.getData ? clipboardData.getData("text/plain") : "";
        if (plain && plain.trim()) {
          await sendTextValue(plain);
          return true;
        }
        return false;
      }

      async function deleteSingle(id) {
        const res = await fetch("/api/history/" + encodeURIComponent(id), { method: "DELETE" });
        if (res.ok) {
          items = items.filter((it) => it.id !== id);
          selectedIds.delete(id);
          renderFeed();
          showToast("Deleted ✓");
          return true;
        }
        return false;
      }

      async function catchUpViaHttp() {
        if (!me || me.offline) return;
        try {
          const res = await fetch("/api/history?sinceSeq=" + encodeURIComponent(String(lastSeq)) + "&limit=200", {
            cache: "no-store",
          });
          if (!res.ok) return;
          const data = await res.json();
          if (!data.ok) return;
          if (Array.isArray(data.activeIds)) {
            const activeSet = new Set(data.activeIds);
            items = items.filter((it) => activeSet.has(it.id));
          }
          const newlyFetched = Array.isArray(data.items) ? data.items : [];
          const missedFromOthers = [];
          for (const it of newlyFetched) {
            const existed = items.some((x) => x.id === it.id);
            items = [it, ...items.filter((x) => x.id !== it.id)];
            const isFromOther = !me?.device?.id || it.fromDeviceId !== me.device.id;
            if (!existed && isFromOther) missedFromOthers.push(it);
          }
          try { localStorage.setItem(CACHE_KEY, JSON.stringify(items.slice(0, 40))); } catch {}
          renderFeed();
          if (missedFromOthers.length > 0) {
            showGroupedArrivalPill(missedFromOthers);
          }
          if (typeof data.latestSeq === "number" && data.latestSeq > lastSeq) {
            sendAck(data.latestSeq, newlyFetched.map((x) => x.id));
          }
        } catch {}
      }

      function connectWs() {
        if (!me) return;
        clearTimeout(reconnectTimer);
        if (ws) { try { ws.close(1000, "reconnect"); } catch {} ws = null; }
        const proto = location.protocol === "https:" ? "wss:" : "ws:";
        const sock = new WebSocket(proto + "//" + location.host + "/ws?lastSeq=" + encodeURIComponent(String(lastSeq)));
        ws = sock;
        setConn("amber", "Reconnecting");
        sock.onmessage = (ev) => {
          if (ws !== sock || typeof ev.data !== "string") return;
          if (ev.data === "pong") return;
          let msg;
          try { msg = JSON.parse(ev.data); } catch { return; }
          if (msg.type === "auth:ok") {
            reconnectAttempt = 0;
            devices = msg.devices || [];
            setConn("green", "Connected");
          } else if (msg.type === "sync") {
            if (Array.isArray(msg.items)) {
              items = msg.items;
              try { localStorage.setItem(CACHE_KEY, JSON.stringify(items.slice(0, 40))); } catch {}
              renderFeed();
            }
            const missed = Array.isArray(msg.missedItems) ? msg.missedItems : [];
            if (missed.length > 0) {
              showGroupedArrivalPill(missed);
            }
            const latest = typeof msg.latestSeq === "number" ? msg.latestSeq : lastSeq;
            sendAck(latest, missed.map((m) => m.id));
          } else if (msg.type === "presence") {
            devices = msg.devices || [];
          } else if (msg.type === "item_added" && msg.item) {
            const existed = items.some((x) => x.id === msg.item.id);
            items = [msg.item, ...items.filter((x) => x.id !== msg.item.id)];
            try { localStorage.setItem(CACHE_KEY, JSON.stringify(items.slice(0, 40))); } catch {}
            renderFeed();
            const isFromOtherDevice = !me?.device?.id || msg.item.fromDeviceId !== me.device.id;
            if (!existed && isFromOtherDevice) showArrivalPill(msg.item);
            if (typeof msg.item.seq === "number") sendAck(msg.item.seq, [msg.item.id]);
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
            setConn("red", "Offline");
            $("authView").classList.remove("hidden");
            $("mainView").classList.add("hidden");
            $("dockWrap").classList.add("hidden");
            return;
          }

          me = data;
          lastSeq = loadStoredLastSeq();
          $("authView").classList.add("hidden");
          $("mainView").classList.remove("hidden");
          $("dockWrap").classList.remove("hidden");
          clearAppBadge();

          void loadDevices();
          void refreshPushUi();
          connectWs();
        } catch {
          setConn("amber", "Offline");
          if (items.length > 0) {
            me = { offline: true };
            $("mainView").classList.remove("hidden");
            $("dockWrap").classList.remove("hidden");
          }
        }
      }

      // Dock tabs & filter pills
      document.querySelectorAll(".dock-tab").forEach((b) => {
        b.onclick = () => switchTab(b.dataset.tab);
      });
      document.querySelectorAll(".filter-pill").forEach((b) => {
        b.onclick = () => {
          activeFilter = b.dataset.filter || "all";
          document.querySelectorAll(".filter-pill").forEach((x) => x.classList.toggle("active", x === b));
          renderFeed();
        };
      });

      // Floating + button & Send Bottom Sheet (with swipe-down close)
      $("fabPlusBtn").onclick = () => openSendSheet();
      $("closeSendSheetBtn").onclick = () => closeSendSheet();
      $("sendSheetBackdrop").onclick = (e) => {
        if (e.target === $("sendSheetBackdrop")) closeSendSheet();
      };
      (function bindSheetSwipe() {
        const sheet = $("sendSheet");
        let sy = 0;
        sheet.addEventListener("touchstart", (e) => {
          if (e.touches.length === 1) sy = e.touches[0].clientY;
        }, { passive: true });
        sheet.addEventListener("touchend", (e) => {
          if (e.changedTouches.length === 1 && e.changedTouches[0].clientY - sy > 75) {
            closeSendSheet();
          }
        }, { passive: true });
      })();

      $("pickPhotosTile").onclick = () => $("photoPicker").click();
      $("pickFilesTile").onclick = () => $("filePicker").click();
      $("photoPicker").onchange = (e) => { void uploadFiles(e.target.files); e.target.value = ""; };
      $("filePicker").onchange = (e) => { void uploadFiles(e.target.files); e.target.value = ""; };

      $("sendTextBtn").onclick = () => void sendTextValue($("textInput").value);
      $("textInput").onkeydown = (e) => { if (e.key === "Enter") $("sendTextBtn").click(); };

      // Paste Image tile (HTTPS navigator.clipboard.read -> HTTP contenteditable paste box)
      $("pasteImageTile").onclick = async () => {
        if (navigator.clipboard && typeof navigator.clipboard.read === "function") {
          try {
            const clipItems = await navigator.clipboard.read();
            for (const ci of clipItems) {
              const imgType = ci.types.find((t) => t.startsWith("image/"));
              if (imgType) {
                const blob = await ci.getType(imgType);
                const ext = imgType.includes("png") ? ".png" : imgType.includes("webp") ? ".webp" : ".jpg";
                const f = new File([blob], "pasted_" + Date.now() + ext, { type: imgType });
                await uploadFiles([f]);
                return;
              }
            }
            for (const ci of clipItems) {
              if (ci.types.includes("text/plain")) {
                const tb = await ci.getType("text/plain");
                const t = (await tb.text()).trim();
                if (t) { await sendTextValue(t); return; }
              }
            }
            showToast("Clipboard is empty");
            return;
          } catch {
            // Fall through to HTTP/permission-denied paste box
          }
        }
        $("httpPasteWrap").classList.remove("hidden");
        $("httpPasteBox").focus();
        showToast("Tap & hold the paste box below → Paste");
      };

      $("httpPasteBox").addEventListener("paste", (e) => {
        e.preventDefault();
        void handleClipboardDataPaste(e.clipboardData).then((ok) => {
          $("httpPasteBox").innerHTML = "";
          if (ok) $("httpPasteWrap").classList.add("hidden");
        });
      });

      document.addEventListener("paste", (e) => {
        if (!me || me.offline) return;
        const active = document.activeElement;
        if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) {
          if (e.clipboardData?.files?.length) {
            e.preventDefault();
            void handleClipboardDataPaste(e.clipboardData);
          }
          return;
        }
        if (active && active.id === "httpPasteBox") return;
        e.preventDefault();
        void handleClipboardDataPaste(e.clipboardData);
      });

      // Arrival pill click
      $("arrivalPill").onclick = () => {
        $("arrivalPill").classList.add("hidden");
        clearAppBadge();
        switchTab("feed");
        if (lastArrivalItem?.kind === "image") {
          openPhotoViewer(lastArrivalItem.id);
        }
      };

      function handleWakeCatchUp() {
        clearAppBadge();
        if (!me || me.offline) return;
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          connectWs();
        }
        void catchUpViaHttp();
      }
      window.addEventListener("focus", () => clearAppBadge());
      window.addEventListener("online", () => handleWakeCatchUp());
      window.addEventListener("pageshow", () => handleWakeCatchUp());
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) handleWakeCatchUp();
      });

      // Push Notifications iOS toggle switch (inside direct tap gesture)
      $("pushToggleInput").onchange = async (e) => {
        const wantOn = Boolean(e.target.checked);
        if (!window.isSecureContext || !("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) {
          e.target.checked = false;
          showToast("Requires HTTPS (Tailscale Serve) + Home Screen app");
          return;
        }
        if (isIosDevice() && !isStandalonePwa()) {
          e.target.checked = false;
          showToast("Tap Safari Share → Add to Home Screen first");
          return;
        }
        try {
          const reg = swRegistration || (await navigator.serviceWorker.ready);
          if (!wantOn) {
            const existing = await reg.pushManager.getSubscription();
            await fetch("/api/push/subscribe", { method: "DELETE" }).catch(() => {});
            if (existing) await existing.unsubscribe().catch(() => {});
            showToast("Push notifications off");
            void refreshPushUi();
            return;
          }
          const perm = await Notification.requestPermission();
          if (perm !== "granted") {
            e.target.checked = false;
            showToast("Notification permission not granted");
            void refreshPushUi();
            return;
          }
          const keyRes = await fetch("/api/push/vapid-key", { cache: "no-store" });
          const keyData = await keyRes.json().catch(() => ({}));
          if (!keyRes.ok || !keyData.publicKey) {
            e.target.checked = false;
            showToast("Could not load push key");
            return;
          }
          const sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
          });
          const saveRes = await fetch("/api/push/subscribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ subscription: sub.toJSON() }),
          });
          if (saveRes.ok) showToast("Push notifications enabled ✓");
          else { e.target.checked = false; showToast("Failed to save push subscription"); }
          void refreshPushUi();
        } catch (err) {
          e.target.checked = false;
          showToast("Push setup failed: " + (err?.message || "check HTTPS"));
        }
      };

      // Pairing / Auth / Bulk delete / Add Device Modal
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
        try {
          localStorage.removeItem(getLastSeqStorageKey());
          localStorage.removeItem(CACHE_KEY);
        } catch {}
        await fetch("/api/auth/logout", { method: "POST" });
        location.reload();
      };

      $("retryWsBtn").onclick = () => connectWs();

      $("viewModeBtn").onclick = () => {
        feedViewMode = feedViewMode === "list" ? "grid" : "list";
        try { localStorage.setItem("clipdrop_feed_view", feedViewMode); } catch {}
        renderFeed();
      };

      $("fvCloseBtn").onclick = () => closeFileViewer();
      $("fvShareBtn").onclick = () => void handleFileSaveOrShare(fvItem, fvFileObj);

      $("closeCopyFallbackBtn").onclick = () => $("copyFallbackModal").classList.add("hidden");
      $("copyFallbackModal").onclick = (e) => {
        if (e.target === $("copyFallbackModal")) $("copyFallbackModal").classList.add("hidden");
      };
      $("copyFallbackSelectBtn").onclick = () => {
        const ta = $("copyFallbackText");
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, ta.value.length);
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

      $("openAddDeviceBtn").onclick = () => {
        $("pairResultBox").classList.add("hidden");
        $("addDeviceModal").classList.remove("hidden");
      };
      $("closeAddDeviceBtn").onclick = () => $("addDeviceModal").classList.add("hidden");
      $("addDeviceModal").onclick = (e) => { if (e.target === $("addDeviceModal")) $("addDeviceModal").classList.add("hidden"); };

      $("addDeviceSubmitBtn").onclick = async () => {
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
        $("pairQrImg").src = d.qrDataUrl || "";
        $("pairPinDisplay").textContent = d.pin || "";
        $("pairPwaLink").textContent = d.pwaPairUrl || "";
        lastPairShortcut = d.shortcutEndpoint || "";
        $("pairResultBox").classList.remove("hidden");
        void loadDevices();
      };

      $("copyPairPinBtn").onclick = () => void copyText($("pairPinDisplay").textContent || "", "PIN");
      $("copyPairShortcutBtn").onclick = () => void copyText(lastPairShortcut, "Shortcut endpoint");
      $("copyShortcutBtn").onclick = () => void copyText($("shortcutEndpointBox").textContent || "", "Shortcut endpoint");

      if (window.isSecureContext && "serviceWorker" in navigator) {
        navigator.serviceWorker.register("/sw.js").then((reg) => {
          swRegistration = reg;
          void refreshPushUi();
        }).catch(() => {});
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
