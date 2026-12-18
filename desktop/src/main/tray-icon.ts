import { nativeImage, type NativeImage } from "electron";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

export type TrayVisualState = "online" | "paused" | "offline";

const ICON_SIZE = 32;

let cachedBasePngPath: string | null | undefined;

export function resolveAppIconPath(): string | null {
  if (cachedBasePngPath !== undefined) return cachedBasePngPath;
  const candidates = [
    path.resolve(__dirname, "../../build/icon.png"),
    path.resolve(process.resourcesPath || "", "app.asar/build/icon.png"),
    path.resolve(process.resourcesPath || "", "build/icon.png"),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        cachedBasePngPath = p;
        return p;
      }
    } catch {
      // ignore
    }
  }
  cachedBasePngPath = null;
  return null;
}

/**
 * Loads the Nano Banana ClipDrop PNG icon for the Windows taskbar & system tray,
 * falling back to a programmatic 32x32 PNG if missing.
 */
export function createTrayIcon(state: TrayVisualState): NativeImage {
  const iconPath = resolveAppIconPath();
  if (iconPath) {
    const img = nativeImage.createFromPath(iconPath);
    if (!img.isEmpty()) {
      return img.resize({ width: ICON_SIZE, height: ICON_SIZE, quality: "best" });
    }
  }

  return createFallbackIcon(state);
}

function createFallbackIcon(state: TrayVisualState): NativeImage {
  const rgba = Buffer.alloc(ICON_SIZE * ICON_SIZE * 4);
  const accent: [number, number, number] =
    state === "online"
      ? [56, 189, 248]
      : state === "paused"
        ? [251, 191, 36]
        : [100, 116, 139];

  const setPixel = (x: number, y: number, r: number, g: number, b: number, a: number) => {
    if (x < 0 || y < 0 || x >= ICON_SIZE || y >= ICON_SIZE) return;
    const idx = (y * ICON_SIZE + x) * 4;
    rgba[idx] = r;
    rgba[idx + 1] = g;
    rgba[idx + 2] = b;
    rgba[idx + 3] = a;
  };

  const cx = 15.5;
  const cy = 15.5;
  for (let y = 0; y < ICON_SIZE; y++) {
    for (let x = 0; x < ICON_SIZE; x++) {
      const dx = Math.max(Math.abs(x - cx) - 9.5, 0);
      const dy = Math.max(Math.abs(y - cy) - 9.5, 0);
      const dist = Math.hypot(dx, dy);
      if (dist <= 4.5) {
        if (dist >= 2.7) setPixel(x, y, accent[0], accent[1], accent[2], 255);
        else setPixel(x, y, 15, 23, 42, 255);
      }
    }
  }

  const raw = Buffer.alloc(ICON_SIZE * (1 + ICON_SIZE * 4));
  for (let y = 0; y < ICON_SIZE; y++) {
    const rowStart = y * (1 + ICON_SIZE * 4);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * ICON_SIZE * 4, (y + 1) * ICON_SIZE * 4);
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(ICON_SIZE, 0);
  ihdr.writeUInt32BE(ICON_SIZE, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw);
  return nativeImage.createFromBuffer(
    Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]),
  );
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.byteLength, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}
