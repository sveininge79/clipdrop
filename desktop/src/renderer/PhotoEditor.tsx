import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorToolDock, EditorTopBar } from "./editor/EditorToolbar";
import {
  clampCropOrExpandRect,
  constrainSquare,
  dist,
  getCropHandles,
  hitTestHandle,
  hitTestObject,
  snap45,
  translateObject,
  uid,
  updateHandle,
} from "./editor/geometry";
import {
  buildFlattenedCanvas,
  getTransformedImageSize,
  renderCropOverlay,
  renderSelectionOverlay,
  renderSubtleGrid,
} from "./editor/render";
import {
  ASPECT_RATIO_VALUES,
  COLOR_SWATCHES,
  HIGHLIGHT_SWATCHES,
  type AngleObj,
  type ArrowStyle,
  type BadgeSize,
  type BlurMode,
  type CalloutStyle,
  type CanvasPaddingConfig,
  type CropAspect,
  type DimensionTickStyle,
  type EditorObj,
  type EditorStateSnapshot,
  type EditorTool,
  type ExportFormat,
  type FillMode,
  type LineDash,
  type LoupeShape,
  type PhotoEditorProps,
  type Pt,
  type RectBox,
  type StampKind,
  type StampObj,
  type StepObj,
  type StepStyle,
  type TextBgMode,
  type TextObj,
} from "./editor/types";

type DragState =
  | { mode: "pan"; startClient: Pt; startOffset: Pt }
  | { mode: "create"; objId: string; origin: Pt; baseSnapshot: EditorStateSnapshot }
  | { mode: "move"; objId: string; lastPt: Pt; baseSnapshot: EditorStateSnapshot; moved: boolean }
  | { mode: "handle"; objId: string; handleKey: string; baseSnapshot: EditorStateSnapshot; moved: boolean }
  | { mode: "crop-move"; startPt: Pt; startRect: RectBox }
  | { mode: "crop-handle"; handleKey: string; startRect: RectBox };

interface LabelEditState {
  id: string;
  value: string;
  hint: string;
  placeholder?: string;
}

const INITIAL_SNAPSHOT: EditorStateSnapshot = {
  objects: [],
  sourceCrop: null,
  padding: { px: 0, bg: "transparent" },
  imageDropShadow: false,
  rotation: 0,
  flipH: false,
  flipV: false,
};

function stampRadiusForSize(sz: BadgeSize): number {
  return sz === "sm" ? 18 : sz === "lg" ? 34 : 24;
}

