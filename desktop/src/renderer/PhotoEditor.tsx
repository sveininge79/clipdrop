import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type EditorTool =
  | "select"
  | "calibrate"
  | "dimension"
  | "angle"
  | "arrow"
  | "callout"
  | "step"
  | "loupe"
  | "blur";

export type MeasureUnit = "px" | "mm" | "cm" | "in";
export type ArrowStyle = "straight" | "curved" | "double";

export interface Pt {
  x: number;
  y: number;
}

export interface Calibration {
  /** Stored normalized as pixels per millimeter for lossless mm/cm/in switching */
  pixelsPerMm: number;
}

interface BaseObj {
  id: string;
  color: string;
  strokeWidth: number;
}

export interface DimensionObj extends BaseObj {
  type: "dimension";
  p1: Pt;
  p2: Pt;
  labelOverride?: string;
}

export interface AngleObj extends BaseObj {
  type: "angle";
  a: Pt;
  vertex: Pt;
  b: Pt;
}

export interface ArrowObj extends BaseObj {
  type: "arrow";
  style: ArrowStyle;
  p1: Pt;
  p2: Pt;
  ctrl?: Pt; // midpoint control for curved arrow
}

export interface CalloutObj extends BaseObj {
  type: "callout";
  target: Pt;
  elbow: Pt;
  box: Pt;
  text: string;
}

export interface StepObj extends BaseObj {
  type: "step";
  pos: Pt;
  num: number;
  label?: string;
}

export interface LoupeObj extends BaseObj {
  type: "loupe";
  source: Pt;
  loupe: Pt;
  radius: number;
  zoom: number; // 2 | 3 | 4
}

export interface BlurObj extends BaseObj {
  type: "blur";
  x: number;
  y: number;
  w: number;
  h: number;
  blockSize: number;
}

export type EditorObj =
  | DimensionObj
  | AngleObj
  | ArrowObj
  | CalloutObj
  | StepObj
  | LoupeObj
  | BlurObj;

interface EditorStateSnapshot {
  objects: EditorObj[];
  calibration: Calibration | null;
}

export interface PhotoEditorProps {
  imageDataUrl: string;
  filename: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}

const COLOR_SWATCHES = [
  { name: "Cyan", value: "#38bdf8" },
  { name: "Red", value: "#ef4444" },
  { name: "Yellow", value: "#facc15" },
  { name: "White", value: "#f8fafc" },
  { name: "Black", value: "#0f172a" },
];

const MM_PER_UNIT: Record<Exclude<MeasureUnit, "px">, number> = {
  mm: 1,
  cm: 10,
  in: 25.4,
};

function uid(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function dist(a: Pt, b: Pt): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function snap45(origin: Pt, target: Pt): Pt {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.001) return target;
  const angle = Math.atan2(dy, dx);
  const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x: origin.x + Math.cos(snapped) * len,
    y: origin.y + Math.sin(snapped) * len,
  };
}

function formatMeasurement(px: number, unit: MeasureUnit, cal: Calibration | null): string {
  if (unit === "px" || !cal || cal.pixelsPerMm <= 0) {
    return `${Math.round(px)} px`;
  }
  const mm = px / cal.pixelsPerMm;
  const val = mm / MM_PER_UNIT[unit];
  const decimals = unit === "in" ? 2 : 1;
  return `${val.toFixed(decimals)} ${unit}`;
}

function computeAngleDeg(a: Pt, v: Pt, b: Pt): number {
  const v1x = a.x - v.x;
  const v1y = a.y - v.y;
  const v2x = b.x - v.x;
  const v2y = b.y - v.y;
  const m1 = Math.hypot(v1x, v1y);
  const m2 = Math.hypot(v2x, v2y);
  if (m1 < 1e-4 || m2 < 1e-4) return 0;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
  return (Math.acos(cos) * 180) / Math.PI;
}

function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}

function getHandles(obj: EditorObj): Array<{ key: string; pt: Pt }> {
  switch (obj.type) {
    case "dimension":
      return [
        { key: "p1", pt: obj.p1 },
        { key: "p2", pt: obj.p2 },
      ];
    case "angle":
      return [
        { key: "a", pt: obj.a },
        { key: "vertex", pt: obj.vertex },
        { key: "b", pt: obj.b },
      ];
    case "arrow":
      return obj.style === "curved" && obj.ctrl
        ? [
            { key: "p1", pt: obj.p1 },
            { key: "ctrl", pt: obj.ctrl },
            { key: "p2", pt: obj.p2 },
          ]
        : [
            { key: "p1", pt: obj.p1 },
            { key: "p2", pt: obj.p2 },
          ];
    case "callout":
      return [
        { key: "target", pt: obj.target },
        { key: "elbow", pt: obj.elbow },
        { key: "box", pt: obj.box },
      ];
    case "step":
      return [{ key: "pos", pt: obj.pos }];
    case "loupe":
      return [
        { key: "source", pt: obj.source },
        { key: "loupe", pt: obj.loupe },
        { key: "radius", pt: { x: obj.loupe.x + obj.radius, y: obj.loupe.y } },
      ];
    case "blur":
      return [
        { key: "tl", pt: { x: obj.x, y: obj.y } },
        { key: "br", pt: { x: obj.x + obj.w, y: obj.y + obj.h } },
      ];
  }
}

function hitTestObject(p: Pt, obj: EditorObj, tol: number): boolean {
  switch (obj.type) {
    case "dimension":
      return distToSegment(p, obj.p1, obj.p2) <= tol + 8;
    case "angle":
      return (
        distToSegment(p, obj.vertex, obj.a) <= tol + 6 ||
        distToSegment(p, obj.vertex, obj.b) <= tol + 6
      );
    case "arrow":
      if (obj.style === "curved" && obj.ctrl) {
        // Approximate quadratic curve with 12 segments
        let prev = obj.p1;
        for (let i = 1; i <= 12; i++) {
          const t = i / 12;
          const inv = 1 - t;
          const cur = {
            x: inv * inv * obj.p1.x + 2 * inv * t * obj.ctrl.x + t * t * obj.p2.x,
            y: inv * inv * obj.p1.y + 2 * inv * t * obj.ctrl.y + t * t * obj.p2.y,
          };
          if (distToSegment(p, prev, cur) <= tol + 6) return true;
          prev = cur;
        }
        return false;
      }
      return distToSegment(p, obj.p1, obj.p2) <= tol + 6;
    case "callout": {
      if (distToSegment(p, obj.target, obj.elbow) <= tol + 6) return true;
      if (distToSegment(p, obj.elbow, obj.box) <= tol + 6) return true;
      const bw = Math.max(76, obj.text.length * 9 + 24);
      const bh = 32;
      const dir = obj.box.x >= obj.elbow.x ? 1 : -1;
      const bx = dir > 0 ? obj.box.x : obj.box.x - bw;
      const by = obj.box.y - bh / 2;
      return p.x >= bx - tol && p.x <= bx + bw + tol && p.y >= by - tol && p.y <= by + bh + tol;
    }
    case "step":
      return dist(p, obj.pos) <= Math.max(18, obj.strokeWidth * 3 + 12) + tol;
    case "loupe":
      return (
        dist(p, obj.loupe) <= obj.radius + tol ||
        dist(p, obj.source) <= Math.max(18, obj.radius / obj.zoom) + tol
      );
    case "blur": {
      const rx = Math.min(obj.x, obj.x + obj.w);
      const ry = Math.min(obj.y, obj.y + obj.h);
      const rw = Math.abs(obj.w);
      const rh = Math.abs(obj.h);
      return p.x >= rx - tol && p.x <= rx + rw + tol && p.y >= ry - tol && p.y <= ry + rh + tol;
    }
  }
}

