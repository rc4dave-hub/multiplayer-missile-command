"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const C = require("../shared/constants");
const game = require("./game");
const { thinkBots } = require("./bots");
const { createBeacon, lanAddresses } = require("./beacon");

const PORT = Number(process.env.PORT || 8787);
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const SHARED_DIR = path.join(__dirname, "..", "shared");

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

const clients = new Map();
const lobbies = new Map();
let lobbySeq = 1;
let playerSeq = 1;
let remoteHosts = [];

function sanitizeCallsign(raw) {
  const text = String(raw || "")
    .replace(/[^\w \-]/g, "")
    .trim()
    .slice(0, C.CALLSIGN_MAX);
  if (text.length < C.CALLSIGN_MIN) return null;
  return text.toUpperCase();
}

function send(ws, msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function lobbySummary(lobby) {
  const host = lobby.players.find((p) => p.id === lobby.hostId);
  return {
    lobbyId: lobby.id,
    name: `${host ? host.callsign : "HOST"}'s Game`,
    host: host ? host.callsign : "HOST",
    players: lobby.players.filter((p) => !p.isBot).length + lobby.bots,
    humans: lobby.players.filter((p) => !p.isBot).length,
    bots: lobby.bots,
    maxPlayers: C.MAX_PLAYERS,
    phase: lobby.phase,
    scoreGoal: lobby.settings.scoreGoal,
    catchUp: lobby.settings.catchUp,
    remote: false,
  };
}

function connectedHumans(lobby) {
  return lobby.players.filter((p) => !p.isBot && p.connected);
}

function localHostList() {
  return [...lobbies.values()]
    .filter((l) => l.phase === "lobby" && connectedHumans(l).length > 0)
    .map(lobbySummary);
}

function combinedHosts() {
  return [...localHostList(), ...remoteHosts];
}

function broadcastHosts() {
  const hosts = combinedHosts();
  for (const client of clients.values()) {
    send(client.ws, { type: "hosts", hosts });
  }
}

function publicLobby(lobby) {
  return {
    id: lobby.id,
    phase: lobby.phase,
    hostId: lobby.hostId,
    bots: lobby.bots,
    settings: lobby.settings,
    players: lobby.players.map((p) => ({
      id: p.id,
      callsign: p.callsign,
      isBot: p.isBot,
      connected: p.connected,
      score: p.score || 0,
    })),
  };
}

function broadcastLobby(lobby) {
  const payload = { type: "lobby", lobby: publicLobby(lobby) };
  for (const player of lobby.players) {
    const client = clients.get(player.clientId);
    if (client) send(client.ws, payload);
  }
}

function sendSnapshots(lobby) {
  if (!lobby.match) return;
  for (const player of lobby.players) {
    const client = clients.get(player.clientId);
    if (!client) continue;
    send(client.ws, { type: "state", state: game.snapshot(lobby.match, player.id) });
  }
}

function makeBot(index) {
  return {
    id: `bot-${playerSeq++}`,
    clientId: null,
    callsign: `BOT-${index + 1}`,
    isBot: true,
    connected: true,
    score: 0,
    researchPoints: 0,
    research: null,
  };
}

function syncBots(lobby) {
  lobby.players = lobby.players.filter((p) => !p.isBot);
  const humans = lobby.players.length;
  const maxBots = Math.max(0, C.MAX_PLAYERS - humans);
  lobby.bots = Math.max(0, Math.min(lobby.bots, 7, maxBots));
  for (let i = 0; i < lobby.bots; i += 1) lobby.players.push(makeBot(i));
}

function createLobby(hostClient, callsign) {
  const id = `L${lobbySeq++}`;
  const player = {
    id: `P${playerSeq++}`,
    clientId: hostClient.id,
    callsign,
    isBot: false,
    connected: true,
    score: 0,
  };
  const lobby = {
    id,
    hostId: player.id,
    phase: "lobby",
    bots: 1,
    settings: {
      scoreGoal: C.DEFAULT_SCORE_GOAL,
      catchUp: true,
    },
    players: [player],
    match: null,
    tickTimer: null,
    snapAcc: 0,
  };
  syncBots(lobby);
  lobbies.set(id, lobby);
  hostClient.lobbyId = id;
  hostClient.playerId = player.id;
  hostClient.callsign = callsign;
  return lobby;
}

function leaveLobby(client) {
  if (!client.lobbyId) return;
  const lobby = lobbies.get(client.lobbyId);
  client.lobbyId = null;
  const playerId = client.playerId;
  client.playerId = null;
  if (!lobby) return;

  const player = lobby.players.find((p) => p.id === playerId);
  if (!player) return;

  if (lobby.phase === "lobby") {
    lobby.players = lobby.players.filter((p) => p.id !== playerId);
    if (!lobby.players.some((p) => !p.isBot)) {
      stopLobby(lobby);
      lobbies.delete(lobby.id);
      broadcastHosts();
      return;
    }
    if (lobby.hostId === playerId) {
      const nextHost = lobby.players.find((p) => !p.isBot);
      lobby.hostId = nextHost.id;
    }
    syncBots(lobby);
    broadcastLobby(lobby);
    broadcastHosts();
    return;
  }

  player.connected = false;
  player.isBot = true;
  if (lobby.match) {
    const seat = lobby.match.players.find((p) => p.id === playerId);
    if (seat) {
      seat.isBot = true;
      seat.connected = false;
    }
  }
  if (!connectedHumans(lobby).length) {
    stopLobby(lobby);
    lobbies.delete(lobby.id);
    broadcastHosts();
    return;
  }
  if (lobby.hostId === playerId) {
    const nextHost = connectedHumans(lobby)[0];
    if (nextHost) lobby.hostId = nextHost.id;
  }
  broadcastLobby(lobby);
}

function stopLobby(lobby) {
  if (lobby.tickTimer) {
    clearInterval(lobby.tickTimer);
    lobby.tickTimer = null;
  }
}

function startMatch(lobby) {
  syncBots(lobby);
  if (lobby.players.length < C.MIN_PLAYERS) return false;
  const seats = lobby.players.map((p) => ({
    id: p.id,
    callsign: p.callsign,
    isBot: p.isBot,
    connected: p.connected,
    score: 0,
    researchPoints: 0,
  }));
  lobby.phase = "playing";
  lobby.match = game.createMatch(seats, { ...lobby.settings, round: 1 });
  startLoop(lobby);
  broadcastLobby(lobby);
  broadcastHosts();
  sendSnapshots(lobby);
  return true;
}

function startLoop(lobby) {
  stopLobby(lobby);
  const dt = 1 / C.TICK_HZ;
  const snapEvery = C.TICK_HZ / C.SNAPSHOT_HZ;
  let snapCount = 0;
  lobby.tickTimer = setInterval(() => {
    if (!lobby.match) return;
    thinkBots(lobby.match, game);
    game.tick(lobby.match, dt);
    snapCount += 1;

    if (lobby.match.phase === "intermission" && lobby.match.timeLeft <= 0) {
      const seats = game.serializeSeats(lobby.match).map((seat) => {
        const live = lobby.players.find((p) => p.id === seat.id);
        return {
          ...seat,
          isBot: live ? live.isBot : seat.isBot,
          connected: live ? live.connected : false,
        };
      });
      lobby.match = game.rebuildRound(lobby.match, seats);
      lobby.phase = "playing";
      broadcastLobby(lobby);
    } else if (lobby.match.phase === "matchover" && lobby.match.timeLeft <= 0) {
      lobby.phase = "lobby";
      lobby.match = null;
      for (const p of lobby.players) {
        p.score = 0;
      }
      stopLobby(lobby);
      broadcastLobby(lobby);
      broadcastHosts();
      return;
    } else {
      lobby.phase = lobby.match.phase === "playing" ? "playing" : lobby.match.phase;
    }

    if (snapCount >= snapEvery) {
      snapCount = 0;
      sendSnapshots(lobby);
    }
  }, 1000 / C.TICK_HZ);
}

function joinLobby(client, lobby, callsign) {
  if (lobby.phase !== "lobby") return { ok: false, error: "Match already started" };
  const humans = lobby.players.filter((p) => !p.isBot).length;
  if (humans + lobby.bots >= C.MAX_PLAYERS && lobby.bots <= 0) {
    return { ok: false, error: "Lobby is full" };
  }
  if (humans >= C.MAX_PLAYERS) return { ok: false, error: "Lobby is full" };
  if (lobby.players.some((p) => p.callsign === callsign && !p.isBot)) {
    callsign = `${callsign}${humans + 1}`.slice(0, C.CALLSIGN_MAX);
  }
  const player = {
    id: `P${playerSeq++}`,
    clientId: client.id,
    callsign,
    isBot: false,
    connected: true,
    score: 0,
  };
  lobby.players.push(player);
  if (humans + 1 + lobby.bots > C.MAX_PLAYERS) {
    lobby.bots = Math.max(0, C.MAX_PLAYERS - (humans + 1));
  }
  syncBots(lobby);
  client.lobbyId = lobby.id;
  client.playerId = player.id;
  client.callsign = callsign;
  broadcastLobby(lobby);
  broadcastHosts();
  return { ok: true };
}

function handleMessage(client, raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch (_) {
    return;
  }
  const type = msg && msg.type;
  if (type === "hello") {
    const callsign = sanitizeCallsign(msg.callsign) || client.callsign;
    if (callsign) client.callsign = callsign;
    send(client.ws, {
      type: "welcome",
      playerId: client.playerId,
      hosts: combinedHosts(),
      lan: lanAddresses(),
      port: PORT,
    });
    return;
  }
  if (type === "list") {
    send(client.ws, { type: "hosts", hosts: combinedHosts() });
    return;
  }
  if (type === "host") {
    const callsign = sanitizeCallsign(msg.callsign);
    if (!callsign) return send(client.ws, { type: "error", error: "Enter a callsign (2–16 letters)." });
    leaveLobby(client);
    const lobby = createLobby(client, callsign);
    send(client.ws, { type: "joined", lobbyId: lobby.id, playerId: client.playerId, host: true });
    broadcastLobby(lobby);
    broadcastHosts();
    return;
  }
  if (type === "join") {
    const callsign = sanitizeCallsign(msg.callsign);
    if (!callsign) return send(client.ws, { type: "error", error: "Enter a callsign (2–16 letters)." });
    const lobby = lobbies.get(msg.lobbyId);
    if (!lobby) return send(client.ws, { type: "error", error: "That host is no longer available." });
    leaveLobby(client);
    const result = joinLobby(client, lobby, callsign);
    if (!result.ok) return send(client.ws, { type: "error", error: result.error });
    send(client.ws, { type: "joined", lobbyId: lobby.id, playerId: client.playerId, host: false });
    broadcastLobby(lobby);
    return;
  }
  if (type === "leave") {
    leaveLobby(client);
    send(client.ws, { type: "left" });
    send(client.ws, { type: "hosts", hosts: combinedHosts() });
    return;
  }

  const lobby = client.lobbyId ? lobbies.get(client.lobbyId) : null;
  if (!lobby) return;

  if (type === "settings") {
    if (client.playerId !== lobby.hostId || lobby.phase !== "lobby") return;
    if (C.SCORE_GOALS.includes(Number(msg.scoreGoal))) lobby.settings.scoreGoal = Number(msg.scoreGoal);
    if (typeof msg.catchUp === "boolean") lobby.settings.catchUp = msg.catchUp;
    if (Number.isFinite(Number(msg.bots))) lobby.bots = Math.max(0, Math.min(7, Number(msg.bots)));
    syncBots(lobby);
    broadcastLobby(lobby);
    broadcastHosts();
    return;
  }
  if (type === "start") {
    if (client.playerId !== lobby.hostId || lobby.phase !== "lobby") return;
    if (!startMatch(lobby)) send(client.ws, { type: "error", error: "Need at least 2 players or bots." });
    return;
  }
  if (type === "fire") {
    if (!lobby.match) return;
    game.fire(lobby.match, client.playerId, Number(msg.x), Number(msg.y));
    sendSnapshots(lobby);
    return;
  }
  if (type === "research") {
    if (!lobby.match) return;
    game.buyResearch(lobby.match, client.playerId, msg.upgradeId);
    sendSnapshots(lobby);
  }
}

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

const server = http.createServer((req, res) => {
  const url = req.url || "/";
  if (url.startsWith("/health")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, lobbies: lobbies.size, clients: clients.size }));
    return;
  }
  if (url.startsWith("/api/hosts")) {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-cache" });
    res.end(JSON.stringify({ hosts: combinedHosts(), lan: lanAddresses(), port: PORT }));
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

const wss = new WebSocketServer({ server, path: "/ws" });
let clientSeq = 1;

wss.on("connection", (ws) => {
  const client = {
    id: `C${clientSeq++}`,
    ws,
    callsign: null,
    lobbyId: null,
    playerId: null,
  };
  clients.set(client.id, client);
  send(ws, { type: "hosts", hosts: combinedHosts() });

  ws.on("message", (data) => handleMessage(client, data.toString()));
  ws.on("close", () => {
    leaveLobby(client);
    clients.delete(client.id);
  });
});

const beacon = createBeacon({
  port: PORT,
  getLobbies: () => localHostList().filter((h) => h.phase === "lobby"),
  onRemoteHosts: (hosts) => {
    remoteHosts = hosts;
    broadcastHosts();
  },
});

server.listen(PORT, "0.0.0.0", () => {
  beacon.start();
  const lans = lanAddresses();
  console.log(`Multiplayer Missile Command listening on http://0.0.0.0:${PORT}`);
  for (const ip of lans) console.log(`  LAN: http://${ip}:${PORT}`);
});

function shutdown() {
  beacon.stop();
  server.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
