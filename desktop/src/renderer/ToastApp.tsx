import React, { useCallback, useEffect, useRef, useState } from "react";
import appIconUrl from "./assets/icon.png";
import type { DropToastPayload } from "./types";

const AUTO_DISMISS_MS = 5200;

function isHttpUrl(value?: string): boolean {
  if (!value) return false;
  return /^https?:\/\/\S+$/i.test(value.trim());
}

export function ToastApp() {
  const [payload, setPayload] = useState<DropToastPayload | null>(null);
  const [hovered, setHovered] = useState(false);
  const [copiedFlash, setCopiedFlash] = useState(false);
  const [progressPct, setProgressPct] = useState(100);

  const remainingMsRef = useRef<number>(AUTO_DISMISS_MS);
  const lastTickRef = useRef<number>(Date.now());
  const hoveredRef = useRef<boolean>(false);

  const dismiss = useCallback(() => {
    void window.clipdrop.dismissToast();
  }, []);

  const activatePayload = useCallback((next: DropToastPayload) => {
    setPayload(next);
    setCopiedFlash(false);
    remainingMsRef.current = AUTO_DISMISS_MS;
    lastTickRef.current = Date.now();
    setProgressPct(100);
  }, []);

  useEffect(() => {
    void window.clipdrop.getPendingToast().then((initial) => {
      if (initial) activatePayload(initial);
    });
    const unsub = window.clipdrop.onToastShow((next) => {
      activatePayload(next);
    });
    return () => {
      unsub();
    };
  }, [activatePayload]);

  useEffect(() => {
    hoveredRef.current = hovered;
    if (!hovered) {
      lastTickRef.current = Date.now();
    }
  }, [hovered]);

  useEffect(() => {
    if (!payload) return;
    lastTickRef.current = Date.now();
    const interval = setInterval(() => {
      const now = Date.now();
      const dt = now - lastTickRef.current;
      lastTickRef.current = now;
      if (hoveredRef.current) return;
      remainingMsRef.current = Math.max(0, remainingMsRef.current - dt);
      setProgressPct((remainingMsRef.current / AUTO_DISMISS_MS) * 100);
      if (remainingMsRef.current <= 0) {
        clearInterval(interval);
        dismiss();
      }
    }, 50);
    return () => clearInterval(interval);
  }, [payload, dismiss]);

  if (!payload) {
    return null;
  }

  const isImage = payload.kind === "image";
  const isText = payload.kind === "text";
  const isLink = isText && isHttpUrl(payload.textPreview);

  const subtitle = isImage
    ? payload.copiedToClipboard
      ? "Copied to clipboard — ready to Ctrl+V"
      : payload.filename
    : isText
      ? payload.textPreview || "Copied to clipboard"
      : payload.filename;

  const handleView = () => {
    if (isImage) {
      void window.clipdrop.openViewer(payload.id, "all");
    } else if (isLink && payload.textPreview) {
      void window.clipdrop.openExternal(payload.textPreview.trim());
    }
    dismiss();
  };

  const handleCopy = async () => {
    const res = await window.clipdrop.recopyHistory(payload.id);
    if (res.ok) {
      setCopiedFlash(true);
      remainingMsRef.current = Math.max(remainingMsRef.current, 1400);
      setTimeout(() => setCopiedFlash(false), 1200);
    }
  };

  const handleFolder = () => {
    void window.clipdrop.showInFolder(payload.id);
    dismiss();
  };

  return (
    <div className="drop-toast-frame">
      <div
        className="drop-toast-card"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <div className="drop-toast-header">
          <div className="drop-toast-brand">
            <img src={appIconUrl} alt="ClipDrop" className="drop-toast-icon" />
            <span className="drop-toast-title">ClipDrop</span>
            <span className="drop-toast-sender">{payload.fromDeviceName}</span>
          </div>
          <button
            className="drop-toast-close"
            onClick={dismiss}
            title="Dismiss"
            aria-label="Dismiss notification"
          >
            ×
          </button>
        </div>

        <div className="drop-toast-body">
          {isImage && payload.thumbnailDataUrl ? (
            <button
              className="drop-toast-thumb-btn"
              onClick={handleView}
              title="Click to open Pop-Out Viewer"
            >
              <img
                src={payload.thumbnailDataUrl}
                alt={payload.filename}
                className="drop-toast-thumb"
              />
            </button>
          ) : (
            <div className="drop-toast-file-tile" onClick={isLink ? handleView : handleFolder}>
              <span>{isText ? (isLink ? "🔗" : "📝") : "📄"}</span>
            </div>
          )}

          <div className="drop-toast-info">
            <div className="drop-toast-sub" title={subtitle}>
              {subtitle}
            </div>
            <div className="drop-toast-actions">
              {isImage && (
                <button className="drop-toast-btn drop-toast-btn-primary" onClick={handleView}>
                  View
                </button>
              )}
              {isLink && (
                <button className="drop-toast-btn drop-toast-btn-primary" onClick={handleView}>
                  Open ↗
                </button>
              )}
              {(isImage || isText) && (
                <button className="drop-toast-btn" onClick={() => void handleCopy()}>
                  {copiedFlash ? "Copied ✓" : "Copy"}
                </button>
              )}
              {!isText && payload.hasSavedFile && (
                <button className="drop-toast-btn" onClick={handleFolder}>
                  Folder
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="drop-toast-progress-track">
          <div
            className="drop-toast-progress-fill"
            style={{ width: `${Math.max(0, Math.min(100, progressPct))}%` }}
          />
        </div>
      </div>
    </div>
  );
}
