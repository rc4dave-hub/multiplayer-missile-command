(function (root, factory) {
  const constants =
    (typeof module === "object" && module.exports && typeof require === "function"
      ? require("../shared/constants")
      : null) || (root && root.MMC);
  const gameApi =
    (typeof module === "object" && module.exports && typeof require === "function"
      ? require("./game")
      : null) || (root && root.MMCGame);
  const botsApi =
    (typeof module === "object" && module.exports && typeof require === "function"
      ? require("./bots")
      : null) || (root && root.MMCBots);
  const uuidApi =
    (typeof module === "object" && module.exports && typeof require === "function"
      ? require("../shared/uuid")
      : null) || (root && root.MMCUuid);
  const api = factory(constants, gameApi, botsApi, uuidApi);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MMCRoom = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (C, game, bots, uuid) {
  "use strict";

  function createGameRoom(options) {
    const opts = options || {};
    const sendFn = opts.send || function () {};
    const onChange = opts.onChange || function () {};
    const randomUUID = (uuid && uuid.randomUUID) || function () {
      return `id-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
    };

    const clients = new Map();
    const now = typeof opts.now === "function" ? opts.now : Date.now;
    const clockNow = typeof opts.clockNow === "function"
      ? opts.clockNow
      : () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    const setTimer = opts.setInterval || setInterval;
    const clearTimer = opts.clearInterval || clearInterval;
    const actionLimits = {
      message: { capacity: 40, refillPerSecond: 20 },
      fire: { capacity: 8, refillPerSecond: 8 },
      research: { capacity: 4, refillPerSecond: 2 },
    };
    let lobby = null;
    let tickTimer = null;
    let playerSeq = 1;
    const roomId = opts.roomId || randomUUID();

    function send(client, msg) {
      if (!client) return;
      sendFn(client.id, msg);
    }

    // Token buckets bound abusive/repeated input without penalizing normal play.
    function allowAction(client, action) {
      const limit = actionLimits[action];
      if (!limit) return true;
      const timestamp = now();
      const bucket = client.rateLimits[action] || {
        tokens: limit.capacity,
        updatedAt: timestamp,
      };
      const elapsed = Math.max(0, timestamp - bucket.updatedAt) / 1000;
      bucket.tokens = Math.min(limit.capacity, bucket.tokens + elapsed * limit.refillPerSecond);
      bucket.updatedAt = timestamp;
      if (bucket.tokens < 1) {
        client.rateLimits[action] = bucket;
        return false;
      }
      bucket.tokens -= 1;
      client.rateLimits[action] = bucket;
      return true;
    }

    function sanitizeCallsign(raw) {
      const text = String(raw || "")
        .replace(/[^\w \-]/g, "")
        .trim()
        .slice(0, C.CALLSIGN_MAX);
      if (text.length < C.CALLSIGN_MIN) return null;
      return text.toUpperCase();
    }

    function connectedHumans() {
      if (!lobby) return [];
      return lobby.players.filter((p) => !p.isBot && p.connected);
    }

    function publicLobby() {
      if (!lobby) return null;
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

    function lobbySummary() {
      if (!lobby) return null;
      const host = lobby.players.find((p) => p.id === lobby.hostId);
      const humans = lobby.players.filter((p) => !p.isBot).length;
      return {
        lobbyId: lobby.id,
        id: roomId,
        name: `${host ? host.callsign : "HOST"}'s Game`,
        host: host ? host.callsign : "HOST",
        hostName: host ? host.callsign : "HOST",
        players: humans + lobby.bots,
        humans,
        bots: lobby.bots,
        maxPlayers: C.MAX_PLAYERS,
        phase: lobby.phase,
        status: lobby.phase,
        scoreGoal: lobby.settings.scoreGoal,
        targetScore: lobby.settings.scoreGoal,
      };
    }

    function beaconState(port) {
      const summary = lobbySummary();
      if (!summary || connectedHumans().length === 0) return null;
      return {
        type: "mmc-host",
        id: roomId,
        hostName: summary.hostName,
        port: port || opts.port || C.DEFAULT_GAME_PORT || 8788,
        players: summary.players,
        maxPlayers: summary.maxPlayers,
        targetScore: summary.targetScore,
        status: summary.status,
        ts: Date.now(),
      };
    }

    function broadcastLobby() {
      if (!lobby) return;
      const payload = { type: "lobby", lobby: publicLobby() };
      for (const player of lobby.players) {
        const client = clients.get(player.clientId);
        if (client) send(client, payload);
      }
    }

    function sendSnapshots() {
      if (!lobby || !lobby.match) return;
      for (const player of lobby.players) {
        const client = clients.get(player.clientId);
        if (!client) continue;
        send(client, { type: "state", state: game.snapshot(lobby.match, player.id) });
      }
    }

    function notify() {
      onChange({
        lobby: publicLobby(),
        summary: lobbySummary(),
        beacon: beaconState(opts.port),
      });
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

    function syncBots() {
      if (!lobby) return;
      lobby.players = lobby.players.filter((p) => !p.isBot);
      const humans = lobby.players.length;
      const maxBots = Math.max(0, C.MAX_PLAYERS - humans);
      lobby.bots = Math.max(0, Math.min(lobby.bots, 7, maxBots));
      for (let i = 0; i < lobby.bots; i += 1) lobby.players.push(makeBot(i));
    }

    function stopLoop() {
      if (tickTimer) {
        clearTimer(tickTimer);
        tickTimer = null;
      }
    }

    function startLoop() {
      stopLoop();
      const dt = 1 / C.TICK_HZ;
      const stepMs = 1000 / C.TICK_HZ;
      const snapEvery = Math.max(1, Math.round(C.TICK_HZ / C.SNAPSHOT_HZ));
      const maxCatchUpSteps = 5;
      let accumulator = 0;
      let lastTime = clockNow();
      let snapCount = 0;

      // Simulate at a fixed rate. Cap catch-up work after a stalled event loop
      // so a suspended desktop or Android host cannot trigger a huge update burst.
      tickTimer = setTimer(() => {
        const currentTime = clockNow();
        const elapsed = Math.max(0, Math.min(currentTime - lastTime, stepMs * maxCatchUpSteps));
        lastTime = currentTime;
        accumulator = Math.min(accumulator + elapsed, stepMs * maxCatchUpSteps);

        let steps = 0;
        while (accumulator + 0.001 >= stepMs && steps < maxCatchUpSteps && lobby && lobby.match) {
          tickOnce(dt, snapEvery, () => {
            snapCount += 1;
            return snapCount >= snapEvery;
          }, () => {
            snapCount = 0;
          });
          accumulator -= stepMs;
          steps += 1;
        }
      }, stepMs);
      if (tickTimer && typeof tickTimer.unref === "function") tickTimer.unref();
    }

    function tickOnce(dt, snapEvery, shouldSnap, resetSnap) {
      if (!lobby || !lobby.match) return;
      bots.thinkBots(lobby.match, game);
      game.tick(lobby.match, dt);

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
        broadcastLobby();
        notify();
      } else if (lobby.match.phase === "matchover" && lobby.match.timeLeft <= 0) {
        lobby.phase = "lobby";
        lobby.match = null;
        for (const p of lobby.players) p.score = 0;
        stopLoop();
        broadcastLobby();
        notify();
        return;
      } else {
        lobby.phase = lobby.match.phase === "playing" ? "playing" : lobby.match.phase;
      }

      if (!shouldSnap || shouldSnap()) {
        if (resetSnap) resetSnap();
        sendSnapshots();
      }
    }

    function createLobby(hostClient, callsign) {
      const player = {
        id: `P${playerSeq++}`,
        clientId: hostClient.id,
        callsign,
        isBot: false,
        connected: true,
        score: 0,
      };
      lobby = {
        id: roomId,
        hostId: player.id,
        phase: "lobby",
        bots: 1,
        settings: { scoreGoal: C.DEFAULT_SCORE_GOAL },
        players: [player],
        match: null,
      };
      syncBots();
      hostClient.lobbyId = lobby.id;
      hostClient.playerId = player.id;
      hostClient.callsign = callsign;
      notify();
      return lobby;
    }

    function leaveLobby(client) {
      if (!client.lobbyId || !lobby) {
        client.lobbyId = null;
        client.playerId = null;
        return;
      }
      const playerId = client.playerId;
      client.lobbyId = null;
      client.playerId = null;
      const player = lobby.players.find((p) => p.id === playerId);
      if (!player) return;

      if (lobby.phase === "lobby") {
        lobby.players = lobby.players.filter((p) => p.id !== playerId);
        if (!lobby.players.some((p) => !p.isBot)) {
          stopLoop();
          lobby = null;
          notify();
          return;
        }
        if (lobby.hostId === playerId) {
          const nextHost = lobby.players.find((p) => !p.isBot);
          lobby.hostId = nextHost.id;
        }
        syncBots();
        broadcastLobby();
        notify();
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
      if (!connectedHumans().length) {
        stopLoop();
        lobby = null;
        notify();
        return;
      }
      if (lobby.hostId === playerId) {
        const nextHost = connectedHumans()[0];
        if (nextHost) lobby.hostId = nextHost.id;
      }
      broadcastLobby();
      notify();
    }

    function startMatch() {
      if (!lobby) return false;
      syncBots();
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
      startLoop();
      broadcastLobby();
      sendSnapshots();
      notify();
      return true;
    }

    function joinLobby(client, callsign) {
      if (!lobby) return { ok: false, error: "That host is no longer available." };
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
      syncBots();
      client.lobbyId = lobby.id;
      client.playerId = player.id;
      client.callsign = callsign;
      broadcastLobby();
      notify();
      return { ok: true };
    }

    function addClient(clientId) {
      const client = {
        id: clientId,
        callsign: null,
        lobbyId: null,
        playerId: null,
        rateLimits: Object.create(null),
      };
      clients.set(clientId, client);
      send(client, {
        type: "welcome",
        playerId: null,
        hosts: lobby && lobby.phase === "lobby" ? [lobbySummary()] : [],
        port: opts.port || C.DEFAULT_GAME_PORT || 8788,
      });
      return client;
    }

    function removeClient(clientId) {
      const client = clients.get(clientId);
      if (!client) return;
      leaveLobby(client);
      clients.delete(clientId);
    }

    function handleMessage(clientId, raw) {
      const client = clients.get(clientId);
      if (!client) return;
      let msg = raw;
      if (typeof raw === "string") {
        if (raw.length > 8192 || !allowAction(client, "message")) return;
        try {
          msg = JSON.parse(raw);
        } catch (_) {
          return;
        }
      } else if (!allowAction(client, "message")) {
        return;
      }
      if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;
      const type = typeof msg.type === "string" ? msg.type : "";
      if (type === "hello") {
        const callsign = sanitizeCallsign(msg.callsign) || client.callsign;
        if (callsign) client.callsign = callsign;
        send(client, {
          type: "welcome",
          playerId: client.playerId,
          hosts: lobby && lobby.phase === "lobby" ? [lobbySummary()] : [],
          port: opts.port || C.DEFAULT_GAME_PORT || 8788,
        });
        return;
      }
      if (type === "list") {
        send(client, {
          type: "hosts",
          hosts: lobby && lobby.phase === "lobby" ? [lobbySummary()] : [],
        });
        return;
      }
      if (type === "host") {
        const callsign = sanitizeCallsign(msg.callsign);
        if (!callsign) return send(client, { type: "error", error: "Enter a callsign (2–16 letters)." });
        if (lobby && lobby.phase !== "lobby") {
          return send(client, { type: "error", error: "A match is already running on this host." });
        }
        if (lobby && connectedHumans().length) {
          return send(client, { type: "error", error: "This device is already hosting a game." });
        }
        leaveLobby(client);
        createLobby(client, callsign);
        send(client, { type: "joined", lobbyId: lobby.id, playerId: client.playerId, host: true });
        broadcastLobby();
        return;
      }
      if (type === "join") {
        const callsign = sanitizeCallsign(msg.callsign);
        if (!callsign) return send(client, { type: "error", error: "Enter a callsign (2–16 letters)." });
        leaveLobby(client);
        const result = joinLobby(client, callsign);
        if (!result.ok) return send(client, { type: "error", error: result.error });
        send(client, { type: "joined", lobbyId: lobby.id, playerId: client.playerId, host: false });
        broadcastLobby();
        return;
      }
      if (type === "leave") {
        leaveLobby(client);
        send(client, { type: "left" });
        send(client, { type: "hosts", hosts: lobby && lobby.phase === "lobby" ? [lobbySummary()] : [] });
        return;
      }

      if (!lobby || client.lobbyId !== lobby.id) return;

      if (type === "settings") {
        if (client.playerId !== lobby.hostId || lobby.phase !== "lobby") return;
        if (C.SCORE_GOALS.includes(Number(msg.scoreGoal))) lobby.settings.scoreGoal = Number(msg.scoreGoal);
        if (Number.isFinite(Number(msg.bots))) lobby.bots = Math.max(0, Math.min(7, Number(msg.bots)));
        syncBots();
        broadcastLobby();
        notify();
        return;
      }
      if (type === "start") {
        if (client.playerId !== lobby.hostId || lobby.phase !== "lobby") return;
        if (!startMatch()) send(client, { type: "error", error: "Need at least 2 players or bots." });
        return;
      }
      if (type === "fire") {
        if (!lobby.match || !allowAction(client, "fire")) return;
        const result = game.fire(lobby.match, client.playerId, Number(msg.x), Number(msg.y));
        // A rejected shot does not change authoritative state; avoid broadcasting
        // a full snapshot for invalid, out-of-ammo, or reload-blocked requests.
        if (result && result.ok) sendSnapshots();
        return;
      }
      if (type === "research") {
        if (!lobby.match || !allowAction(client, "research")) return;
        const result = game.buyResearch(lobby.match, client.playerId, msg.upgradeId);
        if (result && result.ok) sendSnapshots();
      }
    }

    function stop() {
      stopLoop();
      lobby = null;
      clients.clear();
      notify();
    }

    return {
      id: roomId,
      addClient,
      removeClient,
      handleMessage,
      stop,
      tickOnce: (dt) => tickOnce(dt || 1 / C.TICK_HZ),
      getLobby: publicLobby,
      getSummary: lobbySummary,
      getBeacon: beaconState,
      hasLobby: () => !!lobby,
    };
  }

  return { createGameRoom };
});
