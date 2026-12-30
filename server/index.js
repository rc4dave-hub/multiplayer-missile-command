"use strict";

const http = require("http");
const net = require("net");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const C = require("../shared/constants");
const { createGameRoom } = require("./room");
const { createBeacon, lanAddresses } = require("./beacon");

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const SHARED_DIR = path.join(__dirname, "..", "shared");
const SERVER_DIR = __dirname;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

function safeJoin(root, reqPath) {
  const decoded = decodeURIComponent(reqPath.split("?")[0]);
  const cleaned = path.normalize(decoded).replace(/^(\.\.[/\\])+/, "");
  const full = path.join(root, cleaned);
  if (!full.startsWith(root)) return null;
  return full;
}

function serveFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" || ext === ".webmanifest" ? "no-cache" : "public, max-age=60",
    });
    res.end(data);
  });
}

function findFreePort(preferredPort, host) {
  return new Promise((resolve, reject) => {
    const tryPort = (port, remaining) => {
      const tester = net.createServer();
      tester.unref();
      tester.once("error", (err) => {
        tester.close();
        if (err.code === "EADDRINUSE" && remaining > 0) {
          tryPort(port + 1, remaining - 1);
          return;
        }
        reject(err);
      });
      tester.once("listening", () => {
        tester.close((closeErr) => {
          if (closeErr) reject(closeErr);
          else resolve(port);
        });
      });
      tester.listen(port, host);
    };
    tryPort(preferredPort, 20);
  });
}

