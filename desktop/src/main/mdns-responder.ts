import dgram from "node:dgram";
import os from "node:os";
import { detectAllLanIpv4s, detectLanIpv4 } from "./local-server";

const MDNS_ADDR = "224.0.0.251";
const MDNS_PORT = 5353;
const DNS_TYPE_A = 1;
const DNS_TYPE_ANY = 255;
const DNS_CLASS_IN_FLUSH = 0x8001;
const RECORD_TTL_SECONDS = 120;

export function getCleanMdnsHostname(): string {
  const raw = (os.hostname() || "clipdrop-pc").toLowerCase().replace(/\.local$/i, "");
  const cleaned = raw.replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return `${cleaned || "clipdrop-pc"}.local`;
}

/**
 * Encodes a domain name like "my-pc.local" into DNS wire format labels.
 */
export function encodeDnsName(name: string): Buffer {
  const labels = name
    .replace(/\.$/, "")
    .split(".")
    .filter(Boolean);
  const parts: Buffer[] = [];
  for (const label of labels) {
    const buf = Buffer.from(label, "utf8");
    parts.push(Buffer.from([buf.length]), buf);
  }
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}

/**
 * Decodes a DNS wire-format name (with RFC 1035 compression pointer support).
 */
export function decodeDnsName(packet: Buffer, offset: number): { name: string; nextOffset: number } | null {
  const labels: string[] = [];
  let pos = offset;
  let jumped = false;
  let nextOffset = offset;
  let safety = 0;

  while (pos < packet.length && safety < 64) {
    safety++;
    const len = packet[pos];
    if (len === 0) {
      if (!jumped) nextOffset = pos + 1;
      return { name: labels.join(".").toLowerCase(), nextOffset };
    }
    // Compression pointer (top two bits set)
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= packet.length) return null;
      const ptr = ((len & 0x3f) << 8) | packet[pos + 1];
      if (!jumped) {
        nextOffset = pos + 2;
        jumped = true;
      }
      pos = ptr;
      continue;
    }
    if (pos + 1 + len > packet.length) return null;
    labels.push(packet.subarray(pos + 1, pos + 1 + len).toString("utf8"));
    pos += 1 + len;
  }
  return null;
}

/**
 * Builds an authoritative mDNS A-record response packet for `hostname` -> `ipv4`.
 */
export function buildMdnsAResponse(hostname: string, ipv4: string, ttl = RECORD_TTL_SECONDS): Buffer | null {
  const octets = ipv4.split(".").map((n) => Number(n));
  if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }

  // 12-byte DNS header: ID=0, Flags=0x8400 (Response + Authoritative), QDCOUNT=0, ANCOUNT=1
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0x0000, 0);
  header.writeUInt16BE(0x8400, 2);
  header.writeUInt16BE(0, 4);
  header.writeUInt16BE(1, 6);
  header.writeUInt16BE(0, 8);
  header.writeUInt16BE(0, 10);

  const nameBuf = encodeDnsName(hostname);
  const rrFixed = Buffer.alloc(10);
  rrFixed.writeUInt16BE(DNS_TYPE_A, 0);
  rrFixed.writeUInt16BE(DNS_CLASS_IN_FLUSH, 2);
  rrFixed.writeUInt32BE(ttl, 4);
  rrFixed.writeUInt16BE(4, 8);

  const rdata = Buffer.from(octets);
  return Buffer.concat([header, nameBuf, rrFixed, rdata]);
}

/**
 * Parses an incoming mDNS query packet and returns true if any question asks
 * for `targetHostname` (A or ANY record).
 */
export function packetQueriesHostname(packet: Buffer, targetHostname: string): boolean {
  if (packet.length < 12) return false;
  const flags = packet.readUInt16BE(2);
  // QR bit (0x8000): 0 = query, 1 = response
  if ((flags & 0x8000) !== 0) return false;
  const qdCount = packet.readUInt16BE(4);
  if (qdCount === 0 || qdCount > 64) return false;

  const target = targetHostname.toLowerCase().replace(/\.$/, "");
  let offset = 12;

  for (let i = 0; i < qdCount; i++) {
    const decoded = decodeDnsName(packet, offset);
    if (!decoded || decoded.nextOffset + 4 > packet.length) return false;
    const qType = packet.readUInt16BE(decoded.nextOffset);
    offset = decoded.nextOffset + 4;
    if (decoded.name === target && (qType === DNS_TYPE_A || qType === DNS_TYPE_ANY)) {
      return true;
    }
  }
  return false;
}

