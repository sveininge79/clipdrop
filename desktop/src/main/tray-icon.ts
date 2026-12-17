import { nativeImage, type NativeImage } from "electron";
import zlib from "node:zlib";

export type TrayVisualState = "online" | "paused" | "offline";

const ICON_SIZE = 32;

/**
 * Generates a crisp 32x32 RGBA PNG tray icon programmatically so Windows builds
 * work out-of-the-box without external binary icon dependencies.
 */
export function createTrayIcon(state: TrayVisualState): NativeImage {
  const rgba = Buffer.alloc(ICON_SIZE * ICON_SIZE * 4);

  const accent: [number, number, number] =
    state === "online"
      ? [56, 189, 248] // sky-400
      : state === "paused"
        ? [251, 191, 36] // amber-400
        : [100, 116, 139]; // slate-500

  const setPixel = (x: number, y: number, r: number, g: number, b: number, a: number) => {
    if (x < 0 || y < 0 || x >= ICON_SIZE || y >= ICON_SIZE) return;
    const idx = (y * ICON_SIZE + x) * 4;
    rgba[idx] = r;
    rgba[idx + 1] = g;
    rgba[idx + 2] = b;
    rgba[idx + 3] = a;
  };

  // Rounded dark square background with accent ring
  const cx = 15.5;
  const cy = 15.5;
  for (let y = 0; y < ICON_SIZE; y++) {
    for (let x = 0; x < ICON_SIZE; x++) {
      const dx = Math.max(Math.abs(x - cx) - 9.5, 0);
      const dy = Math.max(Math.abs(y - cy) - 9.5, 0);
      const dist = Math.hypot(dx, dy);
      if (dist <= 4.5) {
        if (dist >= 2.7) {
          setPixel(x, y, accent[0], accent[1], accent[2], 255);
        } else {
          setPixel(x, y, 15, 23, 42, 255); // slate-900 interior
        }
      }
    }
  }

  // White clipboard / drop glyph in center
  for (let y = 9; y <= 22; y++) {
    for (let x = 10; x <= 21; x++) {
      const isBorder = x === 10 || x === 21 || y === 9 || y === 22;
      if (isBorder) {
        setPixel(x, y, 241, 245, 249, 255);
      }
    }
  }
  // Top clip bar
  for (let y = 7; y <= 10; y++) {
    for (let x = 13; x <= 18; x++) {
      setPixel(x, y, accent[0], accent[1], accent[2], 255);
    }
  }
  // Inner drop dot / arrow
  for (let y = 14; y <= 18; y++) {
    for (let x = 14; x <= 17; x++) {
      setPixel(x, y, accent[0], accent[1], accent[2], 255);
    }
  }

  const pngBuffer = encodeRgbaToPng(ICON_SIZE, ICON_SIZE, rgba);
  return nativeImage.createFromBuffer(pngBuffer);
}

function encodeRgbaToPng(width: number, height: number, rgba: Buffer): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0; // filter type None
    rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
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
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}
