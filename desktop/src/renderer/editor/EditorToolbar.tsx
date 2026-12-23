import React, { useState } from "react";
import {
  COLOR_SWATCHES,
  HIGHLIGHT_OPACITY_PRESETS,
  HIGHLIGHT_SWATCHES,
  OPACITY_PRESETS,
  PADDING_PRESETS,
  STAMP_OPTIONS,
  type ArrowStyle,
  type BadgeSize,
  type BlurMode,
  type CalloutStyle,
  type CanvasPaddingConfig,
  type ColorSwatch,
  type CropAspect,
  type DimensionTickStyle,
  type EditorObj,
  type EditorTool,
  type ExportFormat,
  type FillMode,
  type LineDash,
  type LoupeShape,
  type PaddingBgMode,
  type RectBox,
  type StampKind,
  type StepStyle,
  type TextBgMode,
} from "./types";

export interface EditorToolbarProps {
  backLabel: string;
  fullWindowMode: boolean;
  onToggleFullWindow?: () => void;
  stripCollapsed?: boolean;
  onToggleStrip?: () => void;
  exportFormat: ExportFormat;
  onExportFormatChange: (fmt: ExportFormat) => void;
  exporting: boolean;
  onCopy: () => void;
  onSaveAs: () => void;
  onSendAll: () => void;
  targetLabel?: string;
  onClose: () => void;

  tool: EditorTool;
  onSelectTool: (tool: EditorTool) => void;
  selectedObj: EditorObj | null;
  onDuplicateSelected: () => void;
  onBringForward: () => void;
  onSendBackward: () => void;
  onDeleteSelected: () => void;

  // Canvas transforms (Pointer / Canvas mode)
  onRotate90: () => void;
  onFlipH: () => void;
  onFlipV: () => void;
  padding: CanvasPaddingConfig;
  onPaddingChange: (next: CanvasPaddingConfig) => void;
  imageDropShadow: boolean;
  onImageDropShadowChange: (v: boolean) => void;

  showGrid: boolean;
  onToggleGrid: () => void;
  zoomPct: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;

  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;

  // Common drawing props
  strokeWidth: number;
  onStrokeWidthChange: (v: number) => void;
  color: string;
  onColorChange: (hex: string) => void;
  fillMode: FillMode;
  onFillModeChange: (m: FillMode) => void;
  opacity: number;
  onOpacityChange: (v: number) => void;
  dropShadow: boolean;
  onDropShadowChange: (v: boolean) => void;
  lineDash: LineDash;
  onLineDashChange: (d: LineDash) => void;

  // Tool-specific props
  highlightWidth: number;
  onHighlightWidthChange: (v: number) => void;
  highlightOpacity: number;
  onHighlightOpacityChange: (v: number) => void;
  highlightSnap: boolean;
  onHighlightSnapChange: (v: boolean) => void;

  blurMode: BlurMode;
  onBlurModeChange: (m: BlurMode) => void;
  blurStrength: number;
  onBlurStrengthChange: (v: number) => void;
  cornerRadius: number;
  onCornerRadiusChange: (v: number) => void;

  loupeZoom: number;
  onLoupeZoomChange: (v: number) => void;
  loupeShape: LoupeShape;
  onLoupeShapeChange: (s: LoupeShape) => void;
  loupeLeader: boolean;
  onLoupeLeaderChange: (v: boolean) => void;

  arrowStyle: ArrowStyle;
  onArrowStyleChange: (s: ArrowStyle) => void;

  fontSize: number;
  onFontSizeChange: (v: number) => void;
  textBold: boolean;
  onTextBoldChange: (v: boolean) => void;
  textItalic: boolean;
  onTextItalicChange: (v: boolean) => void;
  textBg: TextBgMode;
  onTextBgChange: (m: TextBgMode) => void;
  calloutStyle: CalloutStyle;
  onCalloutStyleChange: (s: CalloutStyle) => void;

  nextStepNumber: number;
  onNextStepNumberChange: (n: number) => void;
  onResetStepNumber: () => void;
  badgeSize: BadgeSize;
  onBadgeSizeChange: (s: BadgeSize) => void;
  stepStyle: StepStyle;
  onStepStyleChange: (s: StepStyle) => void;

  activeStamp: StampKind;
  onSelectStamp: (stamp: StampKind) => void;
  stampSize: BadgeSize;
  onStampSizeChange: (s: BadgeSize) => void;
  stampCustomColor: boolean;
  onStampCustomColorChange: (v: boolean) => void;

  dimTickStyle: DimensionTickStyle;
  onDimTickStyleChange: (s: DimensionTickStyle) => void;

  cropAspect: CropAspect;
  onCropAspectChange: (a: CropAspect) => void;
  cropRect: RectBox | null;
  onResetCrop: () => void;
  onApplyCrop: () => void;
  onCancelCrop: () => void;
}

const TOOL_DISPLAY_NAMES: Record<EditorTool, string> = {
  select: "Canvas & Select",
  crop: "Crop / Canvas",
  pen: "Pen",
  highlighter: "Highlight",
  blur: "Blur / Redact",
  loupe: "Loupe",
  line: "Line",
  arrow: "Arrow",
  rect: "Rectangle",
  ellipse: "Circle",
  text: "Text",
  callout: "Callout",
  step: "Auto-Steps",
  stamp: "Stamp",
  dimension: "CAD Dimension",
  angle: "Angle",
};

