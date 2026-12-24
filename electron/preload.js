"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mmcDesktop", {
  startDiscovery() {
    return ipcRenderer.invoke("mmc:start-discovery");
  },
  stopDiscovery() {
    return ipcRenderer.invoke("mmc:stop-discovery");
  },
  hostGame(payload) {
    return ipcRenderer.invoke("mmc:host-game", payload || {});
  },
  stopHost() {
    return ipcRenderer.invoke("mmc:stop-host");
  },
  onHosts(handler) {
    const listener = (_event, hosts) => handler(hosts || []);
    ipcRenderer.on("mmc:hosts", listener);
    return () => ipcRenderer.removeListener("mmc:hosts", listener);
  },
});