function translateObject(obj: EditorObj, dx: number, dy: number): EditorObj {
  switch (obj.type) {
    case "dimension":
      return { ...obj, p1: { x: obj.p1.x + dx, y: obj.p1.y + dy }, p2: { x: obj.p2.x + dx, y: obj.p2.y + dy } };
    case "angle":
      return {
        ...obj,
        a: { x: obj.a.x + dx, y: obj.a.y + dy },
        vertex: { x: obj.vertex.x + dx, y: obj.vertex.y + dy },
        b: { x: obj.b.x + dx, y: obj.b.y + dy },
      };
    case "arrow":
      return {
        ...obj,
        p1: { x: obj.p1.x + dx, y: obj.p1.y + dy },
        p2: { x: obj.p2.x + dx, y: obj.p2.y + dy },
        ctrl: obj.ctrl ? { x: obj.ctrl.x + dx, y: obj.ctrl.y + dy } : undefined,
      };
    case "callout":
      return {
        ...obj,
        target: { x: obj.target.x + dx, y: obj.target.y + dy },
        elbow: { x: obj.elbow.x + dx, y: obj.elbow.y + dy },
        box: { x: obj.box.x + dx, y: obj.box.y + dy },
      };
    case "step":
      return { ...obj, pos: { x: obj.pos.x + dx, y: obj.pos.y + dy } };
    case "loupe":
      return {
        ...obj,
        source: { x: obj.source.x + dx, y: obj.source.y + dy },
        loupe: { x: obj.loupe.x + dx, y: obj.loupe.y + dy },
      };
    case "blur":
      return { ...obj, x: obj.x + dx, y: obj.y + dy };
  }
}

function updateHandle(obj: EditorObj, key: string, pt: Pt, shiftKey: boolean): EditorObj {
  switch (obj.type) {
    case "dimension": {
      if (key === "p1") {
        const next = shiftKey ? snap45(obj.p2, pt) : pt;
        return { ...obj, p1: next };
      }
      const next = shiftKey ? snap45(obj.p1, pt) : pt;
      return { ...obj, p2: next };
    }
    case "angle":
      if (key === "a") return { ...obj, a: pt };
      if (key === "vertex") return { ...obj, vertex: pt };
      return { ...obj, b: pt };
    case "arrow": {
      if (key === "ctrl") return { ...obj, ctrl: pt };
      if (key === "p1") {
        const next = shiftKey ? snap45(obj.p2, pt) : pt;
        return { ...obj, p1: next };
      }
      const next = shiftKey ? snap45(obj.p1, pt) : pt;
      return { ...obj, p2: next };
    }
    case "callout": {
      if (key === "target") return { ...obj, target: pt };
      if (key === "elbow") return { ...obj, elbow: pt, box: { x: obj.box.x, y: pt.y } };
      return { ...obj, box: { x: pt.x, y: obj.elbow.y } };
    }
    case "step":
      return { ...obj, pos: pt };
    case "loupe": {
      if (key === "source") return { ...obj, source: pt };
      if (key === "loupe") return { ...obj, loupe: pt };
      return { ...obj, radius: Math.max(36, Math.min(260, dist(obj.loupe, pt))) };
    }
    case "blur": {
      if (key === "tl") {
        return { ...obj, w: obj.x + obj.w - pt.x, h: obj.y + obj.h - pt.y, x: pt.x, y: pt.y };
      }
      return { ...obj, w: pt.x - obj.x, h: pt.y - obj.y };
    }
  }
}

