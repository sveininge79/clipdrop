import type { RtcSignalMessage } from "./types";

interface PeerEntry {
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  open: boolean;
  inFlight: {
    meta: Record<string, unknown>;
    chunks: Uint8Array[];
  } | null;
}

/**
 * Desktop-side WebRTC DataChannel peer manager (runs inside Electron's Chromium renderer
 * with zero native C++ addons). Uses host-only ICE candidates (`iceServers: []`) so
 * P2P DataChannels only open when both devices are on the same local LAN.
 */
export class DesktopRtcManager {
  private readonly peers = new Map<string, PeerEntry>();
  private deviceName = "Windows PC";

  setDeviceName(name: string): void {
    this.deviceName = name || "Windows PC";
  }

  async handleSignal(msg: RtcSignalMessage): Promise<void> {
    const fromId = msg.fromDeviceId;
    if (!fromId) return;

    if (msg.type === "rtc-offer" && msg.sdp) {
      this.closePeer(fromId);
      const pc = new RTCPeerConnection({ iceServers: [] });
      const entry: PeerEntry = { pc, dc: null, open: false, inFlight: null };
      this.peers.set(fromId, entry);

      pc.onicecandidate = (ev) => {
        if (!ev.candidate) return;
        if (ev.candidate.candidate && !ev.candidate.candidate.includes(" typ host")) return;
        void window.clipdrop.sendRtcSignal({
          type: "rtc-ice",
          targetDeviceId: fromId,
          candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate,
        });
      };

      pc.oniceconnectionstatechange = () => {
        const st = pc.iceConnectionState;
        if (st === "disconnected" || st === "failed" || st === "closed") {
          this.closePeer(fromId);
        }
      };

      pc.ondatachannel = (ev) => {
        const dc = ev.channel;
        dc.binaryType = "arraybuffer";
        entry.dc = dc;

        dc.onopen = () => {
          entry.open = true;
          void window.clipdrop.setLanPeerStatus(fromId, true);
        };

        dc.onclose = () => {
          this.closePeer(fromId);
        };

        dc.onmessage = (msgEv) => {
          void this.handleChannelMessage(entry, dc, msgEv.data);
        };
      };

      try {
        await pc.setRemoteDescription({ type: "offer", sdp: msg.sdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (answer.sdp) {
          void window.clipdrop.sendRtcSignal({
            type: "rtc-answer",
            targetDeviceId: fromId,
            sdp: answer.sdp,
          });
        }
      } catch {
        this.closePeer(fromId);
      }
      return;
    }

    if (msg.type === "rtc-ice" && msg.candidate) {
      const entry = this.peers.get(fromId);
      if (!entry) return;
      try {
        await entry.pc.addIceCandidate(msg.candidate as RTCIceCandidateInit);
      } catch {
        // Ignore stale ICE candidates
      }
    }
  }

  private async handleChannelMessage(
    entry: PeerEntry,
    dc: RTCDataChannel,
    data: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof data !== "string") {
      if (entry.inFlight) {
        entry.inFlight.chunks.push(new Uint8Array(data));
      }
      return;
    }

    let parsed: { type?: string; dropId?: string };
    try {
      parsed = JSON.parse(data) as { type?: string; dropId?: string };
    } catch {
      return;
    }

    if (parsed.type === "drop:start") {
      entry.inFlight = {
        meta: parsed as Record<string, unknown>,
        chunks: [],
      };
      return;
    }

    if (parsed.type === "drop:end" && entry.inFlight) {
      const { meta, chunks } = entry.inFlight;
      entry.inFlight = null;
      const dropId = String(meta.dropId || parsed.dropId || "");

      const totalLen = chunks.reduce((sum, c) => sum + c.byteLength, 0);
      const combined = new Uint8Array(totalLen);
      let offset = 0;
      for (const c of chunks) {
        combined.set(c, offset);
        offset += c.byteLength;
      }

      try {
        const res = await window.clipdrop.deliverLanDrop(meta, combined);
        if (dc.readyState === "open") {
          dc.send(
            JSON.stringify({
              type: "drop:ack",
              dropId,
              status: res.ok ? "copied" : "error",
              error: res.error,
              deviceName: this.deviceName,
            }),
          );
        }
      } catch (err) {
        if (dc.readyState === "open") {
          dc.send(
            JSON.stringify({
              type: "drop:ack",
              dropId,
              status: "error",
              error: err instanceof Error ? err.message : "Failed to process LAN drop",
              deviceName: this.deviceName,
            }),
          );
        }
      }
    }
  }

  closePeer(peerId: string): void {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    const wasOpen = entry.open;
    try {
      entry.dc?.close();
    } catch {
      // ignore
    }
    try {
      entry.pc.close();
    } catch {
      // ignore
    }
    this.peers.delete(peerId);
    if (wasOpen) {
      void window.clipdrop.setLanPeerStatus(peerId, false);
    }
  }

  closeAll(): void {
    for (const peerId of Array.from(this.peers.keys())) {
      this.closePeer(peerId);
    }
  }
}
