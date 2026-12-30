"use strict";

const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("path");
const { createLanServer } = require("../server/index");
const { createBeacon, lanAddresses } = require("../server/beacon");

let mainWindow = null;
let uiServer = null;
let gameServer = null;
let beacon = null;
let discovered = [];

function sendHosts() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("mmc:hosts", discovered);
  }
}

async function ensureDiscovery() {
  if (beacon) {
    await beacon.startListening();
    return;
  }
  beacon = createBeacon({
    gamePort: gameServer ? gameServer.getPort() : 0,
    onHosts: (hosts) => {
      const local = new Set(lanAddresses());
      discovered = (hosts || []).filter(
        (h) => (h.status === "lobby" || h.phase === "lobby") && !local.has(h.address)
      );
      sendHosts();
    },
  });
  try {
    await beacon.startListening();
  } catch (err) {
    console.warn("[mmc] LAN discovery unavailable:", err && err.message ? err.message : err);
  }
}

async function startUiServer() {
  uiServer = createLanServer({
    port: 18787,
    enableBeacon: false,
    host: "127.0.0.1",
  });
  const info = await uiServer.start();
  return info.port;
}

async function createWindow() {
  const port = await startUiServer();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 390,
    minHeight: 640,
    backgroundColor: "#05070d",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  await mainWindow.loadURL(`http://127.0.0.1:${port}/`);
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

async function stopHost() {
  if (beacon) beacon.stopAdvertising();
  if (gameServer) {
    await gameServer.stop();
    gameServer = null;
  }
}

ipcMain.handle("mmc:start-discovery", async () => {
  try {
    await ensureDiscovery();
    sendHosts();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.handle("mmc:stop-discovery", async () => {
  if (beacon) beacon.stop();
  beacon = null;
  discovered = [];
  return { ok: true };
});

ipcMain.handle("mmc:host-game", async () => {
  try {
    await stopHost();
    gameServer = createLanServer({
      port: 8788,
      enableBeacon: false,
      host: "0.0.0.0",
    });
    const info = await gameServer.start();
    await ensureDiscovery();
    if (beacon) {
      await beacon.startAdvertising(() => {
        const room = gameServer && gameServer.getRoom();
        return room ? room.getBeacon(info.port) : null;
      });
    }
    return { port: info.port, lan: info.lan };
  } catch (err) {
    if (gameServer) {
      try {
        await gameServer.stop();
      } catch (_) {
        /* ignore */
      }
      gameServer = null;
    }
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.handle("mmc:stop-host", async () => {
  await stopHost();
  return { ok: true };
});

app.whenReady().then(async () => {
  await ensureDiscovery();
  await createWindow();
});

process.on("uncaughtException", (err) => {
  console.error("[mmc] uncaughtException", err);
});
process.on("unhandledRejection", (err) => {
  console.error("[mmc] unhandledRejection", err);
});

app.on("window-all-closed", async () => {
  await stopHost();
  if (beacon) beacon.stop();
  if (uiServer) await uiServer.stop();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", async () => {
  await stopHost();
  if (beacon) beacon.stop();
  if (uiServer) await uiServer.stop();
});