function ColorRow({
  swatches,
  color,
  onChange,
  compact = false,
}: {
  swatches: readonly ColorSwatch[];
  color: string;
  onChange: (hex: string) => void;
  compact?: boolean;
}) {
  const upper = (color || "#38bdf8").toUpperCase();
  return (
    <div className="ed-prop-group">
      {!compact && <span className="ed-prop-label">Color</span>}
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        {swatches.map((sw) => {
          const selected = upper === sw.value.toUpperCase();
          return (
            <button
              key={sw.value}
              type="button"
              className={`ed-swatch ${selected ? "active" : ""}`}
              style={{ background: sw.value }}
              title={`${sw.name} (${sw.value.toUpperCase()})`}
              onClick={() => onChange(sw.value)}
            />
          );
        })}
        {!compact && <span className="ed-hex-code">{upper}</span>}
        <label className="ed-palette-btn" title="Custom color palette">
          + Palette
          <input
            type="color"
            value={color}
            onChange={(e) => onChange(e.target.value)}
            style={{ position: "absolute", opacity: 0, width: 1, height: 1, pointerEvents: "none" }}
          />
        </label>
      </div>
    </div>
  );
}

/**
 * Top Chrome: Action Bar (with Undo/Redo/Grid/Zoom centered) + Truly Tool-Specific Properties Bar.
 */
