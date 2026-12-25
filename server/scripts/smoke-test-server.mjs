/**
 * ClipDrop Standalone Multi-User Server Smoke Test
 *
 * Verifies:
 *  0. Rendered WebGUI inline <script> & /sw.js JS syntax validity
 *  1. GET and HEAD /api/health return HTTP 200
 *  2. Admin first-run setup + creating two isolated local users (User A and User B)
 *  3. User A creates a device & pairs via PIN; X-Forwarded-Proto: https + X-Forwarded-Host
 *     generates HTTPS URLs and sets Secure on cookies (while plain HTTP omits Secure)
 *  4. User A uploads full-res JPEG via POST /api/shortcut (raw binary) and POST /api/upload
 *     (multipart with thumbnail), verifying exact bytes in CLIPDROP_MEDIA_DIR and thumb in CLIPDROP_CONFIG_DIR
 *  5. User B cannot read or delete User A's files (403 Forbidden)
 *  6. User A deleting an item broadcasts WS item_deleted and physically removes both media & thumb files
 *  7. Revoking User A's device rejects subsequent calls immediately (401 Unauthorized)
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { WebSocket } = require("ws");
const { ServerStore } = require("../dist/store.js");
const { ClipDropServer } = require("../dist/server.js");

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "clipdrop-srv-smoke-"));
const configDir = path.join(tmpRoot, "config");
const mediaDir = path.join(tmpRoot, "media");

function extractCookie(res, name) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of raw) {
    if (c.startsWith(`${name}=`)) return c;
  }
  const single = res.headers.get("set-cookie") || "";
  if (single.includes(`${name}=`)) return single;
  return "";
}

function cookiePair(setCookieStr) {
  return (setCookieStr || "").split(";")[0].trim();
}

async function run() {
  const store = new ServerStore({ configDir, mediaDir });
  const server = new ClipDropServer(store);
  const port = await server.start(0, "127.0.0.1");
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`Server started at ${baseUrl}`);

  try {
    // 0. Rendered Admin WebGUI (`/`), Mobile PWA (`/app`), manifest, icons & `/sw.js` syntax
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes("Admin WebGUI"), "GET / must render Server Admin WebGUI");
    assert.ok(!html.includes("Open Mobile PWA"), "GET / header/UI must NOT render the redundant Open Mobile PWA button");
    assert.ok(!html.includes('id="dropZone"') && !html.includes('id="feedGrid"'), "GET / Admin WebGUI must NOT contain transfer feed or upload dropzone");
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.length >= 1, "Expected inline <script> in Admin WebGUI");
    for (const m of scripts) {
      new vm.Script(m[1], { filename: "admin-webgui-inline.js" });
    }

    const appRes = await fetch(`${baseUrl}/app`);
    assert.equal(appRes.status, 200);
    const appHtml = await appRes.text();
    assert.ok(appHtml.includes('id="feedGrid"') && appHtml.includes('id="dockWrap"') && appHtml.includes('id="fabPlusBtn"'), "GET /app must render floating bottom dock, + button, and feedGrid");
    assert.ok(appHtml.includes('id="sendSheet"') && appHtml.includes('id="photoViewer"'), "GET /app must include Send bottom sheet and Full-View Photo Lightbox");
    assert.ok(!appHtml.includes("black-translucent"), "GET /app must NOT include apple-mobile-web-app-status-bar-style black-translucent");
    assert.ok(appHtml.includes("env(safe-area-inset-top)") && appHtml.includes("min-height: 100vh"), "GET /app must include safe-area-inset-top and min-height: 100vh");
    assert.ok(!appHtml.includes("Sign Out"), "GET /app header must NOT render a Sign Out button");
    assert.ok(appHtml.includes("<title>ClipDrop</title>"), "GET /app title must be clean ClipDrop without server name");
    assert.ok(appHtml.includes("navigator.clipboard.read") && appHtml.includes('contenteditable="true"'), "GET /app must include clipboard.read and contenteditable paste fallback");
    assert.ok(appHtml.includes('id="pushToggleInput"') && appHtml.includes("#22c55e") && appHtml.includes("status-dot-online"), "GET /app must include push notification switch and green online device styling");
    assert.ok(appHtml.includes("copyTextReliable") && appHtml.includes("normalizeExternalUrl"), "GET /app must include copyTextReliable and normalizeExternalUrl");
    assert.ok(appHtml.includes('id="fileViewer"') && appHtml.includes('id="fvCloseBtn"') && appHtml.includes('id="viewModeBtn"'), "GET /app must include #fileViewer with close control and #viewModeBtn List/Boxes toggle");
    const appScripts = [...appHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.ok(appScripts.length >= 1, "Expected inline <script> in Mobile PWA /app");
    for (const m of appScripts) {
      new vm.Script(m[1], { filename: "mobile-pwa-inline.js" });
    }

    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    const manifest = await manifestRes.json();
    assert.equal(manifest.start_url, "/app");
    assert.equal(manifest.scope, "/");
    assert.equal(manifest.display, "standalone");
    assert.ok(manifest.icons.some((i) => i.sizes === "192x192" && i.src === "/icon-192.png"));
    assert.ok(manifest.icons.some((i) => i.sizes === "512x512" && i.src === "/icon-512.png"));

    const icon512Res = await fetch(`${baseUrl}/icon-512.png`);
    assert.equal(icon512Res.status, 200);
    assert.equal(icon512Res.headers.get("content-type"), "image/png");

    const swRes = await fetch(`${baseUrl}/sw.js`);
    assert.equal(swRes.status, 200);
    const swText = await swRes.text();
    assert.ok(swText.includes('addEventListener("push"') && swText.includes('addEventListener("notificationclick"'), "/sw.js must contain push and notificationclick listeners");
    new vm.Script(swText, { filename: "sw.js" });
    console.log("PASS [0] Admin WebGUI (/), Mobile PWA (/app), manifest (/app + 192/512 PNG), & /sw.js push listeners valid");

    // 1. GET & HEAD /api/health
    const hGet = await fetch(`${baseUrl}/api/health`);
    assert.equal(hGet.status, 200);
    const hJson = await hGet.json();
    assert.equal(hJson.ok, true);
    assert.equal(hJson.mode, "server");
    assert.equal(hJson.setupRequired, true);

    const hHead = await fetch(`${baseUrl}/api/health`, { method: "HEAD" });
    assert.equal(hHead.status, 200);
    console.log("PASS [1] GET & HEAD /api/health return HTTP 200");

    // 2. Admin setup + create User A and User B
    const setupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serverName: "Smoke Unraid ClipDrop",
        username: "admin",
        displayName: "Admin",
        password: "admin-password-123",
      }),
    });
    assert.equal(setupRes.status, 201);
    const setupJson = await setupRes.json();
    assert.ok(
      typeof setupJson.recoveryKey === "string" && setupJson.recoveryKey.split("-").length === 6,
      "Setup must return a 6-group one-time recovery key",
    );
    const initialRecoveryKey = setupJson.recoveryKey;
    const adminSetCookie = extractCookie(setupRes, "clipdrop_session");
    assert.ok(adminSetCookie && !/;\s*Secure\b/i.test(adminSetCookie), "Plain HTTP cookie must NOT set Secure");
    const adminCookie = cookiePair(adminSetCookie);

    const createARes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        username: "usera",
        displayName: "User A",
        password: "usera-password-123",
        role: "user",
        quotaMb: 500,
      }),
    });
    assert.equal(createARes.status, 201);
    const { user: userA } = await createARes.json();

    const createBRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        username: "userb",
        displayName: "User B",
        password: "userb-password-123",
        role: "user",
      }),
    });
    assert.equal(createBRes.status, 201);
    console.log("PASS [2] Admin setup & multi-user creation (User A, User B) verified");

    // 3. User A login, create device behind Tailscale Serve proxy headers, pair via PIN
    const loginARes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-Proto": "https",
        "X-Forwarded-Host": "clipdrop.example.ts.net",
      },
      body: JSON.stringify({ username: "usera", password: "usera-password-123" }),
    });
    assert.equal(loginARes.status, 200);
    const userASetCookie = extractCookie(loginARes, "clipdrop_session");
    assert.ok(/;\s*Secure\b/i.test(userASetCookie), "X-Forwarded-Proto: https MUST set Secure on session cookie");
    const userACookie = cookiePair(userASetCookie);

    const addDevRes = await fetch(`${baseUrl}/api/devices`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: userACookie,
        "X-Forwarded-Proto": "https",
        "X-Forwarded-Host": "clipdrop.example.ts.net",
      },
      body: JSON.stringify({ name: "User A iPhone", type: "iphone" }),
    });
    assert.equal(addDevRes.status, 201);
    const devData = await addDevRes.json();
    assert.equal(devData.publicOrigin, "https://clipdrop.example.ts.net");
    assert.ok(devData.pwaPairUrl.startsWith("https://clipdrop.example.ts.net/app?pair="));
    assert.ok(devData.shortcutEndpoint.startsWith("https://clipdrop.example.ts.net/api/shortcut?"));
    assert.equal(devData.pin.length, 6);

    // Verify localhost Host auto-substitutes LAN IPv4 (never emits localhost in pairing QR when LAN IP exists)
    const ovRes = await fetch(`${baseUrl}/api/overview`, { headers: { Cookie: adminCookie } });
    assert.equal(ovRes.status, 200);
    const ovJson = await ovRes.json();
    assert.equal(ovJson.ok, true);
    assert.ok(ovJson.pwaUrl.endsWith("/app"), "Overview pwaUrl must end with /app");
    assert.ok(!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(ovJson.publicOrigin) || !ovJson.lanUrl || ovJson.lanUrl.includes("127.0.0.1"), "localhost Host should substitute LAN IPv4 when available");

    const pairRes = await fetch(`${baseUrl}/api/pair`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Forwarded-Proto": "https",
        "X-Forwarded-Host": "clipdrop.example.ts.net",
      },
      body: JSON.stringify({ pin: devData.pin }),
    });
    assert.equal(pairRes.status, 200);
    const pairCookie = extractCookie(pairRes, "clipdrop_device");
    assert.ok(/;\s*Secure\b/i.test(pairCookie), "X-Forwarded-Proto: https MUST set Secure on device cookie");
    const pairJson = await pairRes.json();
    assert.equal(pairJson.token, devData.token);

    // 3b. Web Push VAPID public key & per-device subscription storage
    const vapidRes = await fetch(`${baseUrl}/api/push/vapid-key`, {
      headers: { Authorization: `Bearer ${devData.token}` },
    });
    assert.equal(vapidRes.status, 200);
    const vapidJson = await vapidRes.json();
    assert.ok(typeof vapidJson.publicKey === "string" && vapidJson.publicKey.length >= 60, "GET /api/push/vapid-key must return a valid VAPID public key");

    const subRes = await fetch(`${baseUrl}/api/push/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${devData.token}` },
      body: JSON.stringify({
        subscription: {
          endpoint: "https://web.push.apple.com/smoke-test-endpoint",
          keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
        },
      }),
    });
    assert.equal(subRes.status, 200);
    const subJson = await subRes.json();
    assert.equal(subJson.ok, true);
    assert.equal(subJson.deviceId, devData.device.id);

    const unsubRes = await fetch(`${baseUrl}/api/push/subscribe`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${devData.token}` },
    });
    assert.equal(unsubRes.status, 200);
    console.log("PASS [3] PIN pairing, Tailscale Serve HTTPS/Secure cookies & VAPID push subscribe/unsubscribe verified");

    // 4. User A uploads via POST /api/shortcut (raw binary JPEG) & POST /api/upload (multipart + thumb)
    const jpegBytes = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]),
      crypto.randomBytes(64 * 1024),
    ]);
    const expectedSha = crypto.createHash("sha256").update(jpegBytes).digest("hex");

    const scRes = await fetch(
      `${baseUrl}/api/shortcut?room=${encodeURIComponent(userA.roomId)}&token=${encodeURIComponent(devData.token)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: jpegBytes,
      },
    );
    assert.equal(scRes.status, 200);
    const scJson = await scRes.json();
    assert.equal(scJson.ok, true);
    assert.equal(scJson.item.mimeType, "image/jpeg");
    assert.equal(scJson.item.sha256, expectedSha);

    const scRecord = store.findHistoryItem(scJson.dropId);
    const scAbsMedia = store.resolveMediaAbsPath(scRecord.mediaRelPath);
    assert.ok(scAbsMedia && fs.existsSync(scAbsMedia), "Shortcut media file must exist in CLIPDROP_MEDIA_DIR");
    assert.equal(fs.statSync(scAbsMedia).size, jpegBytes.byteLength);

    // Multipart upload with thumbnail
    const fd = new FormData();
    fd.append("file", new Blob([jpegBytes], { type: "image/jpeg" }), "fullres-photo.jpg");
    fd.append("thumbnail", new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xd9])], { type: "image/jpeg" }), "thumb.jpg");
    const upRes = await fetch(`${baseUrl}/api/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${devData.token}` },
      body: fd,
    });
    assert.equal(upRes.status, 200);
    const upJson = await upRes.json();
    const upRecord = store.findHistoryItem(upJson.dropId);
    const upAbsMedia = store.resolveMediaAbsPath(upRecord.mediaRelPath);
    const upAbsThumb = store.resolveThumbAbsPath(upRecord.thumbRelPath);
    assert.ok(upAbsMedia && fs.existsSync(upAbsMedia), "Multipart original must exist in CLIPDROP_MEDIA_DIR");
    assert.ok(upAbsThumb && fs.existsSync(upAbsThumb), "Thumbnail must exist in CLIPDROP_CONFIG_DIR/thumbs");

    // Verify GET /api/files/:id?download=1 sends Content-Disposition: attachment
    const dlAttachRes = await fetch(`${baseUrl}/api/files/${encodeURIComponent(upJson.dropId)}?download=1`, {
      headers: { Authorization: `Bearer ${devData.token}` },
    });
    assert.equal(dlAttachRes.status, 200);
    assert.ok(
      String(dlAttachRes.headers.get("content-disposition") || "").toLowerCase().startsWith("attachment;"),
      "GET /api/files/:id?download=1 must return Content-Disposition: attachment",
    );
    console.log("PASS [4] POST /api/shortcut, multipart POST /api/upload split storage & ?download=1 attachment verified");

    // 5. User B cannot read or delete User A's files (403)
    const loginBRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "userb", password: "userb-password-123" }),
    });
    assert.equal(loginBRes.status, 200);
    const userBCookie = cookiePair(extractCookie(loginBRes, "clipdrop_session"));

    const bReadFile = await fetch(`${baseUrl}/api/files/${encodeURIComponent(upJson.dropId)}`, {
      headers: { Cookie: userBCookie },
    });
    assert.equal(bReadFile.status, 403, "User B must get 403 reading User A's file");

    const bDelFile = await fetch(`${baseUrl}/api/history/${encodeURIComponent(upJson.dropId)}`, {
      method: "DELETE",
      headers: { Cookie: userBCookie },
    });
    assert.equal(bDelFile.status, 403, "User B must get 403 deleting User A's item");

    // Verify paired non-admin device token can call POST/DELETE /api/devices for its OWN workspace
    // while /api/admin/users remains strictly 403 Forbidden for device tokens & non-admins
    const devTokenAdminRes = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: `Bearer ${devData.token}` },
    });
    assert.equal(devTokenAdminRes.status, 403, "Paired device token must get 403 on /api/admin/users");

    const devTokenAddRes = await fetch(`${baseUrl}/api/devices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${devData.token}` },
      body: JSON.stringify({ name: "User A iPad via Desktop", type: "iphone" }),
    });
    assert.equal(devTokenAddRes.status, 201, "Paired device token must be allowed to add device to own workspace");
    const dev2 = await devTokenAddRes.json();
    assert.ok(dev2.pwaPairUrl.includes("/app?pair="));
    const devTokenRevRes = await fetch(`${baseUrl}/api/devices/${encodeURIComponent(dev2.device.id)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${devData.token}` },
    });
    assert.equal(devTokenRevRes.status, 200, "Paired device token must be allowed to revoke own workspace device");
    console.log("PASS [5] Multi-user isolation (403) + client-scoped /api/devices + admin-only /api/admin/* verified");

    // 6. User A connects WS, deletes item -> WS item_deleted received & physical files deleted from disk
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("WS auth timeout")), 4000);
      ws.on("open", () => ws.send(JSON.stringify({ type: "auth", token: devData.token })));
      ws.on("message", (d) => {
        const msg = JSON.parse(d.toString("utf8"));
        if (msg.type === "auth:ok") {
          clearTimeout(t);
          resolve();
        }
      });
      ws.on("error", reject);
    });

    const deletedPromise = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("WS item_deleted timeout")), 4000);
      ws.on("message", (d) => {
        const msg = JSON.parse(d.toString("utf8"));
        if (msg.type === "item_deleted" && msg.ids?.includes(upJson.dropId)) {
          clearTimeout(t);
          resolve(msg);
        }
      });
    });

    const aDelRes = await fetch(`${baseUrl}/api/history/${encodeURIComponent(upJson.dropId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${devData.token}` },
    });
    assert.equal(aDelRes.status, 200);
    await deletedPromise;
    assert.equal(fs.existsSync(upAbsMedia), false, "Original media file must be physically deleted from disk");
    assert.equal(fs.existsSync(upAbsThumb), false, "Thumbnail file must be physically deleted from disk");
    console.log("PASS [6] Client deletion physically removed media + thumb & broadcast WS item_deleted");

    // 7. Revoke device -> subsequent calls immediately return 401
    const revRes = await fetch(`${baseUrl}/api/devices/${encodeURIComponent(devData.device.id)}`, {
      method: "DELETE",
      headers: { Cookie: userACookie },
    });
    assert.equal(revRes.status, 200);

    const afterRevRes = await fetch(`${baseUrl}/api/history`, {
      headers: { Authorization: `Bearer ${devData.token}` },
    });
    assert.equal(afterRevRes.status, 401, "Revoked device token must immediately return 401");
    ws.close();
    console.log("PASS [7] Revoked device rejected immediately with 401");

    // 8. Admin One-Time Recovery Key: invalid key rejected, valid key resets password & rotates key,
    //    old key & old session rejected, and 5 failed attempts trigger 429 rate limiting
    const badRecRes = await fetch(`${baseUrl}/api/auth/recover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        recoveryKey: "AAAA-BBBB-CCCC-DDDD-EEEE-FFFF",
        newPassword: "new-admin-password-456",
      }),
    });
    assert.equal(badRecRes.status, 401, "Invalid recovery key must be rejected with 401");

    const okRecRes = await fetch(`${baseUrl}/api/auth/recover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        recoveryKey: initialRecoveryKey,
        newPassword: "new-admin-password-456",
      }),
    });
    assert.equal(okRecRes.status, 200, "Valid recovery key must reset admin password");
    const okRecJson = await okRecRes.json();
    assert.ok(
      okRecJson.recoveryKey && okRecJson.recoveryKey !== initialRecoveryKey,
      "Recovery must rotate and return a fresh recovery key",
    );

    // Old admin session cookie must be revoked immediately
    const oldSessCheck = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(oldSessCheck.status, 403, "Old admin session must be revoked after recovery");

    // Reusing the old recovery key must fail, and 5 consecutive failures trigger 429 rate limit
    for (let attempt = 0; attempt < 5; attempt++) {
      const reuseRes = await fetch(`${baseUrl}/api/auth/recover`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: "admin",
          recoveryKey: initialRecoveryKey,
          newPassword: "another-password-789",
        }),
      });
      assert.equal(reuseRes.status, 401, "Reused old recovery key must return 401");
    }
    const rateLimitedRes = await fetch(`${baseUrl}/api/auth/recover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        recoveryKey: okRecJson.recoveryKey,
        newPassword: "blocked-password-999",
      }),
    });
    assert.equal(rateLimitedRes.status, 429, "6th attempt after 5 failures must return 429 Too Many Requests");

    // Admin can log in with the new password
    const newAdminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "new-admin-password-456" }),
    });
    assert.equal(newAdminLogin.status, 200, "Admin must log in with recovered password");
    console.log("PASS [8] Admin recovery key reset, key rotation, session revocation & 429 rate limiting verified");

    // 9. Built-in CLI fallback (clipdrop-reset-password) updates password on disk and works immediately
    //    on the already-running server without losing /media files or users
    const cliOut = execFileSync(
      process.execPath,
      [
        path.resolve("dist/cli-reset-password.js"),
        "--config-dir",
        configDir,
        "--user",
        "admin",
        "--password",
        "cli-reset-password-999",
      ],
      { encoding: "utf8" },
    );
    assert.ok(cliOut.includes("Success:"), "CLI reset must report success");

    // Immediately log in on the ALREADY-RUNNING server without restarting
    const cliLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "cli-reset-password-999" }),
    });
    assert.equal(cliLoginRes.status, 200, "Running server must immediately accept CLI-reset password without restart");
    assert.ok(fs.existsSync(scAbsMedia), "CLI reset must preserve existing /media files on disk");
    console.log("PASS [9] clipdrop-reset-password CLI live reload & media preservation verified");

    // 10. Guaranteed Offline Auto-Delivery Test (Phone -> Offline Desktop -> Reconnect Sync -> Ack -> Delete Prune)
    // Log in fresh as usera (since PASS [9] CLI reset rotated sessionSecret and revoked older web sessions)
    const freshLoginARes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "usera", password: "usera-password-123" }),
    });
    assert.equal(freshLoginARes.status, 200);
    const freshUserACookie = cookiePair(extractCookie(freshLoginARes, "clipdrop_session"));

    const addPhoneRes = await fetch(`${baseUrl}/api/devices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: freshUserACookie },
      body: JSON.stringify({ name: "OfflineTest Phone", type: "iphone" }),
    });
    assert.equal(addPhoneRes.status, 201);
    const phoneDev = await addPhoneRes.json();

    const addDeskRes = await fetch(`${baseUrl}/api/devices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: freshUserACookie },
      body: JSON.stringify({ name: "OfflineTest Desktop", type: "desktop" }),
    });
    assert.equal(addDeskRes.status, 201);
    const deskDev = await addDeskRes.json();

    // Device B (Desktop) is DISCONNECTED. Device A (Phone) uploads a full-res image + text clip.
    const offImgBytes = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]),
      crypto.randomBytes(16 * 1024),
    ]);
    const offImgRes = await fetch(`${baseUrl}/api/upload`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${phoneDev.token}`,
        "Content-Type": "image/jpeg",
        "X-Filename": "offline-photo.jpg",
      },
      body: offImgBytes,
    });
    assert.equal(offImgRes.status, 200);
    const offImgJson = await offImgRes.json();
    assert.ok(offImgJson.seq > 0, "Uploaded offline image must receive monotonic seq > 0");

    const offTxtRes = await fetch(`${baseUrl}/api/upload`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${phoneDev.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text: "Sent while Desktop was asleep" }),
    });
    assert.equal(offTxtRes.status, 200);
    const offTxtJson = await offTxtRes.json();
    assert.ok(offTxtJson.seq > offImgJson.seq, "Second item seq must be strictly greater than first item seq");

    // Verify image persisted on disk even with 0 other online devices
    const offImgRec = store.findHistoryItem(offImgJson.dropId);
    const offImgPath = store.resolveMediaAbsPath(offImgRec.mediaRelPath);
    assert.ok(offImgPath && fs.existsSync(offImgPath), "Offline image must be saved in CLIPDROP_MEDIA_DIR");

    // Helper to connect Device B and wait for the automatic `sync` frame
    const connectAndSync = (token, lastSeq) =>
      new Promise((resolve, reject) => {
        const sock = new WebSocket(`ws://127.0.0.1:${port}/ws?lastSeq=${lastSeq}`);
        const t = setTimeout(() => {
          sock.close();
          reject(new Error("WS sync timeout"));
        }, 4000);
        sock.on("open", () => sock.send(JSON.stringify({ type: "auth", token, lastSeq })));
        sock.on("message", (d) => {
          const msg = JSON.parse(d.toString("utf8"));
          if (msg.type === "sync") {
            clearTimeout(t);
            resolve({ sock, sync: msg });
          }
        });
        sock.on("error", (err) => {
          clearTimeout(t);
          reject(err);
        });
      });

    // Verify GET /api/history includes inline textContent for text/link items
    const histCheckRes = await fetch(`${baseUrl}/api/history`, {
      headers: { Authorization: `Bearer ${phoneDev.token}` },
    });
    assert.equal(histCheckRes.status, 200);
    const histCheckJson = await histCheckRes.json();
    const txtInHist = (histCheckJson.items || []).find((x) => x.id === offTxtJson.dropId);
    assert.equal(txtInHist?.textContent, "Sent while Desktop was asleep", "GET /api/history must include inline textContent");

    // Connect Device B with lastSeq=0 -> automatically receives both missed items in sync.missedItems
    const conn1 = await connectAndSync(deskDev.token, 0);
    assert.ok(conn1.sync.latestSeq >= offTxtJson.seq);
    const missedIds1 = conn1.sync.missedItems.map((m) => m.id);
    assert.ok(missedIds1.includes(offImgJson.dropId), "Device B sync.missedItems must include offline photo");
    assert.ok(missedIds1.includes(offTxtJson.dropId), "Device B sync.missedItems must include offline text");

    // Acknowledge receipt via WS ack (and verify HTTP ack works too)
    conn1.sock.send(JSON.stringify({ type: "ack", upToSeq: conn1.sync.latestSeq }));
    const ackHttpRes = await fetch(`${baseUrl}/api/history/ack`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${deskDev.token}` },
      body: JSON.stringify({ upToSeq: conn1.sync.latestSeq }),
    });
    assert.equal(ackHttpRes.status, 200);
    conn1.sock.close();

    // Reconnect Device B with latestSeq -> missedItems must now be empty []
    const conn2 = await connectAndSync(deskDev.token, conn1.sync.latestSeq);
    assert.equal(conn2.sync.missedItems.length, 0, "Acknowledged items must NOT be re-delivered in missedItems");
    conn2.sock.close();

    // Disconnect Device B, delete the offline text item from Device A, reconnect Device B -> pruned from sync.items
    const delOffRes = await fetch(`${baseUrl}/api/history/${encodeURIComponent(offTxtJson.dropId)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${phoneDev.token}` },
    });
    assert.equal(delOffRes.status, 200);

    const conn3 = await connectAndSync(deskDev.token, conn1.sync.latestSeq);
    assert.equal(
      conn3.sync.items.some((it) => it.id === offTxtJson.dropId),
      false,
      "Deleted item must be pruned from sync.items on reconnect",
    );
    assert.equal(
      conn3.sync.items.some((it) => it.id === offImgJson.dropId),
      true,
      "Remaining offline photo must still be present in sync.items",
    );
    conn3.sock.close();
    console.log("PASS [10] Offline auto-delivery (seq, missedItems on WS connect, ack, zero re-notify, delete prune) verified");

    // 11. Target Device Routing & Raw .HEIC Preservation Test
    const addDevCRes = await fetch(`${baseUrl}/api/devices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: freshUserACookie },
      body: JSON.stringify({ name: "OfflineTest iPad", type: "iphone" }),
    });
    assert.equal(addDevCRes.status, 201);
    const devC = await addDevCRes.json();

    // Phone uploads a raw .HEIC file targeted ONLY to Desktop (deskDev), NOT iPad (devC)
    const heicBytes = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]),
      crypto.randomBytes(8 * 1024),
    ]);
    const fdHeic = new FormData();
    fdHeic.append("file", new Blob([heicBytes], { type: "image/heic" }), "IMG_9999.HEIC");
    fdHeic.append("targetDeviceIds", JSON.stringify([deskDev.device.id]));
    const heicRes = await fetch(`${baseUrl}/api/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${phoneDev.token}` },
      body: fdHeic,
    });
    assert.equal(heicRes.status, 200);
    const heicJson = await heicRes.json();
    assert.equal(heicJson.item.filename, "IMG_9999.HEIC", "Original .HEIC filename must be preserved");
    assert.equal(heicJson.item.byteLength, heicBytes.byteLength, "Original .HEIC byteLength must be preserved untouched");
    assert.equal(heicJson.item.mimeType, "image/heic", "Original image/heic MIME must be preserved");
    assert.deepEqual(heicJson.item.targetDeviceIds, [deskDev.device.id]);
    assert.deepEqual(heicJson.item.targetDeviceNames, ["OfflineTest Desktop"]);

    // Desktop (target) MUST see the targeted .HEIC in sync.missedItems and GET /api/history
    const deskTargetConn = await connectAndSync(deskDev.token, 0);
    assert.ok(
      deskTargetConn.sync.missedItems.some((m) => m.id === heicJson.dropId),
      "Targeted Desktop must receive targeted .HEIC in sync.missedItems",
    );
    deskTargetConn.sock.close();

    // Device C (NOT targeted) MUST NOT see the targeted .HEIC in sync.items, sync.missedItems, or GET /api/history
    const devCConn = await connectAndSync(devC.token, 0);
    assert.equal(
      devCConn.sync.items.some((it) => it.id === heicJson.dropId),
      false,
      "Non-targeted Device C must NOT see item targeted only to Desktop in sync.items",
    );
    assert.equal(
      devCConn.sync.missedItems.some((it) => it.id === heicJson.dropId),
      false,
      "Non-targeted Device C must NOT receive item in sync.missedItems",
    );
    devCConn.sock.close();

    const devCHistRes = await fetch(`${baseUrl}/api/history`, {
      headers: { Authorization: `Bearer ${devC.token}` },
    });
    const devCHistJson = await devCHistRes.json();
    assert.equal(
      (devCHistJson.items || []).some((it) => it.id === heicJson.dropId),
      false,
      "Non-targeted Device C must NOT see targeted item in GET /api/history",
    );
    console.log("PASS [11] Target device routing isolation & untouched raw .HEIC upload preservation verified");

    console.log("\nALL CLIPDROP STANDALONE SERVER SMOKE TESTS PASSED!");
  } finally {
    await server.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error("SERVER SMOKE TEST FAILED:", err);
  process.exit(1);
});
