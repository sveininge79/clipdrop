/**
 * End-to-end verification script for ClipDrop Phase 1 Relay (`worker/`).
 *
 * Uses Node.js built-in WebSocket + fetch (zero external dependencies).
 * Usage:
 *   1. In one terminal: `cd worker && npm run dev`
 *   2. In another:      `cd worker && npm run test:e2e`
 *   (Optional: set RELAY_URL=http://127.0.0.1:8787)
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";

const RELAY_URL = (process.env.RELAY_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
const WS_URL = RELAY_URL.replace(/^http/, "ws");
const MAX_CHUNK_BYTES = 512 * 1024;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeChunkFrame(dropId, chunkIndex, totalChunks, payload) {
  const idBytes = textEncoder.encode(dropId);
  const headerLen = 5 + idBytes.byteLength + 4;
  const frame = new Uint8Array(headerLen + payload.byteLength);
  const view = new DataView(frame.buffer);
  frame[0] = 0x43; // 'C'
  frame[1] = 0x44; // 'D'
  frame[2] = 1;
  frame[3] = 1;
  frame[4] = idBytes.byteLength;
  frame.set(idBytes, 5);
  const metaOffset = 5 + idBytes.byteLength;
  view.setUint16(metaOffset, chunkIndex, false);
  view.setUint16(metaOffset + 2, totalChunks, false);
  frame.set(payload, headerLen);
  return frame;
}

function decodeChunkFrame(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  assert.equal(bytes[0], 0x43);
  assert.equal(bytes[1], 0x44);
  const idLen = bytes[4];
  const dropId = textDecoder.decode(bytes.subarray(5, 5 + idLen));
  const view = new DataView(arrayBuffer);
  const metaOffset = 5 + idLen;
  const chunkIndex = view.getUint16(metaOffset, false);
  const totalChunks = view.getUint16(metaOffset + 2, false);
  const payload = bytes.subarray(5 + idLen + 4);
  return { dropId, chunkIndex, totalChunks, payload };
}

function connectWs(roomId) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_URL}/ws?room=${encodeURIComponent(roomId)}`);
    ws.binaryType = "arraybuffer";
    const queue = [];
    const waiters = [];

    ws.addEventListener("message", (event) => {
      const item =
        typeof event.data === "string"
          ? { kind: "text", data: event.data }
          : { kind: "binary", data: event.data };
      if (waiters.length > 0) {
        const next = waiters.shift();
        next(item);
      } else {
        queue.push(item);
      }
    });

    const nextMessage = (timeoutMs = 5000) =>
      new Promise((res, rej) => {
        if (queue.length > 0) {
          res(queue.shift());
          return;
        }
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(handler);
          if (idx >= 0) waiters.splice(idx, 1);
          rej(new Error(`Timed out waiting for WS message after ${timeoutMs}ms`));
        }, timeoutMs);
        const handler = (item) => {
          clearTimeout(timer);
          res(item);
        };
        waiters.push(handler);
      });

    const nextJsonMatching = async (predicate, timeoutMs = 5000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const msg = await nextMessage(Math.max(100, deadline - Date.now()));
        if (msg.kind !== "text" || msg.data === "pong") continue;
        const parsed = JSON.parse(msg.data);
        if (predicate(parsed)) return parsed;
      }
      throw new Error("Timed out waiting for matching JSON message");
    };

    const receiveDrop = async (timeoutMs = 5000) => {
      const start = await nextJsonMatching((m) => m.type === "drop:start", timeoutMs);
      const chunks = new Array(start.totalChunks);
      let gotEnd = false;
      while (!gotEnd) {
        const msg = await nextMessage(timeoutMs);
        if (msg.kind === "binary") {
          const frame = decodeChunkFrame(msg.data);
          assert.equal(frame.dropId, start.dropId);
          chunks[frame.chunkIndex] = new Uint8Array(frame.payload);
        } else if (msg.data !== "pong") {
          const parsed = JSON.parse(msg.data);
          if (parsed.type === "drop:end" && parsed.dropId === start.dropId) {
            gotEnd = true;
          }
        }
      }
      const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
      const combined = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        combined.set(c, offset);
        offset += c.byteLength;
      }
      return { meta: start, bytes: combined };
    };

    ws.addEventListener("open", () =>
      resolve({ ws, nextMessage, nextJsonMatching, receiveDrop }),
    );
    ws.addEventListener("error", (err) => reject(err));
  });
}

async function run() {
  const roomId = `test_${crypto.randomBytes(8).toString("hex")}`;
  const token = crypto.randomBytes(24).toString("hex");

  console.log(`Testing ClipDrop Relay at ${RELAY_URL} (room=${roomId})`);

  // 1. Health & Mobile PWA endpoints
  const healthRes = await fetch(`${RELAY_URL}/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.version, "0.1.30");
  assert.equal(typeof health.timestamp, "number");
  assert.equal(healthRes.headers.get("access-control-allow-origin"), "*");

  const pwaRes = await fetch(`${RELAY_URL}/`);
  assert.equal(pwaRes.status, 200);
  const pwaHtml = await pwaRes.text();
  assert.ok(pwaHtml.includes("copyPairingSettingsBtn"), "PWA HTML should include Settings Copy Pairing Code button");
  assert.ok(pwaHtml.includes("copyPairingLinkSettingsBtn"), "PWA HTML should include Settings Copy Pairing Link button");
  assert.ok(pwaHtml.includes("settingsBackBtn"), "PWA HTML should include full-view Settings Back button");
  assert.ok(!pwaHtml.includes("copyPairingHeaderBtn"), "PWA header should no longer include Copy Code button");
  assert.ok(pwaHtml.includes("copyScAuth"), "PWA HTML should include iOS Shortcut copy buttons");
  assert.ok(pwaHtml.includes("modeBtnAuto") && pwaHtml.includes("modeBtnLocal") && pwaHtml.includes("modeBtnCloud"), "PWA HTML should include Auto/Local/Cloud transport mode switcher");
  assert.ok(pwaHtml.includes("toggleHistorySelectBtn") && pwaHtml.includes("historyClearConfirmBar"), "PWA HTML should include History multi-select and Clear confirmation UI");
  assert.ok(pwaHtml.includes("retryLanBtn") && pwaHtml.includes("copyLanDropLinkBtn"), "PWA HTML should include Retry LAN button and Local Wi-Fi Shortcut copy button");
  assert.ok(!pwaHtml.includes("Blocked by HTTPS mixed-content policy (Safari/Chrome"), "PWA HTML must not hardcode mixed-content error text on generic failures");

  const manifestRes = await fetch(`${RELAY_URL}/manifest.webmanifest`);
  assert.equal(manifestRes.status, 200);
  const manifest = await manifestRes.json();
  assert.equal(manifest.short_name, "ClipDrop");

  const iconRes = await fetch(`${RELAY_URL}/icon-512.png`);
  assert.equal(iconRes.status, 200);
  assert.equal((await fetch(`${RELAY_URL}/icon-192.png`)).status, 200);
  assert.equal((await fetch(`${RELAY_URL}/apple-touch-icon.png`)).status, 200);
  assert.equal((await fetch(`${RELAY_URL}/favicon.ico`)).status, 200);
  console.log("  [1/12] GET /health + Mobile PWA + Nano Banana icons OK");

  // 2. Desktop connects + initializes room auth + verifies Hibernation auto-ping/pong
  const desktop = await connectWs(roomId);
  desktop.ws.send(
    JSON.stringify({
      type: "auth",
      token,
      deviceId: "pc-main-1",
      deviceName: "Workstation-11",
      role: "desktop",
    }),
  );
  const authOk = await desktop.nextJsonMatching((m) => m.type === "auth:ok");
  assert.equal(authOk.deviceId, "pc-main-1");

  desktop.ws.send("ping");
  let pongReceived = false;
  for (let i = 0; i < 5; i++) {
    const m = await desktop.nextMessage();
    if (m.kind === "text" && m.data === "pong") {
      pongReceived = true;
      break;
    }
  }
  assert.equal(pongReceived, true, "Expected Hibernation auto-response pong");
  console.log("  [2/8] Desktop auth + auto ping/pong OK");

  // 3. Invalid token rejected
  const intruder = await connectWs(roomId);
  intruder.ws.send(
    JSON.stringify({
      type: "auth",
      token: "wrong-token-0123456789abcdef",
      deviceId: "bad-actor",
      deviceName: "Intruder",
      role: "mobile",
    }),
  );
  const authErr = await intruder.nextJsonMatching((m) => m.type === "auth:error");
  assert.equal(authErr.code, "UNAUTHORIZED");
  console.log("  [3/8] Unauthorized token rejected OK");

  // 4. Mobile connects and sees Desktop presence
  const mobile = await connectWs(roomId);
  mobile.ws.send(
    JSON.stringify({
      type: "auth",
      token,
      deviceId: "iphone-16",
      deviceName: "iPhone",
      role: "mobile",
    }),
  );
  const mobileAuth = await mobile.nextJsonMatching((m) => m.type === "auth:ok");
  assert.ok(mobileAuth.devices.some((d) => d.deviceId === "pc-main-1"));
  console.log("  [4/8] Mobile auth + presence OK");

  // 5. Large 1.2 MiB multi-chunk Mobile -> Desktop drop + ACK
  const largePayload = crypto.randomBytes(1_200_000);
  const dropId = crypto.randomUUID();
  const totalChunks = Math.ceil(largePayload.byteLength / MAX_CHUNK_BYTES);

  const desktopDropPromise = desktop.receiveDrop();
  mobile.ws.send(
    JSON.stringify({
      type: "drop:start",
      dropId,
      mimeType: "image/png",
      byteLength: largePayload.byteLength,
      totalChunks,
      targetDeviceId: "pc-main-1",
      source: "mobile",
      filename: "camera-roll.png",
    }),
  );
  for (let i = 0; i < totalChunks; i++) {
    const chunk = largePayload.subarray(
      i * MAX_CHUNK_BYTES,
      Math.min((i + 1) * MAX_CHUNK_BYTES, largePayload.byteLength),
    );
    mobile.ws.send(encodeChunkFrame(dropId, i, totalChunks, chunk));
  }
  mobile.ws.send(JSON.stringify({ type: "drop:end", dropId }));

  const received = await desktopDropPromise;
  assert.equal(received.bytes.byteLength, largePayload.byteLength);
  assert.equal(Buffer.compare(Buffer.from(received.bytes), largePayload), 0);

  desktop.ws.send(JSON.stringify({ type: "drop:ack", dropId, status: "copied" }));
  const status = await mobile.nextJsonMatching(
    (m) => m.type === "drop:status" && m.dropId === dropId && m.status === "delivered",
  );
  assert.equal(status.deliveredTo[0].deviceId, "pc-main-1");
  console.log("  [5/8] 1.2 MiB chunked Mobile -> Desktop relay + ACK OK");

  // 6. iOS Shortcut POST /api/drop (untargeted -> ALL devices: Desktop + Mobile) -> ACK -> 200 OK
  const shortcutPayload = crypto.randomBytes(32_000);
  const shortcutDropPromise = desktop.receiveDrop();
  const shortcutMobilePromise = mobile.receiveDrop();
  const httpDropPromise = fetch(`${RELAY_URL}/api/drop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Room-Id": roomId,
      "Content-Type": "image/heic",
      "X-Filename": "IMG_0001.HEIC",
    },
    body: shortcutPayload,
  });

  const [shortcutReceived, shortcutMobileReceived] = await Promise.all([
    shortcutDropPromise,
    shortcutMobilePromise,
  ]);
  assert.equal(Buffer.compare(Buffer.from(shortcutReceived.bytes), shortcutPayload), 0);
  assert.equal(Buffer.compare(Buffer.from(shortcutMobileReceived.bytes), shortcutPayload), 0);
  assert.equal(shortcutMobileReceived.meta.dropId, shortcutReceived.meta.dropId);
  desktop.ws.send(
    JSON.stringify({
      type: "drop:ack",
      dropId: shortcutReceived.meta.dropId,
      status: "copied",
    }),
  );

  const httpRes = await httpDropPromise;
  assert.equal(httpRes.status, 200);
  const httpBody = await httpRes.json();
  assert.equal(httpBody.status, "delivered");
  console.log("  [6/19] iOS Shortcut POST /api/drop (untargeted -> desktop+mobile) -> ACK -> 200 OK");

  // 7. 60s Offline Buffer: Desktop disconnects -> POST queues -> Desktop reconnects -> Flushed!
  desktop.ws.close(1000, "Simulating Windows sleep");
  await new Promise((r) => setTimeout(r, 150));

  const queuedPayload = crypto.randomBytes(16_000);
  const queuedRes = await fetch(`${RELAY_URL}/api/drop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Room-Id": roomId,
      "X-Target-Device": "pc-main-1",
      "Content-Type": "image/png",
    },
    body: queuedPayload,
  });
  assert.equal(queuedRes.status, 202);
  const queuedBody = await queuedRes.json();
  assert.equal(queuedBody.status, "queued");

  const desktopWoke = await connectWs(roomId);
  const flushedPromise = desktopWoke.receiveDrop();
  desktopWoke.ws.send(
    JSON.stringify({
      type: "auth",
      token,
      deviceId: "pc-main-1",
      deviceName: "Workstation-11",
      role: "desktop",
    }),
  );
  const flushed = await flushedPromise;
  assert.equal(Buffer.compare(Buffer.from(flushed.bytes), queuedPayload), 0);
  console.log("  [7/8] 60s offline buffer + wake reconnect flush OK");

  // 8. Two-Way Sync: Desktop Win+Shift+S snip -> Mobile PWA live feed
  const snipPayload = crypto.randomBytes(24_000);
  const snipDropId = crypto.randomUUID();
  const mobileSnipPromise = mobile.receiveDrop();
  desktopWoke.ws.send(
    JSON.stringify({
      type: "drop:start",
      dropId: snipDropId,
      mimeType: "image/png",
      byteLength: snipPayload.byteLength,
      totalChunks: 1,
      source: "desktop",
      filename: "snip.png",
    }),
  );
  desktopWoke.ws.send(encodeChunkFrame(snipDropId, 0, 1, snipPayload));
  desktopWoke.ws.send(JSON.stringify({ type: "drop:end", dropId: snipDropId }));

  const mobileSnip = await mobileSnipPromise;
  assert.equal(Buffer.compare(Buffer.from(mobileSnip.bytes), snipPayload), 0);
  assert.equal(mobileSnip.meta.source, "desktop");
  console.log("  [8/9] Two-way sync (Desktop snip -> Mobile PWA feed) OK");

  // 9. 6-Char Pairing PIN roundtrip (one-time use) + duplicate deviceId deduplication
  const pinRes = await fetch(`${RELAY_URL}/api/pin`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Room-Id": roomId,
    },
  });
  assert.equal(pinRes.status, 200);
  const pinData = await pinRes.json();
  assert.equal(pinData.ok, true);
  assert.equal(pinData.pin.length, 6);

  const claimRes = await fetch(`${RELAY_URL}/api/pin/claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin: pinData.pin }),
  });
  assert.equal(claimRes.status, 200);
  const claimData = await claimRes.json();
  assert.equal(claimData.roomId, roomId);
  assert.equal(claimData.token, token);

  // Second claim must fail (one-time use)
  const secondClaim = await fetch(`${RELAY_URL}/api/pin/claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pin: pinData.pin }),
  });
  assert.equal(secondClaim.status, 404);

  // Duplicate deviceId reconnect should never create 2 mobile entries
  const mobile2 = await connectWs(roomId);
  mobile2.ws.send(
    JSON.stringify({
      type: "auth",
      token,
      deviceId: "iphone-16",
      deviceName: "iPhone",
      role: "mobile",
    }),
  );
  const mobile2Auth = await mobile2.nextJsonMatching((m) => m.type === "auth:ok");
  const mobileCount = mobile2Auth.devices.filter((d) => d.deviceId === "iphone-16").length;
  assert.equal(mobileCount, 1, "Expected exactly 1 entry for duplicate mobile deviceId");
  console.log("  [9/10] 6-char pairing PIN (one-time) + duplicate deviceId eviction OK");

  // 10. Two-way text/link sync via POST /api/drop (JSON { text }) -> Desktop ACK
  const linkText = "https://developers.cloudflare.com/durable-objects/";
  const desktopTextPromise = desktopWoke.receiveDrop();
  const textHttpPromise = fetch(`${RELAY_URL}/api/drop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Room-Id": roomId,
      "X-Source": "mobile",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text: linkText }),
  });

  const receivedText = await desktopTextPromise;
  assert.ok(receivedText.meta.mimeType.startsWith("text/plain"));
  assert.equal(new TextDecoder().decode(receivedText.bytes), linkText);
  desktopWoke.ws.send(
    JSON.stringify({
      type: "drop:ack",
      dropId: receivedText.meta.dropId,
      status: "copied",
    }),
  );

  const textRes = await textHttpPromise;
  assert.equal(textRes.status, 200);
  const textBody = await textRes.json();
  assert.equal(textBody.status, "delivered");
  console.log("  [10/11] Two-way text/link sync (JSON POST /api/drop -> ACK) OK");

  // 11. Single-URL query auth (?room=...&token=...) + Android share_target manifest + /sw.js
  const manifestJsonRes = await fetch(`${RELAY_URL}/manifest.json`);
  assert.equal(manifestJsonRes.status, 200);
  const manifestJson = await manifestJsonRes.json();
  assert.equal(manifestJson.share_target.action, "/share-target");
  assert.equal(manifestJson.share_target.method, "POST");

  const swRes = await fetch(`${RELAY_URL}/sw.js`);
  assert.equal(swRes.status, 200);
  const swText = await swRes.text();
  assert.ok(swText.includes("/share-target"), "sw.js should handle /share-target");

  const singleUrlDropPromise = desktopWoke.receiveDrop();
  const singleUrlResPromise = fetch(
    `${RELAY_URL}/api/drop?room=${encodeURIComponent(roomId)}&token=${encodeURIComponent(token)}`,
    {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "Single-URL Shortcut test!",
    },
  );
  const singleUrlDrop = await singleUrlDropPromise;
  assert.equal(new TextDecoder().decode(singleUrlDrop.bytes), "Single-URL Shortcut test!");
  desktopWoke.ws.send(
    JSON.stringify({ type: "drop:ack", dropId: singleUrlDrop.meta.dropId, status: "copied" }),
  );
  const singleUrlRes = await singleUrlResPromise;
  assert.equal(singleUrlRes.status, 200);
  console.log("  [11/12] Single-URL ?room=&token= auth + Android share_target + /sw.js OK");

  // 12. WebRTC LAN signaling relay (rtc-offer, rtc-answer, rtc-ice)
  const offerPromise = desktopWoke.nextJsonMatching((m) => m.type === "rtc-offer");
  mobile2.ws.send(
    JSON.stringify({
      type: "rtc-offer",
      targetDeviceId: "pc-main-1",
      sdp: "v=0\r\nfake-offer-sdp",
    }),
  );
  const receivedOffer = await offerPromise;
  assert.equal(receivedOffer.fromDeviceId, "iphone-16");
  assert.equal(receivedOffer.sdp, "v=0\r\nfake-offer-sdp");

  const answerPromise = mobile2.nextJsonMatching((m) => m.type === "rtc-answer");
  desktopWoke.ws.send(
    JSON.stringify({
      type: "rtc-answer",
      targetDeviceId: "iphone-16",
      sdp: "v=0\r\nfake-answer-sdp",
    }),
  );
  const receivedAnswer = await answerPromise;
  assert.equal(receivedAnswer.fromDeviceId, "pc-main-1");
  assert.equal(receivedAnswer.sdp, "v=0\r\nfake-answer-sdp");

  const icePromise = desktopWoke.nextJsonMatching((m) => m.type === "rtc-ice");
  mobile2.ws.send(
    JSON.stringify({
      type: "rtc-ice",
      targetDeviceId: "pc-main-1",
      candidate: { candidate: "candidate:1 1 udp 2122260223 192.168.1.50 54321 typ host" },
    }),
  );
  const receivedIce = await icePromise;
  assert.equal(receivedIce.fromDeviceId, "iphone-16");
  console.log("  [12/14] WebRTC LAN signaling (rtc-offer, rtc-answer, rtc-ice) OK");

  // 13. 24/7 Device-to-Device sync: iPhone -> iPad when 0 PCs are online!
  desktopWoke.ws.close();
  await new Promise((r) => setTimeout(r, 150));

  const ipad = await connectWs(roomId);
  ipad.ws.send(
    JSON.stringify({
      type: "auth",
      token,
      deviceId: "ipad-pro-1",
      deviceName: "iPad",
      role: "mobile",
    }),
  );
  const ipadAuth = await ipad.nextJsonMatching((m) => m.type === "auth:ok");
  assert.equal(ipadAuth.deviceId, "ipad-pro-1");

  // 14a. Verify history_sync arrived on iPad connect with previous room drops
  const initialSync = await ipad.nextJsonMatching((m) => m.type === "history_sync");
  assert.ok(Array.isArray(initialSync.items) && initialSync.items.length > 0, "Expected history_sync items");

  // Send photo from iPhone directly to iPad (0 PCs online)
  const ipadPayload = crypto.getRandomValues(new Uint8Array(32 * 1024));
  const ipadDropPromise = ipad.receiveDrop();
  const ipadPostPromise = fetch(`${RELAY_URL}/api/drop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Room-Id": roomId,
      "X-Target-Device": "all",
      "X-Source": "mobile",
      "X-Device-Id": "iphone-16",
      "X-Device-Name": "iPhone",
      "X-Filename": "ipad-photo.png",
      "Content-Type": "image/png",
    },
    body: ipadPayload,
  });

  const ipadDrop = await ipadDropPromise;
  assert.equal(ipadDrop.meta.fromDeviceName, "iPhone");
  assert.equal(ipadDrop.bytes.byteLength, ipadPayload.byteLength);
  ipad.ws.send(JSON.stringify({ type: "drop:ack", dropId: ipadDrop.meta.dropId, status: "saved" }));

  const ipadPostRes = await ipadPostPromise;
  assert.equal(ipadPostRes.status, 200);
  const ipadPostBody = await ipadPostRes.json();
  assert.equal(ipadPostBody.status, "delivered");
  assert.equal(ipadPostBody.deliveredTo[0].deviceName, "iPad");
  console.log("  [13/14] 24/7 Device-to-Device sync (iPhone -> iPad with 0 PCs online + ACK) OK");

  // 14b. Close iPad, send while closed, reopen iPad -> verify history_sync + GET /api/history/<id> blob
  ipad.ws.close();
  await new Promise((r) => setTimeout(r, 150));

  const blobRes = await fetch(`${RELAY_URL}/api/history/${encodeURIComponent(ipadDrop.meta.dropId)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Room-Id": roomId,
    },
  });
  assert.equal(blobRes.status, 200);
  const fetchedBlob = new Uint8Array(await blobRes.arrayBuffer());
  assert.equal(fetchedBlob.byteLength, ipadPayload.byteLength);
  console.log("  [14/16] Cloud Room SQLite history_sync + GET /api/history/<id> blob OK");

  // 15. Sleeping/offline known device targeting + Forget Device
  // `ipad` just disconnected above, so it should remain remembered as `online: false`
  const statusRes = await fetch(`${RELAY_URL}/api/rooms/${encodeURIComponent(roomId)}/status`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(statusRes.status, 200);
  const statusJson = await statusRes.json();
  const sleepingIpad = statusJson.devices.find((d) => d.deviceId === "ipad-pro-1");
  assert.ok(sleepingIpad, "iPad should remain in known_devices after closing WS");
  assert.equal(sleepingIpad.online, false);

  const sleepSendRes = await fetch(`${RELAY_URL}/api/drop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Room-Id": roomId,
      "X-Target-Device": "ipad-pro-1",
      "X-Source": "mobile",
      "X-Device-Id": "iphone-16",
      "X-Device-Name": "iPhone",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text: "Wake up iPad!" }),
  });
  assert.equal(sleepSendRes.status, 202);
  const sleepSendBody = await sleepSendRes.json();
  assert.equal(sleepSendBody.status, "queued");
  assert.ok(Array.isArray(sleepSendBody.queuedDeviceNames) && sleepSendBody.queuedDeviceNames.includes("iPad"));
  assert.ok(sleepSendBody.message.includes("Asleep"));

  // Forget sleeping iPad and confirm it is removed
  const forgetRes = await fetch(`${RELAY_URL}/api/devices/forget`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Room-Id": roomId,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ deviceId: "ipad-pro-1" }),
  });
  assert.equal(forgetRes.status, 200);
  const afterForgetStatus = await (
    await fetch(`${RELAY_URL}/api/rooms/${encodeURIComponent(roomId)}/status`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  ).json();
  assert.equal(
    afterForgetStatus.devices.some((d) => d.deviceId === "ipad-pro-1"),
    false,
    "Forgotten device should be removed from known_devices",
  );
  console.log("  [15/16] Sleeping known_devices queuing + Forget Device OK");

  // 16. Auto-generated VAPID keypair + /sw.js Web Push handlers
  const vapid1Res = await fetch(`${RELAY_URL}/api/push/vapid-public-key`, {
    headers: { Authorization: `Bearer ${token}`, "X-Room-Id": roomId },
  });
  assert.equal(vapid1Res.status, 200);
  const vapid1 = await vapid1Res.json();
  assert.equal(vapid1.ok, true);
  assert.ok(typeof vapid1.publicKey === "string" && vapid1.publicKey.length >= 80, "Expected Base64URL P-256 VAPID public key");

  // Confirm key is persisted in DO SQLite (identical on second fetch)
  const vapid2 = await (
    await fetch(`${RELAY_URL}/api/push/vapid-public-key`, {
      headers: { Authorization: `Bearer ${token}`, "X-Room-Id": roomId },
    })
  ).json();
  assert.equal(vapid2.publicKey, vapid1.publicKey, "VAPID public key must persist across requests");

  const swPushText = await (await fetch(`${RELAY_URL}/sw.js`)).text();
  assert.ok(swPushText.includes('addEventListener("push"'), "sw.js must handle push events");
  assert.ok(swPushText.includes('addEventListener("notificationclick"'), "sw.js must handle notificationclick");
  console.log("  [16/17] Zero-config auto-generated VAPID keys + /sw.js Web Push handlers OK");

  // 17. Full 3-device mesh: iPhone (smart apostrophe name) + iPad + My-Laptop (Windows PC)
  //     (a) iPhone -> iPad image & text delivery live over WebSocket while My-Laptop is online
  //     (b) iPhone -> My-Laptop drop appears in iPhone's history_sync as direction: "sent"
  const meshRoom = `mesh_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const meshToken = `mesh_tok_${crypto.randomUUID().replace(/-/g, "")}`;
  const smartIphoneName = "Alex\u2019s iPhone"; // includes iOS curly apostrophe U+2019

  const laptop = await connectWs(meshRoom);
  laptop.ws.send(JSON.stringify({ type: "auth", token: meshToken, deviceId: "pc-laptop", deviceName: "My-Laptop", role: "desktop" }));
  await laptop.nextJsonMatching((m) => m.type === "auth:ok");

  const meshIphone = await connectWs(meshRoom);
  meshIphone.ws.send(JSON.stringify({ type: "auth", token: meshToken, deviceId: "mob-iphone", deviceName: smartIphoneName, role: "mobile" }));
  await meshIphone.nextJsonMatching((m) => m.type === "auth:ok");

  const meshIpad = await connectWs(meshRoom);
  meshIpad.ws.send(JSON.stringify({ type: "auth", token: meshToken, deviceId: "mob-ipad", deviceName: "iPad", role: "mobile" }));
  await meshIpad.nextJsonMatching((m) => m.type === "auth:ok");

  // (a1) iPhone -> iPad image drop (URL-encoded non-ASCII headers)
  const meshImgBytes = crypto.getRandomValues(new Uint8Array(24 * 1024));
  const ipadImgPromise = meshIpad.receiveDrop();
  const ipadImgPost = fetch(`${RELAY_URL}/api/drop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "X-Target-Device": "mob-ipad",
      "X-Source": "mobile",
      "X-Device-Id": "mob-iphone",
      "X-Device-Name": encodeURIComponent(smartIphoneName),
      "X-Filename": encodeURIComponent("Skjermbilde æøå 2026.png"),
      "Content-Type": "image/png",
    },
    body: meshImgBytes,
  });
  const gotIpadImg = await ipadImgPromise;
  assert.equal(gotIpadImg.meta.fromDeviceName, smartIphoneName);
  assert.equal(gotIpadImg.meta.filename, "Skjermbilde æøå 2026.png");
  assert.equal(gotIpadImg.bytes.byteLength, meshImgBytes.byteLength);
  meshIpad.ws.send(JSON.stringify({ type: "drop:ack", dropId: gotIpadImg.meta.dropId, status: "saved" }));
  const ipadImgRes = await ipadImgPost;
  assert.equal(ipadImgRes.status, 200);

  // (a2) iPhone -> iPad text drop live over WebSocket
  const ipadTxtPromise = meshIpad.receiveDrop();
  const ipadTxtPost = fetch(`${RELAY_URL}/api/drop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "X-Target-Device": "mob-ipad",
      "X-Source": "mobile",
      "X-Device-Id": "mob-iphone",
      "X-Device-Name": encodeURIComponent(smartIphoneName),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text: "Hello iPad from iPhone!" }),
  });
  const gotIpadTxt = await ipadTxtPromise;
  assert.equal(new TextDecoder().decode(gotIpadTxt.bytes), "Hello iPad from iPhone!");
  meshIpad.ws.send(JSON.stringify({ type: "drop:ack", dropId: gotIpadTxt.meta.dropId, status: "saved" }));
  assert.equal((await ipadTxtPost).status, 200);

  // (b) iPhone -> My-Laptop drop appears in iPhone's history_sync as direction: "sent"
  const laptopDropPromise = laptop.receiveDrop();
  const laptopPostPromise = fetch(`${RELAY_URL}/api/drop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "X-Target-Device": "pc-laptop",
      "X-Source": "mobile",
      "X-Device-Id": "mob-iphone",
      "X-Device-Name": encodeURIComponent(smartIphoneName),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text: "Sent to My-Laptop!" }),
  });
  const gotLaptopDrop = await laptopDropPromise;
  laptop.ws.send(JSON.stringify({ type: "drop:ack", dropId: gotLaptopDrop.meta.dropId, status: "copied" }));
  const laptopPostBody = await (await laptopPostPromise).json();
  assert.equal(laptopPostBody.status, "delivered");

  // Reconnect iPhone and confirm history_sync tags the My-Laptop drop as direction: "sent"
  meshIphone.ws.close();
  await new Promise((r) => setTimeout(r, 120));
  const meshIphoneReconnected = await connectWs(meshRoom);
  meshIphoneReconnected.ws.send(JSON.stringify({ type: "auth", token: meshToken, deviceId: "mob-iphone", deviceName: smartIphoneName, role: "mobile" }));
  await meshIphoneReconnected.nextJsonMatching((m) => m.type === "auth:ok");
  const iphoneSync = await meshIphoneReconnected.nextJsonMatching((m) => m.type === "history_sync");
  const sentLaptopItem = iphoneSync.items.find((it) => it.id === gotLaptopDrop.meta.dropId);
  assert.ok(sentLaptopItem, "iPhone history_sync must contain drop sent to My-Laptop");
  assert.equal(sentLaptopItem.direction, "sent");
  assert.equal(sentLaptopItem.fromDeviceName, smartIphoneName);
  console.log("  [17/18] 3-device mesh (iPhone -> iPad live image+text & iPhone -> My-Laptop sent history_sync) OK");

  // 18. System Check diagnostics: diag:ping -> diag:pong & POST /api/push/test
  const diagTs = Date.now();
  const diagPongPromise = meshIphoneReconnected.nextJsonMatching((m) => m.type === "diag:pong");
  meshIphoneReconnected.ws.send(JSON.stringify({ type: "diag:ping", ts: diagTs }));
  const diagPong = await diagPongPromise;
  assert.equal(diagPong.ts, diagTs);
  assert.equal(typeof diagPong.serverTs, "number");
  assert.ok(diagPong.historyCount >= 3, "Expected >= 3 history items in mesh room");
  assert.ok(diagPong.knownDevicesCount >= 3, "Expected >= 3 known devices in mesh room");
  assert.equal(typeof diagPong.vapidReady, "boolean");

  // Confirm diag:ping did NOT pollute room_history
  const diagPong2Promise = meshIphoneReconnected.nextJsonMatching((m) => m.type === "diag:pong");
  meshIphoneReconnected.ws.send(JSON.stringify({ type: "diag:ping", ts: diagTs + 1 }));
  const diagPong2 = await diagPong2Promise;
  assert.equal(diagPong2.historyCount, diagPong.historyCount, "diag:ping must not add rows to room_history");

  // POST /api/push/test auth check + unsubscribed 404 check
  const unauthPushTest = await fetch(`${RELAY_URL}/api/push/test`, {
    method: "POST",
    headers: { "X-Room-Id": meshRoom, "Content-Type": "application/json" },
    body: JSON.stringify({ deviceId: "mob-iphone" }),
  });
  assert.equal(unauthPushTest.status, 401);

  const noSubPushTest = await fetch(`${RELAY_URL}/api/push/test`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ deviceId: "mob-iphone" }),
  });
  assert.equal(noSubPushTest.status, 404);
  const noSubBody = await noSubPushTest.json();
  assert.equal(noSubBody.ok, false);
  assert.ok(noSubBody.error.includes("No saved push subscription"));
  console.log("  [18/19] System Check diagnostics (GET /health, diag:ping->pong, POST /api/push/test) OK");

  // 19. v0.1.20: Untargeted Shortcut -> all + room_history, GET /api/history resume sync, live drop:ack -> drop:delivered
  // (a) Untargeted iOS Shortcut POST /api/drop delivers live to BOTH My-Laptop (desktop) AND iPad/iPhone (mobile) + saves to room_history
  const scAllBytes = crypto.getRandomValues(new Uint8Array(8 * 1024));
  const laptopScPromise = laptop.receiveDrop();
  const ipadScPromise = meshIpad.receiveDrop();
  const iphoneScPromise = meshIphoneReconnected.receiveDrop();
  const scAllPostPromise = fetch(`${RELAY_URL}/api/drop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "Content-Type": "image/png",
      "X-Filename": "shortcut-all.png",
    },
    body: scAllBytes,
  });
  const [laptopSc, ipadSc, iphoneSc] = await Promise.all([
    laptopScPromise,
    ipadScPromise,
    iphoneScPromise,
  ]);
  assert.equal(laptopSc.meta.dropId, ipadSc.meta.dropId);
  assert.equal(iphoneSc.meta.dropId, ipadSc.meta.dropId);
  assert.equal(ipadSc.bytes.byteLength, scAllBytes.byteLength);
  laptop.ws.send(JSON.stringify({ type: "drop:ack", dropId: laptopSc.meta.dropId, status: "copied" }));
  const scAllRes = await scAllPostPromise;
  assert.equal(scAllRes.status, 200);

  // Confirm the untargeted Shortcut drop was persisted in room_history via GET /api/history
  const histAfterScRes = await fetch(`${RELAY_URL}/api/history`, {
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "X-Device-Id": "mob-ipad",
    },
  });
  assert.equal(histAfterScRes.status, 200);
  const histAfterSc = await histAfterScRes.json();
  assert.equal(histAfterSc.ok, true);
  assert.ok(
    histAfterSc.items.some((it) => it.id === laptopSc.meta.dropId),
    "Untargeted Shortcut drop must be persisted in room_history",
  );

  // (b) Close iPad, send drop from iPhone to sleeping iPad, then fetch GET /api/history as iPad on wake
  meshIpad.ws.close();
  await new Promise((r) => setTimeout(r, 150));

  const missedPostRes = await fetch(`${RELAY_URL}/api/drop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "X-Target-Device": "mob-ipad",
      "X-Source": "mobile",
      "X-Device-Id": "mob-iphone",
      "X-Device-Name": encodeURIComponent(smartIphoneName),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text: "Missed drop while iPad slept!" }),
  });
  assert.equal(missedPostRes.status, 202);
  const missedPostBody = await missedPostRes.json();
  assert.equal(missedPostBody.status, "queued");
  const missedDropId = missedPostBody.dropId;

  // Woken iPad pulls GET /api/history over HTTP immediately on visibilitychange
  const wakeHistRes = await fetch(`${RELAY_URL}/api/history`, {
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "X-Device-Id": "mob-ipad",
    },
  });
  assert.equal(wakeHistRes.status, 200);
  const wakeHist = await wakeHistRes.json();
  const pulledMissed = wakeHist.items.find((it) => it.id === missedDropId);
  assert.ok(pulledMissed, "GET /api/history must return missed drop for newly woken device");
  assert.equal(pulledMissed.direction, "received");
  assert.equal(pulledMissed.textContent, "Missed drop while iPad slept!");

  // (c) Woken iPad reconnects and sends WS drop:ack -> records delivered_to & broadcasts drop:delivered to iPhone!
  const meshIpadWoke = await connectWs(meshRoom);
  meshIpadWoke.ws.send(
    JSON.stringify({
      type: "auth",
      token: meshToken,
      deviceId: "mob-ipad",
      deviceName: "iPad",
      role: "mobile",
    }),
  );
  await meshIpadWoke.nextJsonMatching((m) => m.type === "auth:ok");

  const deliveredEvtPromise = meshIphoneReconnected.nextJsonMatching(
    (m) => m.type === "drop:delivered" && m.dropId === missedDropId,
  );
  meshIpadWoke.ws.send(
    JSON.stringify({
      type: "drop:ack",
      dropId: missedDropId,
      deviceId: "mob-ipad",
      deviceName: "iPad",
      status: "saved",
    }),
  );

  const deliveredEvt = await deliveredEvtPromise;
  assert.equal(deliveredEvt.byDeviceId, "mob-ipad");
  assert.equal(deliveredEvt.byDeviceName, "iPad");
  assert.ok(
    Array.isArray(deliveredEvt.deliveredTo) &&
      deliveredEvt.deliveredTo.some((r) => r.deviceId === "mob-ipad" && r.deviceName === "iPad"),
    "drop:delivered must include deliveredTo receipt for iPad",
  );

  // Also verify HTTP POST /api/drop/ack endpoint works cleanly
  const ackHttpRes = await fetch(`${RELAY_URL}/api/drop/ack`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      dropId: missedDropId,
      deviceId: "mob-ipad",
      deviceName: "iPad",
      status: "saved",
    }),
  });
  assert.equal(ackHttpRes.status, 200);
  meshIpadWoke.ws.close();

  // Confirm deliveredTo is persisted in SQLite room_history when iPhone pulls GET /api/history later
  const senderHistRes = await fetch(`${RELAY_URL}/api/history`, {
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "X-Device-Id": "mob-iphone",
    },
  });
  assert.equal(senderHistRes.status, 200);
  const senderHist = await senderHistRes.json();
  const senderItem = senderHist.items.find((it) => it.id === missedDropId);
  assert.ok(senderItem, "Sender history must contain the sent drop");
  assert.equal(senderItem.direction, "sent");
  assert.ok(
    Array.isArray(senderItem.deliveredTo) &&
      senderItem.deliveredTo.some((r) => r.deviceId === "mob-ipad"),
    "Persisted room_history item must retain deliveredTo after reopen",
  );
  console.log("  [19/20] Untargeted Shortcut -> all + GET /api/history resume sync + live drop:delivered receipts OK");

  // 20. v0.1.27: Multi-MB (> 1.5 MiB) full-res chunked WS relay preserves exact byte size + transportNote + localUrl presence
  const bigBytes = new Uint8Array(2_200_000); // 2.2 MiB (> 1.5 MiB SQLite blob cap)
  for (let i = 0; i < bigBytes.length; i += 4096) {
    bigBytes[i] = (i / 4096) & 0xff;
  }
  const bigDropId = "big-fullres-" + crypto.randomUUID().slice(0, 8);
  const bigTotalChunks = Math.ceil(bigBytes.byteLength / MAX_CHUNK_BYTES);

  // Verify localUrl propagation on device:update
  const presenceWithLanPromise = meshIphoneReconnected.nextJsonMatching(
    (m) =>
      m.type === "presence" &&
      Array.isArray(m.devices) &&
      m.devices.some((d) => d.deviceId === "pc-laptop" && d.localUrl === "http://192.168.1.42:47821"),
  );
  laptop.ws.send(
    JSON.stringify({
      type: "device:update",
      localUrl: "http://192.168.1.42:47821",
    }),
  );
  await presenceWithLanPromise;

  const laptopBigPromise = laptop.receiveDrop();
  meshIphoneReconnected.ws.send(
    JSON.stringify({
      type: "drop:start",
      dropId: bigDropId,
      mimeType: "image/jpeg",
      byteLength: bigBytes.byteLength,
      totalChunks: bigTotalChunks,
      filename: "IMG_48MP_FULL.jpeg",
      targetDeviceId: "pc-laptop",
      source: "mobile",
      transportNote: "HTTPS mixed-content",
    }),
  );
  for (let c = 0; c < bigTotalChunks; c++) {
    const slice = bigBytes.subarray(c * MAX_CHUNK_BYTES, Math.min((c + 1) * MAX_CHUNK_BYTES, bigBytes.byteLength));
    meshIphoneReconnected.ws.send(encodeChunkFrame(bigDropId, c, bigTotalChunks, slice));
  }
  meshIphoneReconnected.ws.send(JSON.stringify({ type: "drop:end", dropId: bigDropId }));

  const gotBig = await laptopBigPromise;
  assert.equal(gotBig.meta.dropId, bigDropId);
  assert.equal(gotBig.meta.filename, "IMG_48MP_FULL.jpeg");
  assert.equal(gotBig.meta.transportNote, "HTTPS mixed-content");
  assert.equal(gotBig.bytes.byteLength, bigBytes.byteLength, "Full-res chunked relay must preserve exact 2.2 MiB byte length");
  assert.equal(gotBig.bytes[0], bigBytes[0]);
  assert.equal(gotBig.bytes[bigBytes.length - 4096], bigBytes[bigBytes.length - 4096]);

  const bigStatusPromise = meshIphoneReconnected.nextJsonMatching(
    (m) => m.type === "drop:status" && m.dropId === bigDropId && m.status === "delivered",
  );
  laptop.ws.send(JSON.stringify({ type: "drop:ack", dropId: bigDropId, status: "copied" }));
  await bigStatusPromise;
  console.log("  [20/21] Multi-MB (2.2 MiB) full-res chunked WS relay + transportNote + localUrl presence OK");

  // 21. v0.1.28: Duplicate transferId deduplication in room_history (keeps single entry, prefers larger/full-res copy)
  const sharedTransferId = "tx-" + crypto.randomUUID();
  const smallFallbackBytes = crypto.getRandomValues(new Uint8Array(12 * 1024)); // 12 KiB smaller copy
  const largeFullResBytes = crypto.getRandomValues(new Uint8Array(48 * 1024)); // 48 KiB full-res copy

  const laptopSmallP = laptop.receiveDrop();
  const postSmall = fetch(`${RELAY_URL}/api/drop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "X-Target-Device": "pc-laptop",
      "X-Source": "mobile",
      "X-Device-Id": "mob-iphone",
      "X-Device-Name": encodeURIComponent(smartIphoneName),
      "X-Filename": "IMG_DEDUP.jpeg",
      "X-Transfer-Id": sharedTransferId,
      "Content-Type": "image/jpeg",
    },
    body: smallFallbackBytes,
  });
  const gotSmall = await laptopSmallP;
  assert.equal(gotSmall.meta.transferId, sharedTransferId);
  laptop.ws.send(JSON.stringify({ type: "drop:ack", dropId: gotSmall.meta.dropId, status: "copied" }));
  assert.equal((await postSmall).status, 200);

  // Now send the larger full-res copy with the SAME transferId -> must replace the smaller row (only 1 history entry!)
  const laptopLargeP = laptop.receiveDrop();
  const postLarge = fetch(`${RELAY_URL}/api/drop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "X-Target-Device": "pc-laptop",
      "X-Source": "mobile",
      "X-Device-Id": "mob-iphone",
      "X-Device-Name": encodeURIComponent(smartIphoneName),
      "X-Filename": "IMG_DEDUP.jpeg",
      "X-Transfer-Id": sharedTransferId,
      "Content-Type": "image/jpeg",
    },
    body: largeFullResBytes,
  });
  const gotLarge = await laptopLargeP;
  assert.equal(gotLarge.meta.transferId, sharedTransferId);
  laptop.ws.send(JSON.stringify({ type: "drop:ack", dropId: gotLarge.meta.dropId, status: "copied" }));
  assert.equal((await postLarge).status, 200);

  // Send a smaller retry AGAIN with the SAME transferId -> must NOT overwrite the larger 48 KiB row or create a duplicate!
  const laptopRetryP = laptop.receiveDrop();
  const postRetry = fetch(`${RELAY_URL}/api/drop`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "X-Target-Device": "pc-laptop",
      "X-Source": "mobile",
      "X-Device-Id": "mob-iphone",
      "X-Device-Name": encodeURIComponent(smartIphoneName),
      "X-Filename": "IMG_DEDUP.jpeg",
      "X-Transfer-Id": sharedTransferId,
      "Content-Type": "image/jpeg",
    },
    body: smallFallbackBytes,
  });
  const gotRetry = await laptopRetryP;
  laptop.ws.send(JSON.stringify({ type: "drop:ack", dropId: gotRetry.meta.dropId, status: "copied" }));
  assert.equal((await postRetry).status, 200);

  const dedupHistRes = await fetch(`${RELAY_URL}/api/history`, {
    headers: {
      Authorization: `Bearer ${meshToken}`,
      "X-Room-Id": meshRoom,
      "X-Device-Id": "mob-iphone",
    },
  });
  assert.equal(dedupHistRes.status, 200);
  const dedupHist = await dedupHistRes.json();
  const dedupMatches = dedupHist.items.filter((it) => it.filename === "IMG_DEDUP.jpeg");
  assert.equal(dedupMatches.length, 1, "Duplicate transferId must record exactly ONE history entry");
  assert.equal(dedupMatches[0].byteLength, largeFullResBytes.byteLength, "Duplicate transferId must keep the larger full-res copy");
  console.log("  [21/21] Duplicate transferId deduplication (single entry, prefers larger full-res copy) OK");

  laptop.ws.close();
  meshIphoneReconnected.ws.close();
  mobile2.ws.close();
  console.log("\nAll ClipDrop relay checks passed!");
}

run().catch((err) => {
  console.error("E2E test failed:", err);
  process.exit(1);
});
