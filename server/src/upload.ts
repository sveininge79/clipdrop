import crypto from "node:crypto";
import fs from "node:fs";
import type http from "node:http";

export interface StreamedUploadResult {
  byteLength: number;
  sha256: string;
  filename?: string;
  mimeType?: string;
  transferId?: string;
  targetDeviceIdsRaw?: string;
  thumbBytes?: Buffer;
}

export function readSmallBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let exceeded = false;
    req.on("data", (chunk: Buffer) => {
      total += chunk.byteLength;
      if (total > maxBytes) {
        exceeded = true;
        req.destroy();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!exceeded) resolve(Buffer.concat(chunks));
    });
    req.on("error", () => {
      if (!exceeded) resolve(null);
    });
  });
}

export function streamRawBodyToDisk(
  req: http.IncomingMessage,
  destPath: string,
  maxBytes: number,
): Promise<StreamedUploadResult> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const out = fs.createWriteStream(destPath);
    let total = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      req.destroy();
      out.destroy();
      reject(err);
    };

    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      total += chunk.byteLength;
      if (total > maxBytes) {
        fail(new Error(`Upload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`));
        return;
      }
      hash.update(chunk);
      if (!out.write(chunk)) {
        req.pause();
        out.once("drain", () => {
          if (!settled) req.resume();
        });
      }
    });

    req.on("end", () => {
      if (settled) return;
      out.end();
    });

    out.on("finish", () => {
      if (settled) return;
      settled = true;
      resolve({ byteLength: total, sha256: hash.digest("hex") });
    });

    req.on("error", fail);
    out.on("error", fail);
  });
}

/**
 * Zero-dependency streaming multipart/form-data parser.
 * Streams the main uploaded file straight to disk while optionally capturing
 * small `thumbnail` JPEG bytes and `transferId` form fields in memory.
 */