export function EditorTopBar(props: EditorToolbarProps) {
  const [paddingPopoverOpen, setPaddingPopoverOpen] = useState(false);

  const badgeLabel =
    props.tool === "select" && props.selectedObj
      ? `Selected: ${props.selectedObj.type.toUpperCase()}`
      : TOOL_DISPLAY_NAMES[props.tool];

  return (
    <div className="ed-chrome">
      {/* 1. ACTION BAR */}
      <div className="ed-actionbar">
        <div className="ed-actionbar-left">
          <button type="button" className="btn btn-secondary ed-act-btn" onClick={props.onClose}>
            {props.backLabel}
          </button>
          {props.onToggleFullWindow && (
            <button
              type="button"
              className={`btn ${props.fullWindowMode ? "btn-primary" : "btn-secondary"} ed-act-btn`}
              onClick={props.onToggleFullWindow}
              title="Toggle Full-Window Mode (F or F11)"
            >
              {props.fullWindowMode ? "Exit Full Window" : "Full Window"}
            </button>
          )}
          {!props.fullWindowMode && props.onToggleStrip && (
            <button
              type="button"
              className="btn btn-secondary ed-act-btn"
              onClick={props.onToggleStrip}
              title="Toggle Photo Strip Sidebar"
            >
              {props.stripCollapsed ? "Show Photo Strip" : "Hide Photo Strip"}
            </button>
          )}
        </div>

        <div className="ed-actionbar-center">
          <div className="ed-seg" style={{ gap: 2, padding: 2 }}>
            <button
              type="button"
              className="ed-top-ico-btn"
              disabled={!props.canUndo}
              onClick={props.onUndo}
              title="Undo (Ctrl+Z)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="9 14 4 9 9 4" />
                <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
              </svg>
            </button>
            <button
              type="button"
              className="ed-top-ico-btn"
              disabled={!props.canRedo}
              onClick={props.onRedo}
              title="Redo (Ctrl+Y)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 14 20 9 15 4" />
                <path d="M4 20v-7a4 4 0 0 1 4-4h12" />
              </svg>
            </button>
          </div>

          <button
            type="button"
            className={`ed-chip-toggle ${props.showGrid ? "active" : ""}`}
            onClick={props.onToggleGrid}
            title="Toggle subtle dark canvas grid lines"
            style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "4px 9px" }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="3" width="18" height="18" rx="1" />
              <line x1="9" y1="3" x2="9" y2="21" />
              <line x1="15" y1="3" x2="15" y2="21" />
              <line x1="3" y1="9" x2="21" y2="9" />
              <line x1="3" y1="15" x2="21" y2="15" />
            </svg>
            Grid
          </button>

          <div className="ed-zoom-pill">
            <button type="button" className="ed-zoom-btn" onClick={props.onZoomOut} title="Zoom Out (−)">
              −
            </button>
            <button type="button" className="ed-zoom-pct" onClick={props.onZoomReset} title="Click to toggle Fit / 100%">
              {props.zoomPct}%
            </button>
            <button type="button" className="ed-zoom-btn" onClick={props.onZoomIn} title="Zoom In (+)">
              +
            </button>
          </div>
        </div>

        <div className="ed-actionbar-right">
          <select
            className="input ed-fmt-select"
            value={props.exportFormat}
            onChange={(e) => props.onExportFormatChange(e.target.value as ExportFormat)}
            title="Export format"
          >
            <option value="png">PNG</option>
            <option value="jpeg">JPG</option>
            <option value="webp">WEBP</option>
          </select>
          <button
            type="button"
            className="btn ed-btn-cyan-outline ed-act-btn"
            disabled={props.exporting}
            onClick={props.onCopy}
            title="Copy flattened full-res image to clipboard"
          >
            Copy
          </button>
          <button
            type="button"
            className="btn btn-secondary ed-act-btn"
            disabled={props.exporting}
            onClick={props.onSaveAs}
          >
            Save As…
          </button>
          <button
            type="button"
            className="btn btn-primary ed-act-btn"
            disabled={props.exporting}
            onClick={props.onSendAll}
          >
            {props.exporting ? "Exporting…" : `Send to ${props.targetLabel || "All Devices"}`}
          </button>
        </div>
      </div>

      {/* 2. TRULY TOOL-SPECIFIC PROPERTIES BAR */}
      <div className="ed-propbar">
        <span className="ed-active-tool-pill">{badgeLabel}</span>
        <div className="ed-prop-sep" />

        {/* POINTER: NO SELECTION (Canvas transforms & padding) */}
        {props.tool === "select" && !props.selectedObj && (
          <>
            <div className="ed-prop-group">
              <button type="button" className="ed-chip-toggle" onClick={props.onRotate90} title="Rotate image 90° clockwise">
                ↻ Rotate 90°
              </button>
              <button type="button" className="ed-chip-toggle" onClick={props.onFlipH} title="Flip horizontally">
                ⇆ Flip H
              </button>
              <button type="button" className="ed-chip-toggle" onClick={props.onFlipV} title="Flip vertically">
                ⇅ Flip V
              </button>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group" style={{ position: "relative" }}>
              <button
                type="button"
                className={`ed-chip-toggle ${props.padding.px > 0 || paddingPopoverOpen ? "active" : ""}`}
                onClick={() => setPaddingPopoverOpen((v) => !v)}
              >
                Canvas Padding{props.padding.px > 0 ? ` (${props.padding.px}px)` : ""}
              </button>
              <button
                type="button"
                className={`ed-chip-toggle ${props.imageDropShadow ? "active" : ""}`}
                onClick={() => props.onImageDropShadowChange(!props.imageDropShadow)}
                title="Drop shadow behind padded image"
              >
                Image Shadow
              </button>
              {paddingPopoverOpen && (
                <div className="ed-popover" style={{ left: 0, width: 250 }}>
                  <div className="ed-popover-title">Canvas Padding</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                    <input
                      type="range"
                      min={0}
                      max={120}
                      step={4}
                      value={props.padding.px}
                      onChange={(e) => props.onPaddingChange({ ...props.padding, px: Number(e.target.value) })}
                      style={{ flex: 1, accentColor: "var(--accent)" }}
                    />
                    <span className="ed-prop-val" style={{ minWidth: 38 }}>{props.padding.px} px</span>
                  </div>
                  <div style={{ display: "flex", gap: 4, marginBottom: 10, flexWrap: "wrap" }}>
                    {PADDING_PRESETS.map((px) => (
                      <button
                        key={px}
                        type="button"
                        className={`ed-seg-btn ${props.padding.px === px ? "active" : ""}`}
                        onClick={() => props.onPaddingChange({ ...props.padding, px })}
                      >
                        {px}px
                      </button>
                    ))}
                  </div>
                  <div className="ed-popover-title" style={{ marginBottom: 6 }}>Background</div>
                  <div className="ed-seg" style={{ width: "100%" }}>
                    {(["transparent", "dark", "light"] as PaddingBgMode[]).map((bg) => (
                      <button
                        key={bg}
                        type="button"
                        className={`ed-seg-btn ${props.padding.bg === bg ? "active" : ""}`}
                        style={{ flex: 1 }}
                        onClick={() => props.onPaddingChange({ ...props.padding, bg })}
                      >
                        {bg === "transparent" ? "Transparent" : bg === "dark" ? "Dark" : "Light"}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {/* POINTER: OBJECT SELECTED */}
        {props.tool === "select" && props.selectedObj && (
          <>
            {props.selectedObj.type !== "blur" && (
              <>
                <ColorRow swatches={COLOR_SWATCHES} color={props.color} onChange={props.onColorChange} />
                <div className="ed-prop-sep" />
                <div className="ed-prop-group">
                  <span className="ed-prop-label">Stroke</span>
                  <input
                    type="range"
                    min={1}
                    max={20}
                    value={props.strokeWidth}
                    onChange={(e) => props.onStrokeWidthChange(Number(e.target.value))}
                    style={{ width: 72, accentColor: "var(--accent)" }}
                  />
                  <span className="ed-prop-val">{props.strokeWidth}px</span>
                </div>
                <div className="ed-prop-sep" />
              </>
            )}
            <div className="ed-prop-group">
              <button type="button" className="ed-chip-toggle" onClick={props.onDuplicateSelected} title="Duplicate selected object (Ctrl+D)">
                Duplicate
              </button>
              <button type="button" className="ed-chip-toggle" onClick={props.onBringForward} title="Bring Forward">
                ↑ Front
              </button>
              <button type="button" className="ed-chip-toggle" onClick={props.onSendBackward} title="Send Backward">
                ↓ Back
              </button>
              <button
                type="button"
                className="btn btn-danger"
                style={{ padding: "3px 9px", fontSize: 11.5 }}
                onClick={props.onDeleteSelected}
              >
                Delete
              </button>
            </div>
          </>
        )}

        {/* CROP / CANVAS */}
        {props.tool === "crop" && (
          <>
            <div className="ed-prop-group">
              <span className="ed-prop-label">Aspect</span>
              <div className="ed-seg">
                {(["free", "1:1", "16:9", "4:3", "9:16"] as CropAspect[]).map((asp) => (
                  <button
                    key={asp}
                    type="button"
                    className={`ed-seg-btn ${props.cropAspect === asp ? "active" : ""}`}
                    onClick={() => props.onCropAspectChange(asp)}
                  >
                    {asp === "free" ? "Free" : asp}
                  </button>
                ))}
              </div>
            </div>
            {props.cropRect && (
              <>
                <div className="ed-prop-sep" />
                <span className="ed-hex-code">
                  {Math.round(props.cropRect.w)} × {Math.round(props.cropRect.h)} px
                </span>
              </>
            )}
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <button type="button" className="ed-chip-toggle" onClick={props.onResetCrop}>
                Reset
              </button>
              <button type="button" className="btn btn-primary" style={{ padding: "3px 10px", fontSize: 11.5 }} onClick={props.onApplyCrop}>
                Apply Crop / Canvas
              </button>
              <button type="button" className="btn btn-secondary" style={{ padding: "3px 9px", fontSize: 11.5 }} onClick={props.onCancelCrop}>
                Cancel
              </button>
            </div>
          </>
        )}

        {/* PEN */}
        {props.tool === "pen" && (
          <>
            <ColorRow swatches={COLOR_SWATCHES} color={props.color} onChange={props.onColorChange} />
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Thickness</span>
              <input
                type="range"
                min={1}
                max={20}
                value={props.strokeWidth}
                onChange={(e) => props.onStrokeWidthChange(Number(e.target.value))}
                style={{ width: 76, accentColor: "var(--accent)" }}
              />
              <span className="ed-prop-val">{props.strokeWidth}px</span>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Line</span>
              <div className="ed-seg">
                {(["solid", "dashed"] as LineDash[]).map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={`ed-seg-btn ${props.lineDash === d ? "active" : ""}`}
                    onClick={() => props.onLineDashChange(d)}
                  >
                    {d === "solid" ? "Solid" : "Dashed"}
                  </button>
                ))}
              </div>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Opacity</span>
              <div className="ed-seg">
                {OPACITY_PRESETS.map((op) => (
                  <button
                    key={op}
                    type="button"
                    className={`ed-seg-btn ${Math.abs(props.opacity - op) < 0.01 ? "active" : ""}`}
                    onClick={() => props.onOpacityChange(op)}
                  >
                    {Math.round(op * 100)}%
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              className={`ed-chip-toggle ${props.dropShadow ? "active" : ""}`}
              onClick={() => props.onDropShadowChange(!props.dropShadow)}
            >
              Shadow
            </button>
          </>
        )}

        {/* HIGHLIGHT */}
        {props.tool === "highlighter" && (
          <>
            <ColorRow swatches={HIGHLIGHT_SWATCHES} color={props.color} onChange={props.onColorChange} />
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Width</span>
              <input
                type="range"
                min={12}
                max={48}
                value={props.highlightWidth}
                onChange={(e) => props.onHighlightWidthChange(Number(e.target.value))}
                style={{ width: 76, accentColor: "var(--accent)" }}
              />
              <span className="ed-prop-val">{props.highlightWidth}px</span>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Opacity</span>
              <div className="ed-seg">
                {HIGHLIGHT_OPACITY_PRESETS.map((op) => (
                  <button
                    key={op}
                    type="button"
                    className={`ed-seg-btn ${Math.abs(props.highlightOpacity - op) < 0.01 ? "active" : ""}`}
                    onClick={() => props.onHighlightOpacityChange(op)}
                  >
                    {Math.round(op * 100)}%
                  </button>
                ))}
              </div>
            </div>
            <div className="ed-prop-sep" />
            <button
              type="button"
              className={`ed-chip-toggle ${props.highlightSnap ? "active" : ""}`}
              onClick={() => props.onHighlightSnapChange(!props.highlightSnap)}
              title="Lock highlighter to straight horizontal/vertical rows of text"
            >
              Straight Snap
            </button>
          </>
        )}

        {/* BLUR / REDACT */}
        {props.tool === "blur" && (
          <>
            <div className="ed-prop-group">
              <span className="ed-prop-label">Mode</span>
              <div className="ed-seg">
                {(["blur", "pixelate", "blackout"] as BlurMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`ed-seg-btn ${props.blurMode === m ? "active" : ""}`}
                    onClick={() => props.onBlurModeChange(m)}
                  >
                    {m === "blur" ? "Blur" : m === "pixelate" ? "Pixelate" : "Blackout"}
                  </button>
                ))}
              </div>
            </div>
            {props.blurMode !== "blackout" && (
              <>
                <div className="ed-prop-sep" />
                <div className="ed-prop-group">
                  <span className="ed-prop-label">Strength</span>
                  <input
                    type="range"
                    min={6}
                    max={36}
                    value={props.blurStrength}
                    onChange={(e) => props.onBlurStrengthChange(Number(e.target.value))}
                    style={{ width: 80, accentColor: "var(--accent)" }}
                  />
                  <span className="ed-prop-val">{props.blurStrength}</span>
                </div>
              </>
            )}
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Radius</span>
              <input
                type="range"
                min={0}
                max={24}
                value={props.cornerRadius}
                onChange={(e) => props.onCornerRadiusChange(Number(e.target.value))}
                style={{ width: 64, accentColor: "var(--accent)" }}
              />
              <span className="ed-prop-val">{props.cornerRadius}px</span>
            </div>
          </>
        )}

        {/* LOUPE (MAGNIFIER) */}
        {props.tool === "loupe" && (
          <>
            <div className="ed-prop-group">
              <span className="ed-prop-label">Zoom</span>
              <div className="ed-seg">
                {[1.5, 2, 2.5, 3].map((z) => (
                  <button
                    key={z}
                    type="button"
                    className={`ed-seg-btn ${Math.abs(props.loupeZoom - z) < 0.05 ? "active" : ""}`}
                    onClick={() => props.onLoupeZoomChange(z)}
                  >
                    {z}×
                  </button>
                ))}
              </div>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Shape</span>
              <div className="ed-seg">
                <button
                  type="button"
                  className={`ed-seg-btn ${props.loupeShape === "circle" ? "active" : ""}`}
                  onClick={() => props.onLoupeShapeChange("circle")}
                >
                  Circle
                </button>
                <button
                  type="button"
                  className={`ed-seg-btn ${props.loupeShape === "rect" ? "active" : ""}`}
                  onClick={() => props.onLoupeShapeChange("rect")}
                >
                  Rounded Rect
                </button>
              </div>
            </div>
            <div className="ed-prop-sep" />
            <ColorRow swatches={COLOR_SWATCHES} color={props.color} onChange={props.onColorChange} compact />
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Ring</span>
              <input
                type="range"
                min={2}
                max={10}
                value={Math.min(10, Math.max(2, props.strokeWidth))}
                onChange={(e) => props.onStrokeWidthChange(Number(e.target.value))}
                style={{ width: 60, accentColor: "var(--accent)" }}
              />
              <span className="ed-prop-val">{props.strokeWidth}px</span>
            </div>
            <button
              type="button"
              className={`ed-chip-toggle ${props.loupeLeader ? "active" : ""}`}
              onClick={() => props.onLoupeLeaderChange(!props.loupeLeader)}
            >
              Leader Line
            </button>
          </>
        )}

        {/* LINE */}
        {props.tool === "line" && (
          <>
            <ColorRow swatches={COLOR_SWATCHES} color={props.color} onChange={props.onColorChange} />
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Stroke</span>
              <input
                type="range"
                min={1}
                max={20}
                value={props.strokeWidth}
                onChange={(e) => props.onStrokeWidthChange(Number(e.target.value))}
                style={{ width: 76, accentColor: "var(--accent)" }}
              />
              <span className="ed-prop-val">{props.strokeWidth}px</span>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-seg">
              {(["solid", "dashed"] as LineDash[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`ed-seg-btn ${props.lineDash === d ? "active" : ""}`}
                  onClick={() => props.onLineDashChange(d)}
                >
                  {d === "solid" ? "Solid" : "Dashed"}
                </button>
              ))}
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-seg">
              {OPACITY_PRESETS.map((op) => (
                <button
                  key={op}
                  type="button"
                  className={`ed-seg-btn ${Math.abs(props.opacity - op) < 0.01 ? "active" : ""}`}
                  onClick={() => props.onOpacityChange(op)}
                >
                  {Math.round(op * 100)}%
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`ed-chip-toggle ${props.dropShadow ? "active" : ""}`}
              onClick={() => props.onDropShadowChange(!props.dropShadow)}
            >
              Shadow
            </button>
          </>
        )}

        {/* UNIFIED ARROW */}
        {props.tool === "arrow" && (
          <>
            <div className="ed-prop-group">
              <span className="ed-prop-label">Style</span>
              <div className="ed-seg">
                {(["single", "double", "elbow"] as ArrowStyle[]).map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={`ed-seg-btn ${props.arrowStyle === st ? "active" : ""}`}
                    onClick={() => props.onArrowStyleChange(st)}
                  >
                    {st === "single" ? "Single" : st === "double" ? "Double" : "Elbow 90°"}
                  </button>
                ))}
              </div>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-seg">
              {(["solid", "dashed"] as LineDash[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`ed-seg-btn ${props.lineDash === d ? "active" : ""}`}
                  onClick={() => props.onLineDashChange(d)}
                >
                  {d === "solid" ? "Solid" : "Dashed"}
                </button>
              ))}
            </div>
            <div className="ed-prop-sep" />
            <ColorRow swatches={COLOR_SWATCHES} color={props.color} onChange={props.onColorChange} compact />
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Stroke</span>
              <input
                type="range"
                min={1}
                max={20}
                value={props.strokeWidth}
                onChange={(e) => props.onStrokeWidthChange(Number(e.target.value))}
                style={{ width: 68, accentColor: "var(--accent)" }}
              />
              <span className="ed-prop-val">{props.strokeWidth}px</span>
            </div>
            <button
              type="button"
              className={`ed-chip-toggle ${props.dropShadow ? "active" : ""}`}
              onClick={() => props.onDropShadowChange(!props.dropShadow)}
            >
              Shadow
            </button>
            <span className="muted" style={{ fontSize: 11, marginLeft: 4 }}>
              Tip: drag yellow center dot to bend
            </span>
          </>
        )}

        {/* RECT & CIRCLE */}
        {(props.tool === "rect" || props.tool === "ellipse") && (
          <>
            <ColorRow swatches={COLOR_SWATCHES} color={props.color} onChange={props.onColorChange} compact />
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Stroke</span>
              <input
                type="range"
                min={1}
                max={20}
                value={props.strokeWidth}
                onChange={(e) => props.onStrokeWidthChange(Number(e.target.value))}
                style={{ width: 64, accentColor: "var(--accent)" }}
              />
              <span className="ed-prop-val">{props.strokeWidth}px</span>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-seg">
              {(["solid", "dashed"] as LineDash[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`ed-seg-btn ${props.lineDash === d ? "active" : ""}`}
                  onClick={() => props.onLineDashChange(d)}
                >
                  {d === "solid" ? "Solid" : "Dashed"}
                </button>
              ))}
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Fill</span>
              <div className="ed-seg">
                {(["none", "solid", "tint"] as FillMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`ed-seg-btn ${props.fillMode === m ? "active" : ""}`}
                    onClick={() => props.onFillModeChange(m)}
                  >
                    {m === "none" ? "None" : m === "solid" ? "Solid" : "Tint"}
                  </button>
                ))}
              </div>
            </div>
            {props.tool === "rect" && (
              <>
                <div className="ed-prop-sep" />
                <div className="ed-prop-group">
                  <span className="ed-prop-label">Radius</span>
                  <input
                    type="range"
                    min={0}
                    max={32}
                    value={props.cornerRadius}
                    onChange={(e) => props.onCornerRadiusChange(Number(e.target.value))}
                    style={{ width: 56, accentColor: "var(--accent)" }}
                  />
                  <span className="ed-prop-val">{props.cornerRadius}px</span>
                </div>
              </>
            )}
            <div className="ed-prop-sep" />
            <div className="ed-seg">
              {OPACITY_PRESETS.map((op) => (
                <button
                  key={op}
                  type="button"
                  className={`ed-seg-btn ${Math.abs(props.opacity - op) < 0.01 ? "active" : ""}`}
                  onClick={() => props.onOpacityChange(op)}
                >
                  {Math.round(op * 100)}%
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`ed-chip-toggle ${props.dropShadow ? "active" : ""}`}
              onClick={() => props.onDropShadowChange(!props.dropShadow)}
            >
              Shadow
            </button>
          </>
        )}

        {/* TEXT */}
        {props.tool === "text" && (
          <>
            <ColorRow swatches={COLOR_SWATCHES} color={props.color} onChange={props.onColorChange} compact />
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Font</span>
              <input
                type="range"
                min={12}
                max={64}
                value={props.fontSize}
                onChange={(e) => props.onFontSizeChange(Number(e.target.value))}
                style={{ width: 72, accentColor: "var(--accent)" }}
              />
              <span className="ed-prop-val">{props.fontSize}px</span>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <button
                type="button"
                className={`ed-chip-toggle ${props.textBold ? "active" : ""}`}
                style={{ fontWeight: 800, minWidth: 28 }}
                onClick={() => props.onTextBoldChange(!props.textBold)}
                title="Bold"
              >
                B
              </button>
              <button
                type="button"
                className={`ed-chip-toggle ${props.textItalic ? "active" : ""}`}
                style={{ fontStyle: "italic", minWidth: 28 }}
                onClick={() => props.onTextItalicChange(!props.textItalic)}
                title="Italic"
              >
                I
              </button>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Background</span>
              <div className="ed-seg">
                {(["none", "dark", "solid"] as TextBgMode[]).map((bg) => (
                  <button
                    key={bg}
                    type="button"
                    className={`ed-seg-btn ${props.textBg === bg ? "active" : ""}`}
                    onClick={() => props.onTextBgChange(bg)}
                  >
                    {bg === "none" ? "None" : bg === "dark" ? "Dark Pill" : "Solid"}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              className={`ed-chip-toggle ${props.dropShadow ? "active" : ""}`}
              onClick={() => props.onDropShadowChange(!props.dropShadow)}
            >
              Shadow
            </button>
          </>
        )}

        {/* CALLOUT */}
        {props.tool === "callout" && (
          <>
            <ColorRow swatches={COLOR_SWATCHES} color={props.color} onChange={props.onColorChange} compact />
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Pointer</span>
              <div className="ed-seg">
                {(["leader", "bubble"] as CalloutStyle[]).map((cs) => (
                  <button
                    key={cs}
                    type="button"
                    className={`ed-seg-btn ${props.calloutStyle === cs ? "active" : ""}`}
                    onClick={() => props.onCalloutStyleChange(cs)}
                  >
                    {cs === "leader" ? "Leader Line" : "Speech Bubble"}
                  </button>
                ))}
              </div>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Font</span>
              <input
                type="range"
                min={12}
                max={48}
                value={props.fontSize}
                onChange={(e) => props.onFontSizeChange(Number(e.target.value))}
                style={{ width: 64, accentColor: "var(--accent)" }}
              />
              <span className="ed-prop-val">{props.fontSize}px</span>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-seg">
              {(["none", "solid", "tint"] as FillMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`ed-seg-btn ${props.fillMode === m ? "active" : ""}`}
                  onClick={() => props.onFillModeChange(m)}
                >
                  {m === "none" ? "Dark" : m === "solid" ? "Solid" : "Tint"}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`ed-chip-toggle ${props.dropShadow ? "active" : ""}`}
              onClick={() => props.onDropShadowChange(!props.dropShadow)}
            >
              Shadow
            </button>
          </>
        )}

        {/* AUTO-STEPS */}
        {props.tool === "step" && (
          <>
            <ColorRow swatches={COLOR_SWATCHES} color={props.color} onChange={props.onColorChange} compact />
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Size</span>
              <div className="ed-seg">
                {(["sm", "md", "lg"] as BadgeSize[]).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    className={`ed-seg-btn ${props.badgeSize === sz ? "active" : ""}`}
                    onClick={() => props.onBadgeSizeChange(sz)}
                  >
                    {sz.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Style</span>
              <div className="ed-seg">
                {(["filled", "outlined"] as StepStyle[]).map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={`ed-seg-btn ${props.stepStyle === st ? "active" : ""}`}
                    onClick={() => props.onStepStyleChange(st)}
                  >
                    {st === "filled" ? "Filled" : "Outlined"}
                  </button>
                ))}
              </div>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Next #</span>
              <input
                type="number"
                min={1}
                max={99}
                className="input"
                style={{ width: 46, padding: "2px 6px", fontSize: 11.5 }}
                value={props.nextStepNumber}
                onChange={(e) => props.onNextStepNumberChange(Math.max(1, Math.min(99, Number(e.target.value) || 1)))}
              />
              <button type="button" className="ed-chip-toggle" onClick={props.onResetStepNumber}>
                Reset
              </button>
            </div>
            <button
              type="button"
              className={`ed-chip-toggle ${props.dropShadow ? "active" : ""}`}
              onClick={() => props.onDropShadowChange(!props.dropShadow)}
            >
              Shadow
            </button>
          </>
        )}

        {/* STAMP */}
        {props.tool === "stamp" && (
          <>
            <div className="ed-prop-group">
              <span className="ed-prop-label">Icon</span>
              <div className="ed-seg">
                {STAMP_OPTIONS.map((opt) => (
                  <button
                    key={opt.kind}
                    type="button"
                    className={`ed-seg-btn ${props.activeStamp === opt.kind ? "active" : ""}`}
                    title={opt.label}
                    onClick={() => props.onSelectStamp(opt.kind)}
                    style={{ minWidth: 28, fontWeight: 700 }}
                  >
                    {opt.symbol}
                  </button>
                ))}
              </div>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Size</span>
              <div className="ed-seg">
                {(["sm", "md", "lg"] as BadgeSize[]).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    className={`ed-seg-btn ${props.stampSize === sz ? "active" : ""}`}
                    onClick={() => props.onStampSizeChange(sz)}
                  >
                    {sz.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>
            <div className="ed-prop-sep" />
            <button
              type="button"
              className={`ed-chip-toggle ${props.stampCustomColor ? "active" : ""}`}
              onClick={() => props.onStampCustomColorChange(!props.stampCustomColor)}
            >
              Custom Color
            </button>
            {props.stampCustomColor && (
              <ColorRow swatches={COLOR_SWATCHES} color={props.color} onChange={props.onColorChange} compact />
            )}
            <button
              type="button"
              className={`ed-chip-toggle ${props.dropShadow ? "active" : ""}`}
              onClick={() => props.onDropShadowChange(!props.dropShadow)}
            >
              Shadow
            </button>
          </>
        )}

        {/* CAD DIMENSION */}
        {props.tool === "dimension" && (
          <>
            <ColorRow swatches={COLOR_SWATCHES} color={props.color} onChange={props.onColorChange} compact />
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Line</span>
              <input
                type="range"
                min={1}
                max={12}
                value={Math.min(12, props.strokeWidth)}
                onChange={(e) => props.onStrokeWidthChange(Number(e.target.value))}
                style={{ width: 64, accentColor: "var(--accent)" }}
              />
              <span className="ed-prop-val">{props.strokeWidth}px</span>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Label</span>
              <input
                type="range"
                min={11}
                max={32}
                value={Math.min(32, Math.max(11, props.fontSize))}
                onChange={(e) => props.onFontSizeChange(Number(e.target.value))}
                style={{ width: 64, accentColor: "var(--accent)" }}
              />
              <span className="ed-prop-val">{props.fontSize}px</span>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Ends</span>
              <div className="ed-seg">
                <button
                  type="button"
                  className={`ed-seg-btn ${props.dimTickStyle === "arrows" ? "active" : ""}`}
                  onClick={() => props.onDimTickStyleChange("arrows")}
                >
                  Arrows
                </button>
                <button
                  type="button"
                  className={`ed-seg-btn ${props.dimTickStyle === "ticks" ? "active" : ""}`}
                  onClick={() => props.onDimTickStyleChange("ticks")}
                >
                  Ticks
                </button>
              </div>
            </div>
            <button
              type="button"
              className={`ed-chip-toggle ${props.dropShadow ? "active" : ""}`}
              onClick={() => props.onDropShadowChange(!props.dropShadow)}
            >
              Shadow
            </button>
          </>
        )}

        {/* ANGLE */}
        {props.tool === "angle" && (
          <>
            <ColorRow swatches={COLOR_SWATCHES} color={props.color} onChange={props.onColorChange} compact />
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Line</span>
              <input
                type="range"
                min={1}
                max={12}
                value={Math.min(12, props.strokeWidth)}
                onChange={(e) => props.onStrokeWidthChange(Number(e.target.value))}
                style={{ width: 64, accentColor: "var(--accent)" }}
              />
              <span className="ed-prop-val">{props.strokeWidth}px</span>
            </div>
            <div className="ed-prop-sep" />
            <div className="ed-prop-group">
              <span className="ed-prop-label">Label</span>
              <input
                type="range"
                min={11}
                max={32}
                value={Math.min(32, Math.max(11, props.fontSize))}
                onChange={(e) => props.onFontSizeChange(Number(e.target.value))}
                style={{ width: 64, accentColor: "var(--accent)" }}
              />
              <span className="ed-prop-val">{props.fontSize}px</span>
            </div>
            <button
              type="button"
              className={`ed-chip-toggle ${props.dropShadow ? "active" : ""}`}
              onClick={() => props.onDropShadowChange(!props.dropShadow)}
            >
              Shadow
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function DockBtn({
  active,
  title,
  shortLabel,
  onClick,
  children,
}: {
  active?: boolean;
  title: string;
  shortLabel: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`ed-dock-btn ${active ? "active" : ""}`}
      title={title}
      onClick={onClick}
    >
      <span className="ed-dock-ico">{children}</span>
      <span className="ed-dock-lbl">{shortLabel}</span>
    </button>
  );
}

/**
 * Clean 2-column Vertical Left Tool Dock (16 balanced tools in 2×N grids).
 */
export function EditorToolDock({
  tool,
  onSelectTool,
}: {
  tool: EditorTool;
  onSelectTool: (tool: EditorTool) => void;
}) {
  return (
    <aside className="ed-dock" aria-label="Drawing Tools">
      <div className="ed-dock-group">
        <div className="ed-dock-group-label">SELECT</div>
        <div className="ed-dock-grid">
          <DockBtn active={tool === "select"} shortLabel="Pointer" title="Pointer — Select, move, resize, or rotate/pad canvas (V)" onClick={() => onSelectTool("select")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 4l7.07 17 2.51-7.39L21 11.07z" />
            </svg>
          </DockBtn>
          <DockBtn active={tool === "crop"} shortLabel="Crop" title="Crop / Canvas — Drag inward to crop or outward to expand" onClick={() => onSelectTool("crop")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6.13 1L6 16a2 2 0 0 0 2 2h15" />
              <path d="M1 6.13L16 6a2 2 0 0 1 2 2v15" />
            </svg>
          </DockBtn>
        </div>
      </div>

      <div className="ed-dock-sep" />

      <div className="ed-dock-group">
        <div className="ed-dock-group-label">MARKUP</div>
        <div className="ed-dock-grid">
          <DockBtn active={tool === "pen"} shortLabel="Pen" title="Freehand Pen (Solid / Dashed)" onClick={() => onSelectTool("pen")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 19l7-7 3 3-7 7-3-3z" />
              <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
            </svg>
          </DockBtn>
          <DockBtn active={tool === "highlighter"} shortLabel="Highlight" title="Highlighter (Neon swatches + Straight Snap)" onClick={() => onSelectTool("highlighter")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 11l-6 6v3h9l3-3" />
              <path d="M22 12l-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
            </svg>
          </DockBtn>
          <DockBtn active={tool === "blur"} shortLabel="Blur" title="Blur / Pixelate / Blackout Redact" onClick={() => onSelectTool("blur")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="7" height="7" />
              <rect x="14" y="3" width="7" height="7" />
              <rect x="14" y="14" width="7" height="7" />
              <rect x="3" y="14" width="7" height="7" />
            </svg>
          </DockBtn>
          <DockBtn active={tool === "loupe"} shortLabel="Loupe" title="Magnifier Loupe (Circle or Rounded Rect, 1.5×–3×)" onClick={() => onSelectTool("loupe")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
              <line x1="11" y1="8" x2="11" y2="14" />
              <line x1="8" y1="11" x2="14" y2="11" />
            </svg>
          </DockBtn>
        </div>
      </div>

      <div className="ed-dock-sep" />

      <div className="ed-dock-group">
        <div className="ed-dock-group-label">SHAPES</div>
        <div className="ed-dock-grid">
          <DockBtn active={tool === "line"} shortLabel="Line" title="Straight Line (Hold Shift to snap)" onClick={() => onSelectTool("line")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="5" y1="19" x2="19" y2="5" />
            </svg>
          </DockBtn>
          <DockBtn active={tool === "arrow"} shortLabel="Arrow" title="Smart Arrow (Single / Double / Elbow 90° — drag center dot to bend)" onClick={() => onSelectTool("arrow")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="5" y1="19" x2="19" y2="5" />
              <polyline points="10 5 19 5 19 14" />
            </svg>
          </DockBtn>
          <DockBtn active={tool === "rect"} shortLabel="Rect" title="Rectangle (Fill, Corner Radius, Dashed, Hold Shift for square)" onClick={() => onSelectTool("rect")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="5" width="18" height="14" rx="2" />
            </svg>
          </DockBtn>
          <DockBtn active={tool === "ellipse"} shortLabel="Circle" title="Circle / Ellipse (Hold Shift for circle)" onClick={() => onSelectTool("ellipse")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="8.5" />
            </svg>
          </DockBtn>
        </div>
      </div>

      <div className="ed-dock-sep" />

      <div className="ed-dock-group">
        <div className="ed-dock-group-label">ANNOTATE</div>
        <div className="ed-dock-grid">
          <DockBtn active={tool === "text"} shortLabel="Text" title="Text (Font size, Bold/Italic, Dark Pill / Solid background)" onClick={() => onSelectTool("text")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="4 7 4 4 20 4 20 7" />
              <line x1="9" y1="20" x2="15" y2="20" />
              <line x1="12" y1="4" x2="12" y2="20" />
            </svg>
          </DockBtn>
          <DockBtn active={tool === "callout"} shortLabel="Callout" title="Callout (Leader Line or Speech Bubble)" onClick={() => onSelectTool("callout")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
            </svg>
          </DockBtn>
          <DockBtn active={tool === "step"} shortLabel="Steps" title="Auto-Steps (numbered badges 1, 2, 3…)" onClick={() => onSelectTool("step")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="9" />
              <text x="12" y="16" textAnchor="middle" fill="currentColor" stroke="none" fontSize="11" fontWeight="700">1</text>
            </svg>
          </DockBtn>
          <DockBtn active={tool === "stamp"} shortLabel="Stamp" title="Stamp / Icons (✓, ✕, !, ★, i)" onClick={() => onSelectTool("stamp")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
            </svg>
          </DockBtn>
        </div>
      </div>

      <div className="ed-dock-sep" />

      <div className="ed-dock-group">
        <div className="ed-dock-group-label">MEASURE</div>
        <div className="ed-dock-grid">
          <DockBtn active={tool === "dimension"} shortLabel="CAD" title="Manual CAD Dimension Line (Arrows or Architectural Ticks)" onClick={() => onSelectTool("dimension")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="7" x2="3" y2="17" />
              <line x1="21" y1="7" x2="21" y2="17" />
            </svg>
          </DockBtn>
          <DockBtn active={tool === "angle"} shortLabel="Angle" title="Manual 3-point Angle Tool" onClick={() => onSelectTool("angle")}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 19h16" />
              <path d="M4 19L16 5" />
              <path d="M10 19a6 6 0 0 0-2.5-4.8" />
            </svg>
          </DockBtn>
        </div>
      </div>
    </aside>
  );
}
