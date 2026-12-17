import React, { useEffect, useRef, useState } from "react";
import type { DropHistoryItem } from "./types";

interface ImageLightboxProps {
  item: DropHistoryItem;
  fullDataUrl: string;
  onClose: () => void;
  onCopy: () => void;
  onShowInFolder: () => void;
}

export function ImageLightbox({
  item,
  fullDataUrl,
  onClose,
  onCopy,
  onShowInFolder,
}: ImageLightboxProps) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, ox: 0, oy: 0 });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "+" || e.key === "=") setScale((s) => Math.min(5, +(s + 0.35).toFixed(2)));
      else if (e.key === "-") {
        setScale((s) => {
          const next = Math.max(1, +(s - 0.35).toFixed(2));
          if (next === 1) setOffset({ x: 0, y: 0 });
          return next;
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const zoomBy = (delta: number) => {
    setScale((prev) => {
      const next = Math.max(1, Math.min(5, +(prev + delta).toFixed(2)));
      if (next === 1) setOffset({ x: 0, y: 0 });
      return next;
    });
  };

  const resetZoom = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const handleDoubleClick = () => {
    if (scale > 1) {
      resetZoom();
    } else {
      setScale(2.25);
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    zoomBy(e.deltaY < 0 ? 0.25 : -0.25);
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    if (scale <= 1) return;
    e.preventDefault();
    setDragging(true);
    dragStartRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!dragging) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setOffset({ x: dragStartRef.current.ox + dx, y: dragStartRef.current.oy + dy });
  };

  const handleMouseUp = () => {
    setDragging(false);
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 100,
        background: "rgba(6, 9, 15, 0.95)",
        display: "flex",
        flexDirection: "column",
      }}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
    >
      {/* Top Controls */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          padding: "8px 10px",
          background: "#121722",
          borderBottom: "1px solid #252f44",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button className="icon-btn" onClick={() => zoomBy(-0.35)} title="Zoom out">
            −
          </button>
          <button
            className="chip"
            style={{ padding: "4px 7px", fontSize: 11 }}
            onClick={resetZoom}
            title="Reset zoom"
          >
            {Math.round(scale * 100)}%
          </button>
          <button className="icon-btn" onClick={() => zoomBy(0.35)} title="Zoom in">
            +
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <button
            className="btn btn-primary"
            style={{ padding: "4px 9px", fontSize: 11.5 }}
            onClick={onCopy}
          >
            Copy
          </button>
          <button
            className="btn btn-secondary"
            style={{ padding: "4px 9px", fontSize: 11.5 }}
            onClick={onShowInFolder}
            title="Show in Windows Explorer"
          >
            Folder
          </button>
          <button className="icon-btn" onClick={onClose} title="Close (Esc)">
            ✕
          </button>
        </div>
      </div>

      {/* Image Stage */}
      <div
        style={{
          flex: 1,
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 12,
          cursor: scale > 1 ? (dragging ? "grabbing" : "grab") : "zoom-in",
        }}
        onWheel={handleWheel}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <img
          src={fullDataUrl}
          alt={item.filename}
          draggable={false}
          onMouseDown={handleMouseDown}
          onDoubleClick={handleDoubleClick}
          style={{
            maxWidth: "100%",
            maxHeight: "100%",
            objectFit: "contain",
            borderRadius: 6,
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
            transition: dragging ? "none" : "transform 0.12s ease-out",
            userSelect: "none",
          }}
        />
      </div>

      {/* Footer Info */}
      <div
        style={{
          padding: "5px 12px",
          background: "#101520",
          borderTop: "1px solid #252f44",
          display: "flex",
          justifyContent: "space-between",
          fontSize: 11,
          color: "#8b98b2",
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {item.filename} ({item.width}×{item.height})
        </span>
        <span>Wheel / double-click to zoom • Esc to close</span>
      </div>
    </div>
  );
}
