import type {
  AngleObj,
  DimensionObj,
  EditorObj,
  Pt,
  RectBox,
} from "./types";

export interface HandleDescriptor {
  key: string;
  pt: Pt;
}

export function uid(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function snap45(origin: Pt, target: Pt): Pt {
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

export function constrainSquare(origin: Pt, target: Pt): Pt {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return {
    x: origin.x + Math.sign(dx || 1) * side,
    y: origin.y + Math.sign(dy || 1) * side,
  };
}

export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 0.0001) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function normalizeRect(x: number, y: number, w: number, h: number): RectBox {
  return {
    x: w >= 0 ? x : x + w,
    y: h >= 0 ? y : y + h,
    w: Math.abs(w),
    h: Math.abs(h),
  };
}

export function getDimensionLabelCenter(obj: DimensionObj): Pt {
  return {
    x: (obj.p1.x + obj.p2.x) / 2 + obj.labelOffset.x,
    y: (obj.p1.y + obj.p2.y) / 2 + obj.labelOffset.y,
  };
}

export function getAngleArcGeometry(obj: AngleObj, baseScale = 1): {
  a1: number;
  diff: number;
  arcR: number;
  baseLabelPt: Pt;
} {
  const a1 = Math.atan2(obj.a.y - obj.vertex.y, obj.a.x - obj.vertex.x);
  const a2 = Math.atan2(obj.b.y - obj.vertex.y, obj.b.x - obj.vertex.x);
  let diff = a2 - a1;
  while (diff <= -Math.PI) diff += Math.PI * 2;
  while (diff > Math.PI) diff -= Math.PI * 2;
  const arcR = Math.max(
    24 * baseScale,
    Math.min(54 * baseScale, Math.min(dist(obj.vertex, obj.a), dist(obj.vertex, obj.b)) * 0.45),
  );
  const bisector = a1 + diff / 2;
  const baseLabelPt = {
    x: obj.vertex.x + Math.cos(bisector) * (arcR + 22 * baseScale),
    y: obj.vertex.y + Math.sin(bisector) * (arcR + 22 * baseScale),
  };
  return { a1, diff, arcR, baseLabelPt };
}

export function getAngleLabelCenter(obj: AngleObj, baseScale = 1): Pt {
  const { baseLabelPt } = getAngleArcGeometry(obj, baseScale);
  return {
    x: baseLabelPt.x + obj.labelOffset.x,
    y: baseLabelPt.y + obj.labelOffset.y,
  };
}

/**
 * Returns 8 resize handles (nw, n, ne, e, se, s, sw, w) for box-shaped objects,
 * or semantic endpoint/control handles for lines, arrows, callouts, loupes, and CAD measures.
 */
export function getObjectHandles(obj: EditorObj, baseScale = 1): HandleDescriptor[] {
  if (obj.type === "rect" || obj.type === "ellipse" || obj.type === "blur") {
    const r = normalizeRect(obj.x, obj.y, obj.w, obj.h);
    return [
      { key: "nw", pt: { x: r.x, y: r.y } },
      { key: "n", pt: { x: r.x + r.w / 2, y: r.y } },
      { key: "ne", pt: { x: r.x + r.w, y: r.y } },
      { key: "e", pt: { x: r.x + r.w, y: r.y + r.h / 2 } },
      { key: "se", pt: { x: r.x + r.w, y: r.y + r.h } },
      { key: "s", pt: { x: r.x + r.w / 2, y: r.y + r.h } },
      { key: "sw", pt: { x: r.x, y: r.y + r.h } },
      { key: "w", pt: { x: r.x, y: r.y + r.h / 2 } },
    ];
  }
  if (obj.type === "line") {
    return [
      { key: "p1", pt: obj.p1 },
      { key: "p2", pt: obj.p2 },
    ];
  }
  if (obj.type === "dimension") {
    const out: HandleDescriptor[] = [
      { key: "p1", pt: obj.p1 },
      { key: "p2", pt: obj.p2 },
    ];
    if (obj.label.trim().length > 0) {
      out.push({ key: "label", pt: getDimensionLabelCenter(obj) });
    }
    return out;
  }
  if (obj.type === "angle") {
    const out: HandleDescriptor[] = [
      { key: "a", pt: obj.a },
      { key: "vertex", pt: obj.vertex },
      { key: "b", pt: obj.b },
    ];
    if (obj.label.trim().length > 0) {
      out.push({ key: "label", pt: getAngleLabelCenter(obj, baseScale) });
    }
    return out;
  }
  if (obj.type === "arrow") {
    const out: HandleDescriptor[] = [
      { key: "p1", pt: obj.p1 },
      { key: "p2", pt: obj.p2 },
    ];
    if (obj.style !== "elbow") {
      // Every non-elbow arrow exposes a center bend handle (drag to bend, double-click to straighten)
      const bendPt = obj.ctrl || {
        x: (obj.p1.x + obj.p2.x) / 2,
        y: (obj.p1.y + obj.p2.y) / 2,
      };
      out.push({ key: "ctrl", pt: bendPt });
    }
    return out;
  }
  if (obj.type === "callout") {
    return [
      { key: "target", pt: obj.target },
      { key: "elbow", pt: obj.elbow },
      { key: "box", pt: obj.box },
    ];
  }
  if (obj.type === "loupe") {
    return [
      { key: "source", pt: obj.source },
      { key: "loupe", pt: obj.loupe },
      { key: "radius", pt: { x: obj.loupe.x + obj.radius, y: obj.loupe.y } },
    ];
  }
  if (obj.type === "stamp") {
    return [
      { key: "pos", pt: obj.pos },
      { key: "size", pt: { x: obj.pos.x + obj.size, y: obj.pos.y } },
    ];
  }
  if (obj.type === "step" || obj.type === "text") {
    return [{ key: "pos", pt: obj.pos }];
  }
  return [];
}

export function hitTestHandle(
  pt: Pt,
  obj: EditorObj,
  tol: number,
  baseScale = 1,
): string | null {
  for (const h of getObjectHandles(obj, baseScale)) {
    if (dist(pt, h.pt) <= tol) return h.key;
  }
  return null;
}

export function hitTestObject(pt: Pt, obj: EditorObj, tol: number, baseScale = 1): boolean {
  if (obj.type === "pen" || obj.type === "highlighter") {
    const extra = obj.type === "highlighter" ? obj.strokeWidth * 1.4 : obj.strokeWidth * 0.6;
    for (let i = 1; i < obj.points.length; i++) {
      if (distToSegment(pt, obj.points[i - 1], obj.points[i]) <= tol + extra) return true;
    }
    return false;
  }
  if (obj.type === "line") {
    return distToSegment(pt, obj.p1, obj.p2) <= tol + obj.strokeWidth * 0.5;
  }
  if (obj.type === "dimension") {
    if (obj.label.trim().length > 0 && dist(pt, getDimensionLabelCenter(obj)) <= tol * 2.2) return true;
    return distToSegment(pt, obj.p1, obj.p2) <= tol + 4;
  }
  if (obj.type === "angle") {
    if (obj.label.trim().length > 0 && dist(pt, getAngleLabelCenter(obj, baseScale)) <= tol * 2.2) return true;
    return (
      distToSegment(pt, obj.vertex, obj.a) <= tol + 4 ||
      distToSegment(pt, obj.vertex, obj.b) <= tol + 4
    );
  }
  if (obj.type === "arrow") {
    if (obj.style === "elbow") {
      const corner = { x: obj.p2.x, y: obj.p1.y };
      return (
        distToSegment(pt, obj.p1, corner) <= tol + obj.strokeWidth * 0.5 ||
        distToSegment(pt, corner, obj.p2) <= tol + obj.strokeWidth * 0.5
      );
    }
    if (obj.ctrl) {
      let prev = obj.p1;
      for (let i = 1; i <= 16; i++) {
        const t = i / 16;
        const u = 1 - t;
        const cur = {
          x: u * u * obj.p1.x + 2 * u * t * obj.ctrl.x + t * t * obj.p2.x,
          y: u * u * obj.p1.y + 2 * u * t * obj.ctrl.y + t * t * obj.p2.y,
        };
        if (distToSegment(pt, prev, cur) <= tol + obj.strokeWidth * 0.5) return true;
        prev = cur;
      }
      return false;
    }
    return distToSegment(pt, obj.p1, obj.p2) <= tol + obj.strokeWidth * 0.5;
  }
  if (obj.type === "rect" || obj.type === "blur") {
    const r = normalizeRect(obj.x, obj.y, obj.w, obj.h);
    return pt.x >= r.x - tol && pt.x <= r.x + r.w + tol && pt.y >= r.y - tol && pt.y <= r.y + r.h + tol;
  }
  if (obj.type === "ellipse") {
    const r = normalizeRect(obj.x, obj.y, obj.w, obj.h);
    const rx = Math.max(1, r.w / 2);
    const ry = Math.max(1, r.h / 2);
    const cx = r.x + rx;
    const cy = r.y + ry;
    const nx = (pt.x - cx) / (rx + tol);
    const ny = (pt.y - cy) / (ry + tol);
    return nx * nx + ny * ny <= 1;
  }
  if (obj.type === "text") {
    const fs = obj.fontSize || 20;
    const approxW = Math.max(48, obj.text.length * fs * 0.62);
    return (
      pt.x >= obj.pos.x - tol &&
      pt.x <= obj.pos.x + approxW + tol &&
      pt.y >= obj.pos.y - fs - tol &&
      pt.y <= obj.pos.y + tol
    );
  }
  if (obj.type === "callout") {
    const fs = obj.fontSize || 16;
    const approxW = Math.max(84, obj.text.length * fs * 0.6 + 24);
    const left = obj.box.x >= obj.elbow.x ? obj.box.x : obj.box.x - approxW;
    const inBox =
      pt.x >= left - tol &&
      pt.x <= left + approxW + tol &&
      pt.y >= obj.box.y - fs - tol &&
      pt.y <= obj.box.y + fs + tol;
    return (
      inBox ||
      distToSegment(pt, obj.target, obj.elbow) <= tol + 4 ||
      distToSegment(pt, obj.elbow, obj.box) <= tol + 4
    );
  }
  if (obj.type === "step") {
    return dist(pt, obj.pos) <= Math.max(20, tol + 16);
  }
  if (obj.type === "stamp") {
    return dist(pt, obj.pos) <= Math.max(obj.size, tol + 14);
  }
  if (obj.type === "loupe") {
    return (
      dist(pt, obj.loupe) <= obj.radius + tol ||
      dist(pt, obj.source) <= tol * 1.8 ||
      distToSegment(pt, obj.source, obj.loupe) <= tol
    );
  }
  return false;
}

export function translateObject(obj: EditorObj, dx: number, dy: number): EditorObj {
  switch (obj.type) {
    case "pen":
    case "highlighter":
      return { ...obj, points: obj.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
    case "line":
    case "dimension":
      return {
        ...obj,
        p1: { x: obj.p1.x + dx, y: obj.p1.y + dy },
        p2: { x: obj.p2.x + dx, y: obj.p2.y + dy },
      };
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
    case "rect":
    case "ellipse":
    case "blur":
      return { ...obj, x: obj.x + dx, y: obj.y + dy };
    case "text":
    case "step":
    case "stamp":
      return { ...obj, pos: { x: obj.pos.x + dx, y: obj.pos.y + dy } };
    case "callout":
      return {
        ...obj,
        target: { x: obj.target.x + dx, y: obj.target.y + dy },
        elbow: { x: obj.elbow.x + dx, y: obj.elbow.y + dy },
        box: { x: obj.box.x + dx, y: obj.box.y + dy },
      };
    case "loupe":
      return {
        ...obj,
        source: { x: obj.source.x + dx, y: obj.source.y + dy },
        loupe: { x: obj.loupe.x + dx, y: obj.loupe.y + dy },
      };
  }
}

export function updateHandle(
  obj: EditorObj,
  handleKey: string,
  pt: Pt,
  shiftKey: boolean,
  baseScale = 1,
): EditorObj {
  if (obj.type === "rect" || obj.type === "ellipse" || obj.type === "blur") {
    const r = normalizeRect(obj.x, obj.y, obj.w, obj.h);
    let left = r.x;
    let top = r.y;
    let right = r.x + r.w;
    let bottom = r.y + r.h;

    if (handleKey.includes("w")) left = Math.min(right - 8, pt.x);
    if (handleKey.includes("e")) right = Math.max(left + 8, pt.x);
    if (handleKey.includes("n")) top = Math.min(bottom - 8, pt.y);
    if (handleKey.includes("s")) bottom = Math.max(top + 8, pt.y);

    if (shiftKey && handleKey.length === 2) {
      const side = Math.max(right - left, bottom - top);
      if (handleKey.includes("w")) left = right - side;
      else right = left + side;
      if (handleKey.includes("n")) top = bottom - side;
      else bottom = top + side;
    }

    return { ...obj, x: left, y: top, w: right - left, h: bottom - top };
  }
  if (obj.type === "line") {
    if (handleKey === "p1") return { ...obj, p1: shiftKey ? snap45(obj.p2, pt) : pt };
    if (handleKey === "p2") return { ...obj, p2: shiftKey ? snap45(obj.p1, pt) : pt };
    return obj;
  }
  if (obj.type === "dimension") {
    if (handleKey === "p1") return { ...obj, p1: shiftKey ? snap45(obj.p2, pt) : pt };
    if (handleKey === "p2") return { ...obj, p2: shiftKey ? snap45(obj.p1, pt) : pt };
    if (handleKey === "label") {
      const midX = (obj.p1.x + obj.p2.x) / 2;
      const midY = (obj.p1.y + obj.p2.y) / 2;
      return { ...obj, labelOffset: { x: pt.x - midX, y: pt.y - midY } };
    }
    return obj;
  }
  if (obj.type === "angle") {
    if (handleKey === "a") return { ...obj, a: shiftKey ? snap45(obj.vertex, pt) : pt };
    if (handleKey === "b") return { ...obj, b: shiftKey ? snap45(obj.vertex, pt) : pt };
    if (handleKey === "vertex") return { ...obj, vertex: pt };
    if (handleKey === "label") {
      const { baseLabelPt } = getAngleArcGeometry(obj, baseScale);
      return { ...obj, labelOffset: { x: pt.x - baseLabelPt.x, y: pt.y - baseLabelPt.y } };
    }
    return obj;
  }
  if (obj.type === "arrow") {
    if (handleKey === "p1") return { ...obj, p1: shiftKey ? snap45(obj.p2, pt) : pt };
    if (handleKey === "p2") return { ...obj, p2: shiftKey ? snap45(obj.p1, pt) : pt };
    if (handleKey === "ctrl") return { ...obj, ctrl: pt };
    return obj;
  }
  if (obj.type === "callout") {
    if (handleKey === "target") return { ...obj, target: pt };
    if (handleKey === "elbow") return { ...obj, elbow: pt };
    if (handleKey === "box") return { ...obj, box: pt };
    return obj;
  }
  if (obj.type === "loupe") {
    if (handleKey === "source") return { ...obj, source: pt };
    if (handleKey === "loupe") return { ...obj, loupe: pt };
    if (handleKey === "radius") {
      return { ...obj, radius: Math.max(36, Math.min(240, Math.round(dist(obj.loupe, pt)))) };
    }
    return obj;
  }
  if (obj.type === "stamp") {
    if (handleKey === "pos") return { ...obj, pos: pt };
    if (handleKey === "size") {
      return { ...obj, size: Math.max(16, Math.min(120, Math.round(dist(obj.pos, pt)))) };
    }
    return obj;
  }
  if (obj.type === "step" || obj.type === "text") {
    return { ...obj, pos: pt };
  }
  return obj;
}

/**
 * Allows cropping inward OR dragging outward (up to 600px past any edge) to expand the canvas.
 */
export function clampCropOrExpandRect(rect: RectBox, canvasW: number, canvasH: number): RectBox {
  const maxExpand = 600;
  const minSize = 24;
  const x = Math.max(-maxExpand, Math.min(canvasW - minSize, rect.x));
  const y = Math.max(-maxExpand, Math.min(canvasH - minSize, rect.y));
  const maxRight = canvasW + maxExpand;
  const maxBottom = canvasH + maxExpand;
  const w = Math.max(minSize, Math.min(maxRight - x, rect.w));
  const h = Math.max(minSize, Math.min(maxBottom - y, rect.h));
  return { x, y, w, h };
}

export function getCropHandles(rect: RectBox): HandleDescriptor[] {
  return [
    { key: "nw", pt: { x: rect.x, y: rect.y } },
    { key: "n", pt: { x: rect.x + rect.w / 2, y: rect.y } },
    { key: "ne", pt: { x: rect.x + rect.w, y: rect.y } },
    { key: "e", pt: { x: rect.x + rect.w, y: rect.y + rect.h / 2 } },
    { key: "se", pt: { x: rect.x + rect.w, y: rect.y + rect.h } },
    { key: "s", pt: { x: rect.x + rect.w / 2, y: rect.y + rect.h } },
    { key: "sw", pt: { x: rect.x, y: rect.y + rect.h } },
    { key: "w", pt: { x: rect.x, y: rect.y + rect.h / 2 } },
  ];
}
