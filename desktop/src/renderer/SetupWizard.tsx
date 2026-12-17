import React, { useEffect, useState } from "react";
import type { AppSnapshot } from "./types";

const DEPLOY_CLOUDFLARE_URL =
  "https://deploy.workers.cloudflare.com/?url=https://github.com/sveininge79/clipdrop/tree/main/worker";

interface SetupWizardProps {
  snapshot: AppSnapshot;
  onSnapshotUpdate: (next: AppSnapshot) => void;
  onDone: () => void;
}

type WizardStep = 1 | 2 | 3;

export function SetupWizard({ snapshot, onSnapshotUpdate, onDone }: SetupWizardProps) {
  const [step, setStep] = useState<WizardStep>(1);
  const [showJoinForm, setShowJoinForm] = useState(false);

  // Join 2nd PC form
  const [joinRelayUrl, setJoinRelayUrl] = useState(snapshot.config.relayUrl || "");
  const [joinCode, setJoinCode] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  // Step 2 Cloudflare verify
  const [manualUrl, setManualUrl] = useState(snapshot.config.relayUrl || "");
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [detectedUrl, setDetectedUrl] = useState<string | null>(null);

  // Step 3 Pair iPhone
  const [pinState, setPinState] = useState<{ pin: string; expiresAt: number } | null>(null);
  const [pinLoading, setPinLoading] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);

  // Step 2: Gently watch clipboard for a copied https://*.workers.dev URL
  useEffect(() => {
    if (step !== 2) return;
    let active = true;
    void window.clipdrop.resetClipboardProbe();

    const interval = setInterval(async () => {
      if (!active) return;
      try {
        const res = await window.clipdrop.probeClipboardRelayUrl();
        if (!active) return;
        if (res.found && res.relayUrl && res.snapshot) {
          setDetectedUrl(res.relayUrl);
          setManualUrl(res.relayUrl);
          onSnapshotUpdate(res.snapshot);
          setTimeout(() => {
            if (active) setStep(3);
          }, 600);
        }
      } catch {
        // ignore transient errors
      }
    }, 1200);

    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [step, onSnapshotUpdate]);

  const handleChooseLocalOnly = async () => {
    const updated = await window.clipdrop.updateConfig({
      relayUrl: "",
      setupCompleted: true,
    });
    onSnapshotUpdate(updated);
    setStep(3);
  };

  const handleStartCloudflare = () => {
    void window.clipdrop.openExternal(DEPLOY_CLOUDFLARE_URL);
    setVerifyError(null);
    setDetectedUrl(null);
    setStep(2);
  };

  const handleManualVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifyError(null);
    setVerifying(true);
    try {
      const res = await window.clipdrop.verifyRelayUrl(manualUrl);
      if (!res.ok || !res.snapshot) {
        setVerifyError(res.error || "Could not verify relay URL");
        return;
      }
      onSnapshotUpdate(res.snapshot);
      setDetectedUrl(res.relayUrl || manualUrl);
      setStep(3);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : "Invalid URL");
    } finally {
      setVerifying(false);
    }
  };

  const handleJoinExisting = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    setJoining(true);
    try {
      if (joinRelayUrl.trim()) {
        await window.clipdrop.updateConfig({ relayUrl: joinRelayUrl.trim() });
      }
      const updated = await window.clipdrop.joinRoom(joinCode);
      onSnapshotUpdate(updated);
      onDone();
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : "Could not join room");
    } finally {
      setJoining(false);
    }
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
    const updated = await window.clipdrop.updateConfig({ setupCompleted: true });
    onSnapshotUpdate(updated);
    onDone();
  };

  return (
    <div className="shell">
      <header className="header">
        <div className="brand">
          <div className="logo-dot" />
          <div>
            <h1>ClipDrop Setup</h1>
            <div className="subtitle">
              <span className="pill pill-green">Step {step} of 3</span>
              <span className="device-count">
                {step === 1 ? "Choose Mode" : step === 2 ? "Cloudflare Relay" : "Pair iPhone"}
              </span>
            </div>
          </div>
        </div>
        {snapshot.config.setupCompleted && (
          <button className="chip" onClick={onDone}>
            Close
          </button>
        )}
      </header>

      <main className="content" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {step === 1 && (
          <>
            <div className="card" style={{ borderColor: "rgba(56, 189, 248, 0.45)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <h3 style={{ margin: 0 }}>Local Wi-Fi Only</h3>
                <span className="pill pill-green">Instant • Recommended</span>
              </div>
              <p className="muted">
                Works immediately on your home/office Wi-Fi with zero accounts or cloud setup.
              </p>
              <button
                className="btn btn-primary"
                style={{ width: "100%" }}
                onClick={() => void handleChooseLocalOnly()}
              >
                Use Local Wi-Fi Now
              </button>
            </div>

            <div className="card">
              <h3>Add Free Cloudflare Relay (Works Anywhere)</h3>
              <p className="muted">
                Sync over cellular &amp; restricted networks too. Cloudflare Workers Free Tier requires <strong>no credit card</strong> and keeps zero permanent images.
              </p>
              <button
                className="btn btn-secondary"
                style={{ width: "100%" }}
                onClick={handleStartCloudflare}
              >
                Create Account &amp; Deploy to Cloudflare ↗
              </button>
              <button
                className="link-btn"
                style={{ marginTop: 6, padding: 0 }}
                onClick={() => setStep(2)}
              >
                I already deployed a Worker URL →
              </button>
            </div>

            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h3 style={{ margin: 0 }}>Join Existing Setup (2nd PC)</h3>
                <button className="link-btn" onClick={() => setShowJoinForm((v) => !v)}>
                  {showJoinForm ? "Hide" : "Expand"}
                </button>
              </div>
              {showJoinForm && (
                <form
                  onSubmit={(e) => void handleJoinExisting(e)}
                  style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}
                >
                  <input
                    type="url"
                    className="input"
                    value={joinRelayUrl}
                    onChange={(e) => setJoinRelayUrl(e.target.value)}
                    placeholder="Relay URL (optional if in pairing code)"
                  />
                  <input
                    type="text"
                    className="input"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value)}
                    placeholder="clipdrop:... code or 6-char PIN"
                  />
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={joining || !joinCode.trim()}
                  >
                    {joining ? "Joining…" : "Join Sync Room"}
                  </button>
                  {joinError && <div className="error-text">{joinError}</div>}
                </form>
              )}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div className="card">
              <h3>Waiting for Your Cloudflare Worker URL</h3>
              <p className="muted">
                Finish the 1-click deploy in your browser, then <strong>copy</strong> your new{" "}
                <code>https://clipdrop-relay....workers.dev</code> URL. ClipDrop will detect and verify it automatically!
              </p>
              <div
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: "#0b101b",
                  border: "1px solid #252f44",
                  fontSize: 12,
                  color: detectedUrl ? "#34d399" : "#7dd3fc",
                }}
              >
                {detectedUrl
                  ? `✓ Verified ${detectedUrl}`
                  : "👀 Watching clipboard for your copied *.workers.dev URL…"}
              </div>
            </div>

            <form className="card" onSubmit={(e) => void handleManualVerify(e)}>
              <label className="field-label">Or paste your Worker URL manually</label>
              <div className="join-row">
                <input
                  type="url"
                  className="input"
                  value={manualUrl}
                  onChange={(e) => setManualUrl(e.target.value)}
                  placeholder="https://clipdrop-relay.yourname.workers.dev"
                />
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={verifying || !manualUrl.trim()}
                >
                  {verifying ? "Testing…" : "Test & Continue"}
                </button>
              </div>
              {verifyError && <div className="error-text">{verifyError}</div>}
            </form>

            <div className="footer-actions">
              <button className="btn btn-secondary" onClick={() => setStep(1)}>
                ← Back
              </button>
              <button className="link-btn" onClick={() => void handleChooseLocalOnly()}>
                Skip — Use Local Wi-Fi Only
              </button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <div className="qr-card">
              <div style={{ marginBottom: 6 }}>
                <span className="pill pill-green">
                  {snapshot.pairing.mode === "hybrid"
                    ? "Hybrid: Cloud + Local Wi-Fi"
                    : "Local Wi-Fi Ready"}
                </span>
              </div>
              <img
                src={snapshot.pairing.qrDataUrl}
                alt="Pair iPhone QR Code"
                className="qr-img"
              />
              <p className="qr-caption">
                Scan with your iPhone Camera to start dropping screenshots straight to your clipboard.
              </p>
              <div className="muted" style={{ fontSize: 11, marginBottom: 8 }}>
                {snapshot.pairing.activeBaseUrl}
              </div>

              {pinState ? (
                <div
                  style={{
                    fontFamily: 'Consolas, "Cascadia Code", monospace',
                    fontSize: 24,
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
              ) : null}

              <div className="btn-row">
                <button
                  className="btn btn-secondary"
                  disabled={pinLoading}
                  onClick={() => void handleGeneratePin()}
                >
                  {pinLoading ? "Generating…" : pinState ? "New 6-Char PIN" : "Generate 6-Char PIN"}
                </button>
                <button className="btn btn-primary" onClick={() => void handleFinish()}>
                  Done — Open ClipDrop
                </button>
              </div>
              {pinError && <div className="error-text">{pinError}</div>}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
