const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("grimoireDesktop", {
  app: {
    quit: () => ipcRenderer.invoke("grimoire:app-quit"),
    clearCache: () => ipcRenderer.invoke("grimoire:app-clear-cache"),
    openWebUrl: (url) => ipcRenderer.invoke("grimoire:open-web-url", url),
    openAuthUrl: (url) => ipcRenderer.invoke("grimoire:auth-open-url", url),
  },
  clipboard: {
    writeText: (text) => ipcRenderer.invoke("grimoire:clipboard-write", text),
  },
  secrets: {
    available: () => ipcRenderer.invoke("grimoire:secrets-available"),
    encrypt: (plain) => ipcRenderer.invoke("grimoire:secrets-encrypt", plain),
    decrypt: (ciphertext) =>
      ipcRenderer.invoke("grimoire:secrets-decrypt", ciphertext),
  },
  updates: {
    onCheck: (listener) => {
      const handler = () => listener();
      ipcRenderer.on("grimoire:update-check", handler);
      return () => ipcRenderer.removeListener("grimoire:update-check", handler);
    },
    command: (command) =>
      ipcRenderer.invoke("grimoire:update-command", command),
    onState: (listener) => {
      const handler = (_event, state) => listener(state);
      ipcRenderer.on("grimoire:update-state", handler);
      return () => ipcRenderer.removeListener("grimoire:update-state", handler);
    },
  },
  browser: {
    command: (command) =>
      ipcRenderer.invoke("grimoire:browser-command", command),
    onState: (listener) => {
      const handler = (_event, state) => listener(state);
      ipcRenderer.on("grimoire:browser-state", handler);
      return () =>
        ipcRenderer.removeListener("grimoire:browser-state", handler);
    },
    onOpen: (listener) => {
      const handler = () => listener();
      ipcRenderer.on("grimoire:browser-open", handler);
      return () => ipcRenderer.removeListener("grimoire:browser-open", handler);
    },
  },
});

window.addEventListener("DOMContentLoaded", () => {
  document.documentElement.dataset.desktop =
    process.platform === "darwin" ? "macos" : "windows";
});
