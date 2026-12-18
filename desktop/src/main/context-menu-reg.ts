import { execFileSync } from "node:child_process";

const ALL_FILES_KEY = "HKCU\\Software\\Classes\\*\\shell\\ClipDrop";
const IMAGE_FILES_KEY = "HKCU\\Software\\Classes\\SystemFileAssociations\\image\\shell\\ClipDrop";

function runReg(args: string[]): boolean {
  if (process.platform !== "win32") return false;
  try {
    execFileSync("reg.exe", args, { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

export function isExplorerContextMenuEnabled(): boolean {
  if (process.platform !== "win32") return false;
  return runReg(["query", ALL_FILES_KEY, "/v", "MUIVerb"]);
}

export function registerExplorerContextMenu(exePath: string): { ok: boolean; error?: string } {
  if (process.platform !== "win32") {
    return { ok: false, error: "Windows only" };
  }

  const iconValue = `"${exePath}",0`;
  const cmdValue = `"${exePath}" --send "%1"`;

  const keys = [ALL_FILES_KEY, IMAGE_FILES_KEY];
  for (const key of keys) {
    const ok =
      runReg(["add", key, "/ve", "/t", "REG_SZ", "/d", "Send to ClipDrop", "/f"]) &&
      runReg(["add", key, "/v", "MUIVerb", "/t", "REG_SZ", "/d", "Send to ClipDrop", "/f"]) &&
      runReg(["add", key, "/v", "Icon", "/t", "REG_SZ", "/d", iconValue, "/f"]) &&
      runReg(["add", key, "/v", "MultiSelectModel", "/t", "REG_SZ", "/d", "Document", "/f"]) &&
      runReg(["add", `${key}\\command`, "/ve", "/t", "REG_SZ", "/d", cmdValue, "/f"]);

    if (!ok) {
      return { ok: false, error: `Failed to write registry key ${key}` };
    }
  }
  return { ok: true };
}

export function unregisterExplorerContextMenu(): { ok: boolean; error?: string } {
  if (process.platform !== "win32") {
    return { ok: false, error: "Windows only" };
  }
  runReg(["delete", ALL_FILES_KEY, "/f"]);
  runReg(["delete", IMAGE_FILES_KEY, "/f"]);
  return { ok: true };
}
