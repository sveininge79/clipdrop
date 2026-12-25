import React, { useState } from "react";
import type { AppConfig, AppSnapshot, SystemCheckReport } from "./types";

type SettingsSection = "general" | "server" | "devices" | "notifications" | "health";

export interface SettingsPageProps {
  snapshot: AppSnapshot;
  onBack: () => void;
  onPatchConfig: (patch: Partial<AppConfig>, feedback?: string) => Promise<void>;
  onSnapshotUpdate: (next: AppSnapshot) => void;
  onOpenPairModal: () => void;
  onOpenWizard: () => void;
  onToast: (msg: string) => void;
}

export function SettingsPage({
  snapshot,
  onBack,
  onPatchConfig,
  onSnapshotUpdate,
  onOpenPairModal,
  onOpenWizard,
  onToast,
}: SettingsPageProps) {
  const { config, devices } = snapshot;
  const activeUrl = snapshot.pairing.activeBaseUrl || snapshot.localUrl;
  const [section, setSection] = useState<SettingsSection>("general");
  const [deviceNameDraft, setDeviceNameDraft] = useState(config.deviceName);
  const [portDraft, setPortDraft] = useState(String(config.serverPort || 47821));
  const [maxUploadDraft, setMaxUploadDraft] = useState(String(config.maxUploadMb || 250));
  const [customShareUrlDraft, setCustomShareUrlDraft] = useState(config.customShareUrl || "");
  const [hubUrlDraft, setHubUrlDraft] = useState(config.remoteServerUrl || "");
  const [hubPinDraft, setHubPinDraft] = useState("");
  const [hubPairing, setHubPairing] = useState(false);
  const [hubPairError, setHubPairError] = useState<string | null>(null);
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
      id: "server",
      label: "Connection Mode & Server",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.55a11 11 0 0 1 14.08 0" />
          <path d="M1.42 9a16 16 0 0 1 21.16 0" />
          <path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
          <line x1="12" y1="20" x2="12.01" y2="20" />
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
      label: "Notifications & Hotkeys",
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
                    <div className="muted">Reclaims Chromium memory when closed to tray; keeps Local Server active</div>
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
                    onChange={(e) => void savePatch({ autoSyncClipboard: e.target.checked })}
                  />
                </label>

                <label className="toggle-row">
                  <div>
                    <div className="toggle-title">Windows Explorer "Send to ClipDrop"</div>
                    <div className="muted">Right-click any file in Explorer to send straight to connected devices</div>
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

              {/* Local Server Quick Card */}
              <div className="cc-settings-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <h3>Local Wi-Fi Server</h3>
                  <span className={`pill ${snapshot.serverRunning ? "pill-green" : "pill-amber"}`}>
                    ● {snapshot.serverRunning ? `Listening :${snapshot.serverPort}` : "Stopped"}
                  </span>
                </div>
                <p className="muted" style={{ margin: 0 }}>
                  Full-resolution direct transfers over your local network at <code>{activeUrl}</code>. No cloud account required.
                </p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="btn btn-primary" style={{ flex: 1 }} onClick={onOpenPairModal}>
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
                  Open the bundled offline guide for Windows SmartScreen, Local Wi-Fi Firewall setup, iPhone/iPad Home Screen &amp; Shortcut pairing, and troubleshooting.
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

          {section === "server" && (
            <div className="cc-settings-grid">
              {/* First-Class Connection Mode Selector */}
              <div className="cc-settings-card" style={{ gridColumn: "1 / -1" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <h3>Connection Mode</h3>
                  <span
                    className={`pill ${
                      config.connectionMode === "client"
                        ? snapshot.hubConnected
                          ? "pill-green"
                          : "pill-amber"
                        : snapshot.serverRunning
                          ? "pill-green"
                          : "pill-amber"
                    }`}
                  >
                    ●{" "}
                    {config.connectionMode === "client"
                      ? snapshot.hubConnected
                        ? "Client Mode — Connected to Hub"
                        : snapshot.hubStatusMessage || "Client Mode — Not Paired"
                      : snapshot.serverRunning
                        ? `Local Server Mode — Listening :${snapshot.serverPort}`
                        : "Local Server Stopped"}
                  </span>
                </div>

                <div className="cc-seg-pills" style={{ width: "100%", display: "grid", gridTemplateColumns: "1fr 1fr" }}>
                  <button
                    type="button"
                    className={`cc-seg-pill ${config.connectionMode !== "client" ? "active" : ""}`}
                    onClick={() =>
                      void savePatch(
                        { connectionMode: "local-server" },
                        "Switched to Local Server Mode (Standalone)",
                      )
                    }
                  >
                    Local Server Mode (Default — Standalone)
                  </button>
                  <button
                    type="button"
                    className={`cc-seg-pill ${config.connectionMode === "client" ? "active" : ""}`}
                    onClick={() =>
                      void savePatch(
                        { connectionMode: "client" },
                        "Switched to Client Mode (Local server stopped)",
                      )
                    }
                  >
                    Client Mode (Connect to Hub)
                  </button>
                </div>

                {config.connectionMode === "client" ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <p className="muted" style={{ margin: 0 }}>
                      Connect this PC to an Unraid/Docker <code>clipdrop-server</code> or another Windows PC running ClipDrop in Local Server Mode. The embedded server on port 47821 is stopped while in Client Mode.
                    </p>
                    <div>
                      <label className="field-label">Hub Server URL (LAN IP, .local, or Tailscale Serve HTTPS)</label>
                      <input
                        type="url"
                        className="input"
                        placeholder="https://clipdrop.your-tailnet.ts.net or http://192.168.1.50:47821"
                        value={hubUrlDraft}
                        onChange={(e) => setHubUrlDraft(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="field-label">6-Character Pairing PIN (from Server Admin or Hub PC)</label>
                      <div className="join-row">
                        <input
                          type="text"
                          className="input"
                          maxLength={6}
                          placeholder="ABC234"
                          style={{ textTransform: "uppercase", letterSpacing: "0.2em", fontWeight: 700 }}
                          value={hubPinDraft}
                          onChange={(e) => setHubPinDraft(e.target.value.toUpperCase())}
                        />
                        <button
                          className="btn btn-primary"
                          disabled={hubPairing}
                          onClick={async () => {
                            setHubPairError(null);
                            setHubPairing(true);
                            try {
                              const res = await window.clipdrop.pairWithHub(hubUrlDraft, hubPinDraft);
                              if (!res.ok) {
                                setHubPairError(res.error || "Pairing failed");
                              } else {
                                setHubPinDraft("");
                                if (res.snapshot) onSnapshotUpdate(res.snapshot);
                                onToast("Paired with Hub ✓");
                              }
                            } finally {
                              setHubPairing(false);
                            }
                          }}
                        >
                          {hubPairing ? "Pairing…" : "Pair & Connect"}
                        </button>
                      </div>
                    </div>
                    {hubPairError && <div style={{ color: "var(--red)", fontSize: 12 }}>{hubPairError}</div>}
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {config.remoteDeviceToken && (
                        <>
                          <button className="btn btn-primary" onClick={onOpenPairModal}>
                            + Add Device to Hub
                          </button>
                          <button
                            className="btn btn-danger"
                            onClick={async () => {
                              const next = await window.clipdrop.disconnectHub();
                              onSnapshotUpdate(next);
                              onToast("Disconnected from Hub");
                            }}
                          >
                            Disconnect / Unpair
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="muted" style={{ margin: 0 }}>
                    Running standalone embedded server on port <code>{snapshot.serverPort}</code>. Phones, tablets, and other PCs in Client Mode can connect directly to this PC.
                  </p>
                )}
              </div>

              {config.connectionMode !== "client" && (
              <div className="cc-settings-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <h3>Local Server &amp; Pairing</h3>
                  <span className={`pill ${snapshot.serverRunning ? "pill-green" : "pill-amber"}`}>
                    ● {snapshot.serverRunning ? `Running on :${snapshot.serverPort}` : "Offline"}
                  </span>
                </div>

                <div>
                  <label className="field-label">Server Port (0.0.0.0 — use distinct ports for multiple servers)</label>
                  <div className="join-row">
                    <input
                      type="number"
                      min={1024}
                      max={65535}
                      className="input"
                      value={portDraft}
                      onChange={(e) => setPortDraft(e.target.value)}
                    />
                    <button
                      className="btn btn-primary"
                      onClick={() => {
                        const parsed = Math.floor(Number(portDraft));
                        if (!Number.isFinite(parsed) || parsed < 1024 || parsed > 65535) {
                          onToast("Port must be between 1024 and 65535");
                          return;
                        }
                        void savePatch({ serverPort: parsed }, `Local server restarted on port ${parsed} ✓`);
                      }}
                    >
                      Apply
                    </button>
                  </div>
                  <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <span className="muted" style={{ fontSize: 11 }}>Quick ports:</span>
                    {[47821, 47822, 47823, 47824].map((p) => (
                      <button
                        key={p}
                        type="button"
                        className={`btn ${snapshot.serverPort === p ? "btn-primary" : "btn-secondary"}`}
                        style={{ padding: "2px 8px", fontSize: 11 }}
                        onClick={() => {
                          setPortDraft(String(p));
                          void savePatch({ serverPort: p }, `Switched to port ${p} ✓`);
                        }}
                      >
                        :{p}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="field-label">Max Upload Size (MB, streamed straight to disk)</label>
                  <div className="join-row">
                    <input
                      type="number"
                      min={10}
                      max={2048}
                      className="input"
                      value={maxUploadDraft}
                      onChange={(e) => setMaxUploadDraft(e.target.value)}
                    />
                    <button
                      className="btn btn-secondary"
                      onClick={() => {
                        const parsed = Math.floor(Number(maxUploadDraft));
                        if (!Number.isFinite(parsed) || parsed < 10 || parsed > 2048) {
                          onToast("Max upload must be 10 – 2048 MB");
                          return;
                        }
                        void savePatch({ maxUploadMb: parsed }, `Max upload set to ${parsed} MB`);
                      }}
                    >
                      Save
                    </button>
                  </div>
                </div>

                <div style={{ paddingTop: 6, borderTop: "1px solid var(--border)" }}>
                  <label className="toggle-row">
                    <div>
                      <div className="toggle-title">
                        Use Stable <code>.local</code> Address (Recommended)
                      </div>
                      <div className="muted">
                        Uses <code>http://{snapshot.mdnsHostname}:{snapshot.serverPort}</code> so your iPhone Home Screen app &amp; Shortcut keep working even if your PC's Wi-Fi IP changes (no static IP needed).
                        {snapshot.mdnsActive ? " • Built-in mDNS Active ✓" : " • OS mDNS"}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={config.useMdnsHostname !== false}
                      onChange={(e) =>
                        void savePatch(
                          { useMdnsHostname: e.target.checked },
                          e.target.checked
                            ? `Using stable http://${snapshot.mdnsHostname}:${snapshot.serverPort} ✓`
                            : "Using direct LAN IPv4 address",
                        )
                      }
                    />
                  </label>
                </div>

                <div style={{ paddingTop: 6, borderTop: "1px solid var(--border)" }}>
                  <label className="field-label">Detected LAN IPv4 Address(es)</label>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
                    {(snapshot.lanIps.length > 0 ? snapshot.lanIps : ["127.0.0.1"]).map((ip) => {
                      const url = `http://${ip}:${snapshot.serverPort}`;
                      return (
                        <button
                          key={ip}
                          type="button"
                          className="btn btn-secondary"
                          style={{ fontSize: 11.5, padding: "4px 9px" }}
                          onClick={async () => {
                            await window.clipdrop.copyText(url);
                            onToast(`Copied ${url} ✓`);
                          }}
                          title="Click to copy URL"
                        >
                          {url}
                        </button>
                      );
                    })}
                  </div>
                  <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>
                    mDNS / Local Hostname Hint: <code>{snapshot.localHostnameHint}</code>
                  </div>
                </div>

                <div style={{ paddingTop: 6, borderTop: "1px solid var(--border)" }}>
                  <label className="field-label">Custom Share / QR URL Override (Optional)</label>
                  <p className="muted" style={{ margin: "2px 0 8px", fontSize: 11.5 }}>
                    Override the URL encoded into the Pairing QR code &amp; Shortcut link (for example a static IP, <code>http://my-pc.local:47821</code>, or a local reverse proxy).
                  </p>
                  <div className="join-row">
                    <input
                      type="url"
                      className="input"
                      value={customShareUrlDraft}
                      onChange={(e) => setCustomShareUrlDraft(e.target.value)}
                      placeholder={snapshot.localUrl}
                    />
                    <button
                      className="btn btn-primary"
                      onClick={() =>
                        void savePatch(
                          { customShareUrl: customShareUrlDraft },
                          customShareUrlDraft.trim() ? "Custom Share URL saved ✓" : "Using auto-detected LAN IP",
                        )
                      }
                    >
                      Save
                    </button>
                    {config.customShareUrl && (
                      <button
                        className="btn btn-secondary"
                        onClick={() => {
                          setCustomShareUrlDraft("");
                          void savePatch({ customShareUrl: "" }, "Reset to auto-detected LAN IP");
                        }}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn btn-primary" style={{ flex: 1 }} onClick={onOpenPairModal}>
                    Show Pairing QR &amp; 6-Char PIN
                  </button>
                  <button
                    className="btn btn-secondary"
                    onClick={async () => {
                      const res = await window.clipdrop.allowFirewall();
                      onToast(
                        res.ok
                          ? "Network set to Private & Firewall allowed (TCP 47821–47840 + mDNS) ✓"
                          : res.error || "Could not update network & firewall",
                      );
                    }}
                    title="Switches Windows Wi-Fi to Private and adds inbound Windows Firewall rules (UAC prompt)"
                  >
                    Fix Network &amp; Firewall
                  </button>
                </div>
              </div>
              )}

              <div className="cc-settings-card">
                <h3>Room Credentials</h3>
                <p className="muted" style={{ margin: 0 }}>
                  Rotate to a brand-new private room ID &amp; token at any time (previously paired phones will need to re-scan the QR code or enter a new 6-character PIN).
                </p>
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
                  const lastSeenText =
                    !isOnline && d.lastSeenAt
                      ? ` • Last seen ${new Date(d.lastSeenAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
                      : "";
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
                            {d.role === "desktop" ? "Windows PC" : "Mobile / Tablet"} •{" "}
                            {isOnline ? "Online" : "Asleep / Offline"}
                            {lastSeenText}
                          </div>
                        </div>
                      </div>
                      {!isSelf && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          style={{ padding: "4px 10px", fontSize: 11.5 }}
                          onClick={async () => {
                            const updated = await window.clipdrop.forgetDevice(d.deviceId);
                            onSnapshotUpdate(updated);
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
                    <div className="toggle-title">Auto-copy received images &amp; text to clipboard</div>
                    <div className="muted">Instant Ctrl+V when a drop arrives from your phone</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.autoCopyReceived !== false}
                    onChange={(e) => void savePatch({ autoCopyReceived: e.target.checked })}
                  />
                </label>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingTop: 4 }}>
                  <span className="muted">Global Toggle Hotkey</span>
                  <code>Ctrl+Shift+Alt+V</code>
                </div>
              </div>
            </div>
          )}

          {section === "health" && (
            <div className="cc-settings-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <div>
                  <h3>System Health &amp; Firewall Check</h3>
                  <div className="muted">Verify Local HTTP/WS Server, LAN interfaces, Windows Firewall (Private profile), Storage &amp; Explorer hooks</div>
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
                <>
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

                  {systemCheckReport.firewallCommand && (
                    <div
                      style={{
                        marginTop: 8,
                        padding: "10px 12px",
                        borderRadius: 10,
                        background: "#0b0f17",
                        border: "1px solid var(--border)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <span style={{ fontSize: 12, fontWeight: 600 }}>
                          Windows Firewall Rule (Private Network — TCP 47821–47840 + mDNS)
                        </span>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ padding: "4px 10px", fontSize: 11.5 }}
                            onClick={async () => {
                              const res = await window.clipdrop.allowFirewall();
                              onToast(
                                res.ok
                                  ? "Network set to Private & Firewall allowed ✓"
                                  : res.error || "Firewall prompt canceled",
                              );
                              if (res.ok) void runSystemCheck();
                            }}
                          >
                            Fix Network &amp; Firewall
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: "4px 10px", fontSize: 11.5 }}
                            onClick={async () => {
                              await window.clipdrop.copyText(systemCheckReport.firewallCommand || "");
                              onToast("PowerShell firewall rule copied ✓");
                            }}
                          >
                            Copy Command
                          </button>
                        </div>
                      </div>
                      <code
                        style={{
                          fontFamily: 'Consolas, "Cascadia Code", monospace',
                          fontSize: 11.5,
                          color: "#7dd3fc",
                          wordBreak: "break-all",
                          userSelect: "text",
                        }}
                      >
                        {systemCheckReport.firewallCommand}
                      </code>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Bottom Status Bar */}
      <footer className="cc-statusbar">
        <span>
          {snapshot.serverRunning ? `Ready • Local Server (${activeUrl})` : "Local Server Offline"}
        </span>
        <span>ClipDrop Desktop v{snapshot.appVersion}</span>
      </footer>
    </div>
  );
}
