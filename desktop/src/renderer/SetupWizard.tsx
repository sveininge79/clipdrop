import React, { useState } from "react";
import appIconUrl from "./assets/icon.png";
import type { AppConfig, AppSnapshot } from "./types";

interface SetupWizardProps {
  snapshot: AppSnapshot;
  onSnapshotUpdate: (next: AppSnapshot) => void;
  onDone: () => void;
}

type WizardStep = 1 | 2 | 3 | 4;

export function SetupWizard({ snapshot, onSnapshotUpdate, onDone }: SetupWizardProps) {
  const [step, setStep] = useState<WizardStep>(1);
  const [deviceName, setDeviceName] = useState(snapshot.config.deviceName);

  // Step 4 PIN
  const [pinState, setPinState] = useState<{ pin: string; expiresAt: number } | null>(null);
  const [pinLoading, setPinLoading] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);

  const patchConfig = async (patch: Partial<AppConfig>) => {
    const updated = await window.clipdrop.updateConfig(patch);
    onSnapshotUpdate(updated);
    return updated;
  };

  const handleSaveStep1 = async () => {
    await patchConfig({
      deviceName: deviceName.trim() || snapshot.config.deviceName,
    });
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
                      ? "Clipboard & Notifications"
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
                100% local full-resolution transfers over your home or office Wi-Fi. No cloud account or external server required.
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
              <div className="toggle-title">Local Wi-Fi Server Ready</div>
              <p className="muted" style={{ margin: "4px 0 0" }}>
                Listening at <code>{pairing.activeBaseUrl || snapshot.localUrl}</code>. You can adjust the port or add a custom share URL anytime in <strong>Settings → Local Server &amp; Pairing</strong>.
              </p>
            </div>

            <div className="footer-actions" style={{ justifyContent: "flex-end" }}>
              <button className="btn btn-primary" onClick={() => void handleSaveStep1()}>
                Next: Storage Folders →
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
                  <div
                    className="folder-path"
                    style={{ padding: "6px 8px", background: "#0c1018", border: "1px solid #252f44", borderRadius: 6 }}
                  >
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
                Next: Clipboard &amp; Notifications →
              </button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <div className="card toggles-card">
              <h3>Clipboard &amp; Notifications</h3>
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
                  <div className="toggle-title">Auto-Sync Clipboard (off by default)</div>
                  <div className="muted">Opt-in: automatically send images copied in Windows</div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(config.autoSyncClipboard)}
                  onChange={(e) => void patchConfig({ autoSyncClipboard: e.target.checked })}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Incoming Drop Popup</div>
                  <div className="muted">Subtle dark-mode preview popup when drops arrive</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.notifications}
                  onChange={(e) => void patchConfig({ notifications: e.target.checked })}
                />
              </label>

              <div className="win11-tip">
                Tip: Right-click any file in Windows Explorer → &quot;Send to ClipDrop&quot; to push it straight to your paired phone or tablet.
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
                <span className="pill pill-green">Local Wi-Fi Ready ({pairing.activeBaseUrl || snapshot.localUrl})</span>
              </div>
              <img src={pairing.qrDataUrl} alt="Pair Phone QR Code" className="qr-img" />
              <p className="qr-caption">
                <strong>iPhone / iPad:</strong> Scan with Camera on the same Wi-Fi → Share → Add to Home Screen.<br />
                <strong>Android:</strong> Scan with Camera → Chrome ⋮ → Add to Home screen.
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
