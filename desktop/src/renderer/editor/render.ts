import {
  getAngleArcGeometry,
  getAngleLabelCenter,
  getCropHandles,
  getDimensionLabelCenter,
  getObjectHandles,
  normalizeRect,
} from "./geometry";
import type {
  BlurObj,
  EditorObj,
  EditorStateSnapshot,
  LineDash,
  Pt,
  RectBox,
} from "./types";

function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || "#38bdf8").replace("#", "").trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return `rgba(56, 189, 248, ${alpha})`;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  if (radius <= 0.5) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function applyDash(ctx: CanvasRenderingContext2D, dash: LineDash | undefined, sw: number): void {
  if (dash === "dashed") {
    ctx.setLineDash([Math.max(8, sw * 3.2), Math.max(6, sw * 2.2)]);
  } else {
    ctx.setLineDash([]);
  }
}

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  tip: Pt,
  from: Pt,
  size: number,
  color: string,
): void {
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  ctx.save();
  ctx.setLineDash([]);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(
    tip.x - size * Math.cos(angle - Math.PI / 6.5),
    tip.y - size * Math.sin(angle - Math.PI / 6.5),
  );
  ctx.lineTo(
    tip.x - size * Math.cos(angle + Math.PI / 6.5),
    tip.y - size * Math.sin(angle + Math.PI / 6.5),
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPillLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  accentColor: string,
  fontSize: number,
  baseScale: number,
): void {
  ctx.save();
  ctx.setLineDash([]);
  ctx.font = `700 ${fontSize}px "Segoe UI", -apple-system, sans-serif`;
  const metrics = ctx.measureText(text);
  const padX = 9 * baseScale;
  const padY = 5 * baseScale;
  const boxW = metrics.width + padX * 2;
  const boxH = fontSize + padY * 2;
  drawRoundedRectPath(ctx, cx - boxW / 2, cy - boxH / 2, boxW, boxH, 6 * baseScale);
  ctx.fillStyle = "rgba(11, 15, 23, 0.90)";
  ctx.fill();
  ctx.lineWidth = Math.max(1.2, 1.5 * baseScale);
  ctx.strokeStyle = accentColor;
  ctx.stroke();
  ctx.fillStyle = "#f8fafc";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, cx, cy + 0.5 * baseScale);
  ctx.restore();
}

/**
 * Destructively renders a Blur, Pixelate, or Solid Blackout redaction region
 * so obscured information cannot be recovered in the exported bitmap.
 */
function renderBlurObject(
  ctx: CanvasRenderingContext2D,
  baseCanvas: HTMLCanvasElement,
  obj: BlurObj,
  offsetX: number,
  offsetY: number,
): void {
  const r = normalizeRect(obj.x + offsetX, obj.y + offsetY, obj.w, obj.h);
  const rx = Math.max(0, Math.floor(r.x));
  const ry = Math.max(0, Math.floor(r.y));
  const rw = Math.min(baseCanvas.width - rx, Math.ceil(r.w));
  const rh = Math.min(baseCanvas.height - ry, Math.ceil(r.h));
  if (rw < 2 || rh < 2) return;

  ctx.save();
  drawRoundedRectPath(ctx, rx, ry, rw, rh, obj.cornerRadius || 0);
  ctx.clip();

  if (obj.mode === "blackout") {
    ctx.fillStyle = "#090d16";
    ctx.fillRect(rx, ry, rw, rh);
    ctx.restore();
    return;
  }

  if (obj.mode === "blur") {
    const blurRadius = Math.max(4, Math.min(40, obj.strength || 16));
    const tmp = document.createElement("canvas");
    const pad = blurRadius * 2;
    tmp.width = rw + pad * 2;
    tmp.height = rh + pad * 2;
    const tctx = tmp.getContext("2d");
    if (tctx) {
      tctx.filter = `blur(${blurRadius}px)`;
      const sx = Math.max(0, rx - pad);
      const sy = Math.max(0, ry - pad);
      const sw = Math.min(baseCanvas.width - sx, rw + pad * 2);
      const sh = Math.min(baseCanvas.height - sy, rh + pad * 2);
      tctx.drawImage(baseCanvas, sx, sy, sw, sh, sx - (rx - pad), sy - (ry - pad), sw, sh);
      ctx.drawImage(tmp, pad, pad, rw, rh, rx, ry, rw, rh);
    }
  } else {
    const block = Math.max(6, Math.min(48, obj.strength || 16));
    const smallW = Math.max(1, Math.round(rw / block));
    const smallH = Math.max(1, Math.round(rh / block));
    const small = document.createElement("canvas");
    small.width = smallW;
    small.height = smallH;
    const sctx = small.getContext("2d");
    if (sctx) {
      sctx.imageSmoothingEnabled = false;
      sctx.drawImage(baseCanvas, rx, ry, rw, rh, 0, 0, smallW, smallH);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(small, 0, 0, smallW, smallH, rx, ry, rw, rh);
      ctx.imageSmoothingEnabled = true;
    }
  }

  ctx.restore();
}

