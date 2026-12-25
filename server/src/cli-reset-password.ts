#!/usr/bin/env node
/**
 * Built-in Container CLI Password Reset (`clipdrop-reset-password`)
 *
 * Interactive mode (e.g. inside Unraid Docker Console):
 *   clipdrop-reset-password
 *
 * Non-interactive flag mode:
 *   clipdrop-reset-password --user <username> --password <newpass> [--config-dir <dir>]
 *
 * Atomically updates the target user's salted scrypt password hash in state.json
 * and rotates sessionSecret so old web sessions are invalidated immediately,
 * while preserving all /media files, users, and paired devices.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { hashPassword } from "./auth";
import type { PersistedState } from "./types";

function parseArgs(argv: string[]): { user?: string; password?: string; configDir?: string } {
  const out: { user?: string; password?: string; configDir?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === "--user" || a === "-u") && argv[i + 1]) {
      out.user = argv[++i];
    } else if (a.startsWith("--user=")) {
      out.user = a.slice("--user=".length);
    } else if ((a === "--password" || a === "-p") && argv[i + 1]) {
      out.password = argv[++i];
    } else if (a.startsWith("--password=")) {
      out.password = a.slice("--password=".length);
    } else if (a === "--config-dir" && argv[i + 1]) {
      out.configDir = argv[++i];
    } else if (a.startsWith("--config-dir=")) {
      out.configDir = a.slice("--config-dir=".length);
    }
  }
  return out;
}

function promptLine(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (ans) => {
      rl.close();
      resolve(ans.trim());
    });
  });
}

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      void promptLine(question).then(resolve);
      return;
    }
    process.stdout.write(question);
    const stdin = process.stdin;
    const prevRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let buf = "";

    const onData = (ch: string) => {
      if (ch === "\r" || ch === "\n" || ch === "\u0004") {
        stdin.setRawMode(Boolean(prevRaw));
        stdin.pause();
        stdin.removeListener("data", onData);
        process.stdout.write("\n");
        resolve(buf);
      } else if (ch === "\u0003") {
        stdin.setRawMode(Boolean(prevRaw));
        process.stdout.write("\nAborted.\n");
        process.exit(130);
      } else if (ch === "\u007f" || ch === "\b") {
        if (buf.length > 0) buf = buf.slice(0, -1);
      } else {
        buf += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const isProd = process.env.NODE_ENV === "production";
  const configDir = path.resolve(
    args.configDir || process.env.CLIPDROP_CONFIG_DIR || (isProd ? "/config" : "./data/config"),
  );
  const statePath = path.join(configDir, "state.json");

  if (!fs.existsSync(statePath)) {
    console.error(`Error: ClipDrop state file not found at ${statePath}`);
    console.error("Ensure CLIPDROP_CONFIG_DIR points to your server's /config volume.");
    process.exit(1);
  }

  let state: PersistedState;
  try {
    state = JSON.parse(fs.readFileSync(statePath, "utf8")) as PersistedState;
  } catch (err) {
    console.error(`Error: Could not parse ${statePath}:`, err instanceof Error ? err.message : err);
    process.exit(1);
  }

  if (!Array.isArray(state.users) || state.users.length === 0) {
    console.error("Error: No users exist yet. Complete first-run setup in the WebGUI first.");
    process.exit(1);
  }

  let username = (args.user || "").trim().toLowerCase();
  let newPassword = args.password || "";

  if (!username) {
    console.log("Available users:", state.users.map((u) => `${u.username} (${u.role})`).join(", "));
    username = (await promptLine("Username to reset: ")).toLowerCase();
  }

  const target = state.users.find((u) => u.username.toLowerCase() === username);
  if (!target) {
    console.error(`Error: User "${username}" not found.`);
    process.exit(1);
  }

  if (!newPassword) {
    const p1 = await promptHidden("New password (min 6 chars): ");
    const p2 = await promptHidden("Confirm new password: ");
    if (p1 !== p2) {
      console.error("Error: Passwords do not match.");
      process.exit(1);
    }
    newPassword = p1;
  }

  if (newPassword.length < 6) {
    console.error("Error: Password must be at least 6 characters.");
    process.exit(1);
  }

  target.passwordHash = hashPassword(newPassword);
  target.disabled = false;
  // Rotate sessionSecret so active web sessions are immediately revoked (paired device tokens remain intact)
  state.sessionSecret = crypto.randomBytes(32).toString("hex");

  const tmpPath = `${statePath}.reset.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tmpPath, statePath);

  console.log(
    `Success: Password updated for "${target.username}" (${target.role}). Active web sessions revoked; all devices and /media files preserved. You can sign in immediately without restarting the container.`,
  );
}

main().catch((err) => {
  console.error("Reset failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
