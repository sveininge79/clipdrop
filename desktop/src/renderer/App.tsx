import React, { useEffect, useRef, useState } from "react";
import appIconUrl from "./assets/icon.png";
import { DesktopRtcManager, type RtcDiagnostics } from "./rtc-peer";
import { SetupWizard } from "./SetupWizard";
import {
  isTabletDeviceName,
  matchesHistoryFilter,
  type AppConfig,
  type AppSnapshot,
  type DropHistoryItem,
  type HistorySourceFilter,
  type SystemCheckReport,
  type TransferProgress,
} from "./types";

function TabletIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ verticalAlign: "-1.5px", marginRight: 2 }}
      aria-hidden="true"
    >
      <rect x="4" y="2" width="16" height="20" rx="2" ry="2" />
      <line x1="12" y1="18" x2="12.01" y2="18" />
    </svg>
  );
}

type Tab = "history" | "pair" | "settings";

export function App() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [tab, setTab] = useState<Tab>("history");
  const [historyFilter, setHistoryFilter] = useState<HistorySourceFilter>("all");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [pairQrMode, setPairQrMode] = useState<"primary" | "local">("primary");
  const [toast, setToast] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [transferProgress, setTransferProgress] = useState<TransferProgress | null>(null);
  const [rtcDiag, setRtcDiag] = useState<RtcDiagnostics>({
    iceState: "idle",
    dcState: "none",
    lastStep: "waiting for mobile offer",
    iceRxCount: 0,
    iceTxCount: 0,
    peerId: null,
  });
  const rtcRef = useRef<DesktopRtcManager | null>(null);

  useEffect(() => {
    const rtc = new DesktopRtcManager((diag) => setRtcDiag(diag));
    rtcRef.current = rtc;
    const unsubRtc = window.clipdrop.onRtcSignal((msg) => {
      void rtc.handleSignal(msg);
    });
    return () => {
      unsubRtc();
      rtc.closeAll();
    };
  }, []);

  // Pair tab state
  const [joinInput, setJoinInput] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [pinState, setPinState] = useState<{ pin: string; expiresAt: number } | null>(null);
  const [pinLoading, setPinLoading] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());

  useEffect(() => {
    if (!pinState) return;
    const t = setInterval(() => {
      const now = Date.now();
      setNowTick(now);
      if (now >= pinState.expiresAt) {
        setPinState(null);
      }
    }, 1000);
    return () => clearInterval(t);
  }, [pinState]);

  // Settings draft state
  const [deviceNameDraft, setDeviceNameDraft] = useState("");
  const [relayUrlDraft, setRelayUrlDraft] = useState("");
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [systemCheckReport, setSystemCheckReport] = useState<SystemCheckReport | null>(null);
  const [systemChecking, setSystemChecking] = useState(false);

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
      rtcRef.current?.setDeviceName(next.config.deviceName);
    });
    const unsubProgress = window.clipdrop.onTransferProgress((prog) => {
      setTransferProgress(prog.active ? prog : null);
    });
    return () => {
      active = false;
      unsubscribe();
      unsubProgress();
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

  const handleOpenViewer = async (item: DropHistoryItem) => {
    await window.clipdrop.openViewer(item.id, historyFilter);
  };

  const handleFileDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;
    const paths = files
      .map((f) => {
        try {
          return window.clipdrop.getFilePath(f);
        } catch {
          return "";
        }
      })
      .filter(Boolean);
    if (paths.length === 0) {
      showToast("Could not read dropped file path");
      return;
    }
    const res = await window.clipdrop.sendFiles(paths);
    if (res.ok) {
      showToast(
        res.sentCount === 1 ? "Sent 1 file to phone ✓" : `Sent ${res.sentCount} files to phone ✓`,
      );
    } else {
      showToast(res.error || "Failed to send dropped files");
    }
  };

  const handleShowInFolder = async (item: DropHistoryItem) => {
    const res = await window.clipdrop.showInFolder(item.id);
    if (!res.ok) {
      showToast(res.error || "File not found on disk");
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

  const handleGeneratePin = async () => {
    setPinError(null);
    setPinLoading(true);
    try {
      const res = await window.clipdrop.generatePin(pairQrMode === "local");
      setPinState({ pin: res.pin, expiresAt: res.expiresAt });
      setNowTick(Date.now());
    } catch (err) {
      setPinError(err instanceof Error ? err.message : "Could not generate PIN");
    } finally {
      setPinLoading(false);
    }
  };

  const handleSendClipboard = async () => {
    const res = await window.clipdrop.sendClipboard();
    if (res.ok) {
      showToast(res.kind === "text" ? "Clipboard text sent ✓" : "Clipboard image sent ✓");
    } else {
      showToast(res.error || "Clipboard is empty");
    }
  };

  const isHttpUrl = (value?: string): boolean => {
    if (!value) return false;
    try {
      const u = new URL(value.trim());
      return u.protocol === "https:" || u.protocol === "http:";
    } catch {
      return false;
    }
  };

  if (!snapshot) {
    return (
      <div className="shell loading">
        <span>Starting ClipDrop…</span>
      </div>
    );
  }

  if (!snapshot.config.setupCompleted || wizardOpen) {
    return (
      <SetupWizard
        snapshot={snapshot}
        onSnapshotUpdate={(next) => {
          setSnapshot(next);
          setDeviceNameDraft(next.config.deviceName);
          setRelayUrlDraft(next.config.relayUrl);
        }}
        onDone={() => {
          setWizardOpen(false);
          setTab("history");
        }}
      />
    );
  }

  const { config, connectionState, connectionError, devices, history, pairing } = snapshot;
  const hasCloud = Boolean(config.relayUrl && config.relayUrl.trim().length > 0);
  const lanActive = snapshot.lanPeerCount > 0;
  const statusLabel = config.paused
    ? "Paused"
    : !hasCloud
      ? "Local LAN (Full Res)"
      : lanActive
        ? "Local LAN (Full Res)"
        : connectionState === "connected"
          ? "Cloud (5G)"
          : connectionState === "connecting"
            ? "Connecting…"
            : connectionState === "error"
              ? "Cloud Error (LAN OK)"
              : "Local LAN";

  const statusTone = config.paused
    ? "amber"
    : !hasCloud || lanActive
      ? "green"
      : connectionState === "connected"
        ? "green"
        : connectionState === "error"
          ? "red"
          : "amber";

  return (
    <div
      className="shell"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragOver) setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setIsDragOver(false);
      }}
      onDrop={(e) => void handleFileDrop(e)}
    >
      {isDragOver && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 90,
            background: "rgba(11, 16, 27, 0.92)",
            border: "2px dashed #38bdf8",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            pointerEvents: "none",
          }}
        >
          <div style={{ fontSize: 34 }}>📤</div>
          <div style={{ fontWeight: 700, fontSize: 15, color: "#38bdf8" }}>
            Drop files or images to send to your phone
          </div>
        </div>
      )}

      {/* Transfer Progress Bar */}
      {transferProgress && (
        <div
          style={{
            padding: "6px 14px",
            background: "#121a2a",
            borderBottom: "1px solid #252f44",
            fontSize: 11.5,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              Sending {transferProgress.filename} ({transferProgress.current}/{transferProgress.total})
            </span>
            <span>{transferProgress.percent}%</span>
          </div>
          <div style={{ height: 4, borderRadius: 99, background: "#1e293b", overflow: "hidden" }}>
            <div
              style={{
                width: `${transferProgress.percent}%`,
                height: "100%",
                background: "#38bdf8",
                transition: "width 0.15s ease",
              }}
            />
          </div>
        </div>
      )}

      {/* Draggable Title Bar with Window Controls */}
      <header className="header header-drag">
        <div className="brand">
          <img src={appIconUrl} alt="ClipDrop" className="app-logo-img" />
          <div>
            <h1>ClipDrop</h1>
            <div className="subtitle">
              <span className={`pill pill-${statusTone}`}>
                <span className="dot" />
                {statusLabel}
              </span>
              <span className="device-count">
                {(() => {
                  const onlineCount = devices.filter((d) => d.online !== false).length;
                  const asleepCount = devices.filter((d) => d.online === false).length;
                  return asleepCount > 0
                    ? `${onlineCount} online • ${asleepCount} asleep`
                    : `${onlineCount} online`;
                })()}
              </span>
            </div>
          </div>
        </div>
        <div className="header-actions header-no-drag">
          <button
            className="icon-btn"
            style={
              snapshot.popoverPinned
                ? {
                    background: "rgba(56, 189, 248, 0.22)",
                    borderColor: "rgba(56, 189, 248, 0.7)",
                    color: "#38bdf8",
                  }
                : undefined
            }
            onClick={async () => {
              const next = !snapshot.popoverPinned;
              await window.clipdrop.setPinned(next);
              showToast(next ? "Pinned Always on Top 📌" : "Unpinned");
            }}
            title={
              snapshot.popoverPinned
                ? "Unpin Always on Top"
                : "Pin Always on Top (great for drag & drop)"
            }
          >
            📌
          </button>
          <button
            className="icon-btn"
            onClick={() => void window.clipdrop.reconnect()}
            title="Reconnect relay"
          >
            ↻
          </button>
          <button
            className="icon-btn"
            onClick={() => void window.clipdrop.windowControl("minimize")}
            title="Minimize to taskbar"
          >
            ─
          </button>
          <button
            className="icon-btn icon-btn-close"
            onClick={() => void window.clipdrop.hideToTray()}
            title="Hide to system tray (ClipDrop keeps running in tray)"
          >
            ✕
          </button>
        </div>
      </header>

      {/* Quick Actions Bar */}
      <div className="quick-bar">
        <button
          className="btn btn-primary"
          style={{ flex: 1, padding: "5px 10px", fontSize: 12 }}
          onClick={() => void handleSendClipboard()}
          title="Capture and send the current Windows clipboard image or text now"
        >
          📤 Send Clipboard
        </button>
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
          {config.paused ? "Paused" : "Pause Sync"}
        </button>
      </div>

      {/* Surface any transfer error visibly */}
      {snapshot.lastTransferError && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            padding: "7px 14px",
            background: "rgba(248, 113, 113, 0.14)",
            borderBottom: "1px solid rgba(248, 113, 113, 0.35)",
            color: "#fca5a5",
            fontSize: 11.5,
          }}
        >
          <span>{snapshot.lastTransferError}</span>
          <button
            className="link-btn"
            style={{ color: "#fca5a5" }}
            onClick={() => void window.clipdrop.clearError()}
          >
            ✕
          </button>
        </div>
      )}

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
            devices.map((d) => {
              const isOnline = d.online !== false;
              const isSelf = d.deviceId === config.deviceId;
              return (
                <span
                  key={d.deviceId}
                  className={`device-tag ${isSelf ? "device-self" : ""} ${!isOnline ? "device-asleep" : ""}`}
                  title={
                    isOnline
                      ? `${d.role} • ${d.paused ? "Paused" : "Online"}`
                      : `${d.role} • Asleep (drops queue & sync on open${d.hasPushSubscription ? " + Push alert" : ""})`
                  }
                >
                  <span className={`device-dot ${isOnline ? "device-dot-online" : "device-dot-asleep"}`} />
                  {d.role === "mobile" ? (
                    isTabletDeviceName(d.deviceName) ? (
                      <TabletIcon />
                    ) : (
                      "📱"
                    )
                  ) : (
                    "💻"
                  )}{" "}
                  {d.deviceName}
                  {d.paused && isOnline ? " (paused)" : ""}
                  {!isOnline ? ` (asleep${d.hasPushSubscription ? " 🔔" : ""})` : ""}
                  {!isOnline && !isSelf && (
                    <button
                      className="device-forget-btn"
                      title={`Forget ${d.deviceName}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void window.clipdrop.forgetDevice(d.deviceId).then((res) => {
                          if (res.ok) showToast(`Forgot ${d.deviceName}`);
                        });
                      }}
                    >
                      ×
                    </button>
                  )}
                </span>
              );
            })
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
                {(() => {
                  const mobileCount = history.filter((item) => matchesHistoryFilter(item, "mobile")).length;
                  const pcCount = history.filter((item) => matchesHistoryFilter(item, "pc")).length;
                  const filteredHistory = history.filter((item) => matchesHistoryFilter(item, historyFilter));
                  return (
                    <>
                      <div className="history-bar">
                        <span className="muted">Click to view • Right-click card for menu</span>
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
                      <div className="history-filter-bar" role="tablist" aria-label="Filter history by source">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={historyFilter === "all"}
                          className={`history-filter-pill ${historyFilter === "all" ? "history-filter-pill-active" : ""}`}
                          onClick={() => setHistoryFilter("all")}
                        >
                          All <span className="history-filter-count">{history.length}</span>
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={historyFilter === "mobile"}
                          className={`history-filter-pill ${historyFilter === "mobile" ? "history-filter-pill-active" : ""}`}
                          onClick={() => setHistoryFilter("mobile")}
                        >
                          📱 From Mobile <span className="history-filter-count">{mobileCount}</span>
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={historyFilter === "pc"}
                          className={`history-filter-pill ${historyFilter === "pc" ? "history-filter-pill-active" : ""}`}
                          onClick={() => setHistoryFilter("pc")}
                        >
                          💻 From PC <span className="history-filter-count">{pcCount}</span>
                        </button>
                      </div>
                      {filteredHistory.length === 0 ? (
                        <div className="empty-state" style={{ padding: "30px 16px" }}>
                          <div className="empty-icon">{historyFilter === "mobile" ? "📱" : "💻"}</div>
                          <p>
                            {historyFilter === "mobile"
                              ? "No drops from mobile devices yet."
                              : "No drops from PC yet."}
                          </p>
                          <button
                            className="btn btn-secondary"
                            style={{ marginTop: 8 }}
                            onClick={() => setHistoryFilter("all")}
                          >
                            Show All ({history.length})
                          </button>
                        </div>
                      ) : (
                        <div className="history-grid">
                          {filteredHistory.map((item) => {
                            const isText = item.kind === "text";
                            const isFile = item.kind === "file";
                            const isLink = isText && isHttpUrl(item.textContent);
                            return (
                              <div
                                key={item.id}
                                className={`thumb-card ${copiedId === item.id ? "thumb-copied" : ""}`}
                                onClick={() =>
                                  void (isText
                                    ? handleRecopy(item)
                                    : isFile
                                      ? handleShowInFolder(item)
                                      : handleOpenViewer(item))
                                }
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  void window.clipdrop.showHistoryContextMenu(item.id, historyFilter);
                                }}
                                role="button"
                                tabIndex={0}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    void (isText
                                      ? handleRecopy(item)
                                      : isFile
                                        ? handleShowInFolder(item)
                                        : handleOpenViewer(item));
                                  }
                                }}
                                title={
                                  isText
                                    ? `${item.textContent || "Text drop"} (click to copy, right-click for menu)`
                                    : isFile
                                      ? `${item.filename} (click to show in folder, right-click for menu)`
                                      : `${item.filename} (${item.width}×${item.height}) — click to view, right-click for menu`
                                }
                              >
                                {isText ? (
                                  <div
                                    style={{
                                      height: 108,
                                      padding: "10px 10px 8px",
                                      background: "#0b101b",
                                      color: isLink ? "#7dd3fc" : "#dbe4f3",
                                      fontSize: 11.5,
                                      lineHeight: 1.4,
                                      overflow: "hidden",
                                      wordBreak: "break-word",
                                      display: "flex",
                                      flexDirection: "column",
                                      justifyContent: "space-between",
                                    }}
                                  >
                                    <div
                                      style={{
                                        display: "-webkit-box",
                                        WebkitLineClamp: 4,
                                        WebkitBoxOrient: "vertical",
                                        overflow: "hidden",
                                      }}
                                    >
                                      {item.textContent}
                                    </div>
                                    {isLink && (
                                      <div style={{ display: "flex", justifyContent: "flex-end" }}>
                                        <button
                                          className="link-btn"
                                          style={{ fontSize: 11, padding: "1px 4px" }}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            if (item.textContent) {
                                              void window.clipdrop.openExternal(item.textContent);
                                            }
                                          }}
                                          title="Open link in browser"
                                        >
                                          Open ↗
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                ) : isFile ? (
                                  <div
                                    style={{
                                      height: 108,
                                      padding: 10,
                                      background: "#0b101b",
                                      display: "flex",
                                      flexDirection: "column",
                                      alignItems: "center",
                                      justifyContent: "center",
                                      gap: 6,
                                      textAlign: "center",
                                    }}
                                  >
                                    <span style={{ fontSize: 26 }}>📄</span>
                                    <span
                                      style={{
                                        fontSize: 11,
                                        color: "#cbd5e1",
                                        overflow: "hidden",
                                        textOverflow: "ellipsis",
                                        whiteSpace: "nowrap",
                                        maxWidth: "100%",
                                      }}
                                    >
                                      {item.filename}
                                    </span>
                                  </div>
                                ) : (
                                  <img src={item.thumbnailDataUrl} alt={item.filename} style={{ cursor: "zoom-in" }} />
                                )}
                                <div className="thumb-meta">
                                  <span className="thumb-from">
                                    {item.source === "desktop" ? (
                                      "💻 "
                                    ) : item.source === "shortcut" ? (
                                      "⚡ "
                                    ) : isTabletDeviceName(item.fromDeviceName) ? (
                                      <>
                                        <TabletIcon />{" "}
                                      </>
                                    ) : (
                                      "📱 "
                                    )}
                                    {item.fromDeviceName}
                                  </span>
                                  {!isText ? (
                                    <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                                      {!isFile && (
                                        <button
                                          className="link-btn"
                                          style={{ fontSize: 10.5, padding: "1px 3px" }}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            void handleRecopy(item);
                                          }}
                                        >
                                          {copiedId === item.id ? "Copied ✓" : "Copy"}
                                        </button>
                                      )}
                                      <button
                                        className="link-btn"
                                        style={{ fontSize: 11, padding: "1px 3px" }}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void window.clipdrop.showHistoryContextMenu(item.id, historyFilter);
                                        }}
                                        title="More actions (right-click)"
                                      >
                                        ⋯
                                      </button>
                                    </div>
                                  ) : (
                                    <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                                      <span className="thumb-dim">
                                        {copiedId === item.id ? "Copied ✓" : isLink ? "Link" : "Text"}
                                      </span>
                                      <button
                                        className="link-btn"
                                        style={{ fontSize: 11, padding: "1px 3px" }}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void window.clipdrop.showHistoryContextMenu(item.id, historyFilter);
                                        }}
                                        title="More actions (right-click)"
                                      >
                                        ⋯
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  );
                })()}
              </>
            )}
          </div>
        )}

        {tab === "pair" && (
          <div className="pair-panel">
            {/* 6-Character Temporary Pairing PIN */}
            <div className="card" style={{ textAlign: "center" }}>
              <h3>6-Character iPhone Pairing PIN</h3>
              <p className="muted">
                Type this short PIN on your iPhone (great after Add to Home Screen). Valid 5 minutes, one-time use.
              </p>
              {pinState ? (
                <div style={{ margin: "8px 0" }}>
                  <div
                    style={{
                      fontFamily: 'Consolas, "Cascadia Code", monospace',
                      fontSize: 28,
                      fontWeight: 700,
                      letterSpacing: "0.26em",
                      color: "#38bdf8",
                      background: "#0c1018",
                      border: "1px solid #252f44",
                      borderRadius: 9,
                      padding: "8px 12px",
                      userSelect: "text",
                    }}
                  >
                    {pinState.pin}
                  </div>
                  <div className="muted" style={{ marginTop: 5 }}>
                    Expires in {Math.max(0, Math.ceil((pinState.expiresAt - nowTick) / 1000))}s
                  </div>
                </div>
              ) : null}
              <div className="btn-row" style={{ marginTop: 8 }}>
                <button
                  className="btn btn-primary"
                  disabled={pinLoading}
                  onClick={() => void handleGeneratePin()}
                >
                  {pinLoading ? "Generating…" : pinState ? "New 6-Char PIN" : "Generate 6-Char PIN"}
                </button>
                {pinState && (
                  <button
                    className="btn btn-secondary"
                    onClick={() => void handleCopyText(pinState.pin, "6-char PIN")}
                  >
                    Copy PIN
                  </button>
                )}
              </div>
              {pinError && <div className="error-text">{pinError}</div>}
            </div>

            <div className="qr-card">
              {pairing.mode === "hybrid" && (
                <div className="btn-row" style={{ marginBottom: 8 }}>
                  <button
                    className={`btn ${pairQrMode === "primary" ? "btn-primary" : "btn-secondary"}`}
                    onClick={() => setPairQrMode("primary")}
                  >
                    Cloud QR (Anywhere)
                  </button>
                  <button
                    className={`btn ${pairQrMode === "local" ? "btn-primary" : "btn-secondary"}`}
                    onClick={() => setPairQrMode("local")}
                  >
                    Local Wi-Fi QR
                  </button>
                </div>
              )}
              <img
                src={pairQrMode === "local" ? pairing.localQrDataUrl : pairing.qrDataUrl}
                alt="Pair iPhone QR Code"
                className="qr-img"
              />
              <p className="qr-caption">
                {pairQrMode === "local" || pairing.mode === "local"
                  ? `Local Wi-Fi (${pairing.localBaseUrl}) — works instantly on the same Wi-Fi.`
                  : "Or scan with your iPhone Camera to open the pre-paired Cloud PWA."}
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
                  onClick={() =>
                    void handleCopyText(
                      pairQrMode === "local" ? pairing.localPwaUrl : pairing.pwaUrl,
                      "PWA link",
                    )
                  }
                >
                  Copy PWA Link
                </button>
              </div>
            </div>

            {/* Join Existing Room (Second Windows PC) */}
            <form className="card" onSubmit={(e) => void handleJoinRoom(e)}>
              <h3>Join Existing Room</h3>
              <p className="muted">
                Enter a 6-char PIN or paste the pairing code from another Windows PC.
              </p>
              <div className="join-row">
                <input
                  type="text"
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  placeholder="A7K9M2 or clipdrop:eyJyIjo..."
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
            {/* Prominent Setup Wizard Launcher at Top of Settings */}
            <div
              className="card"
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                borderColor: "rgba(56, 189, 248, 0.45)",
                background: "rgba(56, 189, 248, 0.07)",
              }}
            >
              <div>
                <div className="toggle-title">Setup Wizard</div>
                <div className="muted">Configure device, folders, sync &amp; phone pairing</div>
              </div>
              <button className="btn btn-primary" onClick={() => setWizardOpen(true)}>
                Run Setup Wizard
              </button>
            </div>

            {/* Illustrated Offline Setup & Installation Guide (Desktop-only) */}
            <div
              className="card"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div>
                <div className="toggle-title">Setup &amp; Installation Guide</div>
                <div className="muted">Illustrated guide for Windows, Cloudflare, iPhone, iPad &amp; Android</div>
              </div>
              <button
                className="btn btn-secondary"
                style={{ width: "100%" }}
                onClick={async () => {
                  const res = await window.clipdrop.openSetupGuide();
                  if (!res.ok) {
                    showToast(res.error || "Could not open Setup Guide");
                  } else {
                    showToast("Opened Setup Guide in browser");
                  }
                }}
              >
                Open Setup &amp; Installation Guide
              </button>
            </div>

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
                  <div className="toggle-title">Start minimized in tray</div>
                  <div className="muted">Keep ClipDrop hidden in taskbar on startup</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.startMinimized !== false}
                  onChange={(e) => void patchConfig({ startMinimized: e.target.checked })}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Auto-copy received images</div>
                  <div className="muted">Place incoming photos straight on clipboard</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.autoCopyReceived !== false}
                  onChange={(e) => void patchConfig({ autoCopyReceived: e.target.checked })}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Windows Notifications</div>
                  <div className="muted">Show toast when an image or text lands on clipboard</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.notifications}
                  onChange={(e) => void patchConfig({ notifications: e.target.checked })}
                />
              </label>

              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Auto-resize Cloud photos (1080p)</div>
                  <div className="muted">Cloud Relay (5G/WAN) only — Local Wi-Fi stays full-res</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.autoResize1080p}
                  onChange={(e) => void patchConfig({ autoResize1080p: e.target.checked })}
                />
              </label>
            </div>

            {/* Storage Settings */}
            <div className="card toggles-card">
              <div style={{ fontWeight: 600, fontSize: 12.5 }}>Storage (Photos / Screenshots / Files)</div>

              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Auto-save received items</div>
                  <div className="muted">Saves into Photos/, Screenshots/, and Files/ subfolders</div>
                </div>
                <input
                  type="checkbox"
                  checked={config.saveToFolder}
                  onChange={(e) => void patchConfig({ saveToFolder: e.target.checked })}
                />
              </label>

              <div className="folder-path" title={config.saveFolderPath} style={{ padding: "5px 8px", background: "#0c1018", border: "1px solid #252f44", borderRadius: 6 }}>
                {config.saveFolderPath}
              </div>

              <div className="btn-row" style={{ justifyContent: "space-between" }}>
                <button
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                  onClick={async () => {
                    const res = await window.clipdrop.pickSaveFolder();
                    if (!res.canceled && res.snapshot) {
                      setSnapshot(res.snapshot);
                      showToast("Storage folder updated");
                    }
                  }}
                >
                  Change Folder
                </button>
                <button
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                  onClick={() => void window.clipdrop.openSaveFolder()}
                >
                  Open Folder
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={async () => {
                    const res = await window.clipdrop.resetSaveFolder();
                    if (res.ok && res.snapshot) {
                      setSnapshot(res.snapshot);
                      showToast("Reset to Pictures\\ClipDrop");
                    }
                  }}
                >
                  Reset
                </button>
              </div>

              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span className="muted">Date grouping</span>
                <select
                  className="input"
                  style={{ width: "auto", padding: "4px 8px", fontSize: 11.5 }}
                  value={config.saveDateGrouping || "month"}
                  onChange={(e) =>
                    void patchConfig(
                      { saveDateGrouping: e.target.value as AppConfig["saveDateGrouping"] },
                      "Date grouping updated",
                    )
                  }
                >
                  <option value="month">By Month (YYYY-MM)</option>
                  <option value="day">By Day (YYYY-MM-DD)</option>
                  <option value="flat">Flat (no date subfolder)</option>
                </select>
              </div>
            </div>

            {/* Windows Explorer Context Menu Integration */}
            <div className="card toggles-card">
              <label className="toggle-row">
                <div>
                  <div className="toggle-title">Windows Explorer Context Menu</div>
                  <div className="muted">Adds "Send to ClipDrop" when right-clicking files &amp; images</div>
                </div>
                <input
                  type="checkbox"
                  checked={snapshot.explorerContextMenuEnabled}
                  onChange={async (e) => {
                    const res = await window.clipdrop.setContextMenuEnabled(e.target.checked);
                    if (res.snapshot) setSnapshot(res.snapshot);
                    showToast(
                      res.ok
                        ? e.target.checked
                          ? "Explorer context menu enabled ✓"
                          : "Explorer context menu removed"
                        : res.error || "Registry update failed",
                    );
                  }}
                />
              </label>

              <div className="win11-tip">
                💡 Windows 11 Tip: Right-click any file → &quot;Vis flere alternativer&quot; (Show more options) → &quot;Send to ClipDrop&quot;
              </div>

              <button
                className="btn btn-secondary"
                style={{ alignSelf: "flex-start" }}
                onClick={async () => {
                  const res = await window.clipdrop.setContextMenuEnabled(true);
                  if (res.snapshot) setSnapshot(res.snapshot);
                  showToast(res.ok ? "Explorer context menu repaired ✓" : res.error || "Repair failed");
                }}
              >
                Repair Context Menu
              </button>
            </div>

            <div className="card">
              <label className="field-label">Cloudflare Relay URL (Optional — Works Anywhere)</label>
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
                      relayUrlDraft.trim()
                        ? "Relay URL updated — QR refreshed"
                        : "Switched to Local Wi-Fi Only",
                    )
                  }
                >
                  Apply
                </button>
                {config.relayUrl && (
                  <button
                    className="btn btn-secondary"
                    onClick={() =>
                      void patchConfig({ relayUrl: "" }, "Removed Cloud Relay — Local Wi-Fi Only")
                    }
                    title="Remove Cloudflare Relay URL and use Local Wi-Fi Only"
                  >
                    Remove
                  </button>
                )}
              </div>
              <p className="muted" style={{ marginTop: 6 }}>
                Local Wi-Fi server is always active at <code>{snapshot.localUrl}</code>. Leave blank for Local Wi-Fi Only.
              </p>
              {settingsError && <div className="error-text">{settingsError}</div>}
            </div>

            <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div className="toggle-title">Global Hotkey</div>
                <div className="muted">Toggle Recent History from anywhere on Windows</div>
              </div>
              <code
                style={{
                  background: "#0c1018",
                  border: "1px solid #252f44",
                  borderRadius: 6,
                  padding: "4px 8px",
                  fontSize: 11,
                  color: "#7dd3fc",
                  whiteSpace: "nowrap",
                }}
              >
                Ctrl+Shift+Alt+V
              </code>
            </div>

            {/* System Health Diagnostics */}
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div>
                  <div className="toggle-title">🩺 System Health</div>
                  <div className="muted">Verify relay, DO WebSocket, Local Wi-Fi, storage &amp; Windows hooks</div>
                </div>
                <button
                  className="btn btn-primary"
                  disabled={systemChecking}
                  onClick={async () => {
                    setSystemChecking(true);
                    try {
                      const res = await window.clipdrop.runSystemCheck();
                      setSystemCheckReport(res);
                    } finally {
                      setSystemChecking(false);
                    }
                  }}
                >
                  {systemChecking ? "Checking…" : "Run System Check"}
                </button>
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
                          <div style={{ fontWeight: 600, fontSize: 12 }}>
                            {c.name}
                            {c.latencyMs !== undefined && (
                              <span className="muted" style={{ fontWeight: 400 }}>
                                {" "}
                                ({c.latencyMs} ms)
                              </span>
                            )}
                          </div>
                          <div className="muted" style={{ fontSize: 11, wordBreak: "break-word" }}>
                            {c.detail}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
                    <button
                      className="btn btn-secondary"
                      onClick={() =>
                        void handleCopyText(systemCheckReport.redactedReport, "Redacted diagnostic report")
                      }
                    >
                      Copy Diagnostic Report
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="card">
              <div className="toggle-title" style={{ marginBottom: 4 }}>WebRTC LAN Diagnostics</div>
              <div className="muted" style={{ fontFamily: 'Consolas, "Cascadia Code", monospace', fontSize: 11, lineHeight: 1.5 }}>
                ICE: {rtcDiag.iceState} • DC: {rtcDiag.dcState} • Peers: {snapshot.lanPeerCount}
                <br />
                Step: {rtcDiag.lastStep} (ICE tx:{rtcDiag.iceTxCount} / rx:{rtcDiag.iceRxCount})
              </div>
            </div>

            <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <div className="toggle-title">Version</div>
                <div className="muted">
                  Desktop v{snapshot.appVersion}
                  {hasCloud
                    ? ` • Relay ${snapshot.relayVersion ? `v${snapshot.relayVersion}` : "connected"}`
                    : " • Local Wi-Fi"}
                </div>
              </div>
              <span className="pill pill-slate">v{snapshot.appVersion}</span>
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

      <footer
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "6px 14px",
          background: "#101520",
          borderTop: "1px solid #252f44",
          fontSize: 11,
          color: "#8b98b2",
        }}
      >
        <span>ClipDrop v{snapshot.appVersion}</span>
        <span>
          {hasCloud
            ? `Relay ${snapshot.relayVersion ? `v${snapshot.relayVersion}` : connectionState}`
            : "Local Wi-Fi"}
        </span>
      </footer>

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