function drawArrowHead(
  ctx: CanvasRenderingContext2D,
  from: Pt,
  to: Pt,
  size: number,
  color: string,
): void {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - size * Math.cos(angle - Math.PI / 6.5), to.y - size * Math.sin(angle - Math.PI / 6.5));
  ctx.lineTo(to.x - size * Math.cos(angle + Math.PI / 6.5), to.y - size * Math.sin(angle + Math.PI / 6.5));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPillLabel(
  ctx: CanvasRenderingContext2D,
  center: Pt,
  text: string,
  color: string,
  fontSize: number,
): void {
  ctx.save();
  ctx.font = `700 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
  const metrics = ctx.measureText(text);
  const padX = Math.max(8, fontSize * 0.55);
  const padY = Math.max(4, fontSize * 0.3);
  const w = metrics.width + padX * 2;
  const h = fontSize + padY * 2;
  const x = center.x - w / 2;
  const y = center.y - h / 2;
  const r = Math.min(8, h / 2);

  ctx.fillStyle = "rgba(10, 14, 22, 0.88)";
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, fontSize * 0.1);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#f8fafc";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, center.x, center.y + 0.5);
  ctx.restore();
}

function drawScene(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  objects: EditorObj[],
  unit: MeasureUnit,
  calibration: Calibration | null,
  selectedId: string | null,
  viewScale: number,
  draftCalLine: { p1: Pt; p2: Pt } | null,
  draftAnglePts: Pt[],
  hoverPt: Pt | null,
): void {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  // Scale typography proportionally to image resolution so 4K photos stay legible
  const baseScale = Math.max(1, Math.min(2.6, Math.max(w, h) / 1100));

  // Pass 1: Blur / Pixelate rectangles first so annotations can sit cleanly above them
  for (const obj of objects) {
    if (obj.type !== "blur") continue;
    const rx = Math.max(0, Math.round(Math.min(obj.x, obj.x + obj.w)));
    const ry = Math.max(0, Math.round(Math.min(obj.y, obj.y + obj.h)));
    const rw = Math.min(w - rx, Math.round(Math.abs(obj.w)));
    const rh = Math.min(h - ry, Math.round(Math.abs(obj.h)));
    if (rw < 4 || rh < 4) continue;
    const block = Math.max(6, Math.round(obj.blockSize * baseScale));
    const smallW = Math.max(1, Math.ceil(rw / block));
    const smallH = Math.max(1, Math.ceil(rh / block));

    const off = document.createElement("canvas");
    off.width = smallW;
    off.height = smallH;
    const offCtx = off.getContext("2d");
    if (offCtx) {
      offCtx.imageSmoothingEnabled = true;
      offCtx.drawImage(img, rx, ry, rw, rh, 0, 0, smallW, smallH);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(off, 0, 0, smallW, smallH, rx, ry, rw, rh);
      ctx.restore();
    }
    if (selectedId === obj.id) {
      ctx.save();
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = Math.max(1.5, 2 / viewScale);
      ctx.setLineDash([6 / viewScale, 4 / viewScale]);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.restore();
    }
  }

  // Pass 2: Magnifier Loupes
  for (const obj of objects) {
    if (obj.type !== "loupe") continue;
    const sw = obj.strokeWidth * baseScale;
    const reticleR = Math.max(14, obj.radius / obj.zoom);

    // Connector line between reticle rim and loupe rim
    const ang = Math.atan2(obj.loupe.y - obj.source.y, obj.loupe.x - obj.source.x);
    const totalD = dist(obj.source, obj.loupe);
    if (totalD > reticleR + obj.radius + 4) {
      const sx = obj.source.x + Math.cos(ang) * reticleR;
      const sy = obj.source.y + Math.sin(ang) * reticleR;
      const ex = obj.loupe.x - Math.cos(ang) * obj.radius;
      const ey = obj.loupe.y - Math.sin(ang) * obj.radius;
      ctx.save();
      ctx.strokeStyle = obj.color;
      ctx.lineWidth = Math.max(1.5, sw * 0.7);
      ctx.setLineDash([6 * baseScale, 4 * baseScale]);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.restore();
    }

    // Source reticle circle
    ctx.save();
    ctx.strokeStyle = obj.color;
    ctx.lineWidth = Math.max(1.5, sw * 0.75);
    ctx.beginPath();
    ctx.arc(obj.source.x, obj.source.y, reticleR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Magnified circular loupe
    ctx.save();
    ctx.beginPath();
    ctx.arc(obj.loupe.x, obj.loupe.y, obj.radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = "#0a0e16";
    ctx.fillRect(obj.loupe.x - obj.radius, obj.loupe.y - obj.radius, obj.radius * 2, obj.radius * 2);

    const srcHalf = obj.radius / obj.zoom;
    ctx.drawImage(
      img,
      obj.source.x - srcHalf,
      obj.source.y - srcHalf,
      srcHalf * 2,
      srcHalf * 2,
      obj.loupe.x - obj.radius,
      obj.loupe.y - obj.radius,
      obj.radius * 2,
      obj.radius * 2,
    );

    // Subtle precision crosshair inside loupe
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(obj.loupe.x - 10, obj.loupe.y);
    ctx.lineTo(obj.loupe.x + 10, obj.loupe.y);
    ctx.moveTo(obj.loupe.x, obj.loupe.y - 10);
    ctx.lineTo(obj.loupe.x, obj.loupe.y + 10);
    ctx.stroke();
    ctx.restore();

    // Outer rim + shadow
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.55)";
    ctx.shadowBlur = 12 * baseScale;
    ctx.strokeStyle = obj.color;
    ctx.lineWidth = Math.max(2.5, sw);
    ctx.beginPath();
    ctx.arc(obj.loupe.x, obj.loupe.y, obj.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Zoom pill badge at bottom rim
    drawPillLabel(
      ctx,
      { x: obj.loupe.x, y: obj.loupe.y + obj.radius },
      `${obj.zoom}x`,
      obj.color,
      Math.round(11 * baseScale),
    );
  }

  // Pass 3: Vector Technical Annotations
  for (const obj of objects) {
    if (obj.type === "blur" || obj.type === "loupe") continue;
    const sw = obj.strokeWidth * baseScale;
    const headSize = Math.max(10, sw * 3.8);
    const fontSize = Math.round(13 * baseScale);

    if (obj.type === "dimension") {
      const ang = Math.atan2(obj.p2.y - obj.p1.y, obj.p2.x - obj.p1.x);
      const perpX = -Math.sin(ang);
      const perpY = Math.cos(ang);
      const tickHalf = Math.max(10, sw * 3.2);

      ctx.save();
      ctx.strokeStyle = obj.color;
      ctx.lineWidth = sw;
      ctx.lineCap = "round";

      // Main line
      ctx.beginPath();
      ctx.moveTo(obj.p1.x, obj.p1.y);
      ctx.lineTo(obj.p2.x, obj.p2.y);
      ctx.stroke();

      // Perpendicular end-ticks
      ctx.beginPath();
      ctx.moveTo(obj.p1.x - perpX * tickHalf, obj.p1.y - perpY * tickHalf);
      ctx.lineTo(obj.p1.x + perpX * tickHalf, obj.p1.y + perpY * tickHalf);
      ctx.moveTo(obj.p2.x - perpX * tickHalf, obj.p2.y - perpY * tickHalf);
      ctx.lineTo(obj.p2.x + perpX * tickHalf, obj.p2.y + perpY * tickHalf);
      ctx.stroke();
      ctx.restore();

      // Double-headed arrows
      drawArrowHead(ctx, obj.p2, obj.p1, headSize, obj.color);
      drawArrowHead(ctx, obj.p1, obj.p2, headSize, obj.color);

      const label =
        obj.labelOverride && obj.labelOverride.trim()
          ? obj.labelOverride.trim()
          : formatMeasurement(dist(obj.p1, obj.p2), unit, calibration);
      const mid = { x: (obj.p1.x + obj.p2.x) / 2, y: (obj.p1.y + obj.p2.y) / 2 };
      drawPillLabel(ctx, mid, label, obj.color, fontSize);
    } else if (obj.type === "angle") {
      ctx.save();
      ctx.strokeStyle = obj.color;
      ctx.lineWidth = sw;
      ctx.lineCap = "round";

      // Two rays from vertex
      ctx.beginPath();
      ctx.moveTo(obj.vertex.x, obj.vertex.y);
      ctx.lineTo(obj.a.x, obj.a.y);
      ctx.moveTo(obj.vertex.x, obj.vertex.y);
      ctx.lineTo(obj.b.x, obj.b.y);
      ctx.stroke();

      // Angle arc
      const a1 = Math.atan2(obj.a.y - obj.vertex.y, obj.a.x - obj.vertex.x);
      const a2 = Math.atan2(obj.b.y - obj.vertex.y, obj.b.x - obj.vertex.x);
      let diff = a2 - a1;
      while (diff <= -Math.PI) diff += Math.PI * 2;
      while (diff > Math.PI) diff -= Math.PI * 2;

      const arcR = Math.max(24 * baseScale, Math.min(54 * baseScale, Math.min(dist(obj.vertex, obj.a), dist(obj.vertex, obj.b)) * 0.45));
      ctx.beginPath();
      ctx.arc(obj.vertex.x, obj.vertex.y, arcR, a1, a1 + diff, diff < 0);
      ctx.stroke();
      ctx.restore();

      const deg = computeAngleDeg(obj.a, obj.vertex, obj.b);
      const bisector = a1 + diff / 2;
      const labelPt = {
        x: obj.vertex.x + Math.cos(bisector) * (arcR + 22 * baseScale),
        y: obj.vertex.y + Math.sin(bisector) * (arcR + 22 * baseScale),
      };
      drawPillLabel(ctx, labelPt, `${deg.toFixed(1)}°`, obj.color, fontSize);
    } else if (obj.type === "arrow") {
      ctx.save();
      ctx.strokeStyle = obj.color;
      ctx.lineWidth = sw;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(obj.p1.x, obj.p1.y);
      if (obj.style === "curved" && obj.ctrl) {
        ctx.quadraticCurveTo(obj.ctrl.x, obj.ctrl.y, obj.p2.x, obj.p2.y);
      } else {
        ctx.lineTo(obj.p2.x, obj.p2.y);
      }
      ctx.stroke();
      ctx.restore();

      const tipFrom = obj.style === "curved" && obj.ctrl ? obj.ctrl : obj.p1;
      drawArrowHead(ctx, tipFrom, obj.p2, headSize, obj.color);
      if (obj.style === "double") {
        drawArrowHead(ctx, obj.p2, obj.p1, headSize, obj.color);
      }
    } else if (obj.type === "callout") {
      ctx.save();
      ctx.strokeStyle = obj.color;
      ctx.fillStyle = obj.color;
      ctx.lineWidth = sw;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      // Target dot
      ctx.beginPath();
      ctx.arc(obj.target.x, obj.target.y, Math.max(4, sw * 1.4), 0, Math.PI * 2);
      ctx.fill();

      // Bent leader line
      ctx.beginPath();
      ctx.moveTo(obj.target.x, obj.target.y);
      ctx.lineTo(obj.elbow.x, obj.elbow.y);
      ctx.lineTo(obj.box.x, obj.box.y);
      ctx.stroke();

      // Text box anchored at box.x, box.y
      const label = obj.text || "Label";
      ctx.font = `600 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
      const tw = ctx.measureText(label).width;
      const padX = Math.max(10, fontSize * 0.7);
      const padY = Math.max(6, fontSize * 0.45);
      const bw = Math.max(52, tw + padX * 2);
      const bh = fontSize + padY * 2;
      const dir = obj.box.x >= obj.elbow.x ? 1 : -1;
      const bx = dir > 0 ? obj.box.x : obj.box.x - bw;
      const by = obj.box.y - bh / 2;

      ctx.fillStyle = "rgba(10, 14, 22, 0.92)";
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 7 * baseScale);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#f8fafc";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(label, bx + padX, obj.box.y + 0.5);
      ctx.restore();
    } else if (obj.type === "step") {
      const r = Math.max(15, (14 + obj.strokeWidth * 1.2) * baseScale);
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 8 * baseScale;
      ctx.fillStyle = obj.color;
      ctx.beginPath();
      ctx.arc(obj.pos.x, obj.pos.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.strokeStyle = obj.color === "#0f172a" ? "#f8fafc" : "#0b0f17";
      ctx.lineWidth = Math.max(2, 2.2 * baseScale);
      ctx.stroke();

      ctx.fillStyle =
        obj.color === "#f8fafc" || obj.color === "#facc15" || obj.color === "#38bdf8"
          ? "#04131c"
          : "#ffffff";
      ctx.font = `800 ${Math.round(r * 1.05)}px "Segoe UI", system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(obj.label || String(obj.num), obj.pos.x, obj.pos.y + 1);
      ctx.restore();
    }
  }

  // Pass 4: Draft calibration line (while dragging)
  if (draftCalLine) {
    ctx.save();
    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = Math.max(2, 2.5 * baseScale);
    ctx.setLineDash([8 * baseScale, 5 * baseScale]);
    ctx.beginPath();
    ctx.moveTo(draftCalLine.p1.x, draftCalLine.p1.y);
    ctx.lineTo(draftCalLine.p2.x, draftCalLine.p2.y);
    ctx.stroke();
    ctx.restore();
    const mid = {
      x: (draftCalLine.p1.x + draftCalLine.p2.x) / 2,
      y: (draftCalLine.p1.y + draftCalLine.p2.y) / 2,
    };
    drawPillLabel(ctx, mid, `${Math.round(dist(draftCalLine.p1, draftCalLine.p2))} px`, "#facc15", Math.round(13 * baseScale));
  }

  // Pass 5: Draft 3-point angle preview
  if (draftAnglePts.length > 0) {
    ctx.save();
    ctx.strokeStyle = "#38bdf8";
    ctx.fillStyle = "#38bdf8";
    ctx.lineWidth = Math.max(2, 2.2 * baseScale);
    ctx.setLineDash([6 * baseScale, 4 * baseScale]);
    for (const pt of draftAnglePts) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 5 * baseScale, 0, Math.PI * 2);
      ctx.fill();
    }
    if (draftAnglePts.length === 1 && hoverPt) {
      ctx.beginPath();
      ctx.moveTo(draftAnglePts[0].x, draftAnglePts[0].y);
      ctx.lineTo(hoverPt.x, hoverPt.y);
      ctx.stroke();
    } else if (draftAnglePts.length === 2) {
      ctx.beginPath();
      ctx.moveTo(draftAnglePts[1].x, draftAnglePts[1].y);
      ctx.lineTo(draftAnglePts[0].x, draftAnglePts[0].y);
      if (hoverPt) {
        ctx.moveTo(draftAnglePts[1].x, draftAnglePts[1].y);
        ctx.lineTo(hoverPt.x, hoverPt.y);
      }
      ctx.stroke();
      if (hoverPt) {
        const deg = computeAngleDeg(draftAnglePts[0], draftAnglePts[1], hoverPt);
        drawPillLabel(ctx, { x: draftAnglePts[1].x, y: draftAnglePts[1].y - 24 * baseScale }, `${deg.toFixed(1)}°`, "#38bdf8", Math.round(12 * baseScale));
      }
    }
    ctx.restore();
  }

  // Pass 6: Selection handles (interactive UI only)
  if (selectedId) {
    const sel = objects.find((o) => o.id === selectedId);
    if (sel) {
      const hr = Math.max(5.5, 6.5 / Math.max(0.25, viewScale));
      ctx.save();
      for (const hnd of getHandles(sel)) {
        ctx.fillStyle = "#38bdf8";
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = Math.max(1.5, 2 / Math.max(0.25, viewScale));
        ctx.beginPath();
        ctx.arc(hnd.pt.x, hnd.pt.y, hr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}

export function PhotoEditor({ imageDataUrl, filename, onClose, onToast }: PhotoEditorProps) {
  const [tool, setTool] = useState<EditorTool>("select");
  const [color, setColor] = useState<string>("#38bdf8");
  const [strokeWidth, setStrokeWidth] = useState<number>(3);
  const [unit, setUnit] = useState<MeasureUnit>("px");
  const [arrowStyle, setArrowStyle] = useState<ArrowStyle>("straight");
  const [loupeZoom, setLoupeZoom] = useState<number>(3);
  const [exportFormat, setExportFormat] = useState<"png" | "jpeg">("png");

  // Immutable undo/redo history
  const [past, setPast] = useState<EditorStateSnapshot[]>([]);
  const [present, setPresent] = useState<EditorStateSnapshot>({ objects: [], calibration: null });
  const [future, setFuture] = useState<EditorStateSnapshot[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Viewport state
  const [viewScale, setViewScale] = useState<number>(1);
  const [viewOffset, setViewOffset] = useState<Pt>({ x: 0, y: 0 });
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);
  const [exporting, setExporting] = useState(false);

  // Calibration prompt state
  const [pendingCalPx, setPendingCalPx] = useState<number | null>(null);
  const [calInputVal, setCalInputVal] = useState<string>("50");
  const [calInputUnit, setCalInputUnit] = useState<Exclude<MeasureUnit, "px">>("mm");

  // Inline label editor state (double-click to edit)
  const [editingLabel, setEditingLabel] = useState<{ id: string; value: string; hint: string } | null>(null);

  // Draft tool states
  const [draftCalLine, setDraftCalLine] = useState<{ p1: Pt; p2: Pt } | null>(null);
  const [draftAnglePts, setDraftAnglePts] = useState<Pt[]>([]);
  const [hoverPt, setHoverPt] = useState<Pt | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  const dragRef = useRef<
    | null
    | { mode: "pan"; startClient: Pt; startOffset: Pt }
    | { mode: "create"; objId: string; origin: Pt; baseSnapshot: EditorStateSnapshot }
    | { mode: "calibrate"; p1: Pt }
    | { mode: "move"; objId: string; lastPt: Pt; baseSnapshot: EditorStateSnapshot; moved: boolean }
    | { mode: "handle"; objId: string; handleKey: string; baseSnapshot: EditorStateSnapshot; moved: boolean }
  >(null);

  const commitState = useCallback((next: EditorStateSnapshot, pushUndo = true) => {
    setPresent((curr) => {
      if (pushUndo) {
        setPast((p) => [...p.slice(-49), curr]);
        setFuture([]);
      }
      return next;
    });
  }, []);

  const undo = useCallback(() => {
    setPast((p) => {
      if (p.length === 0) return p;
      const prev = p[p.length - 1];
      setFuture((f) => [present, ...f.slice(0, 49)]);
      setPresent(prev);
      setSelectedId(null);
      return p.slice(0, -1);
    });
  }, [present]);

  const redo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const next = f[0];
      setPast((p) => [...p.slice(-49), present]);
      setPresent(next);
      setSelectedId(null);
      return f.slice(1);
    });
  }, [present]);

  const deleteSelected = useCallback(() => {
    if (!selectedId) return;
    commitState({
      ...present,
      objects: present.objects.filter((o) => o.id !== selectedId),
    });
    setSelectedId(null);
  }, [selectedId, present, commitState]);

  // Load image via managed Blob URL so memory is cleanly reclaimed on unmount / image change
  useEffect(() => {
    let active = true;
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    imgRef.current = null;
    setImgSize(null);
    setPast([]);
    setFuture([]);
    setPresent({ objects: [], calibration: null });
    setSelectedId(null);
    setDraftAnglePts([]);
    setDraftCalLine(null);
    setPendingCalPx(null);
    setEditingLabel(null);

    if (!imageDataUrl) return;

    void fetch(imageDataUrl)
      .then((r) => r.blob())
      .then((blob) => {
        if (!active) return;
        const objUrl = URL.createObjectURL(blob);
        blobUrlRef.current = objUrl;
        const img = new Image();
        img.onload = () => {
          if (!active) return;
          imgRef.current = img;
          setImgSize({ w: img.naturalWidth, h: img.naturalHeight });
          // Fit image cleanly inside the stage
          const stage = stageRef.current;
          if (stage) {
            const rect = stage.getBoundingClientRect();
            const fit = Math.min(
              1,
              (rect.width - 36) / Math.max(1, img.naturalWidth),
              (rect.height - 36) / Math.max(1, img.naturalHeight),
            );
            setViewScale(Math.max(0.15, +fit.toFixed(3)));
            setViewOffset({ x: 0, y: 0 });
          }
        };
        img.src = objUrl;
      })
      .catch(() => {
        // ignore decode error
      });

    return () => {
      active = false;
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
      imgRef.current = null;
    };
  }, [imageDataUrl]);

  // Redraw canvas whenever scene changes
  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img || !imgSize) return;
    if (canvas.width !== imgSize.w || canvas.height !== imgSize.h) {
      canvas.width = imgSize.w;
      canvas.height = imgSize.h;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    drawScene(
      ctx,
      img,
      present.objects,
      unit,
      present.calibration,
      selectedId,
      viewScale,
      draftCalLine,
      draftAnglePts,
      hoverPt,
    );
  }, [imgSize, present, unit, selectedId, viewScale, draftCalLine, draftAnglePts, hoverPt]);

  // Keyboard shortcuts (Ctrl+Z, Ctrl+Y, Delete/Backspace, Esc)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedId) {
          e.preventDefault();
          deleteSelected();
        }
      } else if (e.key === "Escape") {
        if (editingLabel) {
          setEditingLabel(null);
        } else if (pendingCalPx !== null) {
          setPendingCalPx(null);
          setDraftCalLine(null);
        } else if (draftAnglePts.length > 0) {
          setDraftAnglePts([]);
        } else if (selectedId) {
          setSelectedId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [undo, redo, selectedId, deleteSelected, editingLabel, pendingCalPx, draftAnglePts.length, onClose]);

  const screenToImage = useCallback(
    (clientX: number, clientY: number): Pt | null => {
      const canvas = canvasRef.current;
      if (!canvas || !imgSize) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return {
        x: ((clientX - rect.left) / rect.width) * imgSize.w,
        y: ((clientY - rect.top) / rect.height) * imgSize.h,
      };
    },
    [imgSize],
  );

  const nextStepNumber = useMemo(() => {
    let maxNum = 0;
    for (const o of present.objects) {
      if (o.type === "step" && o.num > maxNum) maxNum = o.num;
    }
    return maxNum + 1;
  }, [present.objects]);

  const handlePointerDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!imgSize) return;
    const pt = screenToImage(e.clientX, e.clientY);
    if (!pt) return;

    // Middle-click or Space-drag pans canvas
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      e.preventDefault();
      dragRef.current = { mode: "pan", startClient: { x: e.clientX, y: e.clientY }, startOffset: viewOffset };
      return;
    }
    if (e.button !== 0) return;

    const tol = Math.max(8, 10 / Math.max(0.25, viewScale));

    // Select / Move / Drag Endpoints
    if (tool === "select") {
      if (selectedId) {
        const sel = present.objects.find((o) => o.id === selectedId);
        if (sel) {
          for (const hnd of getHandles(sel)) {
            if (dist(pt, hnd.pt) <= tol + 4) {
              dragRef.current = {
                mode: "handle",
                objId: sel.id,
                handleKey: hnd.key,
                baseSnapshot: present,
                moved: false,
              };
              return;
            }
          }
        }
      }
      // Hit-test topmost object
      for (let i = present.objects.length - 1; i >= 0; i--) {
        const obj = present.objects[i];
        if (hitTestObject(pt, obj, tol)) {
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

    // Calibrate Scale tool
    if (tool === "calibrate") {
      setDraftCalLine({ p1: pt, p2: pt });
      dragRef.current = { mode: "calibrate", p1: pt };
      return;
    }

    // 3-Point Angle / Protractor tool (Point A -> Vertex -> Point B)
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
          color,
          strokeWidth,
        };
        commitState({ ...present, objects: [...present.objects, newAngle] });
        setSelectedId(newAngle.id);
        setDraftAnglePts([]);
      }
      return;
    }

    // Numbered Step badge (single-click auto-incrementing)
    if (tool === "step") {
      const newStep: StepObj = {
        id: uid(),
        type: "step",
        pos: pt,
        num: nextStepNumber,
        color,
        strokeWidth,
      };
      commitState({ ...present, objects: [...present.objects, newStep] });
      setSelectedId(newStep.id);
      return;
    }

    // Drag-created objects: dimension, arrow, callout, loupe, blur
    const id = uid();
    let created: EditorObj;
    if (tool === "dimension") {
      created = { id, type: "dimension", p1: pt, p2: pt, color, strokeWidth };
    } else if (tool === "arrow") {
      created = {
        id,
        type: "arrow",
        style: arrowStyle,
        p1: pt,
        p2: pt,
        ctrl: arrowStyle === "curved" ? pt : undefined,
        color,
        strokeWidth,
      };
    } else if (tool === "callout") {
      created = {
        id,
        type: "callout",
        target: pt,
        elbow: { x: pt.x + 40, y: pt.y - 40 },
        box: { x: pt.x + 80, y: pt.y - 40 },
        text: "Part label",
        color,
        strokeWidth,
      };
    } else if (tool === "loupe") {
      created = {
        id,
        type: "loupe",
        source: pt,
        loupe: { x: pt.x + 110, y: pt.y - 90 },
        radius: Math.max(55, Math.min(110, Math.round(Math.min(imgSize.w, imgSize.h) * 0.12))),
        zoom: loupeZoom,
        color,
        strokeWidth,
      };
    } else {
      created = { id, type: "blur", x: pt.x, y: pt.y, w: 1, h: 1, blockSize: 12, color, strokeWidth };
    }

    dragRef.current = { mode: "create", objId: id, origin: pt, baseSnapshot: present };
    setPresent({ ...present, objects: [...present.objects, created] });
    setSelectedId(id);
  };

  const handlePointerMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pt = screenToImage(e.clientX, e.clientY);
    if (pt) setHoverPt(pt);

    const drag = dragRef.current;
    if (!drag) return;

    if (drag.mode === "pan") {
      setViewOffset({
        x: drag.startOffset.x + (e.clientX - drag.startClient.x),
        y: drag.startOffset.y + (e.clientY - drag.startClient.y),
      });
      return;
    }

    if (!pt) return;

    if (drag.mode === "calibrate") {
      const end = e.shiftKey ? snap45(drag.p1, pt) : pt;
      setDraftCalLine({ p1: drag.p1, p2: end });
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
          o.id === drag.objId ? updateHandle(o, drag.handleKey, pt, e.shiftKey) : o,
        ),
      }));
      return;
    }

    if (drag.mode === "create") {
      const snapped = e.shiftKey ? snap45(drag.origin, pt) : pt;
      setPresent((curr) => ({
        ...curr,
        objects: curr.objects.map((o) => {
          if (o.id !== drag.objId) return o;
          if (o.type === "dimension") {
            return { ...o, p2: snapped };
          }
          if (o.type === "arrow") {
            if (o.style === "curved") {
              const midX = (o.p1.x + snapped.x) / 2;
              const midY = (o.p1.y + snapped.y) / 2;
              const dx = snapped.x - o.p1.x;
              const dy = snapped.y - o.p1.y;
              return {
                ...o,
                p2: snapped,
                ctrl: { x: midX - dy * 0.22, y: midY + dx * 0.22 },
              };
            }
            return { ...o, p2: snapped };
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

    if (drag.mode === "calibrate") {
      if (draftCalLine && dist(draftCalLine.p1, draftCalLine.p2) >= 8) {
        setPendingCalPx(dist(draftCalLine.p1, draftCalLine.p2));
      } else {
        setDraftCalLine(null);
      }
      return;
    }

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
        (created.type === "dimension" && dist(created.p1, created.p2) < 6) ||
        (created.type === "arrow" && dist(created.p1, created.p2) < 6) ||
        (created.type === "blur" && (Math.abs(created.w) < 6 || Math.abs(created.h) < 6));
      if (tooSmall) {
        setPresent(drag.baseSnapshot);
        setSelectedId(null);
        return;
      }
      setPast((p) => [...p.slice(-49), drag.baseSnapshot]);
      setFuture([]);
      if (created.type === "callout") {
        setEditingLabel({ id: created.id, value: created.text, hint: "Callout label" });
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pt = screenToImage(e.clientX, e.clientY);
    if (!pt) return;
    const tol = Math.max(10, 12 / Math.max(0.25, viewScale));
    for (let i = present.objects.length - 1; i >= 0; i--) {
      const obj = present.objects[i];
      if (!hitTestObject(pt, obj, tol)) continue;
      if (obj.type === "callout") {
        setSelectedId(obj.id);
        setEditingLabel({ id: obj.id, value: obj.text, hint: "Callout text" });
        return;
      }
      if (obj.type === "dimension") {
        setSelectedId(obj.id);
        setEditingLabel({
          id: obj.id,
          value: obj.labelOverride || "",
          hint: "Custom label (leave blank for auto-measurement)",
        });
        return;
      }
      if (obj.type === "step") {
        setSelectedId(obj.id);
        setEditingLabel({ id: obj.id, value: obj.label || String(obj.num), hint: "Step badge text" });
        return;
      }
    }
  };

  const applyCalibration = () => {
    const num = parseFloat(calInputVal);
    if (!pendingCalPx || !Number.isFinite(num) || num <= 0) {
      onToast("Enter a valid positive length");
      return;
    }
    const mm = num * MM_PER_UNIT[calInputUnit];
    const pixelsPerMm = pendingCalPx / mm;
    commitState({ ...present, calibration: { pixelsPerMm } });
    setUnit(calInputUnit);
    setPendingCalPx(null);
    setDraftCalLine(null);
    setTool("dimension");
    onToast(`Calibrated: ${num} ${calInputUnit} ✓`);
  };

  const applyLabelEdit = () => {
    if (!editingLabel) return;
    const val = editingLabel.value.trim();
    commitState({
      ...present,
      objects: present.objects.map((o) => {
        if (o.id !== editingLabel.id) return o;
        if (o.type === "callout") return { ...o, text: val || "Label" };
        if (o.type === "dimension") return { ...o, labelOverride: val || undefined };
        if (o.type === "step") return { ...o, label: val || String(o.num) };
        return o;
      }),
    });
    setEditingLabel(null);
  };

  // Update selected object's color/stroke/loupeZoom when tweaked in toolbar
  const handleColorPick = (nextColor: string) => {
    setColor(nextColor);
    if (selectedId) {
      commitState({
        ...present,
        objects: present.objects.map((o) => (o.id === selectedId ? { ...o, color: nextColor } : o)),
      });
    }
  };

  const handleStrokeChange = (nextW: number) => {
    setStrokeWidth(nextW);
    if (selectedId) {
      setPresent((curr) => ({
        ...curr,
        objects: curr.objects.map((o) => (o.id === selectedId ? { ...o, strokeWidth: nextW } : o)),
      }));
    }
  };

  const handleLoupeZoomPick = (z: number) => {
    setLoupeZoom(z);
    if (selectedId) {
      commitState({
        ...present,
        objects: present.objects.map((o) =>
          o.id === selectedId && o.type === "loupe" ? { ...o, zoom: z } : o,
        ),
      });
    }
  };

  const renderFlattenedDataUrl = useCallback(
    (fmt: "png" | "jpeg"): string | null => {
      const img = imgRef.current;
      if (!img || !imgSize) return null;
      const off = document.createElement("canvas");
      off.width = imgSize.w;
      off.height = imgSize.h;
      const ctx = off.getContext("2d");
      if (!ctx) return null;
      drawScene(ctx, img, present.objects, unit, present.calibration, null, 1, null, [], null);
      return off.toDataURL(fmt === "jpeg" ? "image/jpeg" : "image/png", 0.92);
    },
    [imgSize, present, unit],
  );

  const handleExportCopy = async () => {
    setExporting(true);
    try {
      const dataUrl = renderFlattenedDataUrl("png");
      if (!dataUrl) return;
      const res = await window.clipdrop.copyImageDataUrl(dataUrl);
      onToast(res.ok ? "Flattened image copied to clipboard ✓" : res.error || "Copy failed");
    } finally {
      setExporting(false);
    }
  };

  const handleExportSave = async () => {
    setExporting(true);
    try {
      const dataUrl = renderFlattenedDataUrl(exportFormat);
      if (!dataUrl) return;
      const res = await window.clipdrop.saveImageDataUrl(dataUrl, filename, exportFormat);
      if (res.ok) onToast("Saved edited image ✓");
      else if (!res.canceled) onToast(res.error || "Save failed");
    } finally {
      setExporting(false);
    }
  };

  const handleExportSend = async () => {
    setExporting(true);
    try {
      const dataUrl = renderFlattenedDataUrl(exportFormat);
      if (!dataUrl) return;
      const ext = exportFormat === "jpeg" ? "jpg" : "png";
      const base = (filename || "annotated").replace(/\.[^.]+$/, "");
      const res = await window.clipdrop.sendImageDataUrl(
        dataUrl,
        `${base}-annotated.${ext}`,
        exportFormat === "jpeg" ? "image/jpeg" : "image/png",
      );
      onToast(res.ok ? "Sent annotated image to devices ✓" : res.error || "Send failed");
    } finally {
      setExporting(false);
    }
  };

  const toolItems: Array<{ id: EditorTool; label: string; icon: React.ReactNode }> = [
    {
      id: "select",
      label: "Select / Move",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 4l7.07 17 2.51-7.39L21 11.07z" />
        </svg>
      ),
    },
    {
      id: "calibrate",
      label: "Calibrate Scale",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z" />
          <path d="m14.5 12.5 2-2" />
          <path d="m11.5 9.5 2-2" />
          <path d="m8.5 6.5 2-2" />
          <path d="m17.5 15.5 2-2" />
        </svg>
      ),
    },
    {
      id: "dimension",
      label: "CAD Dimension (Shift snaps 45°)",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="3" y1="6" x2="3" y2="18" />
          <line x1="21" y1="6" x2="21" y2="18" />
          <line x1="6" y1="12" x2="18" y2="12" />
          <polyline points="9 9 6 12 9 15" />
          <polyline points="15 9 18 12 15 15" />
        </svg>
      ),
    },
    {
      id: "angle",
      label: "Angle / Protractor (3-point)",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 19h16" />
          <path d="M4 19L16 5" />
          <path d="M11 19a7 7 0 0 0-2.5-5.4" />
        </svg>
      ),
    },
    {
      id: "arrow",
      label: "Smart Arrow (Shift snaps 45°)",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="5" y1="19" x2="19" y2="5" />
          <polyline points="10 5 19 5 19 14" />
        </svg>
      ),
    },
    {
      id: "callout",
      label: "Leader Callout",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="4" cy="18" r="2" />
          <polyline points="5.5 16.5 10 9 13 9" />
          <rect x="13" y="5" width="8" height="8" rx="1.5" />
        </svg>
      ),
    },
    {
      id: "step",
      label: "Numbered Step (1, 2, 3…)",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M10.5 9.5 12 8v8" />
          <line x1="10" y1="16" x2="14" y2="16" />
        </svg>
      ),
    },
    {
      id: "loupe",
      label: "Magnifier Loupe",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="11" cy="11" r="7" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
          <line x1="11" y1="8" x2="11" y2="14" />
          <line x1="8" y1="11" x2="14" y2="11" />
        </svg>
      ),
    },
    {
      id: "blur",
      label: "Quick Blur / Pixelate",
      icon: (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <line x1="9" y1="3" x2="9" y2="21" />
          <line x1="15" y1="3" x2="15" y2="21" />
          <line x1="3" y1="9" x2="21" y2="9" />
          <line x1="3" y1="15" x2="21" y2="15" />
        </svg>
      ),
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      {/* Primary Tool Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 6,
          padding: "7px 12px",
          background: "#0f1420",
          borderBottom: "1px solid #252f44",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
          <button className="btn btn-secondary" onClick={onClose} title="Exit Editor (Esc)">
            ← Viewer
          </button>
          <span style={{ width: 1, height: 20, background: "#252f44", margin: "0 4px" }} />
          {toolItems.map((t) => {
            const active = tool === t.id;
            return (
              <button
                key={t.id}
                type="button"
                className={`btn ${active ? "btn-primary" : "btn-secondary"}`}
                style={{ padding: "5px 8px", display: "inline-flex", alignItems: "center", gap: 5 }}
                onClick={() => {
                  setTool(t.id);
                  setDraftAnglePts([]);
                }}
                title={t.label}
              >
                {t.icon}
              </button>
            );
          })}
          <span style={{ width: 1, height: 20, background: "#252f44", margin: "0 4px" }} />
          <button
            className="btn btn-secondary"
            onClick={undo}
            disabled={past.length === 0}
            title="Undo (Ctrl+Z)"
            style={{ padding: "5px 8px" }}
          >
            ↶
          </button>
          <button
            className="btn btn-secondary"
            onClick={redo}
            disabled={future.length === 0}
            title="Redo (Ctrl+Y)"
            style={{ padding: "5px 8px" }}
          >
            ↷
          </button>
          {selectedId && (
            <button
              className="btn btn-danger"
              onClick={deleteSelected}
              title="Delete Selected (Del)"
              style={{ padding: "5px 8px" }}
            >
              Delete
            </button>
          )}
        </div>

        {/* Export Actions */}
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <select
            className="input"
            value={exportFormat}
            onChange={(e) => setExportFormat(e.target.value as "png" | "jpeg")}
            style={{ width: "auto", padding: "4px 7px", fontSize: 11.5 }}
            title="Export format"
          >
            <option value="png">PNG</option>
            <option value="jpeg">JPEG</option>
          </select>
          <button className="btn btn-primary" disabled={exporting} onClick={() => void handleExportCopy()}>
            Copy
          </button>
          <button className="btn btn-secondary" disabled={exporting} onClick={() => void handleExportSave()}>
            Save As…
          </button>
          <button className="btn btn-secondary" disabled={exporting} onClick={() => void handleExportSend()}>
            Send
          </button>
        </div>
      </div>

      {/* Secondary Style & Options Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
          padding: "6px 12px",
          background: "#121826",
          borderBottom: "1px solid #252f44",
          fontSize: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {/* Color Swatches */}
          <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
            {COLOR_SWATCHES.map((sw) => (
              <button
                key={sw.value}
                type="button"
                onClick={() => handleColorPick(sw.value)}
                title={sw.name}
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: "50%",
                  background: sw.value,
                  border: color === sw.value ? "2px solid #38bdf8" : "1.5px solid #475569",
                  boxShadow: color === sw.value ? "0 0 0 2px rgba(56,189,248,0.35)" : "none",
                  cursor: "pointer",
                  padding: 0,
                }}
              />
            ))}
          </div>

          {/* Stroke Width Slider */}
          <label style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "#94a3b8" }}>
            <span>Stroke {strokeWidth}px</span>
            <input
              type="range"
              min={1}
              max={10}
              value={strokeWidth}
              onChange={(e) => handleStrokeChange(Number(e.target.value))}
              style={{ width: 68, accentColor: "#38bdf8" }}
            />
          </label>

          {/* Unit Selector */}
          <label style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "#94a3b8" }}>
            <span>Unit</span>
            <select
              className="input"
              value={unit}
              onChange={(e) => setUnit(e.target.value as MeasureUnit)}
              style={{ width: "auto", padding: "3px 7px", fontSize: 11.5 }}
            >
              <option value="px">px</option>
              <option value="mm">mm</option>
              <option value="cm">cm</option>
              <option value="in">in</option>
            </select>
          </label>

          {/* Contextual Tool Sub-Options */}
          {tool === "arrow" && (
            <div style={{ display: "inline-flex", gap: 4 }}>
              {(["straight", "curved", "double"] as ArrowStyle[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`btn ${arrowStyle === st ? "btn-primary" : "btn-secondary"}`}
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  onClick={() => setArrowStyle(st)}
                >
                  {st === "straight" ? "Straight →" : st === "curved" ? "Curved ↪" : "Double ↔"}
                </button>
              ))}
            </div>
          )}

          {(tool === "loupe" ||
            (selectedId && present.objects.find((o) => o.id === selectedId)?.type === "loupe")) && (
            <div style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
              <span style={{ color: "#94a3b8" }}>Loupe</span>
              {[2, 3, 4].map((z) => (
                <button
                  key={z}
                  type="button"
                  className={`btn ${loupeZoom === z ? "btn-primary" : "btn-secondary"}`}
                  style={{ padding: "3px 7px", fontSize: 11 }}
                  onClick={() => handleLoupeZoomPick(z)}
                >
                  {z}x
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Calibration Status & Zoom */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {present.calibration ? (
            <span className="pill pill-green">
              Scale: {(present.calibration.pixelsPerMm * MM_PER_UNIT[unit === "px" ? "mm" : unit]).toFixed(1)} px/{unit === "px" ? "mm" : unit}
            </span>
          ) : (
            <span className="pill pill-slate">Uncalibrated (px)</span>
          )}
          <button
            className="btn btn-secondary"
            style={{ padding: "3px 7px", fontSize: 11 }}
            onClick={() => setViewScale((s) => Math.max(0.15, +(s - 0.15).toFixed(2)))}
          >
            −
          </button>
          <span style={{ minWidth: 38, textAlign: "center", color: "#cbd5e1" }}>
            {Math.round(viewScale * 100)}%
          </span>
          <button
            className="btn btn-secondary"
            style={{ padding: "3px 7px", fontSize: 11 }}
            onClick={() => setViewScale((s) => Math.min(4, +(s + 0.15).toFixed(2)))}
          >
            +
          </button>
        </div>
      </div>

      {/* Inline Calibration Bar */}
      {pendingCalPx !== null && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            padding: "8px 12px",
            background: "rgba(250, 204, 21, 0.12)",
            borderBottom: "1px solid rgba(250, 204, 21, 0.4)",
            fontSize: 12.5,
          }}
        >
          <span style={{ color: "#fde047", fontWeight: 600 }}>
            Measured {Math.round(pendingCalPx)} px — enter known length:
          </span>
          <input
            className="input"
            type="number"
            step="any"
            min="0.01"
            value={calInputVal}
            onChange={(e) => setCalInputVal(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && applyCalibration()}
            autoFocus
            style={{ width: 84, padding: "4px 8px" }}
          />
          <select
            className="input"
            value={calInputUnit}
            onChange={(e) => setCalInputUnit(e.target.value as Exclude<MeasureUnit, "px">)}
            style={{ width: "auto", padding: "4px 8px" }}
          >
            <option value="mm">mm</option>
            <option value="cm">cm</option>
            <option value="in">in</option>
          </select>
          <button className="btn btn-primary" onClick={applyCalibration}>
            Apply Scale
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => {
              setPendingCalPx(null);
              setDraftCalLine(null);
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {/* Inline Double-Click Label Editor Bar */}
      {editingLabel && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            padding: "8px 12px",
            background: "rgba(56, 189, 248, 0.12)",
            borderBottom: "1px solid rgba(56, 189, 248, 0.4)",
            fontSize: 12.5,
          }}
        >
          <span style={{ color: "#7dd3fc", fontWeight: 600 }}>{editingLabel.hint}:</span>
          <input
            className="input"
            type="text"
            value={editingLabel.value}
            onChange={(e) => setEditingLabel({ ...editingLabel, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") applyLabelEdit();
              else if (e.key === "Escape") setEditingLabel(null);
            }}
            autoFocus
            style={{ width: 220, padding: "4px 8px" }}
          />
          <button className="btn btn-primary" onClick={applyLabelEdit}>
            Apply
          </button>
          <button className="btn btn-secondary" onClick={() => setEditingLabel(null)}>
            Cancel
          </button>
        </div>
      )}

      {/* Interactive Canvas Stage */}
      <div
        ref={stageRef}
        style={{
          flex: 1,
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#070a11",
          position: "relative",
        }}
        onWheel={(e) => {
          e.preventDefault();
          setViewScale((s) => Math.max(0.15, Math.min(4, +(s + (e.deltaY < 0 ? 0.12 : -0.12)).toFixed(2))));
        }}
      >
        {imgSize ? (
          <canvas
            ref={canvasRef}
            onMouseDown={handlePointerDown}
            onMouseMove={handlePointerMove}
            onMouseUp={handlePointerUp}
            onMouseLeave={handlePointerUp}
            onDoubleClick={handleDoubleClick}
            style={{
              width: imgSize.w * viewScale,
              height: imgSize.h * viewScale,
              transform: `translate(${viewOffset.x}px, ${viewOffset.y}px)`,
              cursor: tool === "select" ? "default" : "crosshair",
              boxShadow: "0 12px 36px rgba(0, 0, 0, 0.65)",
              borderRadius: 4,
            }}
          />
        ) : (
          <div className="muted">Loading high-resolution canvas…</div>
        )}
      </div>

      {/* Editor Status Hint Bar */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          padding: "5px 14px",
          background: "#101520",
          borderTop: "1px solid #252f44",
          fontSize: 11.5,
          color: "#8b98b2",
        }}
      >
        <span>
          {tool === "angle"
            ? draftAnglePts.length === 0
              ? "Angle tool: Click Point A"
              : draftAnglePts.length === 1
                ? "Angle tool: Click Vertex"
                : "Angle tool: Click Point B"
            : tool === "calibrate"
              ? "Calibrate: Drag across a known reference length (hold Shift for 45° snap)"
              : tool === "select"
                ? "Click to select • Drag body or handles • Double-click label to edit • Del to remove"
                : "Drag to draw • Hold Shift to snap 0°/45°/90° • Alt+Drag or Middle-click to pan"}
        </span>
        <span>Ctrl+Z Undo • Ctrl+Y Redo • {present.objects.length} object(s)</span>
      </div>
    </div>
  );
}