function applyShadow(ctx: CanvasRenderingContext2D, enabled: boolean | undefined, baseScale: number): void {
  if (!enabled) return;
  ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
  ctx.shadowBlur = 12 * baseScale;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 4 * baseScale;
}

export function renderObject(
  ctx: CanvasRenderingContext2D,
  baseCanvas: HTMLCanvasElement,
  obj: EditorObj,
  baseScale: number,
  offsetX = 0,
  offsetY = 0,
): void {
  if (obj.type === "blur") {
    renderBlurObject(ctx, baseCanvas, obj, offsetX, offsetY);
    return;
  }

  ctx.save();
  ctx.translate(offsetX, offsetY);
  const alpha = obj.opacity !== undefined ? Math.max(0.05, Math.min(1, obj.opacity)) : 1;
  ctx.globalAlpha = alpha;
  const sw = Math.max(1, obj.strokeWidth) * baseScale;

  if (obj.type === "pen" || obj.type === "highlighter") {
    if (obj.points.length >= 2) {
      applyShadow(ctx, obj.dropShadow && obj.type === "pen", baseScale);
      ctx.strokeStyle = obj.color;
      ctx.lineWidth = sw;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (obj.type === "pen") applyDash(ctx, obj.lineDash, sw);
      ctx.beginPath();
      ctx.moveTo(obj.points[0].x, obj.points[0].y);
      for (let i = 1; i < obj.points.length; i++) {
        ctx.lineTo(obj.points[i].x, obj.points[i].y);
      }
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  if (obj.type === "line") {
    applyShadow(ctx, obj.dropShadow, baseScale);
    ctx.strokeStyle = obj.color;
    ctx.lineWidth = sw;
    ctx.lineCap = "round";
    applyDash(ctx, obj.lineDash, sw);
    ctx.beginPath();
    ctx.moveTo(obj.p1.x, obj.p1.y);
    ctx.lineTo(obj.p2.x, obj.p2.y);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (obj.type === "rect") {
    const r = normalizeRect(obj.x, obj.y, obj.w, obj.h);
    applyShadow(ctx, obj.dropShadow, baseScale);
    drawRoundedRectPath(ctx, r.x, r.y, r.w, r.h, (obj.cornerRadius || 0) * baseScale);
    if (obj.fillMode === "solid") {
      ctx.fillStyle = obj.color;
      ctx.fill();
    } else if (obj.fillMode === "tint") {
      ctx.fillStyle = hexToRgba(obj.color, 0.24);
      ctx.fill();
    }
    ctx.strokeStyle = obj.color;
    ctx.lineWidth = sw;
    ctx.lineJoin = "round";
    applyDash(ctx, obj.lineDash, sw);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (obj.type === "ellipse") {
    const r = normalizeRect(obj.x, obj.y, obj.w, obj.h);
    applyShadow(ctx, obj.dropShadow, baseScale);
    ctx.beginPath();
    ctx.ellipse(
      r.x + r.w / 2,
      r.y + r.h / 2,
      Math.max(1, r.w / 2),
      Math.max(1, r.h / 2),
      0,
      0,
      Math.PI * 2,
    );
    if (obj.fillMode === "solid") {
      ctx.fillStyle = obj.color;
      ctx.fill();
    } else if (obj.fillMode === "tint") {
      ctx.fillStyle = hexToRgba(obj.color, 0.24);
      ctx.fill();
    }
    ctx.strokeStyle = obj.color;
    ctx.lineWidth = sw;
    applyDash(ctx, obj.lineDash, sw);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (obj.type === "arrow") {
    const headSize = Math.max(12 * baseScale, sw * 4.2);
    applyShadow(ctx, obj.dropShadow, baseScale);
    ctx.strokeStyle = obj.color;
    ctx.lineWidth = sw;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    applyDash(ctx, obj.lineDash, sw);

    if (obj.style === "elbow") {
      const corner = { x: obj.p2.x, y: obj.p1.y };
      ctx.beginPath();
      ctx.moveTo(obj.p1.x, obj.p1.y);
      ctx.lineTo(corner.x, corner.y);
      ctx.lineTo(obj.p2.x, obj.p2.y);
      ctx.stroke();
      drawArrowhead(ctx, obj.p2, corner, headSize, obj.color);
    } else if (obj.ctrl) {
      ctx.beginPath();
      ctx.moveTo(obj.p1.x, obj.p1.y);
      ctx.quadraticCurveTo(obj.ctrl.x, obj.ctrl.y, obj.p2.x, obj.p2.y);
      ctx.stroke();
      drawArrowhead(ctx, obj.p2, obj.ctrl, headSize, obj.color);
      if (obj.style === "double") {
        drawArrowhead(ctx, obj.p1, obj.ctrl, headSize, obj.color);
      }
    } else {
      ctx.beginPath();
      ctx.moveTo(obj.p1.x, obj.p1.y);
      ctx.lineTo(obj.p2.x, obj.p2.y);
      ctx.stroke();
      drawArrowhead(ctx, obj.p2, obj.p1, headSize, obj.color);
      if (obj.style === "double") {
        drawArrowhead(ctx, obj.p1, obj.p2, headSize, obj.color);
      }
    }
    ctx.restore();
    return;
  }

  if (obj.type === "text") {
    const fontSize = Math.max(12, obj.fontSize || 22) * baseScale;
    const weight = obj.bold !== false ? "700" : "500";
    const style = obj.italic ? "italic " : "";
    applyShadow(ctx, obj.dropShadow, baseScale);
    ctx.font = `${style}${weight} ${fontSize}px "Segoe UI", -apple-system, sans-serif`;
    ctx.textBaseline = "alphabetic";
    const metrics = ctx.measureText(obj.text);

    if (obj.textBg === "dark" || obj.textBg === "solid") {
      const padX = 10 * baseScale;
      const padY = 6 * baseScale;
      const bx = obj.pos.x - padX;
      const by = obj.pos.y - fontSize - padY * 0.5;
      const bw = metrics.width + padX * 2;
      const bh = fontSize + padY * 2;
      drawRoundedRectPath(ctx, bx, by, bw, bh, 7 * baseScale);
      ctx.fillStyle = obj.textBg === "solid" ? obj.color : "rgba(11, 15, 23, 0.88)";
      ctx.fill();
      ctx.fillStyle =
        obj.textBg === "solid" &&
        (obj.color.toLowerCase() === "#f8fafc" || obj.color.toLowerCase() === "#facc15")
          ? "#0b0f17"
          : obj.textBg === "solid"
            ? "#ffffff"
            : obj.color;
      ctx.fillText(obj.text, obj.pos.x, obj.pos.y);
    } else {
      ctx.lineWidth = Math.max(2, fontSize * 0.14);
      ctx.strokeStyle = "rgba(11, 15, 23, 0.85)";
      ctx.lineJoin = "round";
      ctx.strokeText(obj.text, obj.pos.x, obj.pos.y);
      ctx.fillStyle = obj.color;
      ctx.fillText(obj.text, obj.pos.x, obj.pos.y);
    }
    ctx.restore();
    return;
  }

  if (obj.type === "callout") {
    const fontSize = Math.max(12, obj.fontSize || 16) * baseScale;
    const weight = obj.bold !== false ? "600" : "400";
    const style = obj.italic ? "italic " : "";
    applyShadow(ctx, obj.dropShadow, baseScale);

    ctx.font = `${style}${weight} ${fontSize}px "Segoe UI", -apple-system, sans-serif`;
    const padX = 12 * baseScale;
    const padY = 8 * baseScale;
    const textW = Math.max(44 * baseScale, ctx.measureText(obj.text || "Note").width);
    const boxW = textW + padX * 2;
    const boxH = fontSize + padY * 2;
    const bx = obj.box.x >= obj.elbow.x ? obj.box.x : obj.box.x - boxW;
    const by = obj.box.y - boxH / 2;

    if (obj.calloutStyle === "bubble") {
      // Speech bubble with triangular tail pointing to target
      const tailBaseX = Math.max(bx + 12 * baseScale, Math.min(bx + boxW - 12 * baseScale, obj.elbow.x));
      const tailBaseY = obj.target.y >= obj.box.y ? by + boxH : by;
      ctx.beginPath();
      ctx.moveTo(tailBaseX - 8 * baseScale, tailBaseY);
      ctx.lineTo(obj.target.x, obj.target.y);
      ctx.lineTo(tailBaseX + 8 * baseScale, tailBaseY);
      ctx.closePath();
      ctx.fillStyle = obj.fillMode === "solid" ? obj.color : "rgba(15, 23, 42, 0.94)";
      ctx.fill();
      ctx.strokeStyle = obj.color;
      ctx.lineWidth = Math.max(1.5 * baseScale, sw * 0.7);
      ctx.stroke();
    } else {
      ctx.strokeStyle = obj.color;
      ctx.lineWidth = Math.max(1.8 * baseScale, sw * 0.85);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(obj.target.x, obj.target.y);
      ctx.lineTo(obj.elbow.x, obj.elbow.y);
      ctx.lineTo(obj.box.x, obj.box.y);
      ctx.stroke();

      ctx.fillStyle = obj.color;
      ctx.beginPath();
      ctx.arc(obj.target.x, obj.target.y, 4.5 * baseScale, 0, Math.PI * 2);
      ctx.fill();
    }

    drawRoundedRectPath(ctx, bx, by, boxW, boxH, 8 * baseScale);
    ctx.fillStyle =
      obj.fillMode === "solid"
        ? obj.color
        : obj.fillMode === "tint"
          ? hexToRgba(obj.color, 0.3)
          : "rgba(15, 23, 42, 0.94)";
    ctx.fill();
    ctx.strokeStyle = obj.color;
    ctx.lineWidth = Math.max(1.5 * baseScale, sw * 0.7);
    ctx.stroke();

    ctx.fillStyle =
      obj.fillMode === "solid" &&
      (obj.color.toLowerCase() === "#f8fafc" || obj.color.toLowerCase() === "#facc15")
        ? "#0b0f17"
        : "#f8fafc";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(obj.text || "Note", bx + padX, obj.box.y + 0.5 * baseScale);
    ctx.restore();
    return;
  }

  if (obj.type === "step") {
    const sizeMult = obj.badgeSize === "sm" ? 0.8 : obj.badgeSize === "lg" ? 1.35 : 1;
    const r = Math.max(14, 18 * sizeMult) * baseScale;
    applyShadow(ctx, obj.dropShadow, baseScale);
    ctx.beginPath();
    ctx.arc(obj.pos.x, obj.pos.y, r, 0, Math.PI * 2);
    if (obj.stepStyle === "outlined") {
      ctx.fillStyle = "rgba(11, 15, 23, 0.9)";
      ctx.fill();
      ctx.lineWidth = 3 * baseScale;
      ctx.strokeStyle = obj.color;
      ctx.stroke();
      ctx.fillStyle = obj.color;
    } else {
      ctx.fillStyle = obj.color;
      ctx.fill();
      ctx.lineWidth = 2.5 * baseScale;
      ctx.strokeStyle = "#0b0f17";
      ctx.stroke();
      ctx.fillStyle =
        obj.color.toLowerCase() === "#f8fafc" || obj.color.toLowerCase() === "#facc15"
          ? "#0b0f17"
          : "#ffffff";
    }

    ctx.font = `800 ${Math.round(r * 1.05)}px "Segoe UI", -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(obj.num), obj.pos.x, obj.pos.y + 0.5 * baseScale);

    if (obj.label && obj.label.trim()) {
      drawPillLabel(ctx, obj.label.trim(), obj.pos.x, obj.pos.y + r + 14 * baseScale, obj.color, 12 * baseScale, baseScale);
    }
    ctx.restore();
    return;
  }

  if (obj.type === "stamp") {
    const r = Math.max(16, obj.size || 24) * baseScale;
    applyShadow(ctx, obj.dropShadow, baseScale);
    const bgMap = {
      check: "#10b981",
      cross: "#ef4444",
      warning: "#f59e0b",
      star: "#eab308",
      info: "#38bdf8",
    };
    const fill = obj.fillMode === "solid" ? obj.color : bgMap[obj.stamp] || obj.color;
    const symbolMap = { check: "✓", cross: "✕", warning: "!", star: "★", info: "i" };

    ctx.beginPath();
    ctx.arc(obj.pos.x, obj.pos.y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 2.5 * baseScale;
    ctx.strokeStyle = "#0b0f17";
    ctx.stroke();

    ctx.fillStyle = obj.stamp === "warning" || obj.stamp === "star" ? "#0b0f17" : "#ffffff";
    ctx.font = `800 ${Math.round(r * 1.15)}px "Segoe UI", -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(symbolMap[obj.stamp] || "★", obj.pos.x, obj.pos.y + 1 * baseScale);
    ctx.restore();
    return;
  }

  if (obj.type === "loupe") {
    const radius = obj.radius;
    const zoom = Math.max(1.5, Math.min(4, obj.zoom || 2.5));
    const showLeader = obj.showLeader !== false;
    const isRect = obj.shape === "rect";

    if (showLeader) {
      ctx.strokeStyle = obj.color;
      ctx.lineWidth = Math.max(2 * baseScale, sw * 0.7);
      ctx.setLineDash([6 * baseScale, 4 * baseScale]);
      ctx.beginPath();
      ctx.moveTo(obj.source.x, obj.source.y);
      ctx.lineTo(obj.loupe.x, obj.loupe.y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      if (isRect) {
        const half = Math.max(8 * baseScale, radius / zoom);
        drawRoundedRectPath(ctx, obj.source.x - half, obj.source.y - half, half * 2, half * 2, 4 * baseScale);
      } else {
        ctx.arc(obj.source.x, obj.source.y, Math.max(6 * baseScale, radius / zoom), 0, Math.PI * 2);
      }
      ctx.strokeStyle = obj.color;
      ctx.lineWidth = 1.8 * baseScale;
      ctx.stroke();
    }

    const traceLensPath = () => {
      if (isRect) {
        drawRoundedRectPath(
          ctx,
          obj.loupe.x - radius,
          obj.loupe.y - radius,
          radius * 2,
          radius * 2,
          14 * baseScale,
        );
      } else {
        ctx.beginPath();
        ctx.arc(obj.loupe.x, obj.loupe.y, radius, 0, Math.PI * 2);
      }
    };

    ctx.save();
    applyShadow(ctx, true, baseScale);
    traceLensPath();
    ctx.fillStyle = "#0b0f17";
    ctx.fill();
    ctx.restore();

    ctx.save();
    traceLensPath();
    ctx.clip();
    const srcW = (radius * 2) / zoom;
    const srcH = (radius * 2) / zoom;
    ctx.drawImage(
      baseCanvas,
      obj.source.x + offsetX - srcW / 2,
      obj.source.y + offsetY - srcH / 2,
      srcW,
      srcH,
      obj.loupe.x - radius,
      obj.loupe.y - radius,
      radius * 2,
      radius * 2,
    );
    ctx.restore();

    traceLensPath();
    ctx.lineWidth = Math.max(3 * baseScale, sw);
    ctx.strokeStyle = obj.color;
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (obj.type === "dimension") {
    const dx = obj.p2.x - obj.p1.x;
    const dy = obj.p2.y - obj.p1.y;
    const len = Math.hypot(dx, dy);
    if (len >= 2) {
      const ux = dx / len;
      const uy = dy / len;
      const px = -uy;
      const py = ux;
      const tickHalf = Math.max(10 * baseScale, sw * 3.2);
      const headSize = Math.max(10 * baseScale, sw * 3.4);

      applyShadow(ctx, obj.dropShadow, baseScale);
      ctx.strokeStyle = obj.color;
      ctx.lineWidth = sw;
      ctx.lineCap = "round";

      ctx.beginPath();
      ctx.moveTo(obj.p1.x, obj.p1.y);
      ctx.lineTo(obj.p2.x, obj.p2.y);
      ctx.moveTo(obj.p1.x - px * tickHalf, obj.p1.y - py * tickHalf);
      ctx.lineTo(obj.p1.x + px * tickHalf, obj.p1.y + py * tickHalf);
      ctx.moveTo(obj.p2.x - px * tickHalf, obj.p2.y - py * tickHalf);
      ctx.lineTo(obj.p2.x + px * tickHalf, obj.p2.y + py * tickHalf);

      if (obj.tickStyle === "ticks") {
        // 45° architectural slash ticks
        const s1x = (ux + px) * 0.707 * tickHalf * 0.85;
        const s1y = (uy + py) * 0.707 * tickHalf * 0.85;
        ctx.moveTo(obj.p1.x - s1x, obj.p1.y - s1y);
        ctx.lineTo(obj.p1.x + s1x, obj.p1.y + s1y);
        ctx.moveTo(obj.p2.x - s1x, obj.p2.y - s1y);
        ctx.lineTo(obj.p2.x + s1x, obj.p2.y + s1y);
      }
      ctx.stroke();

      if (obj.tickStyle !== "ticks") {
        drawArrowhead(ctx, obj.p1, obj.p2, headSize, obj.color);
        drawArrowhead(ctx, obj.p2, obj.p1, headSize, obj.color);
      }

      if (obj.label.trim().length > 0) {
        const lc = getDimensionLabelCenter(obj);
        const fs = Math.max(11, obj.fontSize || 14) * baseScale;
        drawPillLabel(ctx, obj.label.trim(), lc.x, lc.y, obj.color, fs, baseScale);
      }
    }
    ctx.restore();
    return;
  }

  if (obj.type === "angle") {
    const { a1, diff, arcR } = getAngleArcGeometry(obj, baseScale);
    applyShadow(ctx, obj.dropShadow, baseScale);
    ctx.strokeStyle = obj.color;
    ctx.lineWidth = sw;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(obj.vertex.x, obj.vertex.y);
    ctx.lineTo(obj.a.x, obj.a.y);
    ctx.moveTo(obj.vertex.x, obj.vertex.y);
    ctx.lineTo(obj.b.x, obj.b.y);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(obj.vertex.x, obj.vertex.y, arcR, a1, a1 + diff, diff < 0);
    ctx.stroke();

    if (obj.label.trim().length > 0) {
      const lc = getAngleLabelCenter(obj, baseScale);
      const fs = Math.max(11, obj.fontSize || 14) * baseScale;
      drawPillLabel(ctx, obj.label.trim(), lc.x, lc.y, obj.color, fs, baseScale);
    }
    ctx.restore();
  }
}

export function getTransformedImageSize(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270 = 0,
): { w: number; h: number } {
  if (rotation === 90 || rotation === 270) {
    return { w: img.naturalHeight, h: img.naturalWidth };
  }
  return { w: img.naturalWidth, h: img.naturalHeight };
}

function buildTransformedBaseImage(
  img: HTMLImageElement,
  rotation: 0 | 90 | 180 | 270,
  flipH: boolean,
  flipV: boolean,
): HTMLCanvasElement {
  const { w, h } = getTransformedImageSize(img, rotation);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.translate(w / 2, h / 2);
  if (rotation) ctx.rotate((rotation * Math.PI) / 180);
  ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  return c;
}

/**
 * Renders the full-resolution flattened canvas (including Rotation/Flip, Crop/Canvas Expansion,
 * Canvas Padding, Image Drop Shadow, destructive Blur/Redact/Blackout, Magnifiers, and all vector objects).
 */
export function buildFlattenedCanvas(
  img: HTMLImageElement,
  state: EditorStateSnapshot,
  opaqueFallbackBg?: string,
): HTMLCanvasElement {
  const baseSource =
    state.rotation || state.flipH || state.flipV
      ? buildTransformedBaseImage(img, state.rotation || 0, Boolean(state.flipH), Boolean(state.flipV))
      : img;
  const baseW = baseSource instanceof HTMLCanvasElement ? baseSource.width : baseSource.naturalWidth;
  const baseH = baseSource instanceof HTMLCanvasElement ? baseSource.height : baseSource.naturalHeight;

  const crop: RectBox = state.sourceCrop || { x: 0, y: 0, w: baseW, h: baseH };
  const contentW = Math.max(1, Math.round(crop.w));
  const contentH = Math.max(1, Math.round(crop.h));
  const pad = Math.max(0, Math.round(state.padding?.px || 0));
  const totalW = contentW + pad * 2;
  const totalH = contentH + pad * 2;

  const out = document.createElement("canvas");
  out.width = totalW;
  out.height = totalH;
  const ctx = out.getContext("2d")!;

  const bgMode = state.padding?.bg || "transparent";
  if (bgMode === "dark") {
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, totalW, totalH);
  } else if (bgMode === "light") {
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(0, 0, totalW, totalH);
  } else if (opaqueFallbackBg) {
    ctx.fillStyle = opaqueFallbackBg;
    ctx.fillRect(0, 0, totalW, totalH);
  }

  const contentCanvas = document.createElement("canvas");
  contentCanvas.width = contentW;
  contentCanvas.height = contentH;
  const cctx = contentCanvas.getContext("2d")!;
  cctx.drawImage(baseSource, -crop.x, -crop.y);

  ctx.save();
  if (state.imageDropShadow && pad > 0) {
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = Math.max(16, Math.round(pad * 0.75));
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(6, Math.round(pad * 0.25));
  }
  ctx.drawImage(contentCanvas, pad, pad);
  ctx.restore();

  const baseScale = Math.max(0.85, Math.min(2.6, Math.max(contentW, contentH) / 1100));

  for (const obj of state.objects) {
    if (obj.type === "blur") {
      renderObject(ctx, out, obj, baseScale, pad, pad);
    }
  }

  const redactedSnapshot = document.createElement("canvas");
  redactedSnapshot.width = totalW;
  redactedSnapshot.height = totalH;
  redactedSnapshot.getContext("2d")!.drawImage(out, 0, 0);

  for (const obj of state.objects) {
    if (obj.type !== "blur") {
      renderObject(ctx, redactedSnapshot, obj, baseScale, pad, pad);
    }
  }

  return out;
}

export function renderSubtleGrid(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  viewScale: number,
): void {
  const step = Math.max(24, Math.round(48 / Math.max(0.35, Math.min(2, viewScale))));
  ctx.save();
  ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
  ctx.lineWidth = Math.max(1, 1 / Math.max(0.25, viewScale));
  ctx.beginPath();
  for (let x = step; x < w; x += step) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let y = step; y < h; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();
  ctx.restore();
}

export function renderSelectionOverlay(
  ctx: CanvasRenderingContext2D,
  obj: EditorObj,
  viewScale: number,
  baseScale: number,
  offsetX = 0,
  offsetY = 0,
): void {
  const inv = 1 / Math.max(0.2, viewScale);
  const handleR = Math.max(4.5, 5.5 * inv);

  ctx.save();
  ctx.translate(offsetX, offsetY);

  if (obj.type === "rect" || obj.type === "ellipse" || obj.type === "blur") {
    const r = normalizeRect(obj.x, obj.y, obj.w, obj.h);
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = Math.max(1.2, 1.5 * inv);
    ctx.setLineDash([5 * inv, 4 * inv]);
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.setLineDash([]);
  }

  const handles = getObjectHandles(obj, baseScale);
  for (const h of handles) {
    ctx.beginPath();
    ctx.arc(h.pt.x, h.pt.y, handleR, 0, Math.PI * 2);
    ctx.fillStyle = "#0b0f17";
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, 2 * inv);
    ctx.strokeStyle = h.key === "ctrl" || h.key === "label" ? "#facc15" : "#38bdf8";
    ctx.stroke();
  }
  ctx.restore();
}

export function renderCropOverlay(
  ctx: CanvasRenderingContext2D,
  cropRect: RectBox,
  contentW: number,
  contentH: number,
  viewScale: number,
  offsetX = 0,
  offsetY = 0,
): void {
  const inv = 1 / Math.max(0.2, viewScale);
  ctx.save();
  ctx.translate(offsetX, offsetY);

  ctx.fillStyle = "rgba(0, 0, 0, 0.56)";
  ctx.beginPath();
  ctx.rect(0, 0, contentW, contentH);
  ctx.rect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
  ctx.fill("evenodd");

  ctx.strokeStyle = "#38bdf8";
  ctx.lineWidth = Math.max(1.8, 2 * inv);
  ctx.strokeRect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);

  ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
  ctx.lineWidth = Math.max(1, 1 * inv);
  for (let i = 1; i <= 2; i++) {
    const gx = cropRect.x + (cropRect.w * i) / 3;
    const gy = cropRect.y + (cropRect.h * i) / 3;
    ctx.beginPath();
    ctx.moveTo(gx, cropRect.y);
    ctx.lineTo(gx, cropRect.y + cropRect.h);
    ctx.moveTo(cropRect.x, gy);
    ctx.lineTo(cropRect.x + cropRect.w, gy);
    ctx.stroke();
  }

  const hs = Math.max(5.5, 6 * inv);
  for (const h of getCropHandles(cropRect)) {
    ctx.fillStyle = "#38bdf8";
    ctx.strokeStyle = "#0b0f17";
    ctx.lineWidth = Math.max(1.4, 1.5 * inv);
    ctx.fillRect(h.pt.x - hs / 2, h.pt.y - hs / 2, hs, hs);
    ctx.strokeRect(h.pt.x - hs / 2, h.pt.y - hs / 2, hs, hs);
  }

  ctx.restore();
}
