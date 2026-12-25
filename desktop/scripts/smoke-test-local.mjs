/**
 * ClipDrop v0.2.0 Local Server End-to-End Smoke Test
 *
 * Verifies:
 *  0. Rendered local PWA inline <script> JS syntax validity
 *  1. GET /health (version 0.2.0, mode "lan")
 *  2. 6-character PIN generation & claiming (POST /api/pin -> POST /api/pin/claim)
 *  3. Live WebSocket (/ws) auth:ok & ping/pong heartbeat
 *  4. 25 MB full-resolution streamed upload (POST /api/upload) with exact SHA-256 & byte-length match
 *     on disk, live WS item:added push event, and raw file download (GET /api/items/:id/file)
 *  5. Duplicate transferId deduplication (only 1 item recorded)
 *  6. Pin toggle (POST /api/items/:id/pin) + guarded clear (POST /api/items/clear) preserving pinned items
 *  7. Single delete (DELETE /api/items/:id) and multi-item delete (POST /api/items/delete)
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { WebSocket } = require("ws");
const { LocalLanServer } = require("../dist/main/local-server.js");
const { renderLocalPwaHtml, APPLE_SHORTCUT_INSTALL_URL } = require("../dist/main/local-pwa.js");
const {
  buildMdnsAResponse,
  encodeDnsName,
  decodeDnsName,
  packetQueriesHostname,
} = require("../dist/main/mdns-responder.js");

const ROOM_ID = "smoke-room-" + crypto.randomBytes(6).toString("hex");
const TOKEN = "smoke-tok-" + crypto.randomBytes(12).toString("hex");
const APP_VERSION = "0.3.1";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "clipdrop-smoke-"));
const filesDir = path.join(tmpDir, "files");
const uploadsDir = path.join(tmpDir, "uploads");
fs.mkdirSync(filesDir, { recursive: true });
fs.mkdirSync(uploadsDir, { recursive: true });

/** @type {Array<any>} */
const history = [];
const seenTransferIds = new Set();
const knownDevices = new Map();

function recordStreamedFile(tempFilePath, sha256, byteLength, meta) {
  if (meta.transferId && seenTransferIds.has(meta.transferId)) {
    try {
      fs.unlinkSync(tempFilePath);
    } catch {
      // ignore
    }
    const existing = history.find((h) => h.transferId === meta.transferId);
    return { ok: true, deduplicated: true, item: existing };
  }
  if (meta.transferId) seenTransferIds.add(meta.transferId);

  const destPath = path.join(filesDir, `${meta.dropId}_${meta.filename}`);
  fs.renameSync(tempFilePath, destPath);

  const item = {
    id: meta.dropId,
    transferId: meta.transferId,
    kind: meta.mimeType.startsWith("image/") ? "image" : "file",
    filename: meta.filename,
    mimeType: meta.mimeType,
    width: 0,
    height: 0,
    byteLength,
    fromDeviceName: meta.fromDeviceName,
    createdAt: Date.now(),
    thumbnailDataUrl: "",
    localFilePath: destPath,
    savedPath: destPath,
    source: "mobile",
    pinned: false,
    sha256,
  };
  history.unshift(item);
  return { ok: true, deduplicated: false, item };
}

function recordText(textBytes, meta) {
  if (meta.transferId && seenTransferIds.has(meta.transferId)) {
    const existing = history.find((h) => h.transferId === meta.transferId);
    return { ok: true, deduplicated: true, item: existing };
  }
  if (meta.transferId) seenTransferIds.add(meta.transferId);
  const text = textBytes.toString("utf8");
  const item = {
    id: meta.dropId,
    transferId: meta.transferId,
    kind: "text",
    filename: "text.txt",
    mimeType: "text/plain",
    width: 0,
    height: 0,
    byteLength: textBytes.byteLength,
    fromDeviceName: meta.fromDeviceName,
    createdAt: Date.now(),
    thumbnailDataUrl: "",
    localFilePath: "",
    textContent: text,
    source: "mobile",
    pinned: false,
    sha256: crypto.createHash("sha256").update(textBytes).digest("hex"),
  };
  history.unshift(item);
  return { ok: true, deduplicated: false, item };
}

