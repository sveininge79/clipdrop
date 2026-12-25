export interface WebGuiRenderOptions {
  version: string;
  serverName: string;
  publicOrigin: string;
  appleShortcutUrl: string;
}

/**
 * Renders the Server Admin WebGUI at `/` (strictly server management:
 * Overview / Status, Devices, Admin -> Users, Settings — NO transfer feed or upload UI).
 * End-user mobile/browser transfer client lives at `/app`.
 */
export function renderWebGuiHtml(opts: WebGuiRenderOptions): string {
  const versionJson = JSON.stringify(opts.version);
  const shortcutInstallJson = JSON.stringify(opts.appleShortcutUrl);
  const publicOriginJson = JSON.stringify(opts.publicOrigin);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="theme-color" content="#0b0f17" />
  <link rel="icon" href="/favicon.ico" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <title>${escapeAttr(opts.serverName)} — ClipDrop Server Admin</title>
  <style>
    :root {
      --bg: #0b0f17;
      --surface: #121826;
      --surface-2: #192234;
      --border: #253149;
      --text: #eef2f9;
      --muted: #8b98b2;
      --accent: #38bdf8;
      --green: #34d399;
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
    }
    .app { max-width: 1120px; margin: 0 auto; padding: 16px 16px 48px; display: flex; flex-direction: column; gap: 14px; }
    .topbar {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      padding: 12px 16px; background: var(--surface); border: 1px solid var(--border); border-radius: 14px;
      flex-wrap: wrap;
    }
    .brand { display: flex; align-items: center; gap: 10px; }
    .logo { width: 36px; height: 36px; border-radius: 9px; display: block; }
    .title { font-size: 16px; font-weight: 700; letter-spacing: -0.02em; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .pill {
      display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px;
      font-size: 11px; font-weight: 600; border: 1px solid var(--border); background: var(--surface-2); color: var(--muted);
    }
    .pill-green { color: var(--green); border-color: rgba(52,211,153,0.4); background: rgba(52,211,153,0.12); }
    .pill-amber { color: var(--amber); border-color: rgba(251,191,36,0.4); background: rgba(251,191,36,0.12); }
    .pill-red { color: var(--red); border-color: rgba(248,113,113,0.4); background: rgba(248,113,113,0.12); }
    .pill-cyan { color: var(--accent); border-color: rgba(56,189,248,0.45); background: rgba(56,189,248,0.14); }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; display: inline-block; }
    .nav { display: flex; gap: 6px; flex-wrap: wrap; }
    .tab-btn {
      padding: 8px 14px; border-radius: 9px; border: 1px solid var(--border); background: var(--surface);
      color: var(--muted); font-size: 12.5px; font-weight: 600; cursor: pointer;
    }
    .tab-btn.active { background: rgba(56,189,248,0.16); border-color: rgba(56,189,248,0.65); color: var(--accent); }
    .card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 16px;
      display: flex; flex-direction: column; gap: 12px;
    }
    .card h2 { margin: 0; font-size: 15px; }
    .muted { color: var(--muted); font-size: 12.5px; }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
    .stat-box {
      background: #0c111d; border: 1px solid var(--border); border-radius: 12px; padding: 14px;
      display: flex; flex-direction: column; gap: 4px;
    }
    .stat-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); font-weight: 600; }
    .stat-value { font-size: 22px; font-weight: 700; color: var(--text); }
    .input, select {
      width: 100%; background: #0a0f18; color: var(--text); border: 1px solid var(--border);
      border-radius: 9px; padding: 9px 11px; font-size: 13px; font-family: inherit; outline: none;
    }
    .input:focus, select:focus { border-color: var(--accent); }
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      padding: 8px 14px; border-radius: 9px; border: 1px solid var(--border);
      background: var(--surface-2); color: var(--text); font-size: 12.5px; font-weight: 600;
      cursor: pointer; text-decoration: none; white-space: nowrap;
    }
    .btn:hover:not(:disabled) { border-color: rgba(56,189,248,0.6); }
    .btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .btn-primary { background: linear-gradient(135deg, #0ea5e9, #2563eb); border-color: rgba(56,189,248,0.7); color: #fff; }
    .btn-danger { background: rgba(248,113,113,0.14); border-color: rgba(248,113,113,0.45); color: #fecaca; }
    .btn-sm { padding: 5px 10px; font-size: 11.5px; border-radius: 7px; }
    .code-box {
      background: #080c14; border: 1px solid var(--border); border-radius: 9px; padding: 8px 10px;
      font-family: Consolas, "Cascadia Code", monospace; font-size: 11.5px; color: #7dd3fc;
      word-break: break-all; user-select: all;
    }
    .auth-wrap { max-width: 420px; margin: 36px auto; width: 100%; }
    .table-row {
      display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
      padding: 10px 12px; border-radius: 10px; background: #0b101b; border: 1px solid var(--border);
    }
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
        <div>
          <div class="title">
            <span id="serverNameHeading">${escapeAttr(opts.serverName)}</span>
            <span class="pill pill-cyan">Admin WebGUI</span>
            <span class="pill">v${escapeAttr(opts.version)}</span>
          </div>
          <div class="row" style="margin-top:4px;">
            <span id="connPill" class="pill"><span class="dot"></span><span id="connText">Connecting…</span></span>
            <span id="userPill" class="pill hidden"></span>
          </div>
        </div>
      </div>
      <div id="topActions" class="row hidden">
        <button id="logoutBtn" class="btn btn-sm" type="button">Sign Out</button>
      </div>
    </header>

    <!-- FIRST-RUN ADMIN SETUP -->
    <section id="setupView" class="auth-wrap hidden">
      <div id="setupFormCard" class="card">
        <h2>Welcome to ClipDrop Server</h2>
        <p class="muted" style="margin:0;">Create the initial Administrator account to secure your self-hosted Unraid / Docker server.</p>
        <input id="setupServerName" class="input" type="text" placeholder="Server Name (e.g. Home Unraid ClipDrop)" value="ClipDrop Server" />
        <input id="setupUsername" class="input" type="text" placeholder="Admin Username (e.g. admin)" autocomplete="username" />
        <input id="setupDisplayName" class="input" type="text" placeholder="Display Name" />
        <input id="setupPassword" class="input" type="password" placeholder="Password (min 6 characters)" autocomplete="new-password" />
        <button id="setupSubmitBtn" class="btn btn-primary" type="button">Create Admin Account</button>
        <div id="setupError" class="muted" style="color:var(--red);"></div>
      </div>

      <div id="setupRecoveryCard" class="card hidden" style="border-color:rgba(251,191,36,0.45);">
        <h2>Save Your One-Time Admin Recovery Key</h2>
        <p class="muted" style="margin:0;">Store this recovery key in a password manager. It is shown <strong>only once</strong> and lets you reset your admin password without SMTP email.</p>
        <div id="setupRecoveryKeyBox" class="code-box" style="font-size:14px; font-weight:700; letter-spacing:0.08em; text-align:center;"></div>
        <div class="row">
          <button id="copySetupRecoveryBtn" class="btn btn-sm" type="button" style="flex:1;">Copy Recovery Key</button>
          <button id="continueAfterSetupBtn" class="btn btn-primary btn-sm" type="button" style="flex:1;">I've Saved It → Continue</button>
        </div>
      </div>
    </section>

    <!-- LOGIN & PASSWORD RECOVERY VIEW -->
    <section id="loginView" class="auth-wrap hidden">
      <div id="loginCard" class="card">
        <h2>Sign In to Server Admin</h2>
        <p class="muted" style="margin:0;">Manage users, devices, and server settings. Looking to send photos or files? Open <a href="/app" style="color:var(--accent);">/app</a> on your phone or browser.</p>
        <input id="loginUsername" class="input" type="text" placeholder="Username" autocomplete="username" />
        <input id="loginPassword" class="input" type="password" placeholder="Password" autocomplete="current-password" />
        <button id="loginSubmitBtn" class="btn btn-primary" type="button">Sign In</button>
        <div class="row" style="justify-content:space-between;">
          <div id="loginError" class="muted" style="color:var(--red);"></div>
          <button id="showRecoverBtn" class="btn btn-sm" type="button" style="background:transparent; border-color:transparent; color:var(--accent); padding:2px 4px;">Forgot password?</button>
        </div>
      </div>

      <div id="recoverCard" class="card hidden">
        <div class="row" style="justify-content:space-between;">
          <h2>Password Recovery</h2>
          <button id="backToLoginBtn" class="btn btn-sm" type="button">← Back</button>
        </div>
        <div class="table-row" style="flex-direction:column; align-items:flex-start; gap:4px;">
          <div style="font-weight:600; font-size:12.5px;">Standard Users</div>
          <div class="muted">Ask your server administrator to reset your password under <strong>Admin → Users</strong>.</div>
        </div>
        <div id="recoverFormWrap" style="display:flex; flex-direction:column; gap:8px;">
          <div style="font-weight:600; font-size:12.5px;">Admin Recovery (One-Time Recovery Key)</div>
          <input id="recUsername" class="input" type="text" placeholder="Admin Username" autocomplete="username" />
          <input id="recKey" class="input" type="text" placeholder="Recovery Key (XXXX-XXXX-XXXX-XXXX-XXXX-XXXX)" style="text-transform:uppercase; font-family:Consolas, monospace;" />
          <input id="recNewPassword" class="input" type="password" placeholder="New Admin Password (min 6 characters)" autocomplete="new-password" />
          <button id="recSubmitBtn" class="btn btn-primary" type="button">Reset Admin Password</button>
          <div id="recError" class="muted" style="color:var(--red);"></div>
          <div class="muted" style="font-size:11.5px; border-top:1px solid var(--border); padding-top:8px;">
            Lost your recovery key too? Open the container console (e.g. Unraid Docker Console) and run <code>clipdrop-reset-password</code>.
          </div>
        </div>
        <div id="recoverSuccessBox" class="hidden" style="display:flex; flex-direction:column; gap:8px;">
          <div style="color:var(--green); font-weight:600; font-size:13px;">Admin password updated &amp; active sessions revoked ✓</div>
          <div class="muted">Your previous recovery key is now invalid. Save your fresh one-time recovery key below:</div>
          <div id="recFreshKeyBox" class="code-box" style="font-size:13.5px; font-weight:700; letter-spacing:0.08em; text-align:center;"></div>
          <div class="row">
            <button id="copyRecFreshKeyBtn" class="btn btn-sm" type="button" style="flex:1;">Copy New Recovery Key</button>
            <button id="recDoneSignInBtn" class="btn btn-primary btn-sm" type="button" style="flex:1;">Sign In Now</button>
          </div>
        </div>
      </div>
    </section>

    <!-- AUTHENTICATED ADMIN WORKSPACE -->
    <div id="mainView" class="hidden" style="display:flex; flex-direction:column; gap:14px;">
      <nav class="nav">
        <button class="tab-btn active" data-tab="overview" type="button">Overview</button>
        <button class="tab-btn" data-tab="devices" type="button">Devices</button>
        <button id="adminTabBtn" class="tab-btn hidden" data-tab="admin" type="button">Admin → Users</button>
        <button class="tab-btn" data-tab="settings" type="button">Settings</button>
      </nav>

      <!-- OVERVIEW / STATUS TAB -->
      <section id="tab-overview" style="display:flex; flex-direction:column; gap:14px;">
        <div class="stats-grid">
          <div class="stat-box">
            <span class="stat-label">Server Uptime</span>
            <span id="statUptime" class="stat-value">—</span>
            <span id="statVersion" class="muted">v${escapeAttr(opts.version)}</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">Users</span>
            <span id="statUsers" class="stat-value">—</span>
            <span class="muted">Active workspaces</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">Paired Devices</span>
            <span id="statDevices" class="stat-value">—</span>
            <span id="statDevicesDetail" class="muted">Online vs. Asleep</span>
          </div>
          <div class="stat-box">
            <span class="stat-label">Storage Usage</span>
            <span id="statMediaUsage" class="stat-value">—</span>
            <span id="statConfigUsage" class="muted">/media &amp; /config</span>
          </div>
        </div>

        <div class="card">
          <div class="row" style="justify-content:space-between;">
            <h2>Endpoints &amp; Retention</h2>
            <span id="statRetentionPill" class="pill">Retention: Forever</span>
          </div>
          <div style="display:flex; flex-direction:column; gap:8px;">
            <div>
              <div class="muted" style="margin-bottom:4px;">Active Public / Tailscale Serve URL</div>
              <div id="ovPublicUrl" class="code-box">—</div>
            </div>
            <div>
              <div class="muted" style="margin-bottom:4px;">Detected LAN IPv4 URL</div>
              <div id="ovLanUrl" class="code-box">—</div>
            </div>
          </div>
        </div>

        <div class="card">
          <h2>Mobile PWA Client (/app)</h2>
          <p class="muted" style="margin:0;">Scan with your iPhone, iPad, or Android camera to install the Mobile PWA, or add a paired device in the Devices tab.</p>
          <div class="row" style="align-items:center; gap:16px;">
            <img id="ovPwaQr" src="" alt="Mobile PWA QR Code" style="width:156px; height:156px; border-radius:10px; background:#fff; padding:6px;" />
            <div style="flex:1; min-width:220px; display:flex; flex-direction:column; gap:8px;">
              <div id="ovPwaUrl" class="code-box">—</div>
              <div class="row">
                <button id="ovCopyPwaBtn" class="btn btn-sm" type="button">Copy /app URL</button>
                <a class="muted" href="/app" style="font-size:12px; color:var(--accent); text-decoration:none; margin-left:4px;">/app ↗</a>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- DEVICES TAB -->
      <section id="tab-devices" class="hidden" style="display:flex; flex-direction:column; gap:14px;">
        <div class="card">
          <h2>+ Add Device</h2>
          <div class="row">
            <input id="newDeviceName" class="input" type="text" placeholder="Device name (e.g. My iPhone, Workstation)" style="flex:2; min-width:180px;" />
            <select id="newDeviceType" style="flex:1; min-width:160px;">
              <option value="iphone">iPhone / iPad</option>
              <option value="desktop">Windows Desktop Client</option>
              <option value="android">Android</option>
              <option value="browser">Browser</option>
              <option value="shortcut">Apple Shortcut</option>
            </select>
            <button id="addDeviceBtn" class="btn btn-primary" type="button">+ Add Device</button>
          </div>

          <div id="pairResultBox" class="card hidden" style="background:#0a0f18; border-color:rgba(56,189,248,0.45);">
            <div class="row" style="justify-content:space-between;">
              <strong id="pairResultTitle">Device Ready to Pair</strong>
              <button id="closePairResultBtn" class="btn btn-sm" type="button">Done</button>
            </div>
            <div class="row" style="align-items:flex-start; gap:16px;">
              <img id="pairQrImg" src="" alt="QR Code" style="width:180px; height:180px; border-radius:10px; background:#fff; padding:6px;" />
              <div style="flex:1; min-width:220px; display:flex; flex-direction:column; gap:8px;">
                <div class="muted">Server URL (for Desktop Client Mode):</div>
                <div id="pairServerUrl" class="code-box"></div>
                <div class="muted">Single-Use 6-Char Pairing PIN (10 min):</div>
                <div id="pairPinDisplay" class="code-box" style="font-size:20px; letter-spacing:0.25em; font-weight:700; text-align:center;"></div>
                <div class="muted">Mobile PWA Pair Link:</div>
                <div id="pairPwaLink" class="code-box"></div>
                <div class="muted">Apple Shortcut Endpoint (Step 1 → Copy, Step 2 → Install):</div>
                <div id="pairShortcutUrl" class="code-box"></div>
                <div class="row">
                  <button id="copyPairShortcutBtn" class="btn btn-primary btn-sm" type="button">1. Copy Shortcut Endpoint</button>
                  <a id="installShortcutBtn" class="btn btn-sm" href="${escapeAttr(opts.appleShortcutUrl)}" target="_blank" rel="noopener noreferrer">2. Install Apple Shortcut ↗</a>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="card">
          <h2>Paired Devices</h2>
          <div id="devicesList" style="display:flex; flex-direction:column; gap:8px;"></div>
        </div>
      </section>

      <!-- ADMIN -> USERS TAB -->
      <section id="tab-admin" class="hidden" style="display:flex; flex-direction:column; gap:14px;">
        <div class="card">
          <h2>Create Local User</h2>
          <div class="row">
            <input id="admUsername" class="input" type="text" placeholder="Username" style="flex:1; min-width:130px;" />
            <input id="admDisplayName" class="input" type="text" placeholder="Display Name" style="flex:1; min-width:140px;" />
            <input id="admPassword" class="input" type="password" placeholder="Password (min 6)" style="flex:1; min-width:140px;" />
            <input id="admQuotaMb" class="input" type="number" min="0" placeholder="Quota MB (0=unlimited)" style="width:170px;" />
            <select id="admRole" style="width:110px;">
              <option value="user">User</option>
              <option value="admin">Admin</option>
            </select>
            <button id="admCreateUserBtn" class="btn btn-primary" type="button">Create User</button>
          </div>
          <div id="admError" class="muted" style="color:var(--red);"></div>
        </div>
        <div class="card">
          <h2>Users &amp; Storage Usage</h2>
          <div id="admUsersList" style="display:flex; flex-direction:column; gap:8px;"></div>
        </div>
      </section>

      <!-- SETTINGS TAB -->
      <section id="tab-settings" class="hidden" style="display:flex; flex-direction:column; gap:14px;">
        <div id="adminSettingsCard" class="card hidden">
          <h2>Server Settings (Admin)</h2>
          <div class="row">
            <div style="flex:1; min-width:200px;">
              <div class="muted" style="margin-bottom:4px;">Server Name</div>
              <input id="setServerName" class="input" type="text" />
            </div>
            <div style="flex:1; min-width:220px;">
              <div class="muted" style="margin-bottom:4px;">Public / Tailscale URL Override (optional)</div>
              <input id="setPublicUrl" class="input" type="url" placeholder="https://clipdrop.your-tailnet.ts.net" />
            </div>
          </div>
          <div class="row">
            <div style="width:180px;">
              <div class="muted" style="margin-bottom:4px;">Retention Days (0 = forever)</div>
              <input id="setRetentionDays" class="input" type="number" min="0" max="3650" />
            </div>
            <div style="width:180px;">
              <div class="muted" style="margin-bottom:4px;">Max Upload (MB)</div>
              <input id="setMaxUploadMb" class="input" type="number" min="10" max="4096" />
            </div>
          </div>
          <div>
            <button id="saveSettingsBtn" class="btn btn-primary" type="button">Save Server Settings</button>
          </div>
        </div>

        <div id="adminRecoveryCard" class="card hidden">
          <div class="row" style="justify-content:space-between;">
            <h2>Admin Recovery Key</h2>
            <span id="recoveryStatusPill" class="pill">—</span>
          </div>
          <p class="muted" style="margin:0;">Allows resetting the Admin password from the Login screen without SMTP. Regenerating invalidates any previous key.</p>
          <div class="row">
            <input id="regenCurPwd" class="input" type="password" placeholder="Current Admin Password" style="flex:1; min-width:180px;" />
            <button id="regenRecoveryBtn" class="btn btn-primary" type="button">Regenerate Recovery Key</button>
          </div>
          <div id="regenResultBox" class="hidden" style="display:flex; flex-direction:column; gap:8px;">
            <div class="muted" style="color:var(--amber);">Save this key now — it will not be shown again:</div>
            <div id="regenKeyBox" class="code-box" style="font-size:13.5px; font-weight:700; letter-spacing:0.08em; text-align:center;"></div>
            <div>
              <button id="copyRegenKeyBtn" class="btn btn-sm" type="button">Copy Recovery Key</button>
            </div>
          </div>
        </div>

        <div id="changePasswordCard" class="card">
          <h2>Change Password</h2>
          <div class="row">
            <input id="curPwd" class="input" type="password" placeholder="Current password" style="flex:1; min-width:160px;" />
            <input id="newPwd" class="input" type="password" placeholder="New password (min 6)" style="flex:1; min-width:160px;" />
            <button id="changePwdBtn" class="btn btn-primary" type="button">Update Password</button>
          </div>
        </div>
      </section>
    </div>
  </div>

  <div id="toast" class="toast hidden"></div>

  <script>
    (() => {
      const SERVER_VERSION = ${versionJson};
      const APPLE_SHORTCUT_URL = ${shortcutInstallJson};
      const INITIAL_ORIGIN = ${publicOriginJson};

      const $ = (id) => document.getElementById(id);
      let me = null;
      let devices = [];
      let toastTimer = null;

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

      function formatUptime(ms) {
        const sec = Math.max(0, Math.floor((ms || 0) / 1000));
        const d = Math.floor(sec / 86400);
        const h = Math.floor((sec % 86400) / 3600);
        const m = Math.floor((sec % 3600) / 60);
        if (d > 0) return d + "d " + h + "h " + m + "m";
        if (h > 0) return h + "h " + m + "m";
        return m + "m " + (sec % 60) + "s";
      }

      function setConn(tone, text) {
        $("connPill").className = "pill pill-" + tone;
        $("connText").textContent = text;
      }

      async function copyText(str, label) {
        try {
          await navigator.clipboard.writeText(str);
          showToast((label || "Copied") + " ✓");
        } catch {
          showToast("Copy failed — select and copy manually");
        }
      }

      function switchTab(name) {
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
        ["overview", "devices", "admin", "settings"].forEach((t) => {
          $("tab-" + t).classList.toggle("hidden", t !== name);
        });
        if (name === "overview") void loadOverview();
        if (name === "devices") void loadDevices();
        if (name === "admin") void loadAdminUsers();
      }

      async function loadOverview() {
        try {
          const res = await fetch("/api/overview", { cache: "no-store" });
          if (!res.ok) return;
          const d = await res.json();
          if (!d.ok) return;
          $("statUptime").textContent = formatUptime(d.uptimeMs);
          $("statVersion").textContent = "v" + (d.version || SERVER_VERSION) + " • Max upload " + (d.maxUploadMb || 250) + " MB";
          $("statUsers").textContent = String(d.userCount ?? 1);
          $("statDevices").textContent = String((d.onlineDeviceCount || 0) + (d.asleepDeviceCount || 0));
          $("statDevicesDetail").textContent = (d.onlineDeviceCount || 0) + " online • " + (d.asleepDeviceCount || 0) + " asleep";
          $("statMediaUsage").textContent = formatBytes(d.totalMediaBytes || 0);
          $("statConfigUsage").textContent = "/media • /config thumbs: " + formatBytes(d.totalConfigThumbBytes || 0);
          $("statRetentionPill").textContent = d.retentionDays > 0 ? "Retention: " + d.retentionDays + " days" : "Retention: Forever";
          $("ovPublicUrl").textContent = d.publicOrigin || INITIAL_ORIGIN;
          $("ovLanUrl").textContent = d.lanUrl || d.publicOrigin || INITIAL_ORIGIN;
          $("ovPwaUrl").textContent = d.pwaUrl || (INITIAL_ORIGIN + "/app");
          if (d.pwaQrDataUrl) $("ovPwaQr").src = d.pwaQrDataUrl;
        } catch {}
      }

      async function loadDevices() {
        try {
          const res = await fetch("/api/devices", { cache: "no-store" });
          if (!res.ok) return;
          const data = await res.json();
          if (data.ok && Array.isArray(data.devices)) {
            devices = data.devices;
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
              left.innerHTML = '<div style="font-weight:600;"></div><div class="muted"></div>';
              left.querySelector("div").textContent = d.name + " (" + d.type + ")";
              left.querySelector(".muted").textContent = d.online ? "Online now" : "Asleep / Offline";
              const right = document.createElement("div");
              right.className = "row";

              if (d.shortcutEndpoint) {
                const scBtn = document.createElement("button");
                scBtn.className = "btn btn-sm";
                scBtn.textContent = "Copy Shortcut URL";
                scBtn.onclick = () => void copyText(d.shortcutEndpoint, "Shortcut endpoint");
                right.appendChild(scBtn);
              }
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
                if (r.ok) { showToast("Device revoked"); void loadDevices(); void loadOverview(); }
              };
              right.append(renBtn, revBtn);
              row.append(left, right);
              list.appendChild(row);
            }
          }
        } catch {}
      }

      async function loadAdminUsers() {
        if (!me || me.user.role !== "admin") return;
        try {
          const res = await fetch("/api/admin/users", { cache: "no-store" });
          if (!res.ok) return;
          const data = await res.json();
          const list = $("admUsersList");
          list.innerHTML = "";
          for (const u of data.users || []) {
            const row = document.createElement("div");
            row.className = "table-row";
            const left = document.createElement("div");
            left.innerHTML = '<div style="font-weight:600;"></div><div class="muted"></div>';
            left.querySelector("div").textContent = u.displayName + " (@" + u.username + ") • " + u.role + (u.disabled ? " [DISABLED]" : "");
            const quotaLabel = u.quotaMb ? " / " + u.quotaMb + " MB" : " (Unlimited)";
            left.querySelector(".muted").textContent =
              "Used: " + formatBytes(u.storageUsedBytes) + quotaLabel + " • " + u.deviceCount + " device(s) • " + u.itemCount + " item(s)";
            const right = document.createElement("div");
            right.className = "row";

            const pwdBtn = document.createElement("button");
            pwdBtn.className = "btn btn-sm";
            pwdBtn.textContent = "Reset Password";
            pwdBtn.onclick = async () => {
              const np = prompt("New password for @" + u.username + " (min 6 chars):");
              if (!np) return;
              const r = await fetch("/api/admin/users/" + encodeURIComponent(u.id), {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ password: np }),
              });
              showToast(r.ok ? "Password updated ✓" : "Password update failed");
            };
            const quotaBtn = document.createElement("button");
            quotaBtn.className = "btn btn-sm";
            quotaBtn.textContent = "Set Quota";
            quotaBtn.onclick = async () => {
              const q = prompt("Storage quota in MB (0 = unlimited):", String(u.quotaMb || 0));
              if (q === null) return;
              const num = Number(q);
              const r = await fetch("/api/admin/users/" + encodeURIComponent(u.id), {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ quotaMb: num > 0 ? num : null }),
              });
              if (r.ok) { showToast("Quota updated ✓"); void loadAdminUsers(); }
            };
            right.append(pwdBtn, quotaBtn);
            if (u.id !== me.user.id) {
              const disBtn = document.createElement("button");
              disBtn.className = "btn btn-sm";
              disBtn.textContent = u.disabled ? "Enable" : "Disable";
              disBtn.onclick = async () => {
                const r = await fetch("/api/admin/users/" + encodeURIComponent(u.id), {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ disabled: !u.disabled }),
                });
                if (r.ok) void loadAdminUsers();
              };
              const delBtn = document.createElement("button");
              delBtn.className = "btn btn-sm btn-danger";
              delBtn.textContent = "Delete";
              delBtn.onclick = async () => {
                if (!confirm("Delete user @" + u.username + " and all their files?")) return;
                const r = await fetch("/api/admin/users/" + encodeURIComponent(u.id), { method: "DELETE" });
                if (r.ok) { showToast("User deleted"); void loadAdminUsers(); void loadOverview(); }
              };
              right.append(disBtn, delBtn);
            }
            row.append(left, right);
            list.appendChild(row);
          }
        } catch {}
      }

      async function bootstrap() {
        try {
          const res = await fetch("/api/auth/me", { cache: "no-store" });
          const data = await res.json();
          if (data.settings?.serverName) $("serverNameHeading").textContent = data.settings.serverName;

          if (data.setupRequired) {
            setConn("amber", "Setup Required");
            $("setupView").classList.remove("hidden");
            $("loginView").classList.add("hidden");
            $("mainView").classList.add("hidden");
            return;
          }

          if (!data.authenticated) {
            setConn("amber", "Sign In Required");
            $("setupView").classList.add("hidden");
            $("loginView").classList.remove("hidden");
            $("mainView").classList.add("hidden");
            return;
          }

          me = data;
          setConn("green", "Server Online");
          $("setupView").classList.add("hidden");
          $("loginView").classList.add("hidden");
          $("mainView").classList.remove("hidden");
          $("topActions").classList.remove("hidden");
          $("userPill").classList.remove("hidden");
          $("userPill").textContent = "@" + data.user.username + " (" + data.user.role + ")";

          const isAdmin = data.user.role === "admin" && data.via === "session";
          $("adminTabBtn").classList.toggle("hidden", !isAdmin);
          $("adminSettingsCard").classList.toggle("hidden", !isAdmin);
          $("adminRecoveryCard").classList.toggle("hidden", !isAdmin);
          $("changePasswordCard").classList.toggle("hidden", data.via !== "session");
          if (isAdmin) {
            const hasKey = Boolean(data.hasRecoveryKey);
            $("recoveryStatusPill").className = "pill " + (hasKey ? "pill-green" : "pill-amber");
            $("recoveryStatusPill").textContent = hasKey ? "Configured ✓" : "Not Configured";
          }
          if (isAdmin && data.settings) {
            $("setServerName").value = data.settings.serverName || "ClipDrop Server";
            $("setPublicUrl").value = data.settings.publicUrl || "";
            $("setRetentionDays").value = String(data.settings.retentionDays || 0);
            $("setMaxUploadMb").value = String(data.settings.maxUploadMb || 250);
          }

          void loadOverview();
          void loadDevices();
        } catch {
          setConn("red", "Offline");
        }
      }

      // Event wiring
      document.querySelectorAll(".tab-btn").forEach((b) => {
        b.onclick = () => switchTab(b.dataset.tab);
      });

      $("setupSubmitBtn").onclick = async () => {
        $("setupError").textContent = "";
        const res = await fetch("/api/auth/setup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            serverName: $("setupServerName").value.trim(),
            username: $("setupUsername").value.trim(),
            displayName: $("setupDisplayName").value.trim(),
            password: $("setupPassword").value,
          }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { $("setupError").textContent = d.error || "Setup failed"; return; }
        if (d.recoveryKey) {
          $("setupFormCard").classList.add("hidden");
          $("setupRecoveryKeyBox").textContent = d.recoveryKey;
          $("setupRecoveryCard").classList.remove("hidden");
          return;
        }
        location.reload();
      };

      $("copySetupRecoveryBtn").onclick = () =>
        void copyText($("setupRecoveryKeyBox").textContent || "", "Recovery key");
      $("continueAfterSetupBtn").onclick = () => location.reload();

      $("showRecoverBtn").onclick = () => {
        $("loginCard").classList.add("hidden");
        $("recoverCard").classList.remove("hidden");
        $("recoverFormWrap").classList.remove("hidden");
        $("recoverSuccessBox").classList.add("hidden");
        $("recError").textContent = "";
      };
      $("backToLoginBtn").onclick = () => {
        $("recoverCard").classList.add("hidden");
        $("loginCard").classList.remove("hidden");
      };
      $("recDoneSignInBtn").onclick = () => {
        $("recoverCard").classList.add("hidden");
        $("loginCard").classList.remove("hidden");
      };
      $("copyRecFreshKeyBtn").onclick = () =>
        void copyText($("recFreshKeyBox").textContent || "", "New recovery key");

      $("recSubmitBtn").onclick = async () => {
        $("recError").textContent = "";
        const res = await fetch("/api/auth/recover", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: $("recUsername").value.trim(),
            recoveryKey: $("recKey").value.trim(),
            newPassword: $("recNewPassword").value,
          }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.ok) {
          $("recError").textContent = d.error || "Recovery failed";
          return;
        }
        $("recUsername").value = "";
        $("recKey").value = "";
        $("recNewPassword").value = "";
        $("recoverFormWrap").classList.add("hidden");
        $("recFreshKeyBox").textContent = d.recoveryKey || "";
        $("recoverSuccessBox").classList.remove("hidden");
      };

      $("regenRecoveryBtn").onclick = async () => {
        const res = await fetch("/api/auth/recovery-key/regenerate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ currentPassword: $("regenCurPwd").value }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.ok) {
          showToast(d.error || "Regeneration failed");
          return;
        }
        $("regenCurPwd").value = "";
        $("regenKeyBox").textContent = d.recoveryKey || "";
        $("regenResultBox").classList.remove("hidden");
        $("recoveryStatusPill").className = "pill pill-green";
        $("recoveryStatusPill").textContent = "Configured ✓";
        showToast("Recovery key regenerated ✓");
      };
      $("copyRegenKeyBtn").onclick = () =>
        void copyText($("regenKeyBox").textContent || "", "Recovery key");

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
      $("loginPassword").onkeydown = (e) => { if (e.key === "Enter") $("loginSubmitBtn").click(); };

      $("logoutBtn").onclick = async () => {
        await fetch("/api/auth/logout", { method: "POST" });
        location.reload();
      };

      $("ovCopyPwaBtn").onclick = () => void copyText($("ovPwaUrl").textContent || "", "Mobile PWA URL");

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
        $("pairServerUrl").textContent = d.publicOrigin || INITIAL_ORIGIN;
        $("pairPinDisplay").textContent = d.pin || "";
        $("pairPwaLink").textContent = d.pwaPairUrl || "";
        $("pairShortcutUrl").textContent = d.shortcutEndpoint || "";
        $("installShortcutBtn").href = d.appleShortcutInstallUrl || APPLE_SHORTCUT_URL;
        $("pairResultBox").classList.remove("hidden");
        void loadDevices();
        void loadOverview();
      };

      $("closePairResultBtn").onclick = () => $("pairResultBox").classList.add("hidden");
      $("copyPairShortcutBtn").onclick = () => void copyText($("pairShortcutUrl").textContent || "", "Shortcut endpoint");

      $("admCreateUserBtn").onclick = async () => {
        $("admError").textContent = "";
        const res = await fetch("/api/admin/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            username: $("admUsername").value.trim(),
            displayName: $("admDisplayName").value.trim(),
            password: $("admPassword").value,
            quotaMb: Number($("admQuotaMb").value) > 0 ? Number($("admQuotaMb").value) : null,
            role: $("admRole").value,
          }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) { $("admError").textContent = d.error || "Create user failed"; return; }
        $("admUsername").value = "";
        $("admDisplayName").value = "";
        $("admPassword").value = "";
        $("admQuotaMb").value = "";
        showToast("User created ✓");
        void loadAdminUsers();
        void loadOverview();
      };

      $("saveSettingsBtn").onclick = async () => {
        const res = await fetch("/api/admin/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            serverName: $("setServerName").value.trim(),
            publicUrl: $("setPublicUrl").value.trim(),
            retentionDays: Number($("setRetentionDays").value) || 0,
            maxUploadMb: Number($("setMaxUploadMb").value) || 250,
          }),
        });
        if (res.ok) {
          showToast("Server settings saved ✓");
          void bootstrap();
        } else {
          showToast("Save failed");
        }
      };

      $("changePwdBtn").onclick = async () => {
        const res = await fetch("/api/auth/password", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            currentPassword: $("curPwd").value,
            newPassword: $("newPwd").value,
          }),
        });
        const d = await res.json().catch(() => ({}));
        if (res.ok) {
          $("curPwd").value = "";
          $("newPwd").value = "";
          showToast("Password updated ✓");
        } else {
          showToast(d.error || "Password update failed");
        }
      };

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