function listenAvailable(server, preferredPort, host) {
  return findFreePort(preferredPort, host).then(
    (port) =>
      new Promise((resolve, reject) => {
        const onError = (err) => {
          server.off("listening", onListening);
          reject(err);
        };
        const onListening = () => {
          server.off("error", onError);
          resolve(server.address().port);
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(port, host);
      })
  );
}

function createLanServer(options) {
  const opts = options || {};
  const host = opts.host || "0.0.0.0";
  const preferredPort = Number(opts.port || process.env.PORT || C.DEFAULT_GAME_PORT);
  const enableBeacon = opts.enableBeacon !== false && process.env.MMC_DISABLE_BEACON !== "1";
  const sockets = new Map();
  const maxPendingStateBytes = Number.isFinite(opts.maxPendingStateBytes)
    ? Math.max(16 * 1024, opts.maxPendingStateBytes)
    : 256 * 1024;
  let heartbeatTimer = null;
  let clientSeq = 1;
  let boundPort = preferredPort;
  let room = null;
  let beacon = null;
  let remoteHosts = [];

  function send(ws, msg) {
    if (!ws || ws.readyState !== 1) return false;
    // State snapshots are replaceable: if a client is behind, skip this one
    // and let the next 15 Hz snapshot deliver the freshest state instead of
    // building an ever-older queue. Lobby/errors remain reliable.
    if (msg && msg.type === "state" && ws.bufferedAmount > maxPendingStateBytes) {
      return false;
    }
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch (err) {
      console.warn("[mmc] websocket send failed:", err && err.message ? err.message : err);
      return false;
    }
  }

  function startHeartbeat() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      for (const ws of sockets.values()) {
        if (ws.readyState !== 1) continue;
        if (ws.isAlive === false) {
          ws.terminate();
          continue;
        }
        ws.isAlive = false;
        try {
          ws.ping();
        } catch (_) {
          ws.terminate();
        }
      }
    }, 15000);
    if (typeof heartbeatTimer.unref === "function") heartbeatTimer.unref();
  }

  function hostList() {
    const local = room && room.getSummary() && room.getLobby() && room.getLobby().phase === "lobby" ? [room.getSummary()] : [];
    return [...local, ...remoteHosts];
  }

  function broadcastHosts() {
    const hosts = hostList();
    for (const ws of sockets.values()) send(ws, { type: "hosts", hosts });
  }

  function ensureRoom() {
    if (room) return room;
    room = createGameRoom({
      port: boundPort,
      send: (clientId, msg) => {
        const ws = sockets.get(clientId);
        send(ws, msg);
      },
      onChange: () => {
        if (beacon && room && room.getBeacon(boundPort)) {
          beacon.startAdvertising(() => room && room.getBeacon(boundPort)).catch(() => {});
        } else if (beacon) {
          beacon.stopAdvertising();
        }
        broadcastHosts();
      },
    });
    return room;
  }

  const server = http.createServer((req, res) => {
    const url = req.url || "/";
    if (url.startsWith("/health")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, hosting: !!(room && room.hasLobby()), clients: sockets.size, port: boundPort }));
      return;
    }
    if (url.startsWith("/api/hosts")) {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" });
      res.end(JSON.stringify({ hosts: hostList(), lan: lanAddresses(), port: boundPort }));
      return;
    }
    if (url.startsWith("/shared/")) {
      const file = safeJoin(SHARED_DIR, url.slice("/shared/".length));
      if (!file) {
        res.writeHead(400);
        res.end("Bad path");
        return;
      }
      serveFile(res, file);
      return;
    }
    if (url.startsWith("/engine/")) {
      const file = safeJoin(SERVER_DIR, url.slice("/engine/".length));
      if (!file) {
        res.writeHead(400);
        res.end("Bad path");
        return;
      }
      serveFile(res, file);
      return;
    }

    let reqPath = url.split("?")[0];
    if (reqPath === "/") reqPath = "/index.html";
    const file = safeJoin(PUBLIC_DIR, reqPath);
    if (!file) {
      res.writeHead(400);
      res.end("Bad path");
      return;
    }
    fs.stat(file, (err, stat) => {
      if (!err && stat.isFile()) serveFile(res, file);
      else serveFile(res, path.join(PUBLIC_DIR, "index.html"));
    });
  });

  // Clients only send small control messages; bound memory use from oversized
  // frames and disable compression for this low-bandwidth LAN protocol.
  const wss = new WebSocketServer({
    server,
    path: "/ws",
    maxPayload: 16 * 1024,
    perMessageDeflate: false,
  });
  wss.on("error", (err) => {
    console.warn("[mmc] websocket server error:", err && err.message ? err.message : err);
  });

  wss.on("connection", (ws) => {
    const clientId = `C${clientSeq++}`;
    ws.isAlive = true;
    ws.on("pong", () => {
      ws.isAlive = true;
    });
    sockets.set(clientId, ws);
    const gameRoom = ensureRoom();
    gameRoom.addClient(clientId);
    send(ws, { type: "hosts", hosts: hostList() });

    ws.on("message", (data, isBinary) => {
      if (isBinary) {
        ws.close(1003, "Text messages only");
        return;
      }
      gameRoom.handleMessage(clientId, data.toString());
    });
    ws.on("close", () => {
      gameRoom.removeClient(clientId);
      sockets.delete(clientId);
    });
  });

  async function start() {
    boundPort = await listenAvailable(server, preferredPort, host);
    ensureRoom();
    startHeartbeat();
    if (enableBeacon) {
      beacon = createBeacon({
        gamePort: boundPort,
        onHosts: (hosts) => {
          remoteHosts = hosts
            .filter((h) => h.status === "lobby" || h.phase === "lobby")
            .map((h) => ({ ...h, remote: true }));
          broadcastHosts();
        },
      });
      await beacon.startListening();
    }
    return { port: boundPort, lan: lanAddresses() };
  }

  async function stop() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = null;
    if (beacon) beacon.stop();
    beacon = null;
    if (room) room.stop();
    room = null;
    for (const ws of sockets.values()) {
      try {
        ws.close();
      } catch (_) {
        /* ignore */
      }
    }
    sockets.clear();
    await new Promise((resolve) => wss.close(() => resolve()));
    await new Promise((resolve) => server.close(() => resolve()));
  }

  return {
    start,
    stop,
    getPort: () => boundPort,
    getRoom: () => room,
    lanAddresses,
  };
}

async function main() {
  const lanServer = createLanServer({
    port: Number(process.env.PORT || C.DEFAULT_GAME_PORT),
  });
  const info = await lanServer.start();
  console.log(`Multiplayer Missile Command LAN host listening on http://0.0.0.0:${info.port}`);
  for (const ip of info.lan) console.log(`  LAN: http://${ip}:${info.port}`);

  const shutdown = async () => {
    await lanServer.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { createLanServer };