async function run() {
  // 0. Validate rendered PWA JS syntax, Shortcut tab 2-step card + mDNS packet codec
  const html = renderLocalPwaHtml(APP_VERSION, {
    preferredBaseUrl: "http://test-pc.local:47821",
    directIpBaseUrl: "http://192.168.1.55:47821",
  });
  assert.ok(
    html.includes(APPLE_SHORTCUT_INSTALL_URL),
    "Rendered PWA Shortcut tab must contain APPLE_SHORTCUT_INSTALL_URL",
  );
  assert.ok(
    html.includes('id="copyShortcutUrlBtn"') && html.includes("Copy Shortcut Endpoint"),
    "Rendered PWA Shortcut tab must contain Copy Shortcut Endpoint button",
  );
  const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scriptMatches.length >= 1, "Expected inline <script> in rendered local PWA");
  for (const m of scriptMatches) {
    new vm.Script(m[1], { filename: "local-pwa-inline.js" });
  }
  const encodedName = encodeDnsName("test-pc.local");
  const decodedName = decodeDnsName(encodedName, 0);
  assert.equal(decodedName?.name, "test-pc.local");
  const qHeader = Buffer.alloc(12);
  qHeader.writeUInt16BE(1, 4); // QDCOUNT = 1
  const qTail = Buffer.from([0x00, 0x01, 0x00, 0x01]); // Type A, Class IN
  const queryPkt = Buffer.concat([qHeader, encodedName, qTail]);
  assert.equal(packetQueriesHostname(queryPkt, "test-pc.local"), true);
  assert.equal(packetQueriesHostname(queryPkt, "other-pc.local"), false);
  const respPkt = buildMdnsAResponse("test-pc.local", "192.168.1.55", 120);
  assert.ok(respPkt && respPkt.length > 16);
  console.log("PASS [0] Local PWA inline <script> syntax & mDNS (.local) codec valid");

  // Start server on ephemeral high port
  const port = 49152 + Math.floor(Math.random() * 10000);
  const server = new LocalLanServer(
    {
      roomId: ROOM_ID,
      token: TOKEN,
      deviceId: "pc-smoke-1",
      deviceName: "Test-PC",
      serverPort: port,
      customShareUrl: "",
      maxUploadMb: 64,
      paused: false,
    },
    {
      onIncomingStreamedFile: async (tempFilePath, sha256, byteLength, meta) =>
        recordStreamedFile(tempFilePath, sha256, byteLength, meta),
      onIncomingText: async (textBytes, meta) => recordText(textBytes, meta),
      getHistory: () => history,
      findHistoryItem: (id) => history.find((h) => h.id === id),
      togglePinHistoryItem: async (id) => {
        const found = history.find((h) => h.id === id);
        if (!found) return undefined;
        found.pinned = !found.pinned;
        return found;
      },
      deleteHistoryItems: async (ids) => {
        const set = new Set(ids);
        for (let i = history.length - 1; i >= 0; i--) {
          if (set.has(history[i].id)) history.splice(i, 1);
        }
      },
      clearUnpinnedHistory: async () => {
        let removedCount = 0;
        let keptPinnedCount = 0;
        for (let i = history.length - 1; i >= 0; i--) {
          if (history[i].pinned) {
            keptPinnedCount++;
          } else {
            history.splice(i, 1);
            removedCount++;
          }
        }
        return { removedCount, keptPinnedCount };
      },
      getKnownDevices: () => Array.from(knownDevices.values()),
      onDeviceSeen: (dev) => {
        knownDevices.set(dev.deviceId, { ...dev, online: false });
      },
    },
    APP_VERSION,
    uploadsDir,
  );

  const boundPort = await server.start(port);
  const baseUrl = `http://127.0.0.1:${boundPort}`;
  console.log(`Server started at ${baseUrl}`);

  try {
    // 1. GET & HEAD /health + /api/health + GET /app
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.mode, "local-server");
    assert.equal(health.version, APP_VERSION);

    const apiHealthHead = await fetch(`${baseUrl}/api/health`, { method: "HEAD" });
    assert.equal(apiHealthHead.status, 200);

    const appRouteRes = await fetch(`${baseUrl}/app`);
    assert.equal(appRouteRes.status, 200);
    console.log("PASS [1] GET/HEAD /health & /api/health + GET /app verified");

    // 2. PIN generation & claim
    const pinRes = await fetch(`${baseUrl}/api/pin`, {
      method: "POST",
      headers: { "X-Room-Id": ROOM_ID, Authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(pinRes.status, 200);
    const { pin } = await pinRes.json();
    assert.equal(pin.length, 6);

    const claimRes = await fetch(`${baseUrl}/api/pin/claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    });
    assert.equal(claimRes.status, 200);
    const claimed = await claimRes.json();
    assert.equal(claimed.roomId, ROOM_ID);
    assert.equal(claimed.token, TOKEN);
    console.log("PASS [2] 6-character PIN pairing verified");

    // 3. WebSocket connect, auth:ok, and ping/pong heartbeat
    const ws = new WebSocket(`ws://127.0.0.1:${boundPort}/ws?room=${encodeURIComponent(ROOM_ID)}`);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WS auth timeout")), 5000);
      ws.on("open", () => {
        ws.send(
          JSON.stringify({
            type: "auth",
            token: TOKEN,
            deviceId: "mob-smoke-1",
            deviceName: "Test-iPhone",
            role: "mobile",
          }),
        );
      });
      ws.on("message", (raw) => {
        const str = raw.toString("utf8");
        if (str === "pong") return;
        const msg = JSON.parse(str);
        if (msg.type === "auth:ok") {
          clearTimeout(timer);
          resolve();
        }
      });
      ws.on("error", reject);
    });

    const pongPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WS pong timeout")), 3000);
      const handler = (raw) => {
        const str = raw.toString("utf8");
        if (str === "pong") {
          clearTimeout(timer);
          ws.off("message", handler);
          resolve("pong");
          return;
        }
        const msg = JSON.parse(str);
        if (msg.type === "pong") {
          clearTimeout(timer);
          ws.off("message", handler);
          resolve(msg);
        }
      };
      ws.on("message", handler);
      ws.send(JSON.stringify({ type: "ping", ts: Date.now() }));
    });
    await pongPromise;
    console.log("PASS [3] WebSocket auth:ok & ping/pong heartbeat verified");

    // 4. 25 MB full-res streamed upload + exact SHA-256 & download verification
    const TWENTY_FIVE_MB = 25 * 1024 * 1024;
    const bigBuf = crypto.randomBytes(TWENTY_FIVE_MB);
    const expectedSha = crypto.createHash("sha256").update(bigBuf).digest("hex");
    const transferId = "tx-25mb-" + crypto.randomBytes(4).toString("hex");

    const itemAddedPromise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WS item:added timeout")), 5000);
      const handler = (raw) => {
        const str = raw.toString("utf8");
        if (str === "pong") return;
        const msg = JSON.parse(str);
        if (msg.type === "item:added" && msg.item?.filename === "fullres-25mb.jpg") {
          clearTimeout(timer);
          ws.off("message", handler);
          resolve(msg.item);
        }
      };
      ws.on("message", handler);
    });

    const uploadRes = await fetch(`${baseUrl}/api/upload`, {
      method: "POST",
      headers: {
        "X-Room-Id": ROOM_ID,
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "image/jpeg",
        "X-Filename": "fullres-25mb.jpg",
        "X-Device-Name": "Test-iPhone",
        "X-Transfer-Id": transferId,
      },
      body: bigBuf,
    });
    assert.equal(uploadRes.status, 200);
    const uploadJson = await uploadRes.json();
    assert.equal(uploadJson.ok, true);
    assert.equal(uploadJson.deduplicated, false);
    assert.equal(uploadJson.item.byteLength, TWENTY_FIVE_MB);

    const wsItem = await itemAddedPromise;
    assert.equal(wsItem.byteLength, TWENTY_FIVE_MB);

    const saved = history.find((h) => h.id === uploadJson.dropId);
    assert.ok(saved, "25 MB item must be in history");
    assert.equal(saved.sha256, expectedSha, "Disk SHA-256 must match 25 MB source exactly");

    // Download via GET /api/items/:id/file and verify exact bytes
    const dlRes = await fetch(
      `${baseUrl}/api/items/${encodeURIComponent(uploadJson.dropId)}/file?room=${encodeURIComponent(ROOM_ID)}&token=${encodeURIComponent(TOKEN)}`,
    );
    assert.equal(dlRes.status, 200);
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    assert.equal(dlBuf.byteLength, TWENTY_FIVE_MB);
    const dlSha = crypto.createHash("sha256").update(dlBuf).digest("hex");
    assert.equal(dlSha, expectedSha, "Downloaded file SHA-256 must match 25 MB source exactly");
    console.log("PASS [4] 25 MB full-res upload, disk SHA-256, WS item:added & download verified");

    // 5. Duplicate transferId deduplication
    const dupRes = await fetch(`${baseUrl}/api/upload`, {
      method: "POST",
      headers: {
        "X-Room-Id": ROOM_ID,
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "image/jpeg",
        "X-Filename": "fullres-25mb.jpg",
        "X-Device-Name": "Test-iPhone",
        "X-Transfer-Id": transferId,
      },
      body: Buffer.from("small-retry-body"),
    });
    assert.equal(dupRes.status, 200);
    const dupJson = await dupRes.json();
    assert.equal(dupJson.deduplicated, true);
    assert.equal(history.length, 1, "Duplicate transferId must not create a second item");
    console.log("PASS [5] Duplicate transferId deduplication verified");

    // 6. Add two text items (one via /api/shortcut), pin the 25 MB item, then clear unpinned
    const text1Res = await fetch(
      `${baseUrl}/api/shortcut?room=${encodeURIComponent(ROOM_ID)}&token=${encodeURIComponent(TOKEN)}`,
      {
        method: "POST",
        headers: { "Content-Type": "text/plain", "X-Device-Name": "iOS Shortcut" },
        body: "https://example.com/local-test-1",
      },
    );
    assert.equal(text1Res.status, 200);

    const text2Res = await fetch(`${baseUrl}/api/upload`, {
      method: "POST",
      headers: {
        "X-Room-Id": ROOM_ID,
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: "Unpinned note 2" }),
    });
    assert.equal(text2Res.status, 200);

    // Pin the 25 MB item
    const pinToggleRes = await fetch(
      `${baseUrl}/api/items/${encodeURIComponent(uploadJson.dropId)}/pin`,
      {
        method: "POST",
        headers: { "X-Room-Id": ROOM_ID, Authorization: `Bearer ${TOKEN}` },
      },
    );
    assert.equal(pinToggleRes.status, 200);
    const pinToggleJson = await pinToggleRes.json();
    assert.equal(pinToggleJson.item.pinned, true);

    // Clear unpinned
    const clearRes = await fetch(`${baseUrl}/api/items/clear`, {
      method: "POST",
      headers: { "X-Room-Id": ROOM_ID, Authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(clearRes.status, 200);
    const clearJson = await clearRes.json();
    assert.equal(clearJson.removedCount, 2);
    assert.equal(clearJson.keptPinnedCount, 1);
    assert.equal(history.length, 1);
    assert.equal(history[0].id, uploadJson.dropId, "Pinned item must survive clear");
    console.log("PASS [6] Pin preservation on clear unpinned verified");

    // 7. Single delete & multi-item delete
    const singleDelRes = await fetch(
      `${baseUrl}/api/items/${encodeURIComponent(uploadJson.dropId)}`,
      {
        method: "DELETE",
        headers: { "X-Room-Id": ROOM_ID, Authorization: `Bearer ${TOKEN}` },
      },
    );
    assert.equal(singleDelRes.status, 200);
    assert.equal(history.length, 0);

    const idsToDelete = [];
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`${baseUrl}/api/upload`, {
        method: "POST",
        headers: {
          "X-Room-Id": ROOM_ID,
          Authorization: `Bearer ${TOKEN}`,
          "Content-Type": "text/plain",
        },
        body: `Batch note ${i}`,
      });
      const j = await r.json();
      if (i < 2) idsToDelete.push(j.dropId);
    }
    const multiDelRes = await fetch(`${baseUrl}/api/items/delete`, {
      method: "POST",
      headers: {
        "X-Room-Id": ROOM_ID,
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ids: idsToDelete }),
    });
    assert.equal(multiDelRes.status, 200);
    const multiDelJson = await multiDelRes.json();
    assert.equal(multiDelJson.deletedCount, 2);
    assert.equal(history.length, 1);
    console.log("PASS [7] Single delete & multi-item delete verified");

    // 8. Raw binary POST /api/shortcut upload (simulating Apple Shortcuts Request Body: File)
    const fakeJpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]),
      crypto.randomBytes(64 * 1024),
    ]);
    const expectedJpegSha = crypto.createHash("sha256").update(fakeJpeg).digest("hex");
    const scBinRes = await fetch(
      `${baseUrl}/api/shortcut?room=${encodeURIComponent(ROOM_ID)}&token=${encodeURIComponent(TOKEN)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: fakeJpeg,
      },
    );
    assert.equal(scBinRes.status, 200);
    const scBinJson = await scBinRes.json();
    assert.equal(scBinJson.ok, true);
    assert.equal(scBinJson.status, "delivered");
    assert.equal(scBinJson.item.mimeType, "image/jpeg", "Shortcut raw binary JPEG must be sniffed as image/jpeg");
    assert.equal(scBinJson.item.byteLength, fakeJpeg.byteLength);
    const scSaved = history.find((h) => h.id === scBinJson.dropId);
    assert.ok(scSaved && scSaved.sha256 === expectedJpegSha, "Shortcut raw binary SHA-256 must match exactly");
    console.log("PASS [8] POST /api/shortcut raw binary upload & JPEG MIME sniff verified");

    // 9. Verify PWA shell delivery (/ & /index.html), /sw.js syntax, and multi-port auto-stepping
    const pwaRes = await fetch(`${baseUrl}/`);
    assert.equal(pwaRes.status, 200);
    const pwaHtml = await pwaRes.text();
    assert.ok(pwaHtml.includes("offlineBanner"), "PWA must include offlineBanner");
    assert.ok(!String(pwaRes.headers.get("cache-control") || "").includes("no-store"), "GET / must allow shell caching");

    const idxRes = await fetch(`${baseUrl}/index.html`);
    assert.equal(idxRes.status, 200);

    const swRes = await fetch(`${baseUrl}/sw.js`);
    assert.equal(swRes.status, 200);
    const swJs = await swRes.text();
    new vm.Script(swJs, { filename: "sw.js" });

    // Start a second server requesting the exact same port -> must auto-step to boundPort + 1
    const server2 = new LocalLanServer(
      {
        roomId: ROOM_ID,
        token: TOKEN,
        deviceId: "pc-smoke-2",
        deviceName: "Test-PC-2",
        serverPort: boundPort,
        customShareUrl: "",
        maxUploadMb: 64,
        paused: false,
      },
      {
        onIncomingStreamedFile: async () => ({ ok: true }),
        onIncomingText: async () => ({ ok: true }),
        getHistory: () => [],
        findHistoryItem: () => undefined,
        togglePinHistoryItem: async () => undefined,
        deleteHistoryItems: async () => {},
        clearUnpinnedHistory: async () => ({ removedCount: 0, keptPinnedCount: 0 }),
      },
      APP_VERSION,
      uploadsDir,
    );
    const boundPort2 = await server2.start(boundPort);
    assert.equal(boundPort2, boundPort + 1, "Second server on busy port must auto-step to port + 1");
    await server2.stop();
    console.log("PASS [9] PWA delivery (/ & /index.html), /sw.js syntax & multi-port auto-step verified");

    ws.close();
    // Wait briefly for close handler, then verify mob-smoke-1 remains remembered as offline
    await new Promise((r) => setTimeout(r, 150));
    const devRes = await fetch(`${baseUrl}/api/devices`, {
      headers: { "X-Room-Id": ROOM_ID, Authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(devRes.status, 200);
    const devJson = await devRes.json();
    const remembered = (devJson.devices || []).find((d) => d.deviceId === "mob-smoke-1");
    assert.ok(remembered, "Closed mobile device must remain in remembered devices list");
    assert.equal(remembered.online, false, "Closed mobile device must have online === false");

    // 11. Protocol parity with standalone server: POST /api/devices -> POST /api/pair + GET /api/history
    const addDevRes = await fetch(`${baseUrl}/api/devices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ name: "Second PC", type: "desktop" }),
    });
    assert.equal(addDevRes.status, 201);
    const addDevJson = await addDevRes.json();
    assert.equal(addDevJson.pin.length, 6);
    assert.ok(addDevJson.pwaPairUrl.includes("/app?pair="));

    const pairRes = await fetch(`${baseUrl}/api/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: addDevJson.pin }),
    });
    assert.equal(pairRes.status, 200);
    const pairJson = await pairRes.json();
    assert.equal(pairJson.token, TOKEN);

    const histAliasRes = await fetch(`${baseUrl}/api/history`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(histAliasRes.status, 200);
    console.log("PASS [10-11] Offline device persistence & server protocol parity (/api/devices, /api/pair, /api/history) verified");

    console.log("\nALL CLIPDROP v0.2.4 LOCAL SMOKE TESTS PASSED!");
  } finally {
    await server.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error("SMOKE TEST FAILED:", err);
  process.exit(1);
});
