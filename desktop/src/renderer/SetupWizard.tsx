import React, { useEffect, useState } from "react";
import appIconUrl from "./assets/icon.png";
import type { AppConfig, AppSnapshot } from "./types";

const DEPLOY_CLOUDFLARE_URL =
  "https://deploy.workers.cloudflare.com/?url=https://github.com/sveininge79/clipdrop/tree/main/worker";

interface SetupWizardProps {
  snapshot: AppSnapshot;
  onSnapshotUpdate: (next: AppSnapshot) => void;
  onDone: () => void;
}

type WizardStep = 1 | 2 | 3 | 4;

export function SetupWizard({ snapshot, onSnapshotUpdate, onDone }: SetupWizardProps) {
  const [step, setStep] = useState<WizardStep>(1);
  const [deviceName, setDeviceName] = useState(snapshot.config.deviceName);
  const [relayUrlDraft, setRelayUrlDraft] = useState(snapshot.config.relayUrl || "");
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  // Step 4 PIN
  const [pinState, setPinState] = useState<{ pin: string; expiresAt: number } | null>(null);
  const [pinLoading, setPinLoading] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);

  const patchConfig = async (patch: Partial<AppConfig>) => {
    const updated = await window.clipdrop.updateConfig(patch);
    onSnapshotUpdate(updated);
    return updated;
  };

  // Gently auto-detect copied *.workers.dev URL while on Step 4 or Step 1
  useEffect(() => {
    if (step !== 1) return;
    let active = true;
    void window.clipdrop.resetClipboardProbe();
    const interval = setInterval(async () => {
      if (!active) return;
      try {
        const res = await window.clipdrop.probeClipboardRelayUrl();
        if (active && res.found && res.relayUrl && res.snapshot) {
          setRelayUrlDraft(res.relayUrl);
          setVerifyMsg(`Verified ${res.relayUrl} ✓`);
          onSnapshotUpdate(res.snapshot);
        }
      } catch {
        // ignore
      }
    }, 1500);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [step, onSnapshotUpdate]);

  const handleSaveStep1 = async () => {
    const patch: Partial<AppConfig> = {
      deviceName: deviceName.trim() || snapshot.config.deviceName,
    };
    if (relayUrlDraft.trim() !== snapshot.config.relayUrl) {
      if (relayUrlDraft.trim()) {
        setVerifying(true);
        setVerifyMsg(null);
        try {
          const res = await window.clipdrop.verifyRelayUrl(relayUrlDraft.trim());
          if (!res.ok) {
            setVerifyMsg(res.error || "Could not verify relay URL");
            setVerifying(false);
            return;
          }
          if (res.snapshot) onSnapshotUpdate(res.snapshot);
        } catch (err) {
          setVerifyMsg(err instanceof Error ? err.message : "Invalid URL");
          setVerifying(false);
          return;
        } finally {
          setVerifying(false);
        }
      } else {
        patch.relayUrl = "";
      }
    }
    await patchConfig(patch);
    setStep(2);
  };

  const handleGeneratePin = async () => {
    setPinError(null);
    setPinLoading(true);
    try {
      const res = await window.clipdrop.generatePin();
      setPinState({ pin: res.pin, expiresAt: res.expiresAt });
    } catch (err) {
      setPinError(err instanceof Error ? err.message : "Could not generate PIN");
    } finally {
      setPinLoading(false);
    }
  };

  const handleFinish = async () => {
    await patchConfig({ setupCompleted: true });
    onDone();
  };

  const { config, pairing } = snapshot;

  return (
    <div className="shell">
      <header className="header header-drag">
        <div className="brand">
          <img src={appIconUrl} alt="ClipDrop" className="app-logo-img" />
          <div>
            <h1>ClipDrop Setup</h1>
            <div className="subtitle">
              <span className="pill pill-green">Step {step} of 4</span>
              <span className="device-count">
                {step === 1
                  ? "Welcome & Device"
                  : step === 2
                    ? "Storage Folders"
                    : step === 3
                      ? "Clipboard & Sync"
                      : "Pair Your Phone"}
              </span>
            </div>
          </div>
        </div>
        <div className="header-actions header-no-drag">
          {config.setupCompleted && (
            <button className="chip" onClick={onDone}>
              Close
            </button>
          )}
        </div>
      </header>

      <main className="content" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {step === 1 && (
          <>
            <div className="card">
              <h3>Welcome to ClipDrop</h3>
              <p className="muted">
                Name this Windows PC and choose how it launches. Local LAN P2P works automatically on Wi-Fi; add an optional free Cloudflare Relay for 5G/anywhere access.
              </p>
              <label className="field-label" style={{ marginTop: 8 }}>
                PC Display Name
              </label>
              <input
                type="text"
                className="input"
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="Workstation-11"
              />
            </div>

            <div className="card toggles-card">
              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Start with Windows</div>
                  <div className="muted">Launch ClipDrop automatically on login</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.autoStart}
                  onChange={(e) => void patchConfig({ autoStart: e.target.checked })}
                />
              </label>
              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Start minimized in tray</div>
                  <div className="muted">Keep ClipDrop tucked quietly in the taskbar</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.startMinimized}
                  onChange={(e) => void patchConfig({ startMinimized: e.target.checked })}
                />
              </label>
            </div>

            <div className="card">
              <label className="field-label">Cloudflare Relay URL (Optional — Works on 5G)</label>
              <input
                type="url"
                className="input"
                value={relayUrlDraft}
                onChange={(e) => setRelayUrlDraft(e.target.value)}
                placeholder="https://your-relay.workers.dev (optional — leave blank for Local Wi-Fi)"
              />
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 6 }}>
                <button
                  className="link-btn"
                  style={{ padding: 0 }}
                  onClick={() => void window.clipdrop.openExternal(DEPLOY_CLOUDFLARE_URL)}
                >
                  Deploy Free Cloudflare Relay ↗
                </button>
                {verifyMsg && (
                  <span style={{ fontSize: 11, color: verifyMsg.includes("✓") ? "#34d399" : "#f87171" }}>
                    {verifyMsg}
                  </span>
                )}
              </div>
            </div>

            <div className="footer-actions" style={{ justifyContent: "flex-end" }}>
              <button
                className="btn btn-primary"
                disabled={verifying}
                onClick={() => void handleSaveStep1()}
              >
                {verifying ? "Verifying…" : "Next: Storage Folders →"}
              </button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div className="card toggles-card">
              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Auto-save received items</div>
                  <div className="muted">Automatically organize drops into Photos, Files &amp; Screenshots</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.saveToFolder}
                  onChange={(e) => void patchConfig({ saveToFolder: e.target.checked })}
                />
              </label>

              <div>
                <div className="field-label">Root Storage Folder</div>
                <div className="join-row">
                  <div className="folder-path" style={{ padding: "6px 8px", background: "#0c1018", border: "1px solid #252f44", borderRadius: 6 }}>
                    {config.saveFolderPath}
                  </div>
                  <button
                    className="btn btn-secondary"
                    onClick={async () => {
                      const res = await window.clipdrop.pickSaveFolder();
                      if (!res.canceled && res.snapshot) onSnapshotUpdate(res.snapshot);
                    }}
                  >
                    Change
                  </button>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span className="muted">Date grouping</span>
                <select
                  className="input"
                  style={{ width: "auto", padding: "4px 8px", fontSize: 11.5 }}
                  value={config.saveDateGrouping || "month"}
                  onChange={(e) =>
                    void patchConfig({ saveDateGrouping: e.target.value as AppConfig["saveDateGrouping"] })
                  }
                >
                  <option value="month">By Month (YYYY-MM)</option>
                  <option value="day">By Day (YYYY-MM-DD)</option>
                  <option value="flat">Flat</option>
                </select>
              </div>
            </div>

            <div className="card toggles-card">
              <div className="toggle-title">Optional Custom Category Overrides</div>
              {(["Photos", "Files", "Screenshots"] as const).map((cat) => {
                const val =
                  cat === "Photos"
                    ? config.customPhotosFolder
                    : cat === "Files"
                      ? config.customFilesFolder
                      : config.customScreenshotsFolder;
                return (
                  <div key={cat} className="join-row" style={{ alignItems: "center" }}>
                    <span style={{ width: 76, fontSize: 11.5, color: "#cbd5e1" }}>{cat}:</span>
                    <span className="folder-path" title={val || `${config.saveFolderPath}\\${cat}`}>
                      {val || `Default (${cat}\\...)`}
                    </span>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: "4px 8px", fontSize: 11 }}
                      onClick={async () => {
                        const res = await window.clipdrop.pickCategoryFolder(cat);
                        if (!res.canceled && res.snapshot) onSnapshotUpdate(res.snapshot);
                      }}
                    >
                      Set
                    </button>
                    {val && (
                      <button
                        className="link-btn"
                        onClick={() =>
                          void patchConfig(
                            cat === "Photos"
                              ? { customPhotosFolder: "" }
                              : cat === "Files"
                                ? { customFilesFolder: "" }
                                : { customScreenshotsFolder: "" },
                          )
                        }
                      >
                        ✕
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="footer-actions">
              <button className="btn btn-secondary" onClick={() => setStep(1)}>
                ← Back
              </button>
              <button className="btn btn-primary" onClick={() => setStep(3)}>
                Next: Clipboard &amp; Sync →
              </button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <div className="card toggles-card">
              <h3>Clipboard &amp; Sync Behavior</h3>
              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Auto-copy received images to clipboard</div>
                  <div className="muted">Instant Ctrl+V into AI tools &amp; IDEs</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.autoCopyReceived !== false}
                  onChange={(e) => void patchConfig({ autoCopyReceived: e.target.checked })}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Share PC Snips (Win+Shift+S)</div>
                  <div className="muted">Send Windows screenshots to your phone &amp; other PCs</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.shareSnips}
                  onChange={(e) => void patchConfig({ shareSnips: e.target.checked })}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <div className="toggle-title">1080p Cloud optimization</div>
                  <div className="muted">Applies to Cloud (5G) only — Local LAN is always full resolution</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.autoResize1080p}
                  onChange={(e) => void patchConfig({ autoResize1080p: e.target.checked })}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Windows Notifications</div>
                  <div className="muted">Subtle toast when drops arrive (click to open viewer)</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.notifications}
                  onChange={(e) => void patchConfig({ notifications: e.target.checked })}
                />
              </label>

              <div className="win11-tip">
                💡 Windows 11 Tip: Right-click any file → &quot;Vis flere alternativer&quot; (Show more options) → &quot;Send to ClipDrop&quot;
              </div>
            </div>

            <div className="footer-actions">
              <button className="btn btn-secondary" onClick={() => setStep(2)}>
                ← Back
              </button>
              <button className="btn btn-primary" onClick={() => setStep(4)}>
                Next: Pair Your Phone →
              </button>
            </div>
          </>
        )}

        {step === 4 && (
          <>
            <div className="qr-card">
              <div style={{ marginBottom: 6 }}>
                <span className="pill pill-green">
                  {pairing.mode === "hybrid"
                    ? "Smart Auto-Switch: LAN + Cloud"
                    : "Local Wi-Fi Ready"}
                </span>
              </div>
              <img src={pairing.qrDataUrl} alt="Pair Phone QR Code" className="qr-img" />
              <p className="qr-caption">
                <strong>iOS:</strong> Scan with Camera → Add to Home Screen.<br />
                <strong>Android:</strong> Scan with Camera → Chrome ⋮ → Install app (adds to Share Sheet).
              </p>

              {pinState && (
                <div
                  style={{
                    fontFamily: 'Consolas, "Cascadia Code", monospace',
                    fontSize: 22,
                    fontWeight: 700,
                    letterSpacing: "0.24em",
                    color: "#38bdf8",
                    background: "#0c1018",
                    border: "1px solid #252f44",
                    borderRadius: 8,
                    padding: "6px 10px",
                    marginBottom: 8,
                    userSelect: "text",
                  }}
                >
                  {pinState.pin}
                </div>
              )}

              <div className="btn-row">
                <button
                  className="btn btn-secondary"
                  disabled={pinLoading}
                  onClick={() => void handleGeneratePin()}
                >
                  {pinLoading ? "Generating…" : pinState ? "New 6-Char PIN" : "Generate 6-Char PIN"}
                </button>
                <button className="btn btn-primary" onClick={() => void handleFinish()}>
                  Finish
                </button>
              </div>
              {pinError && <div className="error-text">{pinError}</div>}
            </div>

            <div className="footer-actions">
              <button className="btn btn-secondary" onClick={() => setStep(3)}>
                ← Back
              </button>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