export function PhotoEditor({
  dropId,
  filename,
  backLabel = "← Back to Feed",
  fullWindowMode = false,
  onToggleFullWindow,
  stripCollapsed = false,
  onToggleStrip,
  onDirtyChange,
  targetLabel = "All Devices",
  onClose,
  onToast,
}: PhotoEditorProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const [imgEl, setImgEl] = useState<HTMLImageElement | null>(null);
  const [imgError, setImgError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  // Undo / Redo state
  const [past, setPast] = useState<EditorStateSnapshot[]>([]);
  const [present, setPresent] = useState<EditorStateSnapshot>(INITIAL_SNAPSHOT);
  const [future, setFuture] = useState<EditorStateSnapshot[]>([]);
  const [savedPastLen, setSavedPastLen] = useState<number>(0);

  // Core tool & style state
  const [tool, setTool] = useState<EditorTool>("select");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [color, setColor] = useState<string>(COLOR_SWATCHES[0].value);
  const [strokeWidth, setStrokeWidth] = useState<number>(4);
  const [fillMode, setFillMode] = useState<FillMode>("none");
  const [opacity, setOpacity] = useState<number>(1);
  const [dropShadow, setDropShadow] = useState<boolean>(false);
  const [lineDash, setLineDash] = useState<LineDash>("solid");

  // Tool-specific state
  const [highlightColor, setHighlightColor] = useState<string>(HIGHLIGHT_SWATCHES[0].value);
  const [highlightWidth, setHighlightWidth] = useState<number>(24);
  const [highlightOpacity, setHighlightOpacity] = useState<number>(0.35);
  const [highlightSnap, setHighlightSnap] = useState<boolean>(false);

  const [blurMode, setBlurMode] = useState<BlurMode>("blur");
  const [blurStrength, setBlurStrength] = useState<number>(16);
  const [cornerRadius, setCornerRadius] = useState<number>(6);

  const [loupeZoom, setLoupeZoom] = useState<number>(2.5);
  const [loupeShape, setLoupeShape] = useState<LoupeShape>("circle");
  const [loupeLeader, setLoupeLeader] = useState<boolean>(true);

  const [arrowStyle, setArrowStyle] = useState<ArrowStyle>("single");

  const [fontSize, setFontSize] = useState<number>(22);
  const [textBold, setTextBold] = useState<boolean>(true);
  const [textItalic, setTextItalic] = useState<boolean>(false);
  const [textBg, setTextBg] = useState<TextBgMode>("none");
  const [calloutStyle, setCalloutStyle] = useState<CalloutStyle>("leader");

  const [nextStepNumber, setNextStepNumber] = useState<number>(1);
  const [badgeSize, setBadgeSize] = useState<BadgeSize>("md");
  const [stepStyle, setStepStyle] = useState<StepStyle>("filled");

  const [activeStamp, setActiveStamp] = useState<StampKind>("check");
  const [stampSize, setStampSize] = useState<BadgeSize>("md");
  const [stampCustomColor, setStampCustomColor] = useState<boolean>(false);

  const [dimTickStyle, setDimTickStyle] = useState<DimensionTickStyle>("arrows");

  const [cropAspect, setCropAspect] = useState<CropAspect>("free");
  const [cropRect, setCropRect] = useState<RectBox | null>(null);
  const [draftAnglePts, setDraftAnglePts] = useState<Pt[]>([]);

  // View & export state
  const [showGrid, setShowGrid] = useState<boolean>(false);
  const [viewScale, setViewScale] = useState<number>(1);
  const [fitScale, setFitScale] = useState<number>(1);
  const [viewOffset, setViewOffset] = useState<Pt>({ x: 0, y: 0 });
  const [exportFormat, setExportFormat] = useState<ExportFormat>("png");
  const [exporting, setExporting] = useState<boolean>(false);
  const [editingLabel, setEditingLabel] = useState<LabelEditState | null>(null);

  const selectedObj = useMemo(
    () => (selectedId ? present.objects.find((o) => o.id === selectedId) || null : null),
    [selectedId, present.objects],
  );

  useEffect(() => {
    onDirtyChange?.(past.length !== savedPastLen);
  }, [past.length, savedPastLen, onDirtyChange]);

  useEffect(() => {
    setPast([]);
    setPresent(INITIAL_SNAPSHOT);
    setFuture([]);
    setSavedPastLen(0);
    setSelectedId(null);
    setCropRect(null);
    setDraftAnglePts([]);
    setNextStepNumber(1);
    setEditingLabel(null);
  }, [dropId]);

  // Load full-resolution image via IPC bytes -> Blob URL (never silently fall back to 260px thumbnail)
  useEffect(() => {
    let active = true;
    let blobUrl: string | null = null;
    setImgEl(null);
    setImgError(null);

    void (async () => {
      try {
        const res = await window.clipdrop.getHistoryImageBytes(dropId);
        if (!active) return;
        if (!res.ok || !res.bytes || res.bytes.byteLength === 0) {
          setImgError(res.error || "Original full-resolution file is missing on disk.");
          return;
        }
        const copy = new Uint8Array(res.bytes.byteLength);
        copy.set(res.bytes);
        const blob = new Blob([copy], { type: res.mimeType || "image/png" });
        blobUrl = URL.createObjectURL(blob);

        const img = new Image();
        img.onload = () => {
          if (!active) return;
          setImgEl(img);
          setImgError(null);
        };
        img.onerror = () => {
          if (!active) return;
          setImgError("Could not decode original full-resolution image file.");
        };
        img.src = blobUrl;
      } catch (err) {
        if (!active) return;
        setImgError(err instanceof Error ? err.message : "Failed to read original image file from disk.");
      }
    })();

    return () => {
      active = false;
      if (blobUrl) {
        URL.revokeObjectURL(blobUrl);
        blobUrl = null;
      }
    };
  }, [dropId, retryTick]);

  const canvasDims = useMemo(() => {
    if (!imgEl) return null;
    const base = getTransformedImageSize(imgEl, present.rotation || 0);
    const crop = present.sourceCrop || { x: 0, y: 0, w: base.w, h: base.h };
    const contentW = Math.max(1, Math.round(crop.w));
    const contentH = Math.max(1, Math.round(crop.h));
    const pad = Math.max(0, Math.round(present.padding?.px || 0));
    return {
      contentW,
      contentH,
      pad,
      totalW: contentW + pad * 2,
      totalH: contentH + pad * 2,
      baseScale: Math.max(0.85, Math.min(2.6, Math.max(contentW, contentH) / 1100)),
    };
  }, [imgEl, present.rotation, present.sourceCrop, present.padding]);

  const computeAndApplyFit = useCallback(() => {
    if (!stageRef.current || !canvasDims) return;
    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;
    const availW = Math.max(120, rect.width - 48);
    const availH = Math.max(120, rect.height - 48);
    const scale = Math.max(0.1, Math.min(1, availW / canvasDims.totalW, availH / canvasDims.totalH));
    setFitScale(scale);
    setViewScale(scale);
    setViewOffset({ x: 0, y: 0 });
  }, [canvasDims]);

  useEffect(() => {
    if (!imgEl || !canvasDims) return;
    const raf = requestAnimationFrame(() => computeAndApplyFit());
    return () => cancelAnimationFrame(raf);
  }, [imgEl, fullWindowMode, stripCollapsed, present.rotation]);

  const commitState = useCallback(
    (next: EditorStateSnapshot) => {
      setPast((p) => [...p.slice(-49), present]);
      setPresent(next);
      setFuture([]);
    },
    [present],
  );

  const handleUndo = useCallback(() => {
    if (past.length === 0) return;
    const prev = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [present, ...f.slice(0, 49)]);
    setPresent(prev);
    setSelectedId(null);
  }, [past, present]);

  const handleRedo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-49), present]);
    setPresent(next);
    setSelectedId(null);
  }, [future, present]);

  const handleDeleteSelected = useCallback(() => {
    if (!selectedId) return;
    commitState({
      ...present,
      objects: present.objects.filter((o) => o.id !== selectedId),
    });
    setSelectedId(null);
  }, [selectedId, present, commitState]);

  const handleDuplicateSelected = useCallback(() => {
    if (!selectedObj) return;
    const cloned = translateObject({ ...selectedObj, id: uid() }, 24, 24);
    commitState({ ...present, objects: [...present.objects, cloned] });
    setSelectedId(cloned.id);
  }, [selectedObj, present, commitState]);

  const handleReorderSelected = useCallback(
    (dir: "forward" | "backward") => {
      if (!selectedId) return;
      const idx = present.objects.findIndex((o) => o.id === selectedId);
      if (idx < 0) return;
      const next = [...present.objects];
      if (dir === "forward" && idx < next.length - 1) {
        [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
      } else if (dir === "backward" && idx > 0) {
        [next[idx], next[idx - 1]] = [next[idx - 1], next[idx]];
      } else {
        return;
      }
      commitState({ ...present, objects: next });
    },
    [selectedId, present, commitState],
  );

  const patchSelectedObject = useCallback(
    (updater: (obj: EditorObj) => EditorObj) => {
      if (!selectedId) return;
      commitState({
        ...present,
        objects: present.objects.map((o) => (o.id === selectedId ? updater(o) : o)),
      });
    },
    [selectedId, present, commitState],
  );

  const handleSelectTool = useCallback(
    (nextTool: EditorTool) => {
      setTool(nextTool);
      setDraftAnglePts([]);
      if (nextTool === "crop" && canvasDims) {
        setCropRect({ x: 0, y: 0, w: canvasDims.contentW, h: canvasDims.contentH });
        setSelectedId(null);
      } else if (nextTool !== "crop") {
        setCropRect(null);
      }
    },
    [canvasDims],
  );

  const handleApplyCrop = useCallback(() => {
    if (!cropRect || !imgEl) return;
    const base = getTransformedImageSize(imgEl, present.rotation || 0);
    const prevCrop = present.sourceCrop || { x: 0, y: 0, w: base.w, h: base.h };
    const nextCrop: RectBox = {
      x: prevCrop.x + cropRect.x,
      y: prevCrop.y + cropRect.y,
      w: Math.max(24, Math.round(cropRect.w)),
      h: Math.max(24, Math.round(cropRect.h)),
    };
    const translatedObjs = present.objects.map((o) =>
      translateObject(o, -cropRect.x, -cropRect.y),
    );
    commitState({
      ...present,
      sourceCrop: nextCrop,
      objects: translatedObjs,
    });
    setCropRect(null);
    setTool("select");
    onToast(`Canvas updated to ${nextCrop.w} × ${nextCrop.h} px`);
  }, [cropRect, imgEl, present, commitState, onToast]);

  const handleResetCrop = useCallback(() => {
    if (!imgEl) return;
    const base = getTransformedImageSize(imgEl, present.rotation || 0);
    setCropRect({ x: 0, y: 0, w: base.w, h: base.h });
    if (present.sourceCrop) {
      commitState({ ...present, sourceCrop: null });
    }
  }, [imgEl, present, commitState]);

  const handleCancelCrop = useCallback(() => {
    setCropRect(null);
    setTool("select");
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (editingLabel) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        if (selectedId) {
          e.preventDefault();
          handleDuplicateSelected();
        }
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedId) {
          e.preventDefault();
          handleDeleteSelected();
        }
      } else if ((e.key === "f" || e.key === "F" || e.key === "F11") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (onToggleFullWindow) {
          e.preventDefault();
          onToggleFullWindow();
        }
      } else if (e.key === "v" || e.key === "V") {
        handleSelectTool("select");
      } else if (e.key === "+" || e.key === "=") {
        setViewScale((s) => Math.min(4, +(s * 1.2).toFixed(2)));
      } else if (e.key === "-") {
        setViewScale((s) => Math.max(0.15, +(s / 1.2).toFixed(2)));
      } else if (e.key === "0") {
        computeAndApplyFit();
      } else if (e.key === "Escape") {
        if (tool === "crop") handleCancelCrop();
        else if (draftAnglePts.length > 0) setDraftAnglePts([]);
        else if (selectedId) setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    editingLabel,
    handleUndo,
    handleRedo,
    selectedId,
    handleDuplicateSelected,
    handleDeleteSelected,
    onToggleFullWindow,
    handleSelectTool,
    computeAndApplyFit,
    tool,
    handleCancelCrop,
    draftAnglePts.length,
  ]);

  // Render live preview canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imgEl || !canvasDims) return;

    const flattened = buildFlattenedCanvas(imgEl, present);
    canvas.width = flattened.width;
    canvas.height = flattened.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(flattened, 0, 0);

    if (showGrid) {
      renderSubtleGrid(ctx, canvas.width, canvas.height, viewScale);
    }

    if (draftAnglePts.length > 0) {
      ctx.save();
      ctx.translate(canvasDims.pad, canvasDims.pad);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = Math.max(2, 2 / Math.max(0.25, viewScale));
      for (const p of draftAnglePts) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(5, 6 / Math.max(0.25, viewScale)), 0, Math.PI * 2);
        ctx.fill();
      }
      if (draftAnglePts.length === 2) {
        ctx.beginPath();
        ctx.moveTo(draftAnglePts[0].x, draftAnglePts[0].y);
        ctx.lineTo(draftAnglePts[1].x, draftAnglePts[1].y);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (selectedObj && tool !== "crop") {
      renderSelectionOverlay(
        ctx,
        selectedObj,
        viewScale,
        canvasDims.baseScale,
        canvasDims.pad,
        canvasDims.pad,
      );
    }

    if (tool === "crop" && cropRect) {
      renderCropOverlay(
        ctx,
        cropRect,
        canvasDims.contentW,
        canvasDims.contentH,
        viewScale,
        canvasDims.pad,
        canvasDims.pad,
      );
    }
  }, [imgEl, canvasDims, present, showGrid, viewScale, selectedObj, tool, cropRect, draftAnglePts, color]);

  const screenToContent = useCallback(
    (clientX: number, clientY: number): Pt | null => {
      const canvas = canvasRef.current;
      if (!canvas || !canvasDims) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      return {
        x: (clientX - rect.left) * scaleX - canvasDims.pad,
        y: (clientY - rect.top) * scaleY - canvasDims.pad,
      };
    },
    [canvasDims],
  );

  const handlePointerDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      dragRef.current = {
        mode: "pan",
        startClient: { x: e.clientX, y: e.clientY },
        startOffset: { ...viewOffset },
      };
      return;
    }
    if (e.button !== 0 || !canvasDims) return;
    const pt = screenToContent(e.clientX, e.clientY);
    if (!pt) return;

    const tol = Math.max(10, 12 / Math.max(0.25, viewScale));

    // Crop / Canvas expansion mode
    if (tool === "crop" && cropRect) {
      for (const h of getCropHandles(cropRect)) {
        if (dist(pt, h.pt) <= tol * 1.3) {
          dragRef.current = { mode: "crop-handle", handleKey: h.key, startRect: { ...cropRect } };
          return;
        }
      }
      if (
        pt.x >= cropRect.x &&
        pt.x <= cropRect.x + cropRect.w &&
        pt.y >= cropRect.y &&
        pt.y <= cropRect.y + cropRect.h
      ) {
        dragRef.current = { mode: "crop-move", startPt: pt, startRect: { ...cropRect } };
      }
      return;
    }

    // Allow grabbing handles of the currently selected object even while on Arrow/Shape tools!
    if (selectedObj && (tool === "select" || tool === "arrow")) {
      const hk = hitTestHandle(pt, selectedObj, tol * 1.25, canvasDims.baseScale);
      if (hk) {
        dragRef.current = {
          mode: "handle",
          objId: selectedObj.id,
          handleKey: hk,
          baseSnapshot: present,
          moved: false,
        };
        return;
      }
    }

    // Select / Pointer tool
    if (tool === "select") {
      for (let i = present.objects.length - 1; i >= 0; i--) {
        const obj = present.objects[i];
        if (hitTestObject(pt, obj, tol, canvasDims.baseScale)) {
          setSelectedId(obj.id);
          dragRef.current = {
            mode: "move",
            objId: obj.id,
            lastPt: pt,
            baseSnapshot: present,
            moved: false,
          };
          return;
        }
      }
      setSelectedId(null);
      return;
    }

    // Manual 3-point Angle tool
    if (tool === "angle") {
      if (draftAnglePts.length === 0) {
        setDraftAnglePts([pt]);
      } else if (draftAnglePts.length === 1) {
        setDraftAnglePts([draftAnglePts[0], pt]);
      } else {
        const newAngle: AngleObj = {
          id: uid(),
          type: "angle",
          a: draftAnglePts[0],
          vertex: draftAnglePts[1],
          b: pt,
          label: "",
          labelOffset: { x: 0, y: 0 },
          color,
          strokeWidth,
          fontSize,
          opacity,
          dropShadow,
        };
        commitState({ ...present, objects: [...present.objects, newAngle] });
        setSelectedId(newAngle.id);
        setDraftAnglePts([]);
        setEditingLabel({
          id: newAngle.id,
          value: "",
          hint: "Angle label (leave blank for arc only)",
          placeholder: "e.g. 45°, 90°, 120°",
        });
      }
      return;
    }

    // Auto-Steps tool
    if (tool === "step") {
      const newStep: StepObj = {
        id: uid(),
        type: "step",
        pos: pt,
        num: nextStepNumber,
        badgeSize,
        stepStyle,
        color,
        strokeWidth,
        opacity,
        dropShadow,
      };
      commitState({ ...present, objects: [...present.objects, newStep] });
      setSelectedId(newStep.id);
      setNextStepNumber((n) => Math.min(99, n + 1));
      return;
    }

    // Stamp / Icons tool
    if (tool === "stamp") {
      const newStamp: StampObj = {
        id: uid(),
        type: "stamp",
        pos: pt,
        stamp: activeStamp,
        size: stampRadiusForSize(stampSize),
        color,
        strokeWidth,
        fillMode: stampCustomColor ? "solid" : "none",
        opacity,
        dropShadow,
      };
      commitState({ ...present, objects: [...present.objects, newStamp] });
      setSelectedId(newStamp.id);
      return;
    }

    // Plain Text tool
    if (tool === "text") {
      const newText: TextObj = {
        id: uid(),
        type: "text",
        pos: pt,
        text: "Text",
        fontSize,
        bold: textBold,
        italic: textItalic,
        textBg,
        color,
        strokeWidth,
        opacity,
        dropShadow,
      };
      commitState({ ...present, objects: [...present.objects, newText] });
      setSelectedId(newText.id);
      setEditingLabel({ id: newText.id, value: "", hint: "Enter text" });
      return;
    }

    // Drag-created objects
    const id = uid();
    const common = { id, color, strokeWidth, fillMode, opacity, dropShadow, lineDash };
    let created: EditorObj;

    if (tool === "pen") {
      created = { ...common, type: "pen", points: [pt] };
    } else if (tool === "highlighter") {
      created = {
        id,
        type: "highlighter",
        points: [pt],
        color: highlightColor,
        strokeWidth: highlightWidth,
        opacity: highlightOpacity,
      };
    } else if (tool === "line") {
      created = { ...common, type: "line", p1: pt, p2: pt };
    } else if (tool === "rect") {
      created = { ...common, type: "rect", x: pt.x, y: pt.y, w: 1, h: 1, cornerRadius };
    } else if (tool === "ellipse") {
      created = { ...common, type: "ellipse", x: pt.x, y: pt.y, w: 1, h: 1 };
    } else if (tool === "dimension") {
      created = {
        ...common,
        type: "dimension",
        p1: pt,
        p2: pt,
        label: "",
        labelOffset: { x: 0, y: 0 },
        fontSize,
        tickStyle: dimTickStyle,
      };
    } else if (tool === "arrow") {
      created = { ...common, type: "arrow", style: arrowStyle, p1: pt, p2: pt };
    } else if (tool === "callout") {
      created = {
        ...common,
        type: "callout",
        target: pt,
        elbow: { x: pt.x + 40, y: pt.y - 40 },
        box: { x: pt.x + 80, y: pt.y - 40 },
        text: "Note",
        fontSize,
        bold: textBold,
        italic: textItalic,
        calloutStyle,
      };
    } else if (tool === "loupe") {
      created = {
        ...common,
        type: "loupe",
        source: pt,
        loupe: { x: pt.x + 100, y: pt.y - 80 },
        radius: Math.max(54, Math.min(115, Math.round(Math.min(canvasDims.contentW, canvasDims.contentH) * 0.12))),
        zoom: loupeZoom,
        shape: loupeShape,
        showLeader: loupeLeader,
      };
    } else {
      created = {
        ...common,
        type: "blur",
        x: pt.x,
        y: pt.y,
        w: 1,
        h: 1,
        mode: blurMode,
        strength: blurStrength,
        cornerRadius,
      };
    }

    dragRef.current = { mode: "create", objId: id, origin: pt, baseSnapshot: present };
    setPresent({ ...present, objects: [...present.objects, created] });
    setSelectedId(id);
  };

  const handlePointerMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;

    if (drag.mode === "pan") {
      setViewOffset({
        x: drag.startOffset.x + (e.clientX - drag.startClient.x),
        y: drag.startOffset.y + (e.clientY - drag.startClient.y),
      });
      return;
    }

    const pt = screenToContent(e.clientX, e.clientY);
    if (!pt || !canvasDims) return;

    if (drag.mode === "crop-move") {
      const dx = pt.x - drag.startPt.x;
      const dy = pt.y - drag.startPt.y;
      setCropRect(
        clampCropOrExpandRect(
          { x: drag.startRect.x + dx, y: drag.startRect.y + dy, w: drag.startRect.w, h: drag.startRect.h },
          canvasDims.contentW,
          canvasDims.contentH,
        ),
      );
      return;
    }

    if (drag.mode === "crop-handle") {
      const sr = drag.startRect;
      let left = sr.x;
      let top = sr.y;
      let right = sr.x + sr.w;
      let bottom = sr.y + sr.h;
      const k = drag.handleKey;

      if (k.includes("w")) left = Math.min(right - 24, pt.x);
      if (k.includes("e")) right = Math.max(left + 24, pt.x);
      if (k.includes("n")) top = Math.min(bottom - 24, pt.y);
      if (k.includes("s")) bottom = Math.max(top + 24, pt.y);

      let w = right - left;
      let h = bottom - top;
      const ratio = ASPECT_RATIO_VALUES[cropAspect];
      if (ratio) {
        if (k === "n" || k === "s") w = h * ratio;
        else h = w / ratio;
        if (k.includes("w")) left = right - w;
        if (k.includes("n")) top = bottom - h;
      }
      setCropRect(clampCropOrExpandRect({ x: left, y: top, w, h }, canvasDims.contentW, canvasDims.contentH));
      return;
    }

    if (drag.mode === "move") {
      const dx = pt.x - drag.lastPt.x;
      const dy = pt.y - drag.lastPt.y;
      drag.lastPt = pt;
      drag.moved = true;
      setPresent((curr) => ({
        ...curr,
        objects: curr.objects.map((o) => (o.id === drag.objId ? translateObject(o, dx, dy) : o)),
      }));
      return;
    }

    if (drag.mode === "handle") {
      drag.moved = true;
      setPresent((curr) => ({
        ...curr,
        objects: curr.objects.map((o) =>
          o.id === drag.objId ? updateHandle(o, drag.handleKey, pt, e.shiftKey, canvasDims.baseScale) : o,
        ),
      }));
      return;
    }

    if (drag.mode === "create") {
      const snapped45 = e.shiftKey ? snap45(drag.origin, pt) : pt;
      const snappedSq = e.shiftKey ? constrainSquare(drag.origin, pt) : pt;
      setPresent((curr) => ({
        ...curr,
        objects: curr.objects.map((o) => {
          if (o.id !== drag.objId) return o;
          if (o.type === "highlighter" && (highlightSnap || e.shiftKey)) {
            const dx = Math.abs(pt.x - drag.origin.x);
            const dy = Math.abs(pt.y - drag.origin.y);
            const end = dx >= dy ? { x: pt.x, y: drag.origin.y } : { x: drag.origin.x, y: pt.y };
            return { ...o, points: [drag.origin, end] };
          }
          if (o.type === "pen" || o.type === "highlighter") {
            const last = o.points[o.points.length - 1];
            if (!last || dist(last, pt) >= 2.5) {
              return { ...o, points: [...o.points, pt] };
            }
            return o;
          }
          if (o.type === "line" || o.type === "dimension" || o.type === "arrow") {
            return { ...o, p2: snapped45 };
          }
          if (o.type === "rect" || o.type === "ellipse") {
            return { ...o, w: snappedSq.x - o.x, h: snappedSq.y - o.y };
          }
          if (o.type === "callout") {
            const shoulder = pt.x >= o.target.x ? 38 : -38;
            return { ...o, elbow: pt, box: { x: pt.x + shoulder, y: pt.y } };
          }
          if (o.type === "loupe") {
            return { ...o, loupe: pt };
          }
          if (o.type === "blur") {
            return { ...o, w: pt.x - o.x, h: pt.y - o.y };
          }
          return o;
        }),
      }));
    }
  };

  const handlePointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;

    if (drag.mode === "move" || drag.mode === "handle") {
      if (drag.moved) {
        setPast((p) => [...p.slice(-49), drag.baseSnapshot]);
        setFuture([]);
      }
      return;
    }

    if (drag.mode === "create") {
      const created = present.objects.find((o) => o.id === drag.objId);
      const tooSmall =
        !created ||
        ((created.type === "dimension" || created.type === "arrow" || created.type === "line") &&
          dist(created.p1, created.p2) < 5) ||
        ((created.type === "rect" || created.type === "ellipse" || created.type === "blur") &&
          Math.abs(created.w) < 5 &&
          Math.abs(created.h) < 5);
      if (tooSmall) {
        setPresent(drag.baseSnapshot);
        setSelectedId(null);
        return;
      }
      setPast((p) => [...p.slice(-49), drag.baseSnapshot]);
      setFuture([]);
      if (created.type === "dimension") {
        setEditingLabel({
          id: created.id,
          value: "",
          hint: "Measurement (leave blank for line only)",
          placeholder: 'e.g. 240 mm, 18.5 cm, 42.5"',
        });
      } else if (created.type === "callout") {
        setEditingLabel({ id: created.id, value: created.text, hint: "Callout text" });
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (tool === "crop" || !canvasDims) return;
    const pt = screenToContent(e.clientX, e.clientY);
    if (!pt) return;
    const tol = Math.max(10, 12 / Math.max(0.25, viewScale));

    // Double-click an arrow's center bend handle to snap it straight!
    if (selectedObj && selectedObj.type === "arrow" && selectedObj.ctrl) {
      if (hitTestHandle(pt, selectedObj, tol * 1.4, canvasDims.baseScale) === "ctrl") {
        commitState({
          ...present,
          objects: present.objects.map((o) =>
            o.id === selectedObj.id && o.type === "arrow" ? { ...o, ctrl: undefined } : o,
          ),
        });
        onToast("Arrow straightened");
        return;
      }
    }

    for (let i = present.objects.length - 1; i >= 0; i--) {
      const obj = present.objects[i];
      if (!hitTestObject(pt, obj, tol, canvasDims.baseScale)) continue;
      if (obj.type === "text") {
        setSelectedId(obj.id);
        setEditingLabel({ id: obj.id, value: obj.text, hint: "Edit text" });
        return;
      }
      if (obj.type === "callout") {
        setSelectedId(obj.id);
        setEditingLabel({ id: obj.id, value: obj.text, hint: "Edit callout text" });
        return;
      }
      if (obj.type === "dimension") {
        setSelectedId(obj.id);
        setEditingLabel({
          id: obj.id,
          value: obj.label,
          hint: "Measurement (leave blank for line only)",
          placeholder: 'e.g. 240 mm, 18.5 cm, 42.5"',
        });
        return;
      }
      if (obj.type === "angle") {
        setSelectedId(obj.id);
        setEditingLabel({
          id: obj.id,
          value: obj.label,
          hint: "Angle label (leave blank for arc only)",
          placeholder: "e.g. 45°, 90°, 120°",
        });
        return;
      }
      if (obj.type === "step") {
        setSelectedId(obj.id);
        setEditingLabel({ id: obj.id, value: obj.label || "", hint: `Optional label for Step ${obj.num}` });
        return;
      }
    }
  };

  const commitLabelEdit = () => {
    if (!editingLabel) return;
    const val = editingLabel.value.trim();
    commitState({
      ...present,
      objects: present.objects.map((o) => {
        if (o.id !== editingLabel.id) return o;
        if (o.type === "text") return { ...o, text: val || "Text" };
        if (o.type === "callout") return { ...o, text: val || "Note" };
        if (o.type === "dimension" || o.type === "angle") return { ...o, label: val };
        if (o.type === "step") return { ...o, label: val || undefined };
        return o;
      }),
    });
    setEditingLabel(null);
  };

  const renderExportDataUrl = useCallback(
    (fmt: ExportFormat): string | null => {
      if (!imgEl) return null;
      const flattened = buildFlattenedCanvas(
        imgEl,
        present,
        fmt === "jpeg" ? "#0f172a" : undefined,
      );
      const mime = fmt === "jpeg" ? "image/jpeg" : fmt === "webp" ? "image/webp" : "image/png";
      return fmt === "png" ? flattened.toDataURL(mime) : flattened.toDataURL(mime, 0.94);
    },
    [imgEl, present],
  );

  const handleCopy = async () => {
    setExporting(true);
    try {
      const dataUrl = renderExportDataUrl("png");
      if (!dataUrl) return;
      const res = await window.clipdrop.copyImageDataUrl(dataUrl);
      onToast(res.ok ? "Copied full-res image to clipboard ✓" : res.error || "Copy failed");
    } finally {
      setExporting(false);
    }
  };

  const handleSaveAs = async () => {
    setExporting(true);
    try {
      const dataUrl = renderExportDataUrl(exportFormat);
      if (!dataUrl) return;
      const res = await window.clipdrop.saveImageDataUrl(dataUrl, filename, exportFormat);
      if (res.ok) {
        setSavedPastLen(past.length);
        onToast("Saved full-res image ✓");
      } else if (!res.canceled) {
        onToast(res.error || "Save failed");
      }
    } finally {
      setExporting(false);
    }
  };

  const handleSendAll = async () => {
    setExporting(true);
    try {
      const dataUrl = renderExportDataUrl(exportFormat);
      if (!dataUrl) return;
      const ext = exportFormat === "jpeg" ? "jpg" : exportFormat;
      const mime = exportFormat === "jpeg" ? "image/jpeg" : exportFormat === "webp" ? "image/webp" : "image/png";
      const base = (filename || "annotated").replace(/\.[^.]+$/, "");
      const res = await window.clipdrop.sendImageDataUrl(dataUrl, `${base}-edited.${ext}`, mime);
      onToast(res.ok ? `Sent to ${targetLabel} ✓` : res.error || "Send failed");
    } finally {
      setExporting(false);
    }
  };

  const statusHint = useMemo(() => {
    if (tool === "crop") return "Drag handles inward to crop or outward to expand canvas • Click Apply Crop / Canvas";
    if (tool === "angle") {
      if (draftAnglePts.length === 0) return "Angle Tool: Click Point A to start";
      if (draftAnglePts.length === 1) return "Angle Tool: Click the Vertex point";
      return "Angle Tool: Click Point B to finish and enter angle label";
    }
    if (tool === "arrow") return "Arrow: Drag to draw • Drag the yellow center dot to bend • Double-click dot to straighten";
    if (tool === "blur") return `Blur / Redact (${blurMode}): Drag over sensitive info — destructively baked on export`;
    if (tool === "loupe") return `Loupe (${loupeShape}, ${loupeZoom}×): Click target and drag out to place magnifier`;
    if (tool === "highlighter") return highlightSnap ? "Highlight (Straight Snap ON): Drag along a row of text" : "Highlight: Drag freehand or hold Shift for straight line";
    if (tool === "step") return `Auto-Steps: Click to place badge #${nextStepNumber} (auto-increments)`;
    if (tool === "stamp") return `Stamp: Click anywhere to place "${activeStamp}" icon`;
    return "Click to select • Drag endpoints or handles • Double-click to edit text • Ctrl+D duplicate • Del to remove";
  }, [tool, draftAnglePts.length, blurMode, loupeShape, loupeZoom, highlightSnap, nextStepNumber, activeStamp]);

  return (
    <div className="ed-root">
      <EditorTopBar
        backLabel={backLabel}
        fullWindowMode={fullWindowMode}
        onToggleFullWindow={onToggleFullWindow}
        stripCollapsed={stripCollapsed}
        onToggleStrip={onToggleStrip}
        exportFormat={exportFormat}
        onExportFormatChange={setExportFormat}
        exporting={exporting}
        onCopy={() => void handleCopy()}
        onSaveAs={() => void handleSaveAs()}
        onSendAll={() => void handleSendAll()}
        targetLabel={targetLabel}
        onClose={onClose}
        tool={tool}
        onSelectTool={handleSelectTool}
        selectedObj={selectedObj}
        onDuplicateSelected={handleDuplicateSelected}
        onBringForward={() => handleReorderSelected("forward")}
        onSendBackward={() => handleReorderSelected("backward")}
        onDeleteSelected={handleDeleteSelected}
        onRotate90={() => {
          const nextRot = (((present.rotation || 0) + 90) % 360) as 0 | 90 | 180 | 270;
          commitState({ ...present, rotation: nextRot, sourceCrop: null });
        }}
        onFlipH={() => commitState({ ...present, flipH: !present.flipH })}
        onFlipV={() => commitState({ ...present, flipV: !present.flipV })}
        padding={present.padding}
        onPaddingChange={(nextPad: CanvasPaddingConfig) => commitState({ ...present, padding: nextPad })}
        imageDropShadow={present.imageDropShadow}
        onImageDropShadowChange={(v) => commitState({ ...present, imageDropShadow: v })}
        showGrid={showGrid}
        onToggleGrid={() => setShowGrid((g) => !g)}
        zoomPct={Math.round(viewScale * 100)}
        onZoomIn={() => setViewScale((s) => Math.min(4, +(s * 1.2).toFixed(2)))}
        onZoomOut={() => setViewScale((s) => Math.max(0.15, +(s / 1.2).toFixed(2)))}
        onZoomReset={() => {
          if (Math.abs(viewScale - fitScale) < 0.03) {
            setViewScale(1);
            setViewOffset({ x: 0, y: 0 });
          } else {
            computeAndApplyFit();
          }
        }}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        strokeWidth={strokeWidth}
        onStrokeWidthChange={(v) => {
          setStrokeWidth(v);
          patchSelectedObject((o) => ({ ...o, strokeWidth: v }));
        }}
        color={tool === "highlighter" ? highlightColor : color}
        onColorChange={(hex) => {
          if (tool === "highlighter") {
            setHighlightColor(hex);
            patchSelectedObject((o) => (o.type === "highlighter" ? { ...o, color: hex } : o));
          } else {
            setColor(hex);
            patchSelectedObject((o) => ({ ...o, color: hex }));
          }
        }}
        fillMode={fillMode}
        onFillModeChange={(m) => {
          setFillMode(m);
          patchSelectedObject((o) => ({ ...o, fillMode: m }));
        }}
        opacity={opacity}
        onOpacityChange={(v) => {
          setOpacity(v);
          patchSelectedObject((o) => ({ ...o, opacity: v }));
        }}
        dropShadow={dropShadow}
        onDropShadowChange={(v) => {
          setDropShadow(v);
          patchSelectedObject((o) => ({ ...o, dropShadow: v }));
        }}
        lineDash={lineDash}
        onLineDashChange={(d) => {
          setLineDash(d);
          patchSelectedObject((o) => ({ ...o, lineDash: d }));
        }}
        highlightWidth={highlightWidth}
        onHighlightWidthChange={(v) => {
          setHighlightWidth(v);
          patchSelectedObject((o) => (o.type === "highlighter" ? { ...o, strokeWidth: v } : o));
        }}
        highlightOpacity={highlightOpacity}
        onHighlightOpacityChange={(v) => {
          setHighlightOpacity(v);
          patchSelectedObject((o) => (o.type === "highlighter" ? { ...o, opacity: v } : o));
        }}
        highlightSnap={highlightSnap}
        onHighlightSnapChange={setHighlightSnap}
        blurMode={blurMode}
        onBlurModeChange={(m) => {
          setBlurMode(m);
          patchSelectedObject((o) => (o.type === "blur" ? { ...o, mode: m } : o));
        }}
        blurStrength={blurStrength}
        onBlurStrengthChange={(v) => {
          setBlurStrength(v);
          patchSelectedObject((o) => (o.type === "blur" ? { ...o, strength: v } : o));
        }}
        cornerRadius={cornerRadius}
        onCornerRadiusChange={(v) => {
          setCornerRadius(v);
          patchSelectedObject((o) =>
            o.type === "rect" || o.type === "blur" ? { ...o, cornerRadius: v } : o,
          );
        }}
        loupeZoom={loupeZoom}
        onLoupeZoomChange={(v) => {
          setLoupeZoom(v);
          patchSelectedObject((o) => (o.type === "loupe" ? { ...o, zoom: v } : o));
        }}
        loupeShape={loupeShape}
        onLoupeShapeChange={(s) => {
          setLoupeShape(s);
          patchSelectedObject((o) => (o.type === "loupe" ? { ...o, shape: s } : o));
        }}
        loupeLeader={loupeLeader}
        onLoupeLeaderChange={(v) => {
          setLoupeLeader(v);
          patchSelectedObject((o) => (o.type === "loupe" ? { ...o, showLeader: v } : o));
        }}
        arrowStyle={arrowStyle}
        onArrowStyleChange={(s) => {
          setArrowStyle(s);
          patchSelectedObject((o) =>
            o.type === "arrow" ? { ...o, style: s, ctrl: s === "elbow" ? undefined : o.ctrl } : o,
          );
        }}
        fontSize={fontSize}
        onFontSizeChange={(v) => {
          setFontSize(v);
          patchSelectedObject((o) =>
            o.type === "text" || o.type === "callout" || o.type === "dimension" || o.type === "angle"
              ? { ...o, fontSize: v }
              : o,
          );
        }}
        textBold={textBold}
        onTextBoldChange={(v) => {
          setTextBold(v);
          patchSelectedObject((o) =>
            o.type === "text" || o.type === "callout" ? { ...o, bold: v } : o,
          );
        }}
        textItalic={textItalic}
        onTextItalicChange={(v) => {
          setTextItalic(v);
          patchSelectedObject((o) =>
            o.type === "text" || o.type === "callout" ? { ...o, italic: v } : o,
          );
        }}
        textBg={textBg}
        onTextBgChange={(m) => {
          setTextBg(m);
          patchSelectedObject((o) => (o.type === "text" ? { ...o, textBg: m } : o));
        }}
        calloutStyle={calloutStyle}
        onCalloutStyleChange={(s) => {
          setCalloutStyle(s);
          patchSelectedObject((o) => (o.type === "callout" ? { ...o, calloutStyle: s } : o));
        }}
        nextStepNumber={nextStepNumber}
        onNextStepNumberChange={setNextStepNumber}
        onResetStepNumber={() => setNextStepNumber(1)}
        badgeSize={badgeSize}
        onBadgeSizeChange={(s) => {
          setBadgeSize(s);
          patchSelectedObject((o) => (o.type === "step" ? { ...o, badgeSize: s } : o));
        }}
        stepStyle={stepStyle}
        onStepStyleChange={(s) => {
          setStepStyle(s);
          patchSelectedObject((o) => (o.type === "step" ? { ...o, stepStyle: s } : o));
        }}
        activeStamp={activeStamp}
        onSelectStamp={(st) => {
          setActiveStamp(st);
          patchSelectedObject((o) => (o.type === "stamp" ? { ...o, stamp: st } : o));
        }}
        stampSize={stampSize}
        onStampSizeChange={(s) => {
          setStampSize(s);
          patchSelectedObject((o) => (o.type === "stamp" ? { ...o, size: stampRadiusForSize(s) } : o));
        }}
        stampCustomColor={stampCustomColor}
        onStampCustomColorChange={(v) => {
          setStampCustomColor(v);
          patchSelectedObject((o) =>
            o.type === "stamp" ? { ...o, fillMode: v ? "solid" : "none" } : o,
          );
        }}
        dimTickStyle={dimTickStyle}
        onDimTickStyleChange={(s) => {
          setDimTickStyle(s);
          patchSelectedObject((o) => (o.type === "dimension" ? { ...o, tickStyle: s } : o));
        }}
        cropAspect={cropAspect}
        onCropAspectChange={setCropAspect}
        cropRect={cropRect}
        onResetCrop={handleResetCrop}
        onApplyCrop={handleApplyCrop}
        onCancelCrop={handleCancelCrop}
      />

      {/* WORKSPACE: VERTICAL LEFT TOOL DOCK + CANVAS STAGE */}
      <div className="ed-workspace">
        <EditorToolDock tool={tool} onSelectTool={handleSelectTool} />

        <div
          ref={stageRef}
          className="ed-stage"
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
              setViewScale((s) => Math.max(0.15, Math.min(4, +(s * factor).toFixed(2))));
            }
          }}
        >
          {imgError ? (
            <div
              style={{
                textAlign: "center",
                padding: "20px 24px",
                maxWidth: 420,
                borderRadius: 12,
                background: "rgba(239, 68, 68, 0.1)",
                border: "1px solid rgba(239, 68, 68, 0.35)",
              }}
            >
              <div style={{ color: "#fca5a5", fontWeight: 600, marginBottom: 6 }}>
                Original File Unavailable
              </div>
              <div className="muted" style={{ fontSize: 12, marginBottom: 12 }}>
                {imgError}
              </div>
              <button className="btn btn-secondary" onClick={() => setRetryTick((t) => t + 1)}>
                Retry Loading Full-Res File
              </button>
            </div>
          ) : !imgEl || !canvasDims ? (
            <div className="muted">Loading high-resolution canvas…</div>
          ) : (
            <div
              style={{
                transform: `translate(${viewOffset.x}px, ${viewOffset.y}px)`,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <canvas
                ref={canvasRef}
                onMouseDown={handlePointerDown}
                onMouseMove={handlePointerMove}
                onMouseUp={handlePointerUp}
                onMouseLeave={handlePointerUp}
                onDoubleClick={handleDoubleClick}
                style={{
                  width: Math.round(canvasDims.totalW * viewScale),
                  height: Math.round(canvasDims.totalH * viewScale),
                  cursor: tool === "select" ? "default" : "crosshair",
                  borderRadius: 4,
                  boxShadow: "0 18px 48px rgba(0, 0, 0, 0.6)",
                  background:
                    present.padding.px > 0 && present.padding.bg === "transparent"
                      ? "repeating-conic-gradient(#1e293b 0% 25%, #0f172a 0% 50%) 50% / 16px 16px"
                      : "transparent",
                }}
              />
            </div>
          )}

          {editingLabel && (
            <div className="cc-modal-backdrop" onClick={commitLabelEdit}>
              <div className="cc-modal" style={{ width: 340 }} onClick={(e) => e.stopPropagation()}>
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>{editingLabel.hint}</div>
                <input
                  autoFocus
                  type="text"
                  className="input"
                  value={editingLabel.value}
                  placeholder={editingLabel.placeholder || "Type text…"}
                  onChange={(e) => setEditingLabel({ ...editingLabel, value: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") commitLabelEdit();
                    else if (e.key === "Escape") setEditingLabel(null);
                  }}
                />
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  <button className="btn btn-secondary" onClick={() => setEditingLabel(null)}>
                    Cancel
                  </button>
                  <button className="btn btn-primary" onClick={commitLabelEdit}>
                    Apply
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* BOTTOM STATUS BAR */}
      <footer className="ed-statusbar">
        <span className="ed-status-hint">{statusHint}</span>
        <span className="ed-status-meta">
          {canvasDims ? `${canvasDims.totalW} × ${canvasDims.totalH} px` : "—"} • {present.objects.length}{" "}
          {present.objects.length === 1 ? "object" : "objects"} • Ctrl+Z Undo • Ctrl+Y Redo •{" "}
          {Math.round(viewScale * 100)}%
        </span>
      </footer>
    </div>
  );
}
