import { app } from "electron";
import { autoUpdater } from "electron-updater";

export interface UpdateState {
  status: "idle" | "checking" | "available" | "downloaded" | "error";
  version?: string;
  message?: string;
}

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // Every 4 hours

export class ClipDropUpdater {
  private state: UpdateState = { status: "idle" };
  private readonly onChange: (state: UpdateState) => void;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(onChange: (state: UpdateState) => void) {
    this.onChange = onChange;
  }

  getState(): UpdateState {
    return { ...this.state };
  }

  start(): void {
    // Only check for updates in packaged Windows builds
    if (!app.isPackaged) {
      return;
    }

    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on("checking-for-update", () => {
      this.setState({ status: "checking" });
    });

    autoUpdater.on("update-available", (info) => {
      this.setState({ status: "available", version: info.version });
    });

    autoUpdater.on("update-not-available", () => {
      this.setState({ status: "idle" });
    });

    autoUpdater.on("update-downloaded", (info) => {
      this.setState({ status: "downloaded", version: info.version });
    });

    autoUpdater.on("error", (err) => {
      this.setState({
        status: "error",
        message: err instanceof Error ? err.message : "Update check failed",
      });
    });

    void this.checkNow();
    this.timer = setInterval(() => void this.checkNow(), CHECK_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async checkNow(): Promise<void> {
    if (!app.isPackaged) return;
    try {
      await autoUpdater.checkForUpdates();
    } catch {
      // Handled by 'error' listener
    }
  }

  installNow(): void {
    if (this.state.status === "downloaded") {
      autoUpdater.quitAndInstall(false, true);
    }
  }

  private setState(next: UpdateState): void {
    this.state = next;
    this.onChange(this.getState());
  }
}
