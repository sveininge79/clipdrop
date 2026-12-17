/**
 * Generates a crisp 256x256 Windows .ico file (PNG-in-ICO format) at desktop/build/icon.ico
 * using only Node.js built-ins (zero external dependencies).
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, "../build");
const outPath = path.join(outDir, "icon.ico");

const SIZE = 256;
const rgba = Buffer.alloc(SIZE * SIZE * 4);

function setPixel(x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
  const idx = (y * SIZE + x) * 4;
  rgba[idx] = r;
  rgba[idx + 1] = g;
  rgba[idx + 2] = b;
  rgba[idx + 3] = a;
}

// Draw rounded dark squircle with cyan->indigo gradient border & clipboard/drop emblem
const cx = (SIZE - 1) / 2;
const cy = (SIZE - 1) / 2;
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const dx = Math.max(Math.abs(x - cx) - 76, 0);
    const dy = Math.max(Math.abs(y - cy) - 76, 0);
    const dist = Math.hypot(dx, dy);
    const t = (x + y) / (2 * SIZE);
    const gr = Math.round(56 + (99 - 56) * t);
    const gg = Math.round(189 + (102 - 189) * t);
    const gb = Math.round(248 + (241 - 248) * t);

    if (dist <= 42) {
      if (dist >= 28) {
        setPixel(x, y, gr, gg, gb, 255);
      } else {
        setPixel(x, y, 12, 17, 29, 255);
      }
    }
  }
}

// Clipboard outline
for (let y = 70; y <= 194; y++) {
  for (let x = 72; x <= 184; x++) {
    const onBorder = x < 84 || x > 172 || y < 82 || y > 182;
    if (onBorder) {
      setPixel(x, y, 241, 245, 249, 255);
    }
  }
}

// Top clip bar
for (let y = 52; y <= 84; y++) {
  for (let x = 98; x <= 158; x++) {
    setPixel(x, y, 56, 189, 248, 255);
  }
}

// Center drop circle
for (let y = 112; y <= 162; y++) {
  for (let x = 103; x <= 153; x++) {
    if (Math.hypot(x - 128, y - 137) <= 22) {
      setPixel(x, y, 56, 189, 248, 255);
    }
  }
}

function encodePng(width, height, pixels) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0;
    pixels.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
  }
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.byteLength, 0);
  const t = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

const png = encodePng(SIZE, SIZE, rgba);

// ICO header (6 bytes) + 1 directory entry (16 bytes) + PNG payload
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type: ICO
header.writeUInt16LE(1, 4); // count: 1

const entry = Buffer.alloc(16);
entry[0] = 0; // 256px width
entry[1] = 0; // 256px height
entry[2] = 0; // color palette
entry[3] = 0; // reserved
entry.writeUInt16LE(1, 4); // color planes
entry.writeUInt16LE(32, 6); // bits per pixel
entry.writeUInt32LE(png.byteLength, 8); // image size
entry.writeUInt32LE(6 + 16, 12); // image offset

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outPath, Buffer.concat([header, entry, png]));
console.log(`Generated ${outPath} (${png.byteLength + 22} bytes)`);