/**
 * Zero-dependency RFC 6762 mDNS responder.
 * Keeps `http://<pc-hostname>.local:<port>` resolving to the PC's current LAN IPv4
 * even when DHCP changes the PC's IP address — zero router setup required.
 */
export class MdnsResponder {
  private readonly hostname: string;
  private socket: dgram.Socket | null = null;
  private active = false;
  private lastIp = "";
  private lastError = "";
  private ipWatchTimer: ReturnType<typeof setInterval> | null = null;

  constructor(customHostname?: string) {
    this.hostname = (customHostname || getCleanMdnsHostname()).toLowerCase();
  }

  getHostname(): string {
    return this.hostname;
  }

  isActive(): boolean {
    return this.active;
  }

  getLastError(): string {
    return this.lastError;
  }

  async start(): Promise<boolean> {
    if (this.socket) return this.active;
    this.lastError = "";

    return new Promise((resolve) => {
      const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
      let settled = false;

      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };

      sock.on("error", (err) => {
        this.lastError = err.message;
        if (!this.active) {
          try {
            sock.close();
          } catch {
            // ignore
          }
          this.socket = null;
          finish(false);
        }
      });

      sock.on("message", (msg, rinfo) => {
        try {
          if (!packetQueriesHostname(msg, this.hostname)) return;
          const ip = detectLanIpv4();
          if (!ip || ip === "127.0.0.1") return;
          const resp = buildMdnsAResponse(this.hostname, ip, RECORD_TTL_SECONDS);
          if (!resp) return;
          // Respond to multicast group (standard mDNS) and unicast if query came from non-5353 port
          sock.send(resp, MDNS_PORT, MDNS_ADDR, () => {});
          if (rinfo.port !== MDNS_PORT) {
            sock.send(resp, rinfo.port, rinfo.address, () => {});
          }
        } catch {
          // ignore malformed packets
        }
      });

      sock.bind(MDNS_PORT, () => {
        this.socket = sock;
        this.active = true;
        try {
          sock.setMulticastTTL(255);
          sock.setMulticastLoopback(true);
        } catch {
          // ignore
        }

        // Join mDNS multicast group on every active LAN IPv4 interface
        const ips = detectAllLanIpv4s();
        if (ips.length === 0) {
          try {
            sock.addMembership(MDNS_ADDR);
          } catch {
            // ignore
          }
        } else {
          for (const ip of ips) {
            try {
              sock.addMembership(MDNS_ADDR, ip);
            } catch {
              // ignore interface-specific join errors
            }
          }
        }

        this.announce();
        // Re-announce automatically if the PC's DHCP IP changes
        this.ipWatchTimer = setInterval(() => {
          const currentIp = detectLanIpv4();
          if (currentIp && currentIp !== "127.0.0.1" && currentIp !== this.lastIp) {
            this.announce();
          }
        }, 30_000);

        finish(true);
      });
    });
  }

  announce(): void {
    if (!this.socket || !this.active) return;
    const ip = detectLanIpv4();
    if (!ip || ip === "127.0.0.1") return;
    this.lastIp = ip;
    const resp = buildMdnsAResponse(this.hostname, ip, RECORD_TTL_SECONDS);
    if (!resp) return;
    try {
      this.socket.send(resp, MDNS_PORT, MDNS_ADDR, () => {});
    } catch {
      // ignore
    }
  }

  stop(): void {
    if (this.ipWatchTimer) {
      clearInterval(this.ipWatchTimer);
      this.ipWatchTimer = null;
    }
    const sock = this.socket;
    this.socket = null;
    const wasActive = this.active;
    this.active = false;
    if (sock && wasActive) {
      try {
        const ip = this.lastIp || detectLanIpv4();
        const goodbye = ip && ip !== "127.0.0.1" ? buildMdnsAResponse(this.hostname, ip, 0) : null;
        if (goodbye) {
          sock.send(goodbye, MDNS_PORT, MDNS_ADDR, () => {
            try {
              sock.close();
            } catch {
              // ignore
            }
          });
          return;
        }
      } catch {
        // ignore
      }
      try {
        sock.close();
      } catch {
        // ignore
      }
    }
  }
}
