import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import appIconUrl from "./assets/icon.png";
import { PhotoEditor } from "./PhotoEditor";
import { SettingsPage } from "./SettingsPage";
import { SetupWizard } from "./SetupWizard";
import {
  isTabletDeviceName,
  type AppConfig,
  type AppSnapshot,
  type DropHistoryItem,
  type TransferProgress,
} from "./types";

type AppView = "feed" | "editor" | "settings";
type DirectionFilter = "all" | "sent" | "received";
type KindFilter = "all" | "photos" | "files" | "text" | "pinned";

function normalizeExternalUrl(str?: string): string | null {
  const text = (str || "").trim();
  if (!text || /\s/.test(text) || text.length > 2048) return null;
  if (/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(text)) {
    try {
      const u = new URL(text);
      if (u.protocol === "http:" || u.protocol === "https:") return u.toString();
    } catch {
      return null;
    }
  }
  if (
    /^(?:www\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,24}(?::\d{1,5})?(?:\/[^\s]*)?$/i.test(
      text,
    )
  ) {
    try {
      return new URL(`https://${text}`).toString();
    } catch {
      return null;
    }
  }
  return null;
}

function isHttpUrl(str?: string): boolean {
  return Boolean(normalizeExternalUrl(str));
}

function isHeicItem(item: DropHistoryItem): boolean {
  const m = (item.mimeType || "").toLowerCase();
  const f = (item.filename || "").toLowerCase();
  return m.includes("heic") || m.includes("heif") || f.endsWith(".heic") || f.endsWith(".heif");
}

function isPdfItem(item: DropHistoryItem): boolean {
  const m = (item.mimeType || "").toLowerCase();
  const f = (item.filename || "").toLowerCase();
  return m === "application/pdf" || f.endsWith(".pdf");
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function DeviceSvg({ role, name }: { role: "desktop" | "mobile"; name: string }) {
  if (role === "desktop") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
        <line x1="8" y1="21" x2="16" y2="21" />
        <line x1="12" y1="17" x2="12" y2="21" />
      </svg>
    );
  }
  if (isTabletDeviceName(name)) {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="4" y="2" width="16" height="20" rx="2" ry="2" />
        <line x1="12" y1="18" x2="12.01" y2="18" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="6" y="2" width="12" height="20" rx="2" ry="2" />
      <line x1="12" y1="18" x2="12.01" y2="18" />
    </svg>
  );
}

