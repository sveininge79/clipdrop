export type EditorTool =
  | "select"
  | "crop"
  | "pen"
  | "highlighter"
  | "blur"
  | "loupe"
  | "line"
  | "arrow"
  | "rect"
  | "ellipse"
  | "text"
  | "callout"
  | "step"
  | "stamp"
  | "dimension"
  | "angle";

export type ArrowStyle = "single" | "double" | "elbow";
export type LineDash = "solid" | "dashed";
export type CropAspect = "free" | "1:1" | "16:9" | "4:3" | "9:16";
export type FillMode = "none" | "solid" | "tint";
export type BlurMode = "blur" | "pixelate" | "blackout";
export type LoupeShape = "circle" | "rect";
export type TextBgMode = "none" | "dark" | "solid";
export type CalloutStyle = "leader" | "bubble";
export type BadgeSize = "sm" | "md" | "lg";
export type StepStyle = "filled" | "outlined";
export type DimensionTickStyle = "arrows" | "ticks";
export type StampKind = "check" | "cross" | "warning" | "star" | "info";
export type ExportFormat = "png" | "jpeg" | "webp";
export type PaddingBgMode = "transparent" | "dark" | "light";

export interface Pt {
  x: number;
  y: number;
}

export interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CanvasPaddingConfig {
  px: number;
  bg: PaddingBgMode;
}

export interface BaseObj {
  id: string;
  color: string;
  strokeWidth: number;
  opacity?: number;
  fillMode?: FillMode;
  dropShadow?: boolean;
  lineDash?: LineDash;
}

export interface PenObj extends BaseObj {
  type: "pen";
  points: Pt[];
}

export interface HighlighterObj extends BaseObj {
  type: "highlighter";
  points: Pt[];
}

export interface LineObj extends BaseObj {
  type: "line";
  p1: Pt;
  p2: Pt;
}

export interface RectObj extends BaseObj {
  type: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  cornerRadius?: number;
}

export interface EllipseObj extends BaseObj {
  type: "ellipse";
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TextObj extends BaseObj {
  type: "text";
  pos: Pt;
  text: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  textBg?: TextBgMode;
}

export interface DimensionObj extends BaseObj {
  type: "dimension";
  p1: Pt;
  p2: Pt;
  label: string;
  labelOffset: Pt;
  fontSize?: number;
  tickStyle?: DimensionTickStyle;
}

export interface AngleObj extends BaseObj {
  type: "angle";
  a: Pt;
  vertex: Pt;
  b: Pt;
  label: string;
  labelOffset: Pt;
  fontSize?: number;
}

export interface ArrowObj extends BaseObj {
  type: "arrow";
  style: ArrowStyle;
  p1: Pt;
  p2: Pt;
  /** Optional quadratic Bezier bend handle (undefined = straight) */
  ctrl?: Pt;
}

export interface CalloutObj extends BaseObj {
  type: "callout";
  target: Pt;
  elbow: Pt;
  box: Pt;
  text: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  calloutStyle?: CalloutStyle;
}

export interface StepObj extends BaseObj {
  type: "step";
  pos: Pt;
  num: number;
  label?: string;
  badgeSize?: BadgeSize;
  stepStyle?: StepStyle;
}

export interface StampObj extends BaseObj {
  type: "stamp";
  pos: Pt;
  stamp: StampKind;
  size: number;
}

export interface LoupeObj extends BaseObj {
  type: "loupe";
  source: Pt;
  loupe: Pt;
  radius: number;
  zoom: number;
  shape?: LoupeShape;
  showLeader?: boolean;
}

export interface BlurObj extends BaseObj {
  type: "blur";
  x: number;
  y: number;
  w: number;
  h: number;
  mode: BlurMode;
  strength: number;
  cornerRadius?: number;
}

export type EditorObj =
  | PenObj
  | HighlighterObj
  | LineObj
  | RectObj
  | EllipseObj
  | TextObj
  | DimensionObj
  | AngleObj
  | ArrowObj
  | CalloutObj
  | StepObj
  | StampObj
  | LoupeObj
  | BlurObj;

export interface EditorStateSnapshot {
  objects: EditorObj[];
  /**
   * Active crop / canvas bounds in transformed image coordinates.
   * null = full uncropped image (0, 0, w, h).
   * Values outside [0, w/h] expand the canvas cleanly.
   */
  sourceCrop: RectBox | null;
  padding: CanvasPaddingConfig;
  imageDropShadow: boolean;
  rotation: 0 | 90 | 180 | 270;
  flipH: boolean;
  flipV: boolean;
}

export interface ColorSwatch {
  name: string;
  value: string;
}

export const COLOR_SWATCHES: readonly ColorSwatch[] = [
  { name: "Cyan", value: "#38bdf8" },
  { name: "Red", value: "#ef4444" },
  { name: "Yellow", value: "#facc15" },
  { name: "White", value: "#f8fafc" },
  { name: "Slate", value: "#334155" },
] as const;

export const HIGHLIGHT_SWATCHES: readonly ColorSwatch[] = [
  { name: "Neon Yellow", value: "#fde047" },
  { name: "Cyan", value: "#38bdf8" },
  { name: "Neon Green", value: "#4ade80" },
  { name: "Pink", value: "#f472b6" },
] as const;

export const STAMP_OPTIONS: ReadonlyArray<{ kind: StampKind; label: string; symbol: string }> = [
  { kind: "check", label: "Checkmark", symbol: "✓" },
  { kind: "cross", label: "Cross (X)", symbol: "✕" },
  { kind: "warning", label: "Warning", symbol: "!" },
  { kind: "star", label: "Star", symbol: "★" },
  { kind: "info", label: "Info", symbol: "i" },
] as const;

export const OPACITY_PRESETS: readonly number[] = [0.25, 0.5, 0.75, 1];
export const HIGHLIGHT_OPACITY_PRESETS: readonly number[] = [0.25, 0.35, 0.5];
export const PADDING_PRESETS: readonly number[] = [0, 16, 32, 48, 64];

export const ASPECT_RATIO_VALUES: Record<CropAspect, number | null> = {
  free: null,
  "1:1": 1,
  "16:9": 16 / 9,
  "4:3": 4 / 3,
  "9:16": 9 / 16,
};

export interface PhotoEditorProps {
  dropId: string;
  fallbackDataUrl?: string;
  filename: string;
  backLabel?: string;
  fullWindowMode?: boolean;
  onToggleFullWindow?: () => void;
  stripCollapsed?: boolean;
  onToggleStrip?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  targetLabel?: string;
  onClose: () => void;
  onToast: (msg: string) => void;
}
