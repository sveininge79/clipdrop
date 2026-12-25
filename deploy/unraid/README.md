# ClipDrop Server on Unraid

Run **ClipDrop Server** as a lightweight, always-on multi-user Docker container on **Unraid**, with split Appdata/Array storage and first-class **Unraid Tailscale Serve** support.

---

## Installation on Unraid

### Option A: Unraid Community Applications / XML Template
Template URL:
```text
https://raw.githubusercontent.com/sveininge79/clipdrop/main/deploy/unraid/clipdrop-server.xml
```

Docker Image:
```text
ghcr.io/sveininge79/clipdrop-server:latest
```

### Recommended Volume Mappings

| Container Path | Unraid Host Path | Purpose |
| :--- | :--- | :--- |
| `/config` | `/mnt/user/appdata/clipdrop` | Fast SSD/cache storage for `state.json`, lightweight thumbnails, and `/config/.tailscale_state` |
| `/media` | `/mnt/user/clipdrop` | Array or media share for full-resolution original photos & files (organized per user) |

Default port: **`47821`** (`TCP`), `PUID=99`, `PGID=100`.

---

## First-Run Setup

1. Open the **Server Admin WebGUI** at `http://<unraid-ip>:47821/`.
2. Create your initial **Admin** account (there are no default passwords).
3. *(Optional)* Open **Admin → Users** to create isolated accounts and storage quotas for family members or teammates.
4. Open **Devices → + Add Device** to generate a QR code (`/app?pair=...`) and single-use 6-character PIN:
   - **iPhone / iPad / Android:** Scan the QR code to open the dedicated **Mobile PWA (`/app`)** and tap **Add to Home Screen** (or Install App).
   - **iOS Share Sheet Shortcut:** Copy the generated Shortcut Endpoint and install the [Apple Shortcut](https://www.icloud.com/shortcuts/70506b34a5144467bd77cc7bca559618).
   - **Windows Desktop Client Mode:** Open ClipDrop on Windows → **Settings → Connection Mode → Client Mode**, enter your Unraid URL and the 6-char PIN, and click **Pair & Connect**.

---

## Enabling Native Unraid Tailscale Serve (Remote HTTPS Access)

ClipDrop Server is pre-configured for Unraid's built-in **Tailscale** container integration (`<TailscaleStateDir>/config/.tailscale_state</TailscaleStateDir>`):

1. Edit the **ClipDrop-Server** container in Unraid.
2. Enable **Use Tailscale** and set **Tailscale Serve** to **Serve** (HTTPS on port `443` → container port `47821`).
3. Apply & start the container.
4. Access your server remotely at `https://<container-name>.<your-tailnet>.ts.net/`:
   - ClipDrop automatically detects `X-Forwarded-Proto: https` and `X-Forwarded-Host`.
   - Session & device cookies automatically upgrade to `Secure`.
   - Pairing QR codes, Mobile PWA links (`/app`), and Apple Shortcut URLs automatically use your HTTPS Tailscale URL (or you can pin it explicitly via `CLIPDROP_PUBLIC_URL` or **Settings → Public URL**).

---

## Password Recovery (No SMTP Required)

ClipDrop Server provides two safe, offline-friendly ways to recover access:

1. **Admin One-Time Recovery Key (WebGUI):**
   - During first-run setup, save the 24-character Recovery Key shown once (or regenerate it later in **Settings → Admin Recovery Key**).
   - On the Login screen, click **Forgot password?**, enter your Admin username, Recovery Key, and new password. Active admin web sessions are immediately revoked and a fresh Recovery Key is issued.
   - Standard users should ask their server admin to reset their password under **Admin → Users**.

2. **Unraid Docker Console Fallback (`clipdrop-reset-password`):**
   - If you also lost your Recovery Key, click the **ClipDrop-Server** container icon in Unraid → **Console**, and run:
     ```bash
     clipdrop-reset-password
     ```
   - Follow the prompts to pick a username and enter a new password. All `/media` files, users, and paired devices are preserved, and you can sign in immediately with no container restart required.