export function App() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [view, setView] = useState<AppView>("feed");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [pairModalOpen, setPairModalOpen] = useState(false);
  const [pairQrMode, setPairQrMode] = useState<"primary" | "ip">("primary");

  // Feed filters & selection
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("all");
  const [sendTargetIds, setSendTargetIds] = useState<Set<string>>(() => new Set()); // empty = All Devices
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [dirFilter, setDirFilter] = useState<DirectionFilter>("all");
  const [feedViewMode, setFeedViewMode] = useState<"list" | "grid">(() => {
    try {
      return localStorage.getItem("clipdrop_desktop_feed_view") === "grid" ? "grid" : "list";
    } catch {
      return "list";
    }
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedItemId, setSelectedItemId] = useState<string>("");
  const [inspectorImgSrc, setInspectorImgSrc] = useState<string | null>(null);
  const [inspectorImgFailed, setInspectorImgFailed] = useState(false);
  const [inspectorNaturalDims, setInspectorNaturalDims] = useState<{ w: number; h: number } | null>(null);
  const [inspectorRetryTick, setInspectorRetryTick] = useState(0);

  // Multi-select & bulk delete confirmation modal state
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);
  const [protectPinnedInBulk, setProtectPinnedInBulk] = useState(true);

  // Compose state
  const [composeText, setComposeText] = useState("");
  const [isDragOver, setIsDragOver] = useState(false);
  const [transferProgress, setTransferProgress] = useState<TransferProgress | null>(null);

  // Integrated Photo Editor state
  const [editorItemId, setEditorItemId] = useState<string>("");
  const [editorFullWindow, setEditorFullWindow] = useState<boolean>(false);
  const [editorStripCollapsed, setEditorStripCollapsed] = useState<boolean>(false);
  const [editorDirty, setEditorDirty] = useState<boolean>(false);
  const savedWindowStateRef = useRef<{
    maximized: boolean;
    bounds: { x: number; y: number; width: number; height: number };
  } | null>(null);

  // Pairing PIN modal state
  const [pinState, setPinState] = useState<{ pin: string; expiresAt: number } | null>(null);
  const [pinLoading, setPinLoading] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());

  // Client Mode direct "+ Add Device" modal state
  const [remoteDevName, setRemoteDevName] = useState("");
  const [remoteDevType, setRemoteDevType] = useState<"iphone" | "desktop" | "android" | "browser" | "shortcut">("iphone");
  const [remoteDevBusy, setRemoteDevBusy] = useState(false);
  const [remoteDevResult, setRemoteDevResult] = useState<{
    deviceName: string;
    pin: string;
    qrDataUrl: string;
    pwaPairUrl: string;
    shortcutEndpoint: string;
  } | null>(null);

  const [toast, setToast] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const composeInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2400);
  }, []);

  // Initial snapshot & live updates
  useEffect(() => {
    let active = true;
    void window.clipdrop.getState().then((initial) => {
      if (!active) return;
      setSnapshot(initial);
      setEditorFullWindow(Boolean(initial.config.editorFullWindowMode));
      if (initial.history.length > 0) {
        setSelectedItemId(initial.history[0].id);
      }
    });
    const unsubState = window.clipdrop.onStateChange((next) => {
      setSnapshot(next);
    });
    const unsubProgress = window.clipdrop.onTransferProgress((prog) => {
      setTransferProgress(prog.active ? prog : null);
    });
    return () => {
      active = false;
      unsubState();
      unsubProgress();
    };
  }, []);

  // PIN countdown ticker
  useEffect(() => {
    if (!pinState) return;
    const t = setInterval(() => {
      const now = Date.now();
      setNowTick(now);
      if (now >= pinState.expiresAt) setPinState(null);
    }, 1000);
    return () => clearInterval(t);
  }, [pinState]);

  // Global Ctrl+F search shortcut on Feed view
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && view === "feed") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === "Escape" && pairModalOpen) {
        setPairModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view, pairModalOpen]);

  const patchConfig = useCallback(
    async (patch: Partial<AppConfig>, feedback?: string) => {
      const updated = await window.clipdrop.updateConfig(patch);
      setSnapshot(updated);
      if (typeof updated.config.editorFullWindowMode === "boolean") {
        setEditorFullWindow(updated.config.editorFullWindowMode);
      }
      if (feedback) showToast(feedback);
    },
    [showToast],
  );

  // Restore previous window bounds/maximized state when leaving Full-Window Editor Mode
  const restoreWindowFromFullEditor = useCallback(async () => {
    const saved = savedWindowStateRef.current;
    if (!saved) return;
    savedWindowStateRef.current = null;
    await window.clipdrop.setWindowMaximized(saved.maximized, saved.bounds);
  }, []);

  const enterFullWindowEditor = useCallback(async () => {
    if (!savedWindowStateRef.current) {
      const current = await window.clipdrop.getWindowBoundsState();
      if (current) savedWindowStateRef.current = current;
    }
    await window.clipdrop.setWindowMaximized(true);
  }, []);

  const openPhotoInEditor = useCallback(
    async (item: DropHistoryItem) => {
      if (item.kind === "text" || item.kind === "file") return;
      setEditorItemId(item.id);
      setSelectedItemId(item.id);
      setView("editor");
      const wantFull = Boolean(snapshot?.config.editorFullWindowMode);
      setEditorFullWindow(wantFull);
      if (wantFull) {
        await enterFullWindowEditor();
      }
    },
    [snapshot?.config.editorFullWindowMode, enterFullWindowEditor],
  );

  const toggleEditorFullWindow = useCallback(async () => {
    const next = !editorFullWindow;
    setEditorFullWindow(next);
    await patchConfig({ editorFullWindowMode: next });
    if (next) {
      await enterFullWindowEditor();
    } else {
      await restoreWindowFromFullEditor();
    }
  }, [editorFullWindow, patchConfig, enterFullWindowEditor, restoreWindowFromFullEditor]);

  const exitPhotoEditor = useCallback(async () => {
    setView("feed");
    await restoreWindowFromFullEditor();
  }, [restoreWindowFromFullEditor]);

  const history = snapshot?.history ?? [];
  const devices = snapshot?.devices ?? [];
  const config = snapshot?.config;

  const imageHistory = useMemo(
    () => history.filter((h) => h.kind !== "text" && h.kind !== "file"),
    [history],
  );

  const counts = useMemo(() => {
    let photos = 0;
    let files = 0;
    let text = 0;
    let pinned = 0;
    for (const h of history) {
      if (h.pinned) pinned++;
      if (h.kind === "text") text++;
      else if (h.kind === "file") files++;
      else photos++;
    }
    return { photos, files, text, pinned };
  }, [history]);

  const selectedDeviceObj = useMemo(
    () => devices.find((d) => d.deviceId === selectedDeviceId) || null,
    [devices, selectedDeviceId],
  );

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return history.filter((item) => {
      // Kind / pinned filter
      if (kindFilter === "photos" && (item.kind === "text" || item.kind === "file")) return false;
      if (kindFilter === "files" && item.kind !== "file") return false;
      if (kindFilter === "text" && item.kind !== "text") return false;
      if (kindFilter === "pinned" && !item.pinned) return false;

      // Direction filter (All | Sent | Received)
      const isSentFromThisPc = item.source === "desktop";
      if (dirFilter === "sent" && !isSentFromThisPc) return false;
      if (dirFilter === "received" && isSentFromThisPc) return false;

      // Device filter
      if (selectedDeviceObj) {
        const devName = selectedDeviceObj.deviceName.toLowerCase();
        const itemFrom = (item.fromDeviceName || "").toLowerCase();
        if (selectedDeviceObj.deviceId === config?.deviceId) {
          if (item.source !== "desktop") return false;
        } else if (itemFrom !== devName) {
          return false;
        }
      }

      // Global search query
      if (q) {
        const hay = `${item.filename} ${item.fromDeviceName} ${item.textContent || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [history, kindFilter, dirFilter, selectedDeviceObj, config?.deviceId, searchQuery]);

  const selectedItem = useMemo(() => {
    const match = filteredHistory.find((h) => h.id === selectedItemId);
    return match || filteredHistory[0] || null;
  }, [filteredHistory, selectedItemId]);

  // Load Inspector image via IPC file bytes -> Blob URL (same reliable path as PhotoEditor),
  // falling back cleanly to thumbnailDataUrl and revoking Blob URLs on unmount/switch.
  useEffect(() => {
    let active = true;
    let createdBlobUrl: string | null = null;
    setInspectorImgFailed(false);
    setInspectorNaturalDims(null);

    if (!selectedItem || selectedItem.kind === "text" || selectedItem.kind === "file" || isHeicItem(selectedItem)) {
      setInspectorImgSrc(null);
      return;
    }

    // Show crisp thumbnail immediately while full-res IPC bytes load
    setInspectorImgSrc(selectedItem.thumbnailDataUrl || null);

    void (async () => {
      try {
        const res = await window.clipdrop.getHistoryImageBytes(selectedItem.id);
        if (!active) return;
        if (res.ok && res.bytes && res.bytes.byteLength > 0) {
          const copy = new Uint8Array(res.bytes.byteLength);
          copy.set(res.bytes);
          const blob = new Blob([copy], { type: res.mimeType || "image/png" });
          createdBlobUrl = URL.createObjectURL(blob);
          setInspectorImgSrc(createdBlobUrl);
          setInspectorImgFailed(false);
          return;
        }
      } catch {
        // fall through to thumbnailDataUrl
      }
      if (!active) return;
      if (!selectedItem.thumbnailDataUrl) {
        setInspectorImgFailed(true);
      }
    })();

    return () => {
      active = false;
      if (createdBlobUrl) {
        URL.revokeObjectURL(createdBlobUrl);
        createdBlobUrl = null;
      }
    };
  }, [selectedItem?.id, selectedItem?.kind, selectedItem?.thumbnailDataUrl, inspectorRetryTick]);

  const editorItem = useMemo(() => {
    return imageHistory.find((h) => h.id === editorItemId) || imageHistory[0] || null;
  }, [imageHistory, editorItemId]);

  if (!snapshot || !config) {
    return <div className="shell loading">Starting ClipDrop…</div>;
  }

  if (!config.setupCompleted || wizardOpen) {
    return (
      <SetupWizard
        snapshot={snapshot}
        onSnapshotUpdate={setSnapshot}
        onDone={() => {
          setWizardOpen(false);
          setView("feed");
          showToast("ClipDrop is ready ✓");
        }}
      />
    );
  }

  const localOnline = snapshot.serverRunning && Boolean(snapshot.localUrl);
  const activeServerUrl = snapshot.pairing.activeBaseUrl || snapshot.localUrl;
  const activeTargetIds: string[] | null =
    sendTargetIds.size > 0 ? Array.from(sendTargetIds) : null;
  const activeTargetSummary = (() => {
    if (sendTargetIds.size === 0) return "All Devices";
    const names = devices
      .filter((d) => sendTargetIds.has(d.deviceId))
      .map((d) => d.deviceName);
    return names.length > 0 ? names.join(", ") : "All Devices";
  })();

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
    const res = await window.clipdrop.sendFiles(paths, activeTargetIds);
    showToast(
      res.ok
        ? res.sentCount === 1
          ? `Sent 1 file to ${activeTargetSummary} ✓`
          : `Sent ${res.sentCount} files to ${activeTargetSummary} ✓`
        : res.error || "Send failed",
    );
  };

  const handleSendComposeText = async () => {
    if (!composeText.trim()) return;
    const val = composeText;
    setComposeText("");
    const res = await window.clipdrop.sendText(val, activeTargetIds);
    showToast(res.ok ? `Sent to ${activeTargetSummary} ✓` : res.error || "Send failed");
  };

  const handleGeneratePin = async () => {
    setPinError(null);
    setPinLoading(true);
    try {
      const res = await window.clipdrop.generatePin();
      setPinState({ pin: res.pin, expiresAt: res.expiresAt });
      setNowTick(Date.now());
    } catch (err) {
      setPinError(err instanceof Error ? err.message : "Could not generate PIN");
    } finally {
      setPinLoading(false);
    }
  };

  return (
    <div
      className="cc-shell"
      onDragOver={(e) => {
        e.preventDefault();
        if (view === "feed" && !isDragOver) setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragOver(false);
      }}
      onDrop={(e) => {
        if (view === "feed") void handleFileDrop(e);
      }}
    >
      {/* FULL-WINDOW SETTINGS VIEW */}
      {view === "settings" ? (
        <SettingsPage
          snapshot={snapshot}
          onBack={() => setView("feed")}
          onPatchConfig={patchConfig}
          onSnapshotUpdate={setSnapshot}
          onOpenPairModal={() => setPairModalOpen(true)}
          onOpenWizard={() => setWizardOpen(true)}
          onToast={showToast}
        />
      ) : view === "editor" && editorItem ? (
        /* INTEGRATED PHOTO EDITOR (Split Studio OR Full-Window Mode) */
        <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
          {!editorFullWindow && (
            <header className="cc-topbar">
              <div className="cc-topbar-left">
                <img src={appIconUrl} alt="ClipDrop" className="app-logo-img" />
                <strong style={{ fontSize: 14 }}>Photo Editor</strong>
                <span className="pill pill-slate" style={{ maxWidth: 240, overflow: "hidden", textOverflow: "ellipsis" }}>
                  {editorItem.filename}
                </span>
                <span className={`pill ${editorDirty ? "pill-amber" : "pill-green"}`}>
                  {editorDirty ? "• Unsaved" : "• Saved"}
                </span>
              </div>
              <div className="cc-topbar-center" />
              <div className="cc-topbar-right">
                <button className="icon-btn" onClick={() => void window.clipdrop.windowControl("minimize")} title="Minimize">
                  ─
                </button>
                <button className="icon-btn" onClick={() => void window.clipdrop.windowControl("maximize")} title="Maximize / Restore">
                  ▢
                </button>
                <button className="icon-btn icon-btn-close" onClick={() => void exitPhotoEditor()} title="Close Editor">
                  ✕
                </button>
              </div>
            </header>
          )}

          <div className="cc-editor-wrap" style={{ position: "relative" }}>
            {!editorFullWindow && !editorStripCollapsed && (
              <aside className="cc-editor-strip" style={{ position: "relative" }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "0 4px 6px",
                  }}
                >
                  <span className="cc-nav-group-label" style={{ padding: 0 }}>
                    PHOTOS ({imageHistory.length})
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 22, height: 22, fontSize: 14, lineHeight: 1 }}
                    title="Open / Add another photo"
                    onClick={async () => {
                      const res = await window.clipdrop.pickAndSendFiles("photos");
                      if (!res.canceled) {
                        if (res.ok) {
                          const fresh = await window.clipdrop.getState();
                          setSnapshot(fresh);
                          const newest = fresh.history.find((h) => h.kind !== "text" && h.kind !== "file");
                          if (newest) {
                            setEditorItemId(newest.id);
                            setSelectedItemId(newest.id);
                          }
                          showToast(`Added ${res.sentCount} photo(s) ✓`);
                        } else {
                          showToast(res.error || "Could not open photo");
                        }
                      }
                    }}
                  >
                    +
                  </button>
                </div>
                {imageHistory.map((imgItem) => (
                  <button
                    key={imgItem.id}
                    type="button"
                    className={`cc-strip-thumb ${imgItem.id === editorItem.id ? "active" : ""}`}
                    onClick={() => {
                      setEditorItemId(imgItem.id);
                      setSelectedItemId(imgItem.id);
                    }}
                    title={imgItem.filename}
                  >
                    <img src={imgItem.thumbnailDataUrl} alt={imgItem.filename} />
                    <div
                      style={{
                        padding: "4px 6px",
                        fontSize: 10.5,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        color: "#cbd5e1",
                      }}
                    >
                      {imgItem.filename}
                    </div>
                  </button>
                ))}
              </aside>
            )}

            <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
              <PhotoEditor
                dropId={editorItem.id}
                fallbackDataUrl={editorItem.thumbnailDataUrl}
                filename={editorItem.filename}
                backLabel="← Back to Feed"
                fullWindowMode={editorFullWindow}
                onToggleFullWindow={() => void toggleEditorFullWindow()}
                stripCollapsed={editorStripCollapsed}
                onToggleStrip={() => setEditorStripCollapsed((c) => !c)}
                onDirtyChange={setEditorDirty}
                targetLabel={selectedDeviceObj ? selectedDeviceObj.deviceName : "All Devices"}
                onClose={() => void exitPhotoEditor()}
                onToast={showToast}
              />
            </div>
          </div>
        </div>
      ) : (
        /* 3-COLUMN COMMAND CENTER VIEW */
        <>
          {/* Top Header Bar */}
          <header className="cc-topbar">
            <div className="cc-topbar-left">
              <img src={appIconUrl} alt="ClipDrop" className="app-logo-img" />
              <strong style={{ fontSize: 15, letterSpacing: "-0.02em" }}>ClipDrop</strong>
              <span className="pill pill-slate">v{snapshot.appVersion}</span>
              {(() => {
                if (snapshot.connectionMode === "client") {
                  let fallbackHost = "";
                  try {
                    if (config.remoteServerUrl) fallbackHost = new URL(config.remoteServerUrl).host;
                  } catch {
                    fallbackHost = config.remoteServerUrl || "";
                  }
                  const hubLabel = snapshot.hubServerName || fallbackHost || "Hub";
                  const pillClass = snapshot.hubConnected
                    ? "pill-green"
                    : snapshot.hubState === "reconnecting"
                      ? "pill-amber"
                      : "pill-red";
                  const pillText = snapshot.hubConnected
                    ? `● Connected · ${hubLabel}`
                    : snapshot.hubState === "reconnecting"
                      ? `● Reconnecting · ${hubLabel}`
                      : `● Server Offline · ${hubLabel}`;
                  return (
                    <button
                      type="button"
                      className={`pill ${pillClass}`}
                      onClick={() => (snapshot.hubConnected ? setPairModalOpen(true) : setView("settings"))}
                      title={config.remoteServerUrl || "Configure Hub Server in Settings"}
                      style={{ cursor: "pointer", border: "none", fontFamily: "inherit" }}
                    >
                      {pillText}
                    </button>
                  );
                }
                return (
                  <button
                    type="button"
                    className={`pill ${localOnline ? "pill-green" : "pill-amber"}`}
                    onClick={() => setPairModalOpen(true)}
                    title={localOnline ? `Local Server: ${activeServerUrl}` : "Local Server Offline"}
                    style={{ cursor: "pointer", border: "none", fontFamily: "inherit" }}
                  >
                    {localOnline ? "● Local Server Online" : "● Local Server Offline"}
                  </button>
                );
              })()}
            </div>

            <div className="cc-topbar-center">
              <div className="cc-search-wrap">
                <span className="cc-search-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                </span>
                <input
                  ref={searchInputRef}
                  type="text"
                  className="cc-search-input"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search history, files, or devices..."
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    style={{
                      position: "absolute",
                      right: 8,
                      top: "50%",
                      transform: "translateY(-50%)",
                      background: "transparent",
                      border: "none",
                      color: "var(--muted)",
                      cursor: "pointer",
                      fontSize: 12,
                    }}
                  >
                    ✕
                  </button>
                ) : (
                  <span className="cc-search-kbd">Ctrl+F</span>
                )}
              </div>
            </div>

            <div className="cc-topbar-right">
              <button
                className="btn btn-primary"
                onClick={async () => {
                  const res = await window.clipdrop.pickAndSendFiles("files", activeTargetIds);
                  if (!res.canceled) {
                    showToast(
                      res.ok
                        ? `Sent ${res.sentCount} item(s) to ${activeTargetSummary} ✓`
                        : res.error || "Send failed",
                    );
                  }
                }}
                style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="22" y1="2" x2="11" y2="13" />
                  <polygon points="22 2 15 22 11 13 2 9 22 2" />
                </svg>
                Send
              </button>
              <button
                className="icon-btn"
                onClick={() => setView("settings")}
                title="Settings"
                aria-label="Settings"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </button>
              <button
                className="icon-btn"
                onClick={() => void window.clipdrop.windowControl("minimize")}
                title="Minimize"
              >
                ─
              </button>
              <button
                className="icon-btn"
                onClick={() => void window.clipdrop.windowControl("maximize")}
                title="Maximize / Restore"
              >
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

          {/* Auto-update notification bar */}
          {snapshot.update.status === "downloaded" && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "6px 14px",
                background: "rgba(52, 211, 153, 0.14)",
                borderBottom: "1px solid rgba(52, 211, 153, 0.35)",
                fontSize: 12,
              }}
            >
              <span style={{ color: "var(--green)", fontWeight: 600 }}>
                ClipDrop v{snapshot.update.version} is ready to install
              </span>
              <button className="btn btn-primary" onClick={() => void window.clipdrop.installUpdate()}>
                Restart &amp; Update
              </button>
            </div>
          )}

          {/* 3-Column Body */}
          <div className="cc-body">
            {/* LEFT SIDEBAR */}
            <aside className="cc-sidebar">
              <div>
                <div className="cc-nav-group-label">Devices</div>
                <div className="cc-nav-list">
                  <button
                    type="button"
                    className={`cc-nav-item ${selectedDeviceId === "all" ? "active" : ""}`}
                    onClick={() => setSelectedDeviceId("all")}
                  >
                    <span className="cc-nav-left">
                      <input
                        type="checkbox"
                        checked={sendTargetIds.size === 0}
                        title="Send to All Devices"
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => setSendTargetIds(new Set())}
                        style={{ accentColor: "var(--accent)", cursor: "pointer", margin: 0 }}
                      />
                      <span className="cc-dot cc-dot-online" />
                      <span className="cc-nav-label">All Devices</span>
                    </span>
                    <span className="cc-nav-badge">{devices.length}</span>
                  </button>
                  {devices.map((dev) => {
                    const isOnline = dev.online !== false;
                    const isSelfPc = dev.deviceId === config.deviceId;
                    const isTargeted = sendTargetIds.has(dev.deviceId);
                    return (
                      <button
                        key={dev.deviceId}
                        type="button"
                        className={`cc-nav-item ${selectedDeviceId === dev.deviceId ? "active" : ""}`}
                        onClick={() => setSelectedDeviceId(dev.deviceId)}
                        title={`${dev.deviceName} (${isOnline ? "Online" : "Asleep"}) — click row to filter, check box to target sends`}
                      >
                        <span className="cc-nav-left">
                          {!isSelfPc && (
                            <input
                              type="checkbox"
                              checked={isTargeted}
                              title={`Send to ${dev.deviceName}`}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => {
                                setSendTargetIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(dev.deviceId)) next.delete(dev.deviceId);
                                  else next.add(dev.deviceId);
                                  return next;
                                });
                              }}
                              style={{ accentColor: "var(--accent)", cursor: "pointer", margin: 0 }}
                            />
                          )}
                          <span className={`cc-dot ${isOnline ? "cc-dot-online" : "cc-dot-offline"}`} />
                          <DeviceSvg role={dev.role} name={dev.deviceName} />
                          <span className="cc-nav-label">{dev.deviceName}</span>
                        </span>
                        {isSelfPc && <span className="cc-nav-badge">PC</span>}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="cc-nav-group-label">Filters</div>
                <div className="cc-nav-list">
                  <button
                    type="button"
                    className={`cc-nav-item ${kindFilter === "all" ? "active" : ""}`}
                    onClick={() => setKindFilter("all")}
                  >
                    <span className="cc-nav-left">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="8" y1="6" x2="21" y2="6" />
                        <line x1="8" y1="12" x2="21" y2="12" />
                        <line x1="8" y1="18" x2="21" y2="18" />
                        <line x1="3" y1="6" x2="3.01" y2="6" />
                        <line x1="3" y1="12" x2="3.01" y2="12" />
                        <line x1="3" y1="18" x2="3.01" y2="18" />
                      </svg>
                      <span className="cc-nav-label">All Items</span>
                    </span>
                    <span className="cc-nav-badge">{history.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`cc-nav-item ${kindFilter === "photos" ? "active" : ""}`}
                    onClick={() => setKindFilter("photos")}
                  >
                    <span className="cc-nav-left">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                        <circle cx="8.5" cy="8.5" r="1.5" />
                        <polyline points="21 15 16 10 5 21" />
                      </svg>
                      <span className="cc-nav-label">Photos</span>
                    </span>
                    <span className="cc-nav-badge">{counts.photos}</span>
                  </button>
                  <button
                    type="button"
                    className={`cc-nav-item ${kindFilter === "files" ? "active" : ""}`}
                    onClick={() => setKindFilter("files")}
                  >
                    <span className="cc-nav-left">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                      </svg>
                      <span className="cc-nav-label">Files</span>
                    </span>
                    <span className="cc-nav-badge">{counts.files}</span>
                  </button>
                  <button
                    type="button"
                    className={`cc-nav-item ${kindFilter === "text" ? "active" : ""}`}
                    onClick={() => setKindFilter("text")}
                  >
                    <span className="cc-nav-left">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                        <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                      </svg>
                      <span className="cc-nav-label">Links &amp; Text</span>
                    </span>
                    <span className="cc-nav-badge">{counts.text}</span>
                  </button>
                  <button
                    type="button"
                    className={`cc-nav-item ${kindFilter === "pinned" ? "active" : ""}`}
                    onClick={() => setKindFilter("pinned")}
                  >
                    <span className="cc-nav-left">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                      </svg>
                      <span className="cc-nav-label">Pinned Clips</span>
                    </span>
                    <span className="cc-nav-badge">{counts.pinned}</span>
                  </button>
                </div>
              </div>

              {/* Bottom Pairing Card */}
              <div className="cc-pair-card">
                <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.08em", color: "var(--accent)" }}>
                  PAIRING
                </div>
                <div style={{ fontSize: 12.5, fontWeight: 600 }}>Pair new device</div>
                <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.35 }}>
                  Scan QR or enter a 6-char PIN on iPhone, iPad, or Android.
                </div>
                <button
                  className="btn btn-primary"
                  style={{ width: "100%" }}
                  onClick={() => setPairModalOpen(true)}
                >
                  Show QR Code
                </button>
              </div>
            </aside>

            {/* CENTER COLUMN: TRANSFER FEED */}
            <section className="cc-feed">
              <div className="cc-feed-head">
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <h2 className="cc-feed-title">Transfer Feed</h2>
                  <span className="pill pill-slate">{filteredHistory.length}</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <div className="cc-seg-pills">
                    {(["all", "sent", "received"] as DirectionFilter[]).map((d) => (
                      <button
                        key={d}
                        type="button"
                        className={`cc-seg-pill ${dirFilter === d ? "active" : ""}`}
                        onClick={() => setDirFilter(d)}
                      >
                        {d === "all" ? "All" : d === "sent" ? "Sent" : "Received"}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 26, height: 26 }}
                    title={feedViewMode === "list" ? "Switch to Boxes (Grid) View" : "Switch to List View"}
                    onClick={() => {
                      const next = feedViewMode === "list" ? "grid" : "list";
                      setFeedViewMode(next);
                      try {
                        localStorage.setItem("clipdrop_desktop_feed_view", next);
                      } catch {
                        // ignore
                      }
                    }}
                  >
                    {feedViewMode === "list" ? (
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="3" y="3" width="7" height="7" rx="1" />
                        <rect x="14" y="3" width="7" height="7" rx="1" />
                        <rect x="3" y="14" width="7" height="7" rx="1" />
                        <rect x="14" y="14" width="7" height="7" rx="1" />
                      </svg>
                    ) : (
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                        <line x1="8" y1="6" x2="21" y2="6" />
                        <line x1="8" y1="12" x2="21" y2="12" />
                        <line x1="8" y1="18" x2="21" y2="18" />
                        <circle cx="4" cy="6" r="1" />
                        <circle cx="4" cy="12" r="1" />
                        <circle cx="4" cy="18" r="1" />
                      </svg>
                    )}
                  </button>
                  {history.length > 0 && (
                    <button
                      type="button"
                      className={`btn ${selectMode ? "btn-primary" : "btn-secondary"}`}
                      style={{ padding: "3px 9px", fontSize: 11.5 }}
                      onClick={() => {
                        setSelectMode((m) => {
                          if (m) setSelectedIds(new Set());
                          return !m;
                        });
                      }}
                    >
                      {selectMode ? "Done" : "Select"}
                    </button>
                  )}
                </div>
              </div>

              {/* Multi-Select Action Bar */}
              {selectMode && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "8px 12px",
                    borderRadius: 10,
                    background: "rgba(56, 189, 248, 0.10)",
                    border: "1px solid rgba(56, 189, 248, 0.35)",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: "4px 9px", fontSize: 11.5 }}
                      onClick={() => setSelectedIds(new Set(filteredHistory.map((h) => h.id)))}
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: "4px 9px", fontSize: 11.5 }}
                      onClick={() =>
                        setSelectedIds(new Set(filteredHistory.filter((h) => !h.pinned).map((h) => h.id)))
                      }
                    >
                      Select Unpinned
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: "4px 9px", fontSize: 11.5 }}
                      onClick={() => setSelectedIds(new Set())}
                    >
                      Deselect
                    </button>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-danger"
                      style={{ padding: "4px 10px", fontSize: 11.5 }}
                      disabled={selectedIds.size === 0}
                      onClick={() => {
                        setProtectPinnedInBulk(true);
                        setBulkDeleteModalOpen(true);
                      }}
                    >
                      Delete Selected ({selectedIds.size})
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: "4px 9px", fontSize: 11.5 }}
                      onClick={() => {
                        setSelectMode(false);
                        setSelectedIds(new Set());
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Compact Compose Area */}
              <div className={`cc-compose ${isDragOver ? "dragover" : ""}`}>
                <div className="cc-compose-row">
                  <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    <span className="pill pill-blue" style={{ fontSize: 11 }}>
                      Sending to: {activeTargetSummary}
                    </span>
                    <span className="muted" style={{ fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      Drop files, paste, or type…
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: "5px 9px", fontSize: 11.5 }}
                      onClick={async () => {
                        const res = await window.clipdrop.pickAndSendFiles("photos", activeTargetIds);
                        if (!res.canceled) {
                          showToast(
                            res.ok
                              ? `Sent ${res.sentCount} photo(s) to ${activeTargetSummary} ✓`
                              : res.error || "Send failed",
                          );
                        }
                      }}
                    >
                      Drop Photos
                    </button>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: "5px 9px", fontSize: 11.5 }}
                      onClick={async () => {
                        const res = await window.clipdrop.sendClipboard(activeTargetIds);
                        showToast(
                          res.ok
                            ? res.kind === "text"
                              ? `Sent clipboard text to ${activeTargetSummary} ✓`
                              : `Sent clipboard image to ${activeTargetSummary} ✓`
                            : res.error || "Clipboard empty",
                        );
                      }}
                    >
                      Paste
                    </button>
                    <button
                      className="btn btn-secondary"
                      style={{ padding: "5px 9px", fontSize: 11.5 }}
                      onClick={async () => {
                        const res = await window.clipdrop.pickAndSendFiles("files", activeTargetIds);
                        if (!res.canceled) {
                          showToast(
                            res.ok
                              ? `Sent ${res.sentCount} file(s) to ${activeTargetSummary} ✓`
                              : res.error || "Send failed",
                          );
                        }
                      }}
                    >
                      Choose Files
                    </button>
                  </div>
                </div>

                <div style={{ display: "flex", gap: 6 }}>
                  <input
                    ref={composeInputRef}
                    type="text"
                    className="input"
                    value={composeText}
                    onChange={(e) => setComposeText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleSendComposeText();
                    }}
                    placeholder="Type a link or note and press Enter to send…"
                    style={{ padding: "6px 10px", fontSize: 12 }}
                  />
                  <button
                    className="btn btn-primary"
                    disabled={!composeText.trim()}
                    onClick={() => void handleSendComposeText()}
                    style={{ padding: "6px 12px", fontSize: 12 }}
                  >
                    Send Text
                  </button>
                </div>

                {transferProgress && (
                  <div style={{ fontSize: 11.5, color: "var(--accent)" }}>
                    Sending {transferProgress.filename} ({transferProgress.percent}%)…
                  </div>
                )}
              </div>

              {/* Scrollable Transfer Cards (List or 2-Col Boxes Grid) */}
              <div
                className="cc-feed-list"
                style={
                  feedViewMode === "grid"
                    ? { display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", alignContent: "start", gap: 10 }
                    : undefined
                }
              >
                {filteredHistory.length === 0 ? (
                  <div className="empty-state" style={{ marginTop: 32, gridColumn: "1 / -1" }}>
                    <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>No matching transfers</div>
                    <p className="muted">
                      Drop a file above, press <code>Win+Shift+S</code>, or send a photo from your phone.
                    </p>
                  </div>
                ) : (
                  filteredHistory.map((item) => {
                    const isSelected = selectedItem?.id === item.id;
                    const isText = item.kind === "text";
                    const isFile = item.kind === "file";
                    const extUrl = isText ? normalizeExternalUrl(item.textContent) : null;
                    const heic = isHeicItem(item);
                    const pdf = isPdfItem(item);
                    const targetLabel =
                      item.targetDeviceNames && item.targetDeviceNames.length > 0
                        ? item.targetDeviceNames.join(", ")
                        : item.source === "desktop"
                          ? "All Devices"
                          : config.deviceName;
                    return (
                      <div
                        key={item.id}
                        className={`cc-transfer-card ${isSelected || (selectMode && selectedIds.has(item.id)) ? "selected" : ""}`}
                        style={
                          feedViewMode === "grid"
                            ? { flexDirection: "column", alignItems: "stretch", padding: 0, overflow: "hidden", gap: 0 }
                            : item.pinned
                              ? { borderColor: "rgba(251, 191, 36, 0.35)" }
                              : undefined
                        }
                        onClick={() => {
                          if (selectMode) {
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.id)) next.delete(item.id);
                              else next.add(item.id);
                              return next;
                            });
                          } else {
                            setSelectedItemId(item.id);
                            if (extUrl) {
                              void window.clipdrop.openExternal(extUrl);
                            }
                          }
                        }}
                        onDoubleClick={() => {
                          if (!selectMode && !isText && !isFile && !heic) void openPhotoInEditor(item);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          void window.clipdrop.showHistoryContextMenu(item.id, "all");
                        }}
                      >
                        {selectMode && (
                          <input
                            type="checkbox"
                            checked={selectedIds.has(item.id)}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(item.id);
                                else next.delete(item.id);
                                return next;
                              });
                            }}
                            style={
                              feedViewMode === "grid"
                                ? { position: "absolute", top: 8, left: 8, zIndex: 3, width: 16, height: 16, accentColor: "var(--accent)", cursor: "pointer" }
                                : { width: 16, height: 16, accentColor: "var(--accent)", cursor: "pointer", flexShrink: 0 }
                            }
                          />
                        )}

                        {isText ? (
                          <div
                            className="cc-transfer-iconbox"
                            style={
                              feedViewMode === "grid"
                                ? { width: "100%", height: 116, borderRadius: 0, padding: 10, justifyContent: "flex-start", alignItems: "flex-start", overflow: "hidden" }
                                : undefined
                            }
                          >
                            {feedViewMode === "grid" ? (
                              <span style={{ fontSize: 12, color: extUrl ? "#7dd3fc" : "#e2e8f0", wordBreak: "break-word", lineHeight: 1.4 }}>
                                {(item.textContent || item.filename).slice(0, 140)}
                                {extUrl ? " ↗" : ""}
                              </span>
                            ) : (
                              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke={extUrl ? "#38bdf8" : "currentColor"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                {extUrl ? (
                                  <>
                                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                                    <polyline points="15 3 21 3 21 9" />
                                    <line x1="10" y1="14" x2="21" y2="3" />
                                  </>
                                ) : (
                                  <>
                                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                    <polyline points="14 2 14 8 20 8" />
                                    <line x1="16" y1="13" x2="8" y2="13" />
                                    <line x1="16" y1="17" x2="8" y2="17" />
                                  </>
                                )}
                              </svg>
                            )}
                          </div>
                        ) : isFile || heic ? (
                          <div
                            className="cc-transfer-iconbox"
                            style={
                              feedViewMode === "grid"
                                ? { width: "100%", height: 116, borderRadius: 0, flexDirection: "column", gap: 4 }
                                : { fontSize: 10, fontWeight: 700, color: pdf ? "#f87171" : "#38bdf8" }
                            }
                          >
                            {heic ? (
                              <span style={{ fontSize: 10.5, fontWeight: 700, color: "#38bdf8" }}>HEIC</span>
                            ) : pdf ? (
                              <span style={{ fontSize: 10.5, fontWeight: 700, color: "#f87171" }}>PDF</span>
                            ) : (
                              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                <polyline points="14 2 14 8 20 8" />
                              </svg>
                            )}
                          </div>
                        ) : (
                          <img
                            src={item.thumbnailDataUrl}
                            alt={item.filename}
                            className="cc-transfer-thumb"
                            style={feedViewMode === "grid" ? { width: "100%", height: 126, borderRadius: 0 } : undefined}
                          />
                        )}

                        <div
                          style={{
                            flex: 1,
                            minWidth: 0,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                            padding: feedViewMode === "grid" ? "8px 10px" : 0,
                          }}
                        >
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div
                              style={{
                                fontWeight: 600,
                                fontSize: 12.5,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                                color: extUrl ? "#7dd3fc" : "var(--text)",
                              }}
                            >
                              {isText ? (item.textContent || item.filename) + (extUrl ? " ↗" : "") : item.filename}
                            </div>
                            <div className="muted" style={{ fontSize: 11, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {item.fromDeviceName} · {formatBytes(item.byteLength)} · → {targetLabel} · {formatTime(item.createdAt)}
                            </div>
                          </div>

                          <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{
                                width: 25,
                                height: 25,
                                color: item.pinned ? "#fbbf24" : "#64748b",
                                borderColor: item.pinned ? "rgba(251, 191, 36, 0.45)" : undefined,
                              }}
                              title={item.pinned ? "Unpin favorite" : "Pin favorite"}
                              onClick={async (e) => {
                                e.stopPropagation();
                                const updated = await window.clipdrop.togglePinHistory(item.id);
                                setSnapshot(updated);
                              }}
                            >
                              {item.pinned ? "★" : "☆"}
                            </button>
                            {!isFile && (
                              <button
                                type="button"
                                className="icon-btn"
                                style={{ width: 25, height: 25, color: "#94a3b8" }}
                                title="Copy to Clipboard"
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  const res = await window.clipdrop.recopyHistory(item.id);
                                  showToast(res.ok ? "Copied ✓" : res.error || "Copy failed");
                                }}
                              >
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                  <rect x="9" y="9" width="13" height="13" rx="2" />
                                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                </svg>
                              </button>
                            )}
                            {!isText && (
                              <button
                                type="button"
                                className="icon-btn"
                                style={{ width: 25, height: 25, color: "#94a3b8" }}
                                title="Save As…"
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  const res = await window.clipdrop.saveHistoryAs(item.id);
                                  if (!res.canceled) showToast(res.ok ? "Saved ✓" : res.error || "Save failed");
                                }}
                              >
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                  <polyline points="7 10 12 15 17 10" />
                                  <line x1="12" y1="15" x2="12" y2="3" />
                                </svg>
                              </button>
                            )}
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ width: 25, height: 25, color: "#94a3b8" }}
                              title="Delete"
                              onClick={async (e) => {
                                e.stopPropagation();
                                if (item.pinned && !window.confirm(`Delete pinned item "${item.filename}"?`)) return;
                                const updated = await window.clipdrop.deleteHistoryItem(item.id);
                                setSnapshot(updated);
                                showToast("Item deleted");
                              }}
                            >
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <polyline points="3 6 5 6 21 6" />
                                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                              </svg>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            {/* RIGHT INSPECTOR PANEL */}
            <aside className="cc-inspector">
              {selectedItem ? (
                <>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <strong style={{ fontSize: 13.5 }}>Inspector</strong>
                    <span className="pill pill-slate">
                      {selectedItem.kind === "text"
                        ? isHttpUrl(selectedItem.textContent)
                          ? "Link"
                          : "Text"
                        : selectedItem.kind === "file"
                          ? "File"
                          : "Photo"}
                    </span>
                  </div>

                  {/* Preview */}
                  {selectedItem.kind === "text" ? (
                    <div
                      style={{
                        background: "#090d16",
                        border: "1px solid var(--border)",
                        borderRadius: 11,
                        padding: 12,
                        maxHeight: 220,
                        overflowY: "auto",
                        fontSize: 12.5,
                        lineHeight: 1.5,
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        color: isHttpUrl(selectedItem.textContent) ? "#7dd3fc" : "#e2e8f0",
                        userSelect: "text",
                      }}
                    >
                      {selectedItem.textContent}
                    </div>
                  ) : selectedItem.kind === "file" || isHeicItem(selectedItem) ? (
                    <div className="cc-inspector-preview" style={{ flexDirection: "column", gap: 8, padding: 16 }}>
                      {isHeicItem(selectedItem) ? (
                        <span className="pill pill-blue" style={{ fontSize: 12, padding: "4px 10px" }}>
                          HEIC · Full Original
                        </span>
                      ) : isPdfItem(selectedItem) ? (
                        <span className="pill pill-red" style={{ fontSize: 12, padding: "4px 10px" }}>
                          PDF Document
                        </span>
                      ) : (
                        <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                          <polyline points="14 2 14 8 20 8" />
                        </svg>
                      )}
                      <span className="muted" style={{ fontSize: 12, textAlign: "center", wordBreak: "break-all" }}>
                        {selectedItem.filename}
                      </span>
                    </div>
                  ) : (
                    <div
                      className="cc-inspector-preview"
                      onClick={() => {
                        if (!inspectorImgFailed) void openPhotoInEditor(selectedItem);
                      }}
                      title={inspectorImgFailed ? "Preview unavailable" : "Click to open in Photo Editor"}
                    >
                      {inspectorImgSrc && !inspectorImgFailed ? (
                        <img
                          src={inspectorImgSrc}
                          alt={selectedItem.filename}
                          onLoad={(e) => {
                            const im = e.currentTarget;
                            if (im.naturalWidth > 0 && im.naturalHeight > 0 && inspectorImgSrc.startsWith("blob:")) {
                              setInspectorNaturalDims({ w: im.naturalWidth, h: im.naturalHeight });
                            }
                          }}
                          onError={() => {
                            if (selectedItem.thumbnailDataUrl && inspectorImgSrc !== selectedItem.thumbnailDataUrl) {
                              setInspectorImgSrc(selectedItem.thumbnailDataUrl);
                            } else {
                              setInspectorImgFailed(true);
                            }
                          }}
                        />
                      ) : (
                        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, padding: 16, textAlign: "center" }}>
                          <span className="muted" style={{ fontSize: 12 }}>
                            Preview unavailable ({selectedItem.savedPath || selectedItem.localFilePath || "file missing"})
                          </span>
                          <button
                            type="button"
                            className="btn btn-secondary"
                            style={{ padding: "4px 10px", fontSize: 11.5 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setInspectorRetryTick((t) => t + 1);
                            }}
                          >
                            Retry Preview
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Metadata Table */}
                  <div className="cc-meta-table">
                    <div className="cc-meta-row">
                      <span className="cc-meta-key">File Name</span>
                      <span className="cc-meta-val" title={selectedItem.filename}>
                        {selectedItem.filename}
                      </span>
                    </div>
                    {((inspectorNaturalDims && inspectorNaturalDims.w > 0) ||
                      (selectedItem.width > 0 && selectedItem.height > 0)) && (
                      <div className="cc-meta-row">
                        <span className="cc-meta-key">Dimensions</span>
                        <span className="cc-meta-val">
                          {inspectorNaturalDims
                            ? `${inspectorNaturalDims.w} × ${inspectorNaturalDims.h}`
                            : `${selectedItem.width} × ${selectedItem.height}`}
                        </span>
                      </div>
                    )}
                    <div className="cc-meta-row">
                      <span className="cc-meta-key">Size</span>
                      <span className="cc-meta-val">{formatBytes(selectedItem.byteLength)}</span>
                    </div>
                    <div className="cc-meta-row">
                      <span className="cc-meta-key">Sent From</span>
                      <span className="cc-meta-val">{selectedItem.fromDeviceName}</span>
                    </div>
                    <div className="cc-meta-row">
                      <span className="cc-meta-key">Delivered To</span>
                      <span className="cc-meta-val">
                        {selectedItem.targetDeviceNames && selectedItem.targetDeviceNames.length > 0
                          ? selectedItem.targetDeviceNames.join(", ")
                          : selectedItem.source === "desktop"
                            ? "All Devices"
                            : config.deviceName}
                      </span>
                    </div>
                    <div className="cc-meta-row">
                      <span className="cc-meta-key">Time</span>
                      <span className="cc-meta-val">{new Date(selectedItem.createdAt).toLocaleString()}</span>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                    {selectedItem.kind !== "text" && selectedItem.kind !== "file" && !isHeicItem(selectedItem) && (
                      <button
                        className="btn btn-primary"
                        style={{ width: "100%" }}
                        onClick={() => void openPhotoInEditor(selectedItem)}
                      >
                        Open in Photo Editor
                      </button>
                    )}
                    {selectedItem.kind === "text" && normalizeExternalUrl(selectedItem.textContent) && (
                      <button
                        className="btn btn-primary"
                        style={{ width: "100%" }}
                        onClick={() => {
                          const normalized = normalizeExternalUrl(selectedItem.textContent);
                          if (normalized) void window.clipdrop.openExternal(normalized);
                        }}
                      >
                        Open Link in Browser ↗
                      </button>
                    )}
                    {selectedItem.kind !== "file" && !isHeicItem(selectedItem) && (
                      <button
                        className="btn btn-secondary"
                        style={{ width: "100%" }}
                        onClick={async () => {
                          const res = await window.clipdrop.recopyHistory(selectedItem.id);
                          showToast(res.ok ? "Copied to clipboard ✓" : res.error || "Copy failed");
                        }}
                      >
                        Copy to Clipboard
                      </button>
                    )}
                    {selectedItem.kind !== "text" && (
                      <>
                        <button
                          className="btn btn-secondary"
                          style={{ width: "100%" }}
                          onClick={async () => {
                            const res = await window.clipdrop.saveHistoryAs(selectedItem.id);
                            if (!res.canceled) showToast(res.ok ? "Saved ✓" : res.error || "Save failed");
                          }}
                        >
                          Save As…
                        </button>
                        <button
                          className="btn btn-secondary"
                          style={{ width: "100%" }}
                          onClick={async () => {
                            const res = await window.clipdrop.showInFolder(selectedItem.id);
                            if (!res.ok) showToast(res.error || "File not found on disk");
                          }}
                        >
                          Show in File Explorer
                        </button>
                      </>
                    )}
                    <button
                      className="btn btn-secondary"
                      style={{ width: "100%" }}
                      onClick={async () => {
                        const updated = await window.clipdrop.togglePinHistory(selectedItem.id);
                        setSnapshot(updated);
                        showToast(selectedItem.pinned ? "Removed from Pinned Clips" : "Pinned to Favorites ★");
                      }}
                    >
                      {selectedItem.pinned ? "Unpin Favorite" : "Pin to Favorites"}
                    </button>
                    <button
                      className="btn btn-danger"
                      style={{ width: "100%" }}
                      onClick={async () => {
                        const updated = await window.clipdrop.deleteHistoryItem(selectedItem.id);
                        setSnapshot(updated);
                        showToast("Deleted from history");
                      }}
                    >
                      Delete From History
                    </button>
                  </div>
                </>
              ) : (
                <div className="empty-state" style={{ marginTop: 48 }}>
                  <div style={{ fontWeight: 600, marginBottom: 4 }}>No Item Selected</div>
                  <p className="muted">Select any transfer in the feed to inspect details or open it in the Photo Editor.</p>
                </div>
              )}
            </aside>
          </div>

          {/* Bottom Status Bar */}
          <footer className="cc-statusbar">
            <span>
              {snapshot.connectionMode === "client"
                ? snapshot.hubConnected
                  ? `Ready • Connected to Hub (${snapshot.config.remoteServerUrl})`
                  : `Client Mode • ${snapshot.hubStatusMessage || "Not Paired"}`
                : localOnline
                  ? `Ready • Local Server (${activeServerUrl})`
                  : "Local Server Offline"}
            </span>
            <span>ClipDrop v{snapshot.appVersion} • Ctrl+Shift+Alt+V to Toggle</span>
          </footer>
        </>
      )}

      {/* QR PAIRING & + ADD DEVICE MODAL (Works in both Local Server Mode & Client Mode) */}
      {pairModalOpen && (
        <div className="cc-modal-backdrop" onClick={() => setPairModalOpen(false)}>
          <div className="cc-modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0, fontSize: 15 }}>
                {snapshot.connectionMode === "client"
                  ? "+ Add Device to Connected Hub"
                  : "Pair New Device (Local Wi-Fi)"}
              </h3>
              <button className="icon-btn" onClick={() => setPairModalOpen(false)}>
                ✕
              </button>
            </div>

            {snapshot.connectionMode === "client" ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                  Add an iPhone, iPad, Android, or another Windows PC directly to{" "}
                  <code>{snapshot.config.remoteServerUrl || "your server"}</code> without opening the Server WebGUI.
                </p>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    type="text"
                    className="input"
                    placeholder="Device name (e.g. My iPhone, iPad)"
                    value={remoteDevName}
                    onChange={(e) => setRemoteDevName(e.target.value)}
                    style={{ flex: 2 }}
                  />
                  <select
                    className="input"
                    value={remoteDevType}
                    onChange={(e) =>
                      setRemoteDevType(
                        e.target.value as "iphone" | "desktop" | "android" | "browser" | "shortcut",
                      )
                    }
                    style={{ flex: 1 }}
                  >
                    <option value="iphone">iPhone / iPad</option>
                    <option value="desktop">Windows PC</option>
                    <option value="android">Android</option>
                    <option value="browser">Browser</option>
                    <option value="shortcut">Shortcut</option>
                  </select>
                </div>
                <button
                  className="btn btn-primary"
                  disabled={remoteDevBusy}
                  onClick={async () => {
                    setPinError(null);
                    setRemoteDevBusy(true);
                    try {
                      const res = await window.clipdrop.addRemoteDevice(
                        remoteDevName.trim() || "New Device",
                        remoteDevType,
                      );
                      if (!res.ok) {
                        setPinError(res.error || "Could not add device");
                      } else {
                        setRemoteDevName("");
                        setRemoteDevResult({
                          deviceName: res.device?.name || "New Device",
                          pin: res.pin || "",
                          qrDataUrl: res.qrDataUrl || "",
                          pwaPairUrl: res.pwaPairUrl || "",
                          shortcutEndpoint: res.shortcutEndpoint || "",
                        });
                        showToast("Device created on Hub ✓");
                      }
                    } finally {
                      setRemoteDevBusy(false);
                    }
                  }}
                >
                  {remoteDevBusy ? "Generating…" : "Generate QR Code & 6-Char PIN"}
                </button>

                {remoteDevResult && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 6, borderTop: "1px solid var(--border)" }}>
                    <div style={{ display: "flex", justifyContent: "center" }}>
                      <img
                        src={remoteDevResult.qrDataUrl}
                        alt="Hub Pairing QR Code"
                        style={{ width: 196, height: 196, borderRadius: 12, background: "#ffffff", padding: 8 }}
                      />
                    </div>
                    <div
                      style={{
                        fontFamily: 'Consolas, "Cascadia Code", monospace',
                        fontSize: 26,
                        fontWeight: 700,
                        letterSpacing: "0.26em",
                        color: "#38bdf8",
                        background: "#0a0e16",
                        border: "1px solid var(--border)",
                        borderRadius: 10,
                        padding: "6px 12px",
                        textAlign: "center",
                        userSelect: "text",
                      }}
                    >
                      {remoteDevResult.pin}
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        className="btn btn-secondary"
                        style={{ flex: 1 }}
                        onClick={async () => {
                          await window.clipdrop.copyText(remoteDevResult.pwaPairUrl);
                          showToast("Mobile PWA pair link copied ✓");
                        }}
                      >
                        Copy /app Pair Link
                      </button>
                      <button
                        className="btn btn-secondary"
                        style={{ flex: 1 }}
                        onClick={async () => {
                          await window.clipdrop.copyText(remoteDevResult.shortcutEndpoint);
                          showToast("Apple Shortcut URL copied ✓");
                        }}
                      >
                        Copy Shortcut URL
                      </button>
                    </div>
                  </div>
                )}
                {pinError && <div style={{ color: "var(--red)", fontSize: 12 }}>{pinError}</div>}
              </div>
            ) : (
              <>
            {snapshot.pairing.activeBaseUrl !== snapshot.pairing.localBaseUrl && (
              <div className="cc-seg-pills" style={{ width: "100%", display: "grid", gridTemplateColumns: "1fr 1fr" }}>
                <button
                  type="button"
                  className={`cc-seg-pill ${pairQrMode === "primary" ? "active" : ""}`}
                  onClick={() => setPairQrMode("primary")}
                >
                  Stable .local (Recommended)
                </button>
                <button
                  type="button"
                  className={`cc-seg-pill ${pairQrMode === "ip" ? "active" : ""}`}
                  onClick={() => setPairQrMode("ip")}
                >
                  Direct IP Fallback
                </button>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "center", padding: "8px 0" }}>
              <img
                src={pairQrMode === "ip" ? snapshot.pairing.ipQrDataUrl : snapshot.pairing.qrDataUrl}
                alt="ClipDrop Pairing QR Code"
                style={{ width: 210, height: 210, borderRadius: 12, background: "#ffffff", padding: 8 }}
              />
            </div>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                padding: "7px 10px",
                borderRadius: 8,
                background: "#0a0e16",
                border: "1px solid var(--border)",
                fontSize: 11.5,
              }}
            >
              <code style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {pairQrMode === "ip" ? snapshot.pairing.localBaseUrl : activeServerUrl}
              </code>
              <button
                type="button"
                className="link-btn"
                onClick={async () => {
                  await window.clipdrop.copyText(
                    pairQrMode === "ip" ? snapshot.pairing.ipPwaUrl : snapshot.pairing.pwaUrl,
                  );
                  showToast("Pairing link copied ✓");
                }}
              >
                Copy Link
              </button>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              <button
                className="btn btn-primary"
                style={{ flex: 1 }}
                disabled={pinLoading}
                onClick={() => void handleGeneratePin()}
              >
                {pinLoading ? "Generating…" : "Generate 6-Char PIN"}
              </button>
              <button
                className="btn btn-secondary"
                style={{ flex: 1 }}
                onClick={async () => {
                  await window.clipdrop.copyText(snapshot.pairing.pairingCode);
                  showToast("Pairing code copied ✓");
                }}
              >
                Copy Pairing Code
              </button>
            </div>

            {pinState && (
              <div style={{ textAlign: "center", padding: "8px 0" }}>
                <div
                  style={{
                    fontFamily: 'Consolas, "Cascadia Code", monospace',
                    fontSize: 28,
                    fontWeight: 700,
                    letterSpacing: "0.26em",
                    color: "#38bdf8",
                    background: "#0a0e16",
                    border: "1px solid var(--border)",
                    borderRadius: 10,
                    padding: "8px 12px",
                    userSelect: "text",
                  }}
                >
                  {pinState.pin}
                </div>
                <div className="muted" style={{ marginTop: 4, fontSize: 11.5 }}>
                  Expires in {Math.max(0, Math.ceil((pinState.expiresAt - nowTick) / 1000))}s
                </div>
              </div>
            )}
            {pinError && <div style={{ color: "var(--red)", fontSize: 12 }}>{pinError}</div>}
              </>
            )}
          </div>
        </div>
      )}

      {/* BULK DELETE CONFIRMATION MODAL (with Protect Pinned Clips default ON) */}
      {bulkDeleteModalOpen && (() => {
        const selectedItems = history.filter((h) => selectedIds.has(h.id));
        const pinnedSelectedCount = selectedItems.filter((h) => h.pinned).length;
        const toDeleteIds = selectedItems
          .filter((h) => !(protectPinnedInBulk && h.pinned))
          .map((h) => h.id);
        return (
          <div className="cc-modal-backdrop" onClick={() => setBulkDeleteModalOpen(false)}>
            <div className="cc-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 400 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h3 style={{ margin: 0, fontSize: 15 }}>Confirm Bulk Delete</h3>
                <button className="icon-btn" onClick={() => setBulkDeleteModalOpen(false)}>
                  ✕
                </button>
              </div>
              <p className="muted" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.45 }}>
                This will permanently remove <strong>{toDeleteIds.length}</strong> item(s) from history
                {snapshot.connectionMode === "client" ? " and the connected server" : ""}.
              </p>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 10px",
                  borderRadius: 9,
                  background: "rgba(251, 191, 36, 0.08)",
                  border: "1px solid rgba(251, 191, 36, 0.3)",
                  cursor: "pointer",
                  fontSize: 12.5,
                }}
              >
                <input
                  type="checkbox"
                  checked={protectPinnedInBulk}
                  onChange={(e) => setProtectPinnedInBulk(e.target.checked)}
                  style={{ accentColor: "var(--accent)", width: 15, height: 15 }}
                />
                <span>
                  Protect Pinned Clips {pinnedSelectedCount > 0 ? `(${pinnedSelectedCount} pinned selected)` : ""}
                </span>
              </label>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button className="btn btn-secondary" onClick={() => setBulkDeleteModalOpen(false)}>
                  Cancel
                </button>
                <button
                  className="btn btn-danger"
                  disabled={toDeleteIds.length === 0}
                  onClick={async () => {
                    const updated = await window.clipdrop.deleteHistoryItems(toDeleteIds);
                    setSnapshot(updated);
                    setBulkDeleteModalOpen(false);
                    setSelectedIds(new Set());
                    setSelectMode(false);
                    showToast(`Deleted ${toDeleteIds.length} item(s)`);
                  }}
                >
                  Delete {toDeleteIds.length} Item(s)
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
