import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import appIconUrl from "./assets/icon.png";
import { PhotoEditor } from "./PhotoEditor";
import {
  matchesHistoryFilter,
  type AppSnapshot,
  type DropHistoryItem,
  type HistorySourceFilter,
} from "./types";

function parseInitialParams(): { id: string; filter: HistorySourceFilter } {
  const hash = window.location.hash || "";
  const qIdx = hash.indexOf("?");
  if (qIdx < 0) return { id: "", filter: "all" };
  const params = new URLSearchParams(hash.slice(qIdx + 1));
  const rawFilter = params.get("filter");
  const filter: HistorySourceFilter =
    rawFilter === "mobile" || rawFilter === "iphone"
      ? "mobile"
      : rawFilter === "pc"
        ? "pc"
        : "all";
  return { id: params.get("id") || "", filter };
}

export function ViewerApp() {
  const initialParams = useMemo(parseInitialParams, []);
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [selectedId, setSelectedId] = useState<string>(initialParams.id);
  const [sourceFilter, setSourceFilter] = useState<HistorySourceFilter>(initialParams.filter);
  const [fullDataUrl, setFullDataUrl] = useState<string>("");
  const [viewerBlobUrl, setViewerBlobUrl] = useState<string>("");
  const [editing, setEditing] = useState<boolean>(false);
  const [scale, setScale] = useState<number>(1);
  const [rotation, setRotation] = useState<number>(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dragStartRef = useRef({ x: 0, y: 0, ox: 0, oy: 0 });
  const viewerBlobUrlRef = useRef<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((c) => (c === msg ? null : c)), 2000);
  }, []);

  useEffect(() => {
    void window.clipdrop.getState().then(setSnapshot);
    const unsubState = window.clipdrop.onStateChange(setSnapshot);
    const unsubSelect = window.clipdrop.onViewerSelect((payload) => {
      setSelectedId(payload.dropId);
      if (payload.filter) {
        setSourceFilter(payload.filter);
      }
    });
    return () => {
      unsubState();
      unsubSelect();
    };
  }, []);

  const imageItems: DropHistoryItem[] = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.history.filter(
      (h) => h.kind !== "text" && h.kind !== "file" && matchesHistoryFilter(h, sourceFilter),
    );
  }, [snapshot, sourceFilter]);

  const currentIndex = useMemo(() => {
    if (imageItems.length === 0) return -1;
    const idx = imageItems.findIndex((i) => i.id === selectedId);
    return idx >= 0 ? idx : 0;
  }, [imageItems, selectedId]);

  const currentItem = currentIndex >= 0 ? imageItems[currentIndex] : null;

  useEffect(() => {
    let active = true;
    let createdBlobUrl: string | null = null;

    if (!currentItem) {
      setFullDataUrl("");
      setViewerBlobUrl("");
      setEditing(false);
      return;
    }
    setEditing(false);
    setScale(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
    setFullDataUrl(currentItem.thumbnailDataUrl || "");

    void (async () => {
      try {
        const bytesRes = await window.clipdrop.getHistoryImageBytes(currentItem.id);
        if (!active) return;
        if (bytesRes.ok && bytesRes.bytes && bytesRes.bytes.byteLength > 0) {
          const copy = new Uint8Array(bytesRes.bytes.byteLength);
          copy.set(bytesRes.bytes);
          const blob = new Blob([copy], { type: bytesRes.mimeType || "image/png" });
          createdBlobUrl = URL.createObjectURL(blob);
          viewerBlobUrlRef.current = createdBlobUrl;
          setViewerBlobUrl(createdBlobUrl);
          return;
        }
      } catch {
        // fall through to dataUrl
      }
      const res = await window.clipdrop.getHistoryImage(currentItem.id);
      if (!active) return;
      const src = res.ok && res.dataUrl ? res.dataUrl : currentItem.thumbnailDataUrl;
      setFullDataUrl(src);
      setViewerBlobUrl(src);
    })();

    return () => {
      active = false;
      if (createdBlobUrl) {
        URL.revokeObjectURL(createdBlobUrl);
        if (viewerBlobUrlRef.current === createdBlobUrl) {
          viewerBlobUrlRef.current = null;
        }
      }
    };
  }, [currentItem?.id]);

  const goPrev = useCallback(() => {
    if (imageItems.length <= 1 || currentIndex < 0) return;
    const nextIdx = (currentIndex - 1 + imageItems.length) % imageItems.length;
    setSelectedId(imageItems[nextIdx].id);
  }, [imageItems, currentIndex]);

  const goNext = useCallback(() => {
    if (imageItems.length <= 1 || currentIndex < 0) return;
    const nextIdx = (currentIndex + 1) % imageItems.length;
    setSelectedId(imageItems[nextIdx].id);
  }, [imageItems, currentIndex]);

  const handleCopy = useCallback(async () => {
    if (!currentItem) return;
    const res = await window.clipdrop.recopyHistory(currentItem.id);
    showToast(res.ok ? "Copied to clipboard ✓" : res.error || "Copy failed");
  }, [currentItem, showToast]);

  const handleSaveAs = useCallback(async () => {
    if (!currentItem) return;
    const res = await window.clipdrop.saveHistoryImage(currentItem.id);
    if (res.ok) showToast("Saved copy ✓");
    else if (!res.canceled) showToast(res.error || "Save failed");
  }, [currentItem, showToast]);

  const handleShowInFolder = useCallback(async () => {
    if (!currentItem) return;
    const res = await window.clipdrop.showInFolder(currentItem.id);
    if (!res.ok) showToast(res.error || "File not found");
  }, [currentItem, showToast]);

  const handleDelete = useCallback(async () => {
    if (!currentItem) return;
    const nextCandidate =
      imageItems.length > 1
        ? imageItems[(currentIndex + 1) % imageItems.length].id
        : "";
    const updated = await window.clipdrop.deleteHistoryItem(currentItem.id);
    setSnapshot(updated);
    if (nextCandidate) {
      setSelectedId(nextCandidate);
      showToast("Removed from history");
    } else {
      void window.clipdrop.windowControl("close");
    }
  }, [currentItem, imageItems, currentIndex, showToast]);

  const zoomBy = useCallback((delta: number) => {
    setScale((prev) => {
      const next = Math.max(0.25, Math.min(6, +(prev + delta).toFixed(2)));
      if (next <= 1) setOffset({ x: 0, y: 0 });
      return next;
    });
  }, []);

  const resetFit = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    if (editing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        void window.clipdrop.windowControl("close");
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goNext();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        e.preventDefault();
        void handleCopy();
      } else if (e.key === "+" || e.key === "=") {
        zoomBy(0.3);
      } else if (e.key === "-") {
        zoomBy(-0.3);
      } else if (e.key === "0") {
        resetFit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editing, goPrev, goNext, handleCopy, zoomBy, resetFit]);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (scale <= 1) return;
    e.preventDefault();
    setDragging(true);
    dragStartRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragging) return;
    setOffset({
      x: dragStartRef.current.ox + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.oy + (e.clientY - dragStartRef.current.y),
    });
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100vh",
        background: "#0a0e16",
        color: "#eef2f9",
        border: "1px solid #252f44",
        userSelect: "none",
      }}
      onMouseMove={handleMouseMove}
      onMouseUp={() => setDragging(false)}
      onMouseLeave={() => setDragging(false)}
    >
      {/* Draggable Dark Titlebar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "8px 12px",
          background: "#121722",
          borderBottom: "1px solid #252f44",
          // @ts-expect-error Electron WebKit app-region
          WebkitAppRegion: "drag",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <img
            src={appIconUrl}
            alt="ClipDrop"
            style={{ width: 20, height: 20, borderRadius: 5, display: "block" }}
          />
          <span
            style={{
              fontWeight: 600,
              fontSize: 13,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {currentItem ? currentItem.filename : "ClipDrop Viewer"}
          </span>
          {imageItems.length > 0 && (
            <span className="pill pill-slate">
              {currentIndex + 1} / {imageItems.length}
            </span>
          )}
          {sourceFilter !== "all" && (
            <span className="pill pill-blue">
              {sourceFilter === "mobile" ? "📱 From Mobile" : "💻 From PC"}
            </span>
          )}
        </div>

        <div
          style={{
            display: "flex",
            gap: 6,
            // @ts-expect-error Electron WebKit app-region
            WebkitAppRegion: "no-drag",
          }}
        >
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
            className="icon-btn"
            onClick={() => void window.clipdrop.windowControl("close")}
            title="Close (Esc)"
          >
            ✕
          </button>
        </div>
      </div>

      {editing && currentItem ? (
        <PhotoEditor
          dropId={currentItem.id}
          fallbackDataUrl={fullDataUrl || currentItem.thumbnailDataUrl}
          filename={currentItem.filename}
          onClose={() => setEditing(false)}
          onToast={showToast}
        />
      ) : (
        <>
          {/* Action Toolbar */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
              padding: "8px 12px",
              background: "#0f1420",
              borderBottom: "1px solid #252f44",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <button className="btn btn-secondary" onClick={goPrev} disabled={imageItems.length <= 1} title="Previous (←)">
                ←
              </button>
              <button className="btn btn-secondary" onClick={goNext} disabled={imageItems.length <= 1} title="Next (→)">
                →
              </button>
              <span style={{ width: 6 }} />
              <button className="btn btn-secondary" onClick={() => zoomBy(-0.3)} title="Zoom out (-)">
                −
              </button>
              <button className="btn btn-secondary" onClick={resetFit} title="Reset to Fit">
                {Math.round(scale * 100)}%
              </button>
              <button className="btn btn-secondary" onClick={() => zoomBy(0.3)} title="Zoom in (+)">
                +
              </button>
              <button className="btn btn-secondary" onClick={resetFit}>
                Fit
              </button>
              <button
                className="btn btn-secondary"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                title="Rotate 90°"
              >
                ↻ 90°
              </button>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button
                className="btn btn-primary"
                disabled={!currentItem}
                onClick={() => setEditing(true)}
                title="Open Technical Photo Editor (Pen, Shapes, Crop, CAD Dimensions, Angles, Loupe, Blur)"
                style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                </svg>
                Edit / Annotate
              </button>
              <button className="btn btn-secondary" onClick={() => void handleCopy()} title="Copy to Clipboard (Ctrl+C)">
                Copy
              </button>
              <button className="btn btn-secondary" onClick={() => void handleSaveAs()}>
                Save As…
              </button>
              <button className="btn btn-secondary" onClick={() => void handleShowInFolder()}>
                Show in Folder
              </button>
              <button className="btn btn-danger" onClick={() => void handleDelete()}>
                Delete
              </button>
            </div>
          </div>

          {/* Image Canvas */}
          <div
            style={{
              flex: 1,
              overflow: "hidden",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 18,
              cursor: scale > 1 ? (dragging ? "grabbing" : "grab") : "zoom-in",
            }}
            onWheel={(e) => {
              e.preventDefault();
              zoomBy(e.deltaY < 0 ? 0.25 : -0.25);
            }}
          >
            {currentItem && (viewerBlobUrl || fullDataUrl) ? (
              <img
                src={viewerBlobUrl || fullDataUrl}
                alt={currentItem.filename}
                draggable={false}
                onMouseDown={handleMouseDown}
                onDoubleClick={() => (scale > 1 ? resetFit() : setScale(2.25))}
                style={{
                  maxWidth: "100%",
                  maxHeight: "100%",
                  objectFit: "contain",
                  borderRadius: 6,
                  transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale}) rotate(${rotation}deg)`,
                  transition: dragging ? "none" : "transform 0.12s ease-out",
                }}
              />
            ) : (
              <div className="muted">No image selected</div>
            )}
          </div>

          {/* Status Bar */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              padding: "6px 14px",
              background: "#101520",
              borderTop: "1px solid #252f44",
              fontSize: 11.5,
              color: "#8b98b2",
            }}
          >
            <span>
              {currentItem
                ? `${currentItem.fromDeviceName} • ${currentItem.width}×${currentItem.height} • ${Math.max(1, Math.round(currentItem.byteLength / 1024))} KB`
                : ""}
            </span>
            <span>←/→ Navigate • Wheel / Double-Click Zoom • Ctrl+C Copy • Esc Close</span>
          </div>
        </>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
