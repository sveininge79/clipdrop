import type { RtcSignalMessage } from "./types";

export interface RtcDiagnostics {
  iceState: string;
  dcState: string;
  lastStep: string;
  iceRxCount: number;
  iceTxCount: number;
  peerId: string | null;
}

interface PeerEntry {
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  open: boolean;
  remoteDescSet: boolean;
  pendingIce: RTCIceCandidateInit[];
  inFlight: {
    meta: Record<string, unknown>;
    chunks: Uint8Array[];
  } | null;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

/**
 * Desktop-side WebRTC DataChannel peer manager (runs inside Electron's Chromium renderer
 * with backgroundThrottling: false so P2P stays active even while tray popover is hidden).
 */
export class DesktopRtcManager {
  private readonly peers = new Map<string, PeerEntry>();
  private deviceName = "Windows PC";
  private onDiagChange?: (diag: RtcDiagnostics) => void;
  private diag: RtcDiagnostics = {
    iceState: "idle",
    dcState: "none",
    lastStep: "waiting for mobile offer",
    iceRxCount: 0,
    iceTxCount: 0,
    peerId: null,
  };

  constructor(onDiagChange?: (diag: RtcDiagnostics) => void) {
    this.onDiagChange = onDiagChange;
  }

  getDiagnostics(): RtcDiagnostics {
    return { ...this.diag };
  }

  setDeviceName(name: string): void {
    this.deviceName = name || "Windows PC";
  }

  private updateDiag(patch: Partial<RtcDiagnostics>): void {
    this.diag = { ...this.diag, ...patch };
    console.log("[ClipDrop RTC]", this.diag.lastStep, this.diag);
    this.onDiagChange?.(this.getDiagnostics());
  }

  async handleSignal(msg: RtcSignalMessage): Promise<void> {
    const fromId = msg.fromDeviceId;
    if (!fromId) return;

    if (msg.type === "rtc-offer" && msg.sdp) {
      this.closePeer(fromId);
      const pc = new RTCPeerConnection(RTC_CONFIG);
      const entry: PeerEntry = {
        pc,
        dc: null,
        open: false,
        remoteDescSet: false,
        pendingIce: [],
        inFlight: null,
      };
      this.peers.set(fromId, entry);
      this.updateDiag({
        peerId: fromId,
        iceState: pc.iceConnectionState,
        dcState: "waiting",
        lastStep: "rtc-offer received",
        iceRxCount: 0,
        iceTxCount: 0,
      });

      pc.onicecandidate = (ev) => {
        if (!ev.candidate) return;
        this.updateDiag({
          iceTxCount: this.diag.iceTxCount + 1,
          lastStep: "rtc-ice sent",
        });
        void window.clipdrop.sendRtcSignal({
          type: "rtc-ice",
          targetDeviceId: fromId,
          candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate,
        });
      };

      pc.oniceconnectionstatechange = () => {
        const st = pc.iceConnectionState;
        this.updateDiag({
          iceState: st,
          lastStep: `ice -> ${st}`,
        });
        if (st === "failed" || st === "closed") {
          this.closePeer(fromId);
        } else if (st === "disconnected") {
          if (entry.open) {
            entry.open = false;
            void window.clipdrop.setLanPeerStatus(fromId, false);
          }
        }
      };

      pc.ondatachannel = (ev) => {
        const dc = ev.channel;
        dc.binaryType = "arraybuffer";
        entry.dc = dc;
        this.updateDiag({
          dcState: dc.readyState,
          lastStep: "datachannel received",
        });

        dc.onopen = () => {
          entry.open = true;
          this.updateDiag({
            iceState: pc.iceConnectionState,
            dcState: "open",
            lastStep: "datachannel open (LAN active)",
          });
          void window.clipdrop.setLanPeerStatus(fromId, true);
        };

        dc.onclose = () => {
          this.updateDiag({
            dcState: "closed",
            lastStep: "datachannel closed",
          });
          this.closePeer(fromId);
        };

        dc.onerror = () => {
          this.updateDiag({
            dcState: dc.readyState,
            lastStep: "datachannel error",
          });
        };

        dc.onmessage = (msgEv) => {
          void this.handleChannelMessage(entry, dc, msgEv.data);
        };
      };

      try {
        await pc.setRemoteDescription({ type: "offer", sdp: msg.sdp });
        entry.remoteDescSet = true;
        // Flush any ICE candidates that arrived before setRemoteDescription completed
        for (const cand of entry.pendingIce) {
          try {
            await pc.addIceCandidate(cand);
          } catch {
            // ignore individual bad candidate
          }
        }
        entry.pendingIce = [];

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (answer.sdp) {
          this.updateDiag({ lastStep: "rtc-answer sent" });
          void window.clipdrop.sendRtcSignal({
            type: "rtc-answer",
            targetDeviceId: fromId,
            sdp: answer.sdp,
          });
        }
      } catch (err) {
        this.updateDiag({
          lastStep: `offer error: ${err instanceof Error ? err.message : "unknown"}`,
        });
        this.closePeer(fromId);
      }
      return;
    }

    if (msg.type === "rtc-ice" && msg.candidate) {
      const entry = this.peers.get(fromId);
      if (!entry) return;
      const cand = msg.candidate as RTCIceCandidateInit;
      this.updateDiag({
        iceRxCount: this.diag.iceRxCount + 1,
        lastStep: "rtc-ice received",
      });
      if (!entry.remoteDescSet) {
        entry.pendingIce.push(cand);
        return;
      }
      try {
        await entry.pc.addIceCandidate(cand);
      } catch {
        // ignore stale ICE candidate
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