export function streamMultipartToDisk(
  req: http.IncomingMessage,
  boundary: string,
  destPath: string,
  maxBytes: number,
): Promise<StreamedUploadResult> {
  return new Promise((resolve, reject) => {
    const dashBoundary = Buffer.from(`--${boundary}`);
    const crlfDashBoundary = Buffer.from(`\r\n--${boundary}`);
    const headerEndMarker = Buffer.from("\r\n\r\n");

    const hash = crypto.createHash("sha256");
    const out = fs.createWriteStream(destPath);
    let settled = false;
    let totalBytes = 0;
    let fileBytes = 0;
    let pending: Buffer<ArrayBufferLike> = Buffer.alloc(0);

    let state: "preamble" | "headers" | "file" | "thumb" | "field" | "skip" | "done" = "preamble";
    let currentFieldName = "";
    let fieldChunks: Buffer[] = [];
    let thumbChunks: Buffer[] = [];
    let thumbTotal = 0;
    let fileWritten = false;
    let filename: string | undefined;
    let mimeType: string | undefined;
    let transferId: string | undefined;
    let targetDeviceIdsRaw: string | undefined;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      req.destroy();
      out.destroy();
      reject(err);
    };

    const writeFileChunk = (buf: Buffer) => {
      if (buf.length === 0) return;
      fileBytes += buf.length;
      hash.update(buf);
      if (!out.write(buf)) {
        req.pause();
        out.once("drain", () => {
          if (!settled) req.resume();
        });
      }
    };

    const processPending = () => {
      while (!settled && state !== "done") {
        if (state === "preamble") {
          const idx = pending.indexOf(dashBoundary);
          if (idx < 0) {
            if (pending.length > dashBoundary.length) {
              pending = pending.subarray(pending.length - dashBoundary.length);
            }
            return;
          }
          pending = pending.subarray(idx + dashBoundary.length);
          if (pending.length < 2) return;
          if (pending[0] === 0x2d && pending[1] === 0x2d) {
            state = "done";
            return;
          }
          if (pending[0] === 0x0d && pending[1] === 0x0a) {
            pending = pending.subarray(2);
            state = "headers";
          } else {
            return;
          }
        } else if (state === "headers") {
          const idx = pending.indexOf(headerEndMarker);
          if (idx < 0) return;
          const rawHeaders = pending.subarray(0, idx).toString("utf8");
          pending = pending.subarray(idx + headerEndMarker.length);

          const dispMatch = /content-disposition:[^\r\n]*\bname="([^"]+)"/i.exec(rawHeaders);
          const fnMatch = /\bfilename="([^"]*)"/i.exec(rawHeaders);
          const ctMatch = /content-type:\s*([^\r\n;]+)/i.exec(rawHeaders);
          currentFieldName = dispMatch ? dispMatch[1] : "";

          if (currentFieldName === "thumbnail") {
            thumbChunks = [];
            thumbTotal = 0;
            state = "thumb";
          } else if (fnMatch && !fileWritten) {
            filename = fnMatch[1] || undefined;
            mimeType = ctMatch ? ctMatch[1].trim() : undefined;
            fileWritten = true;
            state = "file";
          } else if (currentFieldName === "transferId" || currentFieldName === "targetDeviceIds") {
            fieldChunks = [];
            state = "field";
          } else {
            state = "skip";
          }
        } else {
          const idx = pending.indexOf(crlfDashBoundary);
          if (idx >= 0) {
            if (pending.length < idx + crlfDashBoundary.length + 2) {
              return;
            }
            const slice = pending.subarray(0, idx);
            if (state === "file") {
              writeFileChunk(slice);
            } else if (state === "thumb") {
              if (thumbTotal + slice.length <= 512 * 1024) {
                thumbChunks.push(Buffer.from(slice));
                thumbTotal += slice.length;
              }
            } else if (state === "field") {
              fieldChunks.push(Buffer.from(slice));
              const val = Buffer.concat(fieldChunks).toString("utf8").trim();
              if (currentFieldName === "transferId" && val) transferId = val;
              else if (currentFieldName === "targetDeviceIds" && val) targetDeviceIdsRaw = val;
            }
            pending = pending.subarray(idx + crlfDashBoundary.length);
            if (pending[0] === 0x2d && pending[1] === 0x2d) {
              state = "done";
              return;
            }
            if (pending[0] === 0x0d && pending[1] === 0x0a) {
              pending = pending.subarray(2);
              state = "headers";
            } else {
              state = "preamble";
            }
          } else {
            const keep = crlfDashBoundary.length + 2;
            const safeLen = pending.length - keep;
            if (safeLen <= 0) return;
            const safeSlice = pending.subarray(0, safeLen);
            if (state === "file") {
              writeFileChunk(safeSlice);
            } else if (state === "thumb" && thumbTotal + safeSlice.length <= 512 * 1024) {
              thumbChunks.push(Buffer.from(safeSlice));
              thumbTotal += safeSlice.length;
            } else if (state === "field") {
              fieldChunks.push(Buffer.from(safeSlice));
            }
            pending = pending.subarray(safeLen);
            return;
          }
        }
      }
    };

    req.on("data", (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes + 1024 * 1024) {
        fail(new Error(`Upload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`));
        return;
      }
      pending = pending.length > 0 ? Buffer.concat([pending, chunk]) : chunk;
      processPending();
    });

    req.on("end", () => {
      if (settled) return;
      processPending();
      out.end();
    });

    out.on("finish", () => {
      if (settled) return;
      settled = true;
      resolve({
        byteLength: fileBytes,
        sha256: hash.digest("hex"),
        filename,
        mimeType,
        transferId,
        targetDeviceIdsRaw,
        thumbBytes: thumbChunks.length > 0 ? Buffer.concat(thumbChunks) : undefined,
      });
    });

    req.on("error", fail);
    out.on("error", fail);
  });
}

export function sniffMimeFromFileHead(filePath: string): string | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, "r");
    const head = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, head, 0, 16, 0);
    if (bytesRead < 4) return null;
    if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
    if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return "image/png";
    if (head.subarray(0, 4).toString("ascii") === "GIF8") return "image/gif";
    if (
      bytesRead >= 12 &&
      head.subarray(0, 4).toString("ascii") === "RIFF" &&
      head.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
      return "image/webp";
    }
    if (bytesRead >= 5 && head.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
    if (bytesRead >= 12 && head.subarray(4, 8).toString("ascii") === "ftyp") {
      const brand = head.subarray(8, 12).toString("ascii").toLowerCase();
      if (brand === "heic" || brand === "heix" || brand === "hevc" || brand === "hevx") {
        return "image/heic";
      }
      if (brand === "mif1" || brand === "msf1" || brand === "heif") {
        return "image/heif";
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

export function guessMimeFromFilename(filename?: string): string {
  const ext = (filename || "").toLowerCase().split(".").pop() || "";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  if (ext === "heic") return "image/heic";
  if (ext === "heif") return "image/heif";
  if (ext === "pdf") return "application/pdf";
  if (ext === "txt" || ext === "md") return "text/plain";
  return "application/octet-stream";
}

export function extFromMime(mimeType: string): string {
  const lower = (mimeType || "").toLowerCase();
  if (lower.includes("jpeg") || lower.includes("jpg")) return ".jpg";
  if (lower.includes("png")) return ".png";
  if (lower.includes("webp")) return ".webp";
  if (lower.includes("gif")) return ".gif";
  if (lower.includes("heic")) return ".heic";
  if (lower.includes("heif")) return ".heif";
  if (lower.includes("pdf")) return ".pdf";
  return ".bin";
}
