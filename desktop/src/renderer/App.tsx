import React, { useEffect, useState } from "react";
import type { AppConfig, AppSnapshot, DropHistoryItem } from "./types";

type Tab = "history" | "pair" | "settings";

export function App() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [tab, setTab] = useState<Tab>("history");
  const [toast, setToast] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Pair tab state
  const [joinInput, setJoinInput] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  // Settings draft state
  const [deviceNameDraft, setDeviceNameDraft] = useState("");
  const [relayUrlDraft, setRelayUrlDraft] = useState("");
  const [settingsError, setSettingsError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    window.clipdrop.getState().then((initial) => {
      if (!active) return;
      setSnapshot(initial);
      setDeviceNameDraft(initial.config.deviceName);
      setRelayUrlDraft(initial.config.relayUrl);
    });

    const unsubscribe = window.clipdrop.onStateChange((next) => {
      setSnapshot(next);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2200);
  };

  const patchConfig = async (patch: Partial<AppConfig>, feedback?: string) => {
    try {
      setSettingsError(null);
      const updated = await window.clipdrop.updateConfig(patch);
      setSnapshot(updated);
      setDeviceNameDraft(updated.config.deviceName);
      setRelayUrlDraft(updated.config.relayUrl);
      if (feedback) showToast(feedback);
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : "Failed to save setting");
    }
  };

  const handleRecopy = async (item: DropHistoryItem) => {
    const res = await window.clipdrop.recopyHistory(item.id);
    if (res.ok) {
      setCopiedId(item.id);
      showToast("Copied to clipboard — Ctrl+V ready");
      setTimeout(() => setCopiedId((c) => (c === item.id ? null : c)), 1500);
    } else {
      showToast(res.error || "Could not re-copy image");
    }
  };

  const handleJoinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    setJoining(true);
    try {
      const updated = await window.clipdrop.joinRoom(joinInput);
      setSnapshot(updated);
      setRelayUrlDraft(updated.config.relayUrl);
      setJoinInput("");
      showToast("Joined Sync Room");
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : "Invalid pairing code");
    } finally {
      setJoining(false);
    }
  };

  const handleCopyText = async (text: string, label: string) => {
    await window.clipdrop.copyText(text);
    showToast(`${label} copied`);
  };

  if (!snapshot) {
    return (
      <div className="shell loading">
        <span>Starting ClipDrop…</span>
      </div>
    );
  }

  const { config, connectionState, connectionError, devices, history, pairing } = snapshot;
  const statusLabel = config.paused
    ? "Paused"
    : connectionState === "connected"
      ? "Online"
      : connectionState === "connecting"
        ? "Connecting…"
        : connectionState === "error"
          ? "Error"
          : "Offline";

  const statusTone = config.paused
    ? "amber"
    : connectionState === "connected"
      ? "green"
      : connectionState === "error"
        ? "red"
        : "slate";

  return (
    <div className="shell">
      {/* Header */}
      <header className="header">
        <div className="brand">
          <div className="logo-dot" />
          <div>
            <h1>ClipDrop</h1>
            <div className="subtitle">
              <span className={`pill pill-${statusTone}`}>
                <span className="dot" />
                {statusLabel}
              </span>
              <span className="device-count">
                {devices.length} online
              </span>
            </div>
          </div>
        </div>
        <div className="header-actions">
          <button
            className={`chip ${config.paused ? "chip-active-amber" : ""}`}
            onClick={() =>
              void patchConfig(
                { paused: !config.paused },
                config.paused ? "Sync resumed" : "Sync paused",
              )
            }
            title="Pause or resume incoming and outgoing sync"
          >
            {config.paused ? "Paused" : "Pause"}
          </button>
          <button
            className="icon-btn"
            onClick={() => void window.clipdrop.reconnect()}
            title="Reconnect relay"
          >
            ↻
          </button>
        </div>
      </header>

      {/* Auto-Update Banner (shown when a new GitHub Release is downloaded) */}
      {snapshot.update?.status === "downloaded" && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "7px 14px",
            background: "rgba(56, 189, 248, 0.14)",
            borderBottom: "1px solid rgba(56, 189, 248, 0.35)",
            fontSize: 12,
          }}
        >
          <span>Update v{snapshot.update.version} ready</span>
          <button
            className="btn btn-primary"
            style={{ padding: "4px 9px", fontSize: 11.5 }}
            onClick={() => void window.clipdrop.installUpdate()}
          >
            Restart & Install
          </button>
        </div>
      )}

      {/* Quick Snips Toggle & Connected Devices Strip */}
      <section className="strip">
        <label className="inline-toggle">
          <input
            type="checkbox"
            checked={config.shareSnips}
            onChange={(e) =>
              void patchConfig(
                { shareSnips: e.target.checked },
                e.target.checked ? "PC Snips sharing ON" : "PC Snips sharing OFF",
              )
            }
          />
          <span>Share PC Snips (Win+Shift+S)</span>
        </label>
        <div className="devices-row">
          {devices.length === 0 ? (
            <span className="muted">
              {connectionError ? connectionError : "Waiting for relay…"}
            </span>
          ) : (
            devices.map((d) => (
              <span
                key={d.deviceId}
                className={`device-tag ${d.deviceId === config.deviceId ? "device-self" : ""}`}
                title={`${d.role} • ${d.paused ? "Paused" : "Active"}`}
              >
                {d.role === "mobile" ? "📱" : "💻"} {d.deviceName}
                {d.paused ? " (paused)" : ""}
              </span>
            ))
          )}
        </div>
      </section>

      {/* Tabs */}
      <nav className="tabs">
        <button
          className={`tab ${tab === "history" ? "tab-active" : ""}`}
          onClick={() => setTab("history")}
        >
          History ({history.length})
        </button>
        <button
          className={`tab ${tab === "pair" ? "tab-active" : ""}`}
          onClick={() => setTab("pair")}
        >
          Pair
        </button>
        <button
          className={`tab ${tab === "settings" ? "tab-active" : ""}`}
          onClick={() => setTab("settings")}
        >
          Settings
        </button>
      </nav>

      {/* Tab Content */}
      <main className="content">
        {tab === "history" && (
          <div className="history-panel">
            {history.length === 0 ? (
              <div className="empty-state">
                <div className="empty-icon">📋</div>
                <p>No drops yet.</p>
                <span className="muted">
                  Scan the QR code in the <strong>Pair</strong> tab from your iPhone to send screenshots straight to your clipboard.
                </span>
              </div>
            ) : (
              <>
                <div className="history-bar">
                  <span className="muted">Click any image to re-copy</span>
                  <button
                    className="link-btn"
                    onClick={async () => {
                      const updated = await window.clipdrop.clearHistory();
                      setSnapshot(updated);
                      showToast("History cleared");
                    }}
                  >
                    Clear
                  </button>
                </div>
                <div className="history-grid">
                  {history.map((item) => (
                    <button
                      key={item.id}
                      className={`thumb-card ${copiedId === item.id ? "thumb-copied" : ""}`}
                      onClick={() => void handleRecopy(item)}
                      title={`${item.filename} (${item.width}×${item.height})`}
                    >
                      <img src={item.thumbnailDataUrl} alt={item.filename} />
                      <div className="thumb-meta">
                        <span className="thumb-from">
                          {item.source === "desktop" ? "💻 " : item.source === "shortcut" ? "⚡ " : "📱 "}
                          {item.fromDeviceName}
                        </span>
                        <span className="thumb-dim">
                          {copiedId === item.id ? "Copied ✓" : `${item.width}×${item.height}`}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {tab === "pair" && (
          <div className="pair-panel">
            <div className="qr-card">
              <img src={pairing.qrDataUrl} alt="Pair iPhone QR Code" className="qr-img" />
              <p className="qr-caption">
                Scan with your iPhone Camera to open the pre-paired ClipDrop PWA.
              </p>
              <div className="btn-row">
                <button
                  className="btn btn-secondary"
                  onClick={() => void handleCopyText(pairing.pairingCode, "Pairing code")}
                >
                  Copy Pairing Code
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={() => void handleCopyText(pairing.pwaUrl, "PWA link")}
                >
                  Copy PWA Link
                </button>
              </div>
            </div>

            {/* Join Existing Room (Second Windows PC) */}
            <form className="card" onSubmit={(e) => void handleJoinRoom(e)}>
              <h3>Join Existing Room</h3>
              <p className="muted">
                Paste the pairing code from another Windows PC to sync both PCs in the same room.
              </p>
              <div className="join-row">
                <input
                  type="text"
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  placeholder="clipdrop:eyJyIjo..."
                  className="input"
                />
                <button type="submit" className="btn btn-primary" disabled={joining || !joinInput.trim()}>
                  {joining ? "Joining…" : "Join"}
                </button>
              </div>
              {joinError && <div className="error-text">{joinError}</div>}
            </form>

            {/* iOS Shortcut Info */}
            <div className="card">
              <h3>iOS Shortcut Endpoint</h3>
              <div className="code-row">
                <code>POST {pairing.shortcutEndpoint}</code>
                <button
                  className="link-btn"
                  onClick={() => void handleCopyText(pairing.shortcutEndpoint, "Endpoint URL")}
                >
                  Copy
                </button>
              </div>
              <div className="code-row">
                <code>X-Room-Id: {config.roomId}</code>
                <button
                  className="link-btn"
                  onClick={() => void handleCopyText(config.roomId, "Room ID")}
                >
                  Copy
                </button>
              </div>
              <div className="code-row">
                <code>Authorization: Bearer ••••••••</code>
                <button
                  className="link-btn"
                  onClick={() => void handleCopyText(`Bearer ${config.token}`, "Bearer header")}
                >
                  Copy
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === "settings" && (
          <div className="settings-panel">
            <div className="card">
              <label className="field-label">This PC's Name</label>
              <div className="join-row">
                <input
                  type="text"
                  value={deviceNameDraft}
                  onChange={(e) => setDeviceNameDraft(e.target.value)}
                  className="input"
                />
                <button
                  className="btn btn-secondary"
                  onClick={() => void patchConfig({ deviceName: deviceNameDraft }, "Device name saved")}
                >
                  Save
                </button>
              </div>
            </div>

            <div className="card toggles-card">
              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Launch on Windows login</div>
                  <div className="muted">Start ClipDrop automatically in the system tray</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.autoStart}
                  onChange={(e) => void patchConfig({ autoStart: e.target.checked })}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Auto-resize (1080p max width)</div>
                  <div className="muted">Faster Ctrl+V into AI chats and IDEs</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.autoResize1080p}
                  onChange={(e) => void patchConfig({ autoResize1080p: e.target.checked })}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Save drops to folder</div>
                  <div className="muted">Also write every received image as PNG</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.saveToFolder}
                  onChange={(e) => void patchConfig({ saveToFolder: e.target.checked })}
                />
              </label>

              {config.saveToFolder && (
                <div className="folder-row">
                  <span className="folder-path" title={config.saveFolderPath}>
                    {config.saveFolderPath}
                  </span>
                  <button
                    className="btn btn-secondary"
                    onClick={async () => {
                      const res = await window.clipdrop.pickSaveFolder();
                      if (!res.canceled && res.snapshot) {
                        setSnapshot(res.snapshot);
                        showToast("Save folder updated");
                      }
                    }}
                  >
                    Browse
                  </button>
                </div>
              )}
            </div>

            <div className="card">
              <label className="field-label">Custom Relay URL (BYO Cloudflare Worker)</label>
              <div className="join-row">
                <input
                  type="url"
                  value={relayUrlDraft}
                  onChange={(e) => setRelayUrlDraft(e.target.value)}
                  placeholder="https://clipdrop-relay.yourname.workers.dev"
                  className="input"
                />
                <button
                  className="btn btn-primary"
                  onClick={() =>
                    void patchConfig(
                      { relayUrl: relayUrlDraft },
                      "Relay URL updated — QR refreshed",
                    )
                  }
                >
                  Apply
                </button>
              </div>
              <p className="muted" style={{ marginTop: 6 }}>
                Updating this reconnects automatically and updates the pairing QR code.
              </p>
              {settingsError && <div className="error-text">{settingsError}</div>}
            </div>

            <div className="footer-actions">
              <button
                className="btn btn-secondary"
                onClick={async () => {
                  const updated = await window.clipdrop.createNewRoom();
                  setSnapshot(updated);
                  showToast("Created new private room");
                }}
              >
                Generate New Room
              </button>
              <button className="btn btn-danger" onClick={() => void window.clipdrop.quit()}>
                Quit ClipDrop
              </button>
            </div>
          </div>
        )}
      </main>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
