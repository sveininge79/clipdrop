import React, { useState } from "react";
import type { RtcDiagnostics } from "./rtc-peer";
import type { AppConfig, AppSnapshot, SystemCheckReport } from "./types";

type SettingsSection = "general" | "cloud" | "devices" | "notifications" | "health";

export interface SettingsPageProps {
  snapshot: AppSnapshot;
  rtcDiag: RtcDiagnostics;
  onBack: () => void;
  onPatchConfig: (patch: Partial<AppConfig>, feedback?: string) => Promise<void>;
  onSnapshotUpdate: (next: AppSnapshot) => void;
  onOpenPairModal: () => void;
  onOpenWizard: () => void;
  onToast: (msg: string) => void;
}

export function SettingsPage({
  snapshot,
  rtcDiag,
  onBack,
  onPatchConfig,
  onSnapshotUpdate,
  onOpenPairModal,
  onOpenWizard,
  onToast,
}: SettingsPageProps) {
  const { config, devices, connectionState } = snapshot;
  const hasCloud = Boolean(config.relayUrl.trim());
  const [section, setSection] = useState<SettingsSection>("general");
  const [deviceNameDraft, setDeviceNameDraft] = useState(config.deviceName);
  const [relayUrlDraft, setRelayUrlDraft] = useState(config.relayUrl);
  const [localHttpsUrlDraft, setLocalHttpsUrlDraft] = useState(config.localHttpsUrl || "");
  const [joinInput, setJoinInput] = useState("");
  const [joining, setJoining] = useState(false);
  const [savedNotice, setSavedNotice] = useState("Saved");
  const [systemCheckReport, setSystemCheckReport] = useState<SystemCheckReport | null>(null);
  const [systemChecking, setSystemChecking] = useState(false);

  const savePatch = async (patch: Partial<AppConfig>, msg?: string) => {
    setSavedNotice("Saving…");
    await onPatchConfig(patch, msg);
    setSavedNotice("Saved");
  };

  const runSystemCheck = async () => {
    setSystemChecking(true);
    try {
      const res = await window.clipdrop.runSystemCheck();
      setSystemCheckReport(res);
      setSection("health");
    } finally {
      setSystemChecking(false);
    }
  };

  const openGuide = async () => {
    const res = await window.clipdrop.openSetupGuide();
    if (!res.ok) onToast(res.error || "Could not open Setup Guide");
    else onToast("Opened Setup Guide in browser");
  };

  const navItems: Array<{ id: SettingsSection; label: string; badge?: number; icon: React.ReactNode }> = [
    {
      id: "general",
      label: "General & Storage",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
        </svg>
      ),
    },
    {
      id: "cloud",
      label: "Cloud Relay & Pairing",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z" />
        </svg>
      ),
    },
    {
      id: "devices",
      label: "Paired Devices",
      badge: devices.length,
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
          <line x1="8" y1="21" x2="16" y2="21" />
          <line x1="12" y1="17" x2="12" y2="21" />
        </svg>
      ),
    },
    {
      id: "notifications",
      label: "Notifications & Push",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
      ),
    },
    {
      id: "health",
      label: "System Health",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
        </svg>
      ),
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      {/* Settings Top Bar */}
      <header
        style={{
          height: 52,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 14px",
          background: "#101622",
          borderBottom: "1px solid var(--border)",
          // @ts-expect-error Electron drag region
          WebkitAppRegion: "drag",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            // @ts-expect-error Electron no-drag
            WebkitAppRegion: "no-drag",
          }}
        >
          <button className="btn btn-secondary" onClick={onBack}>
            ← Back to App
          </button>
          <span className="pill pill-green">Settings • {savedNotice}</span>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            // @ts-expect-error Electron no-drag
            WebkitAppRegion: "no-drag",
          }}
        >
          <button className="icon-btn" onClick={() => void window.clipdrop.windowControl("minimize")} title="Minimize">
            ─
          </button>
          <button className="icon-btn" onClick={() => void window.clipdrop.windowControl("maximize")} title="Maximize / Restore">
            ▢
          </button>
          <button
            className="icon-btn icon-btn-close"
            onClick={() => void window.clipdrop.windowControl("close")}
            title="Close to Tray"
          >
            ✕
          </button>
        </div>
      </header>

      {/* Main Split: Sidebar + Content */}
      <div className="cc-settings-body">
        <aside className="cc-sidebar">
          <div>
            <div className="cc-nav-group-label">Settings</div>
            <div className="cc-nav-list">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`cc-nav-item ${section === item.id ? "active" : ""}`}
                  onClick={() => setSection(item.id)}
                >
                  <span className="cc-nav-left">
                    {item.icon}
                    <span className="cc-nav-label">{item.label}</span>
                  </span>
                  {item.badge !== undefined && <span className="cc-nav-badge">{item.badge}</span>}
                </button>
              ))}
            </div>
          </div>

          <div
            style={{
              marginTop: "auto",
              paddingTop: 12,
              borderTop: "1px solid var(--border)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <button
              type="button"
              className="cc-nav-item"
              onClick={() => void openGuide()}
              style={{ color: "var(--accent)" }}
            >
              <span className="cc-nav-left">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
                  <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
                </svg>
                <span className="cc-nav-label">Setup Guide &amp; About</span>
              </span>
              <span className="cc-nav-badge">v{snapshot.appVersion}</span>
            </button>
            <button className="btn btn-danger" onClick={() => void window.clipdrop.quit()}>
              Quit ClipDrop
            </button>
          </div>
        </aside>

        <main className="cc-settings-content">
          {section === "general" && (
            <div className="cc-settings-grid">
              {/* Device & Behavior Card */}
              <div className="cc-settings-card">
                <h3>Device &amp; Behavior</h3>
                <div>
                  <label className="field-label">This PC's Display Name</label>
                  <div className="join-row">
                    <input
                      type="text"
                      className="input"
                      value={deviceNameDraft}
                      onChange={(e) => setDeviceNameDraft(e.target.value)}
                    />
                    <button
                      className="btn btn-primary"
                      onClick={() => void savePatch({ deviceName: deviceNameDraft }, "Device name saved")}
                    >
                      Save
                    </button>
                  </div>
                </div>

                <label className="toggle-row">
                  <div>
                    <div className="toggle-title">Launch ClipDrop at Windows startup</div>
                    <div className="muted">Start automatically in the system tray on login</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.autoStart}
                    onChange={(e) => void savePatch({ autoStart: e.target.checked })}
                  />
                </label>

                <label className="toggle-row">
                  <div>
                    <div className="toggle-title">Low-RAM Tray Mode (destroy window on close)</div>
                    <div className="muted">Reclaims Chromium memory when closed to tray; keeps sync active</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.lowRamTrayMode !== false}
                    onChange={(e) => void savePatch({ lowRamTrayMode: e.target.checked })}
                  />
                </label>

                <label className="toggle-row">
                  <div>
                    <div className="toggle-title">Open Photo Editor in Full-Window Mode</div>
                    <div className="muted">Auto-expands the editor canvas (synced with editor F/F11 toggle)</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(config.editorFullWindowMode)}
                    onChange={(e) => void savePatch({ editorFullWindowMode: e.target.checked })}
                  />
                </label>

                <label className="toggle-row">
                  <div>
                    <div className="toggle-title">Auto-Sync Clipboard (off by default)</div>
                    <div className="muted">Opt-in: automatically captures &amp; sends images you copy in Windows</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(config.autoSyncClipboard)}
                    onChange={(e) =>
                      void savePatch({ autoSyncClipboard: e.target.checked, shareSnips: e.target.checked })
                    }
                  />
                </label>

                <label className="toggle-row">
                  <div>
                    <div className="toggle-title">Windows Explorer "Send to ClipDrop"</div>
                    <div className="muted">Right-click any file in Explorer to send straight to devices</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={snapshot.explorerContextMenuEnabled}
                    onChange={async (e) => {
                      const res = await window.clipdrop.setContextMenuEnabled(e.target.checked);
                      if (res.snapshot) onSnapshotUpdate(res.snapshot);
                      onToast(
                        res.ok
                          ? e.target.checked
                            ? "Explorer context menu enabled ✓"
                            : "Explorer context menu removed"
                          : res.error || "Registry update failed",
                      );
                    }}
                  />
                </label>
              </div>

              {/* Save Folders Card */}
              <div className="cc-settings-card">
                <h3>Save Folders</h3>
                <label className="toggle-row">
                  <div>
                    <div className="toggle-title">Auto-save received items</div>
                    <div className="muted">Organizes drops into Photos/, Screenshots/, and Files/</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.saveToFolder}
                    onChange={(e) => void savePatch({ saveToFolder: e.target.checked })}
                  />
                </label>

                <div>
                  <label className="field-label">Root Folder</label>
                  <div className="join-row">
                    <input className="input" readOnly value={config.saveFolderPath} />
                    <button
                      className="btn btn-secondary"
                      onClick={async () => {
                        const res = await window.clipdrop.pickSaveFolder();
                        if (!res.canceled && res.snapshot) {
                          onSnapshotUpdate(res.snapshot);
                          onToast("Root folder updated");
                        }
                      }}
                    >
                      Browse
                    </button>
                  </div>
                </div>

                {(["Photos", "Screenshots", "Files"] as const).map((cat) => {
                  const val =
                    cat === "Photos"
                      ? config.customPhotosFolder || `${config.saveFolderPath}\\Photos`
                      : cat === "Screenshots"
                        ? config.customScreenshotsFolder || `${config.saveFolderPath}\\Screenshots`
                        : config.customFilesFolder || `${config.saveFolderPath}\\Files`;
                  return (
                    <div key={cat}>
                      <label className="field-label">{cat} Folder</label>
                      <div className="join-row">
                        <input className="input" readOnly value={val} />
                        <button
                          className="btn btn-secondary"
                          onClick={async () => {
                            const res = await window.clipdrop.pickCategoryFolder(cat);
                            if (!res.canceled && res.snapshot) {
                              onSnapshotUpdate(res.snapshot);
                              onToast(`${cat} folder updated`);
                            }
                          }}
                        >
                          Browse
                        </button>
                      </div>
                    </div>
                  );
                })}

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span className="muted">Date grouping</span>
                  <select
                    className="input"
                    style={{ width: "auto", padding: "5px 8px" }}
                    value={config.saveDateGrouping || "month"}
                    onChange={(e) =>
                      void savePatch({ saveDateGrouping: e.target.value as AppConfig["saveDateGrouping"] })
                    }
                  >
                    <option value="month">By Month (YYYY-MM)</option>
                    <option value="day">By Day (YYYY-MM-DD)</option>
                    <option value="flat">Flat (no date subfolder)</option>
                  </select>
                </div>

                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn btn-secondary" style={{ flex: 1 }} onClick={() => void window.clipdrop.openSaveFolder()}>
                    Open Folder
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={async () => {
                      const res = await window.clipdrop.resetSaveFolder();
                      if (res.ok && res.snapshot) {
                        onSnapshotUpdate(res.snapshot);
                        onToast("Reset to default folder");
                      }
                    }}
                  >
                    Reset
                  </button>
                </div>
              </div>

              {/* Cloudflare Relay Quick Card */}
              <div className="cc-settings-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <h3>Cloudflare Relay</h3>
                  <span className={`pill ${hasCloud && connectionState === "connected" ? "pill-green" : "pill-slate"}`}>
                    • {hasCloud ? (connectionState === "connected" ? "Connected" : connectionState) : "Local-Only"}
                  </span>
                </div>
                <div className="join-row">
                  <input
                    type="url"
                    className="input"
                    value={relayUrlDraft}
                    onChange={(e) => setRelayUrlDraft(e.target.value)}
                    placeholder="https://clipdrop-relay.<your-subdomain>.workers.dev"
                  />
                  <button
                    className="btn btn-primary"
                    onClick={() =>
                      void savePatch(
                        { relayUrl: relayUrlDraft },
                        relayUrlDraft.trim() ? "Cloud Relay updated ✓" : "Switched to Local-Only",
                      )
                    }
                  >
                    Apply
                  </button>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="btn btn-secondary" style={{ flex: 1 }} onClick={onOpenPairModal}>
                    Show Pairing QR
                  </button>
                  <button
                    className="btn btn-secondary"
                    style={{ flex: 1 }}
                    disabled={systemChecking}
                    onClick={() => void runSystemCheck()}
                  >
                    {systemChecking ? "Checking…" : "Run System Check"}
                  </button>
                </div>
              </div>

              {/* Help & Documentation Card */}
              <div className="cc-settings-card">
                <h3>Help &amp; Documentation</h3>
                <p className="muted" style={{ margin: 0 }}>
                  Open the bundled offline illustrated guide for Windows SmartScreen, Free Cloudflare Worker setup, iPhone/iPad Home Screen Push, Android Share Sheet, and troubleshooting.
                </p>
                <button className="btn btn-primary" style={{ width: "100%" }} onClick={() => void openGuide()}>
                  Open Setup &amp; Installation Guide
                </button>
                <button className="btn btn-secondary" style={{ width: "100%" }} onClick={onOpenWizard}>
                  Run First-Run Setup Wizard
                </button>
              </div>
            </div>
          )}

          {section === "cloud" && (
            <div className="cc-settings-grid">
              <div className="cc-settings-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <h3>Cloudflare Worker Relay</h3>
                  <span className={`pill ${hasCloud && connectionState === "connected" ? "pill-green" : "pill-slate"}`}>
                    • {hasCloud ? (connectionState === "connected" ? "Connected" : connectionState) : "Local-Only"}
                  </span>
                </div>
                <p className="muted" style={{ margin: 0 }}>
                  Local Wi-Fi server is always active at <code>{snapshot.localUrl}</code>. Add your own free Cloudflare Worker URL to sync over 5G and wake sleeping mobile devices.
                </p>
                <div className="join-row">
                  <input
                    type="url"
                    className="input"
                    value={relayUrlDraft}
                    onChange={(e) => setRelayUrlDraft(e.target.value)}
                    placeholder="https://clipdrop-relay.<your-subdomain>.workers.dev"
                  />
                  <button
                    className="btn btn-primary"
                    onClick={() => void savePatch({ relayUrl: relayUrlDraft }, "Relay URL saved")}
                  >
                    Apply
                  </button>
                  {hasCloud && (
                    <button
                      className="btn btn-secondary"
                      onClick={() => {
                        setRelayUrlDraft("");
                        void savePatch({ relayUrl: "" }, "Switched to Local-Only");
                      }}
                    >
                      Remove
                    </button>
                  )}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn btn-primary" style={{ flex: 1 }} onClick={onOpenPairModal}>
                    Show Pairing QR &amp; PIN
                  </button>
                  <button className="btn btn-secondary" onClick={() => void window.clipdrop.reconnect()}>
                    Reconnect
                  </button>
                </div>

                <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
                  <label className="field-label">Local HTTPS URL (Optional — Tailscale Serve / mkcert / Proxy)</label>
                  <p className="muted" style={{ margin: "2px 0 8px", fontSize: 11.5 }}>
                    Advertised ahead of <code>{snapshot.localUrl}</code> so the <code>https://</code> Home Screen PWA can upload directly over LAN without browser mixed-content blocks.
                  </p>
                  <div className="join-row">
                    <input
                      type="url"
                      className="input"
                      value={localHttpsUrlDraft}
                      onChange={(e) => setLocalHttpsUrlDraft(e.target.value)}
                      placeholder="https://my-pc.tailnet.ts.net"
                    />
                    <button
                      className="btn btn-primary"
                      onClick={() =>
                        void savePatch(
                          { localHttpsUrl: localHttpsUrlDraft },
                          localHttpsUrlDraft.trim() ? "Local HTTPS URL saved ✓" : "Cleared Local HTTPS URL",
                        )
                      }
                    >
                      Save
                    </button>
                  </div>
                </div>
              </div>

              <div className="cc-settings-card">
                <h3>Join Existing Room / Rotate Room</h3>
                <p className="muted" style={{ margin: 0 }}>
                  Paste a pairing code from another PC to join its Sync Room, or generate a brand-new private room ID &amp; token.
                </p>
                <div className="join-row">
                  <input
                    className="input"
                    value={joinInput}
                    onChange={(e) => setJoinInput(e.target.value)}
                    placeholder="clipdrop:eyJyIjo... or pairing link"
                  />
                  <button
                    className="btn btn-primary"
                    disabled={joining || !joinInput.trim()}
                    onClick={async () => {
                      setJoining(true);
                      try {
                        const updated = await window.clipdrop.joinRoom(joinInput);
                        onSnapshotUpdate(updated);
                        setRelayUrlDraft(updated.config.relayUrl);
                        setJoinInput("");
                        onToast("Joined Sync Room ✓");
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : "Invalid pairing code");
                      } finally {
                        setJoining(false);
                      }
                    }}
                  >
                    Join
                  </button>
                </div>
                <button
                  className="btn btn-secondary"
                  onClick={async () => {
                    const updated = await window.clipdrop.createNewRoom();
                    onSnapshotUpdate(updated);
                    onToast("Generated new private room ✓");
                  }}
                >
                  Generate New Private Room
                </button>
              </div>
            </div>
          )}

          {section === "devices" && (
            <div className="cc-settings-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h3>Paired Devices ({devices.length})</h3>
                <button className="btn btn-primary" onClick={onOpenPairModal}>
                  Pair New Device
                </button>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {devices.map((d) => {
                  const isSelf = d.deviceId === config.deviceId;
                  const isOnline = d.online !== false;
                  return (
                    <div
                      key={d.deviceId}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "10px 12px",
                        borderRadius: 10,
                        background: "#0b0f17",
                        border: "1px solid var(--border)",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <span className={`cc-dot ${isOnline ? "cc-dot-online" : "cc-dot-offline"}`} />
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            {d.deviceName} {isSelf ? "(This PC)" : ""}
                          </div>
                          <div className="muted" style={{ fontSize: 11.5 }}>
                            {d.role === "desktop" ? "Windows PC" : "Mobile / Tablet"} • {isOnline ? "Online" : "Asleep"}
                            {d.hasPushSubscription ? " • Push Enabled ✓" : ""}
                          </div>
                        </div>
                      </div>
                      {!isSelf && (
                        <button
                          className="btn btn-secondary"
                          onClick={async () => {
                            await window.clipdrop.forgetDevice(d.deviceId);
                            onToast(`Forgot ${d.deviceName}`);
                          }}
                        >
                          × Forget
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {section === "notifications" && (
            <div className="cc-settings-grid">
              <div className="cc-settings-card">
                <h3>Desktop Notifications &amp; Hotkeys</h3>
                <label className="toggle-row">
                  <div>
                    <div className="toggle-title">Incoming Drop Popup</div>
                    <div className="muted">Show dark-mode preview popup with View / Copy / Folder actions</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.notifications}
                    onChange={(e) => void savePatch({ notifications: e.target.checked })}
                  />
                </label>

                <label className="toggle-row">
                  <div>
                    <div className="toggle-title">Auto-resize Cloud Photos (1080p)</div>
                    <div className="muted">Cloud Relay (5G) only — Local Wi-Fi always stays full resolution</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.autoResize1080p}
                    onChange={(e) => void savePatch({ autoResize1080p: e.target.checked })}
                  />
                </label>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 4 }}>
                  <span className="muted">Global Toggle Hotkey</span>
                  <code>Ctrl+Shift+Alt+V</code>
                </div>
              </div>

              <div className="cc-settings-card">
                <h3>Mobile Web Push Readiness</h3>
                <p className="muted" style={{ margin: 0 }}>
                  When your Cloudflare Relay is configured, ClipDrop automatically sends lock-screen Web Push alerts to sleeping iPhone, iPad, and Android Home Screen PWAs that have enabled Push in Mobile Settings.
                </p>
                <div className="muted" style={{ fontSize: 12 }}>
                  Devices with Push enabled:{" "}
                  <strong style={{ color: "var(--green)" }}>
                    {devices.filter((d) => d.hasPushSubscription).length}
                  </strong>
                </div>
              </div>
            </div>
          )}

          {section === "health" && (
            <div className="cc-settings-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <div>
                  <h3>System Health Diagnostics</h3>
                  <div className="muted">Verify Cloudflare Relay, Room WebSocket/SQLite, Local Wi-Fi, Storage &amp; Windows hooks</div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn btn-primary" disabled={systemChecking} onClick={() => void runSystemCheck()}>
                    {systemChecking ? "Checking…" : "Run System Check"}
                  </button>
                  {systemCheckReport && (
                    <button
                      className="btn btn-secondary"
                      onClick={async () => {
                        await window.clipdrop.copyText(systemCheckReport.redactedReport);
                        onToast("Redacted diagnostic report copied ✓");
                      }}
                    >
                      Copy Report
                    </button>
                  )}
                </div>
              </div>

              {systemCheckReport && (
                <div className="diag-list">
                  {systemCheckReport.checks.map((c) => (
                    <div key={c.name} className="diag-row">
                      <span className={`diag-badge diag-${c.status}`}>
                        {c.status === "pass" ? "✓" : c.status === "warn" ? "!" : "✕"}
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 12.5 }}>
                          {c.name}
                          {c.latencyMs !== undefined && <span className="muted"> ({c.latencyMs} ms)</span>}
                        </div>
                        <div className="muted" style={{ fontSize: 11.5, wordBreak: "break-word" }}>
                          {c.detail}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div
                style={{
                  marginTop: 6,
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "#0b0f17",
                  border: "1px solid var(--border)",
                  fontFamily: 'Consolas, "Cascadia Code", monospace',
                  fontSize: 11.5,
                  color: "var(--muted)",
                }}
              >
                WebRTC LAN: ICE={rtcDiag.iceState} • DC={rtcDiag.dcState} • LAN Peers={snapshot.lanPeerCount} • Step={rtcDiag.lastStep} (tx:{rtcDiag.iceTxCount}/rx:{rtcDiag.iceRxCount})
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Bottom Status Bar */}
      <footer className="cc-statusbar">
        <span>
          Ready • Local Wi-Fi ({snapshot.localUrl}) •{" "}
          {hasCloud ? `Cloud Relay (${snapshot.relayVersion ? `v${snapshot.relayVersion}` : connectionState})` : "Local-Only Mode"}
        </span>
        <span>ClipDrop Desktop v{snapshot.appVersion}</span>
      </footer>
    </div>
  );
}
