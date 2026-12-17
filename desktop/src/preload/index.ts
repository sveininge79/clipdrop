import { contextBridge, ipcRenderer } from "electron";

export interface ClipDropBridge {
  getState: () => Promise<unknown>;
  updateConfig: (patch: Record<string, unknown>) => Promise<unknown>;
  joinRoom: (pairingInput: string) => Promise<unknown>;
  generatePin: () => Promise<{ ok: boolean; pin: string; expiresAt: number }>;
  sendClipboard: () => Promise<{ ok: boolean; kind?: "image" | "text"; error?: string }>;
  openExternal: (url: string) => Promise<{ ok: boolean; error?: string }>;
  clearError: () => Promise<{ ok: boolean }>;
  createNewRoom: () => Promise<unknown>;
  recopyHistory: (dropId: string) => Promise<{ ok: boolean; error?: string }>;
  clearHistory: () => Promise<unknown>;
  pickSaveFolder: () => Promise<{ canceled: boolean; path?: string; snapshot?: unknown }>;
  copyText: (text: string) => Promise<{ ok: boolean }>;
  reconnect: () => Promise<{ ok: boolean }>;
  installUpdate: () => Promise<void>;
  quit: () => Promise<void>;
  onStateChange: (listener: (snapshot: unknown) => void) => () => void;
}

const api: ClipDropBridge = {
  getState: () => ipcRenderer.invoke("clipdrop:get-state"),
  updateConfig: (patch) => ipcRenderer.invoke("clipdrop:update-config", patch),
  joinRoom: (pairingInput) => ipcRenderer.invoke("clipdrop:join-room", pairingInput),
  generatePin: () => ipcRenderer.invoke("clipdrop:generate-pin"),
  sendClipboard: () => ipcRenderer.invoke("clipdrop:send-clipboard"),
  openExternal: (url) => ipcRenderer.invoke("clipdrop:open-external", url),
  clearError: () => ipcRenderer.invoke("clipdrop:clear-error"),
  createNewRoom: () => ipcRenderer.invoke("clipdrop:create-new-room"),
  recopyHistory: (dropId) => ipcRenderer.invoke("clipdrop:recopy-history", dropId),
  clearHistory: () => ipcRenderer.invoke("clipdrop:clear-history"),
  pickSaveFolder: () => ipcRenderer.invoke("clipdrop:pick-save-folder"),
  copyText: (text) => ipcRenderer.invoke("clipdrop:copy-text", text),
  reconnect: () => ipcRenderer.invoke("clipdrop:reconnect"),
  installUpdate: () => ipcRenderer.invoke("clipdrop:install-update"),
  quit: () => ipcRenderer.invoke("clipdrop:quit"),
  onStateChange: (listener) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: unknown) => {
      listener(snapshot);
    };
    ipcRenderer.on("clipdrop:state", handler);
    return () => {
      ipcRenderer.removeListener("clipdrop:state", handler);
    };
  },
};

contextBridge.exposeInMainWorld("clipdrop", api);
