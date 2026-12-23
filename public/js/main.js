(function () {
  const C = window.MMC;
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");

  const ui = {
    lobby: document.getElementById("lobby"),
    ready: document.getElementById("ready"),
    hud: document.getElementById("hud"),
    callsign: document.getElementById("callsign"),
    hostBtn: document.getElementById("hostBtn"),
    hostList: document.getElementById("hostList"),
    hostCount: document.getElementById("hostCount"),
    lobbyError: document.getElementById("lobbyError"),
    leaveBtn: document.getElementById("leaveBtn"),
    readyTitle: document.getElementById("readyTitle"),
    readyRole: document.getElementById("readyRole"),
    seatList: document.getElementById("seatList"),
    hostSettings: document.getElementById("hostSettings"),
    waitHost: document.getElementById("waitHost"),
    goalRow: document.getElementById("goalRow"),
    catchUpBtn: document.getElementById("catchUpBtn"),
    botRow: document.getElementById("botRow"),
    startBtn: document.getElementById("startBtn"),
    scoreStrip: document.getElementById("scoreStrip"),
    roundLabel: document.getElementById("roundLabel"),
    timerLabel: document.getElementById("timerLabel"),
    muteBtn: document.getElementById("muteBtn"),
    zoomBtn: document.getElementById("zoomBtn"),
    ammoLabel: document.getElementById("ammoLabel"),
    banner: document.getElementById("banner"),
    rpLabel: document.getElementById("rpLabel"),
    upgradeRow: document.getElementById("upgradeRow"),
    enemyResearch: document.getElementById("enemyResearch"),
    overlayMsg: document.getElementById("overlayMsg"),
  };

  const state = {
    ws: null,
    connected: false,
    hosts: [],
    lobby: null,
    playerId: null,
    snapshot: null,
    prevSnapshot: null,
    snapAt: 0,
    view: "lobby",
    cam: { x: 0, y: 0, zoom: 0.55 },
    overview: false,
    pointers: new Map(),
    pinch: null,
    drag: null,
    lastTap: 0,
    heardEvents: new Set(),
    dpr: 1,
    width: 0,
    height: 0,
  };

  const savedCallsign = localStorage.getItem("mmc-callsign");
  if (savedCallsign) ui.callsign.value = savedCallsign;

  function wsUrl() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    return `${proto}://${location.host}/ws`;
  }

  function send(msg) {
    if (state.ws && state.ws.readyState === 1) state.ws.send(JSON.stringify(msg));
  }

  function callsign() {
    return ui.callsign.value.trim();
  }

  function showError(text) {
    ui.lobbyError.hidden = !text;
    ui.lobbyError.textContent = text || "";
  }

  function connect() {
    if (state.ws && (state.ws.readyState === 0 || state.ws.readyState === 1)) return;
    const ws = new WebSocket(wsUrl());
    state.ws = ws;
    ws.addEventListener("open", () => {
      state.connected = true;
      send({ type: "hello", callsign: callsign() });
      const joinId = new URLSearchParams(location.search).get("join");
      if (joinId && callsign().length >= 2) send({ type: "join", lobbyId: joinId, callsign: callsign() });
    });
    ws.addEventListener("message", (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_) {
        return;
      }
      onMessage(msg);
    });
    ws.addEventListener("close", () => {
      state.connected = false;
      setTimeout(connect, 800);
    });
  }

  function onMessage(msg) {
    if (msg.type === "hosts") {
      state.hosts = msg.hosts || [];
      renderHosts();
    } else if (msg.type === "welcome") {
      state.hosts = msg.hosts || state.hosts;
      renderHosts();
    } else if (msg.type === "joined") {
      state.playerId = msg.playerId;
      showError("");
    } else if (msg.type === "lobby") {
      state.lobby = msg.lobby;
      if (msg.lobby.phase === "lobby") {
        state.view = "ready";
        state.snapshot = null;
        renderReady();
      }
    } else if (msg.type === "state") {
      state.prevSnapshot = state.snapshot;
      state.snapshot = msg.state;
      state.snapAt = performance.now();
      state.playerId = msg.state.you || state.playerId;
      if (msg.state.phase === "playing" || msg.state.phase === "intermission" || msg.state.phase === "matchover") {
        state.view = "game";
        if (!state._camInit) {
          focusDefense();
          state._camInit = true;
        }
      }
      handleEvents(msg.state);
      renderHud();
    } else if (msg.type === "left") {
      state.lobby = null;
      state.snapshot = null;
      state.view = "lobby";
      state._camInit = false;
    } else if (msg.type === "error") {
      showError(msg.error);
    }
    syncViews();
  }

  function handleEvents(snap) {
    const audio = window.MMCAudio;
    const alive = (snap.players || []).filter((p) => !p.eliminated).length;
    const eliminated = (snap.players || []).length - alive;
    audio.setMood({ eliminated, alive, playing: snap.phase === "playing" });
    for (const event of snap.events || []) {
      const key = `${event.t}:${event.type}:${event.x || ""}:${event.playerId || ""}`;
      if (state.heardEvents.has(key)) continue;
      state.heardEvents.add(key);
      if (event.type === "launchDefense") audio.launch(true);
      if (event.type === "launchOffense") audio.launch(false);
      if (event.type === "intercept") audio.intercept();
      if (event.type === "cityHit") audio.city();
    }
    if (state.heardEvents.size > 200) state.heardEvents.clear();
  }

  function syncViews() {
    ui.lobby.classList.toggle("hidden", state.view !== "lobby");
    ui.ready.classList.toggle("hidden", state.view !== "ready");
    ui.hud.classList.toggle("hidden", state.view !== "game");
  }

  function renderHosts() {
    ui.hostList.innerHTML = "";
    const hosts = state.hosts || [];
    ui.hostCount.textContent = hosts.length ? `${hosts.length} live` : "none yet";
    if (!hosts.length) {
      const empty = document.createElement("div");
      empty.className = "host-card";
      empty.innerHTML = "<span><strong>No hosted games</strong><small>Host a game or wait for a beacon.</small></span>";
      ui.hostList.appendChild(empty);
      return;
    }
    for (const host of hosts) {
      const btn = document.createElement("button");
      btn.className = "host-card";
      btn.type = "button";
      btn.innerHTML = `<span><strong>${escapeHtml(host.name)}</strong><small>${host.players}/${host.maxPlayers} · ${host.phase}${host.remote ? " · LAN" : ""}</small></span><span>JOIN</span>`;
      btn.addEventListener("click", () => joinHost(host));
      ui.hostList.appendChild(btn);
    }
  }

  function joinHost(host) {
    window.MMCAudio.unlock();
    const name = callsign();
    if (name.length < 2) return showError("Enter a callsign first.");
    localStorage.setItem("mmc-callsign", name);
    if (host.remote && host.origin && !host.origin.includes(location.host)) {
      location.href = `${host.origin}/?join=${encodeURIComponent(host.lobbyId)}`;
      return;
    }
    send({ type: "join", lobbyId: host.lobbyId, callsign: name });
  }

  function renderReady() {
    const lobby = state.lobby;
    if (!lobby) return;
    const me = lobby.players.find((p) => p.id === state.playerId);
    const isHost = lobby.hostId === state.playerId;
    ui.readyTitle.textContent = `${(lobby.players.find((p) => p.id === lobby.hostId) || {}).callsign || "HOST"}'s Game`;
    ui.readyRole.textContent = me ? me.callsign : "";
    ui.seatList.innerHTML = lobby.players
      .map(
        (p) =>
          `<li><span><strong>${escapeHtml(p.callsign)}</strong><small>${p.isBot ? "AI bot" : p.id === lobby.hostId ? "Host" : "Player"}</small></span></li>`
      )
      .join("");
    ui.hostSettings.classList.toggle("hidden", !isHost);
    ui.waitHost.classList.toggle("hidden", isHost);
    if (isHost) {
      ui.goalRow.innerHTML = "";
      for (const goal of C.SCORE_GOALS) {
        const chip = document.createElement("button");
        chip.className = `chip${lobby.settings.scoreGoal === goal ? " active" : ""}`;
        chip.type = "button";
        chip.textContent = String(goal);
        chip.addEventListener("click", () => send({ type: "settings", scoreGoal: goal }));
        ui.goalRow.appendChild(chip);
      }
      ui.catchUpBtn.textContent = lobby.settings.catchUp ? "ON" : "OFF";
      ui.catchUpBtn.classList.toggle("on", lobby.settings.catchUp);
      ui.botRow.innerHTML = "";
      for (let n = 0; n <= 7; n += 1) {
        const chip = document.createElement("button");
        chip.className = `chip${lobby.bots === n ? " active" : ""}`;
        chip.type = "button";
        chip.textContent = String(n);
        chip.addEventListener("click", () => send({ type: "settings", bots: n }));
        ui.botRow.appendChild(chip);
      }
    }
  }

  function renderHud() {
    const snap = state.snapshot;
    if (!snap) return;
    ui.scoreStrip.innerHTML = snap.players
      .map(
        (p) =>
          `<div class="score-chip${p.eliminated ? " dead" : ""}" style="border-color:${p.color}"><strong style="color:${p.color}">${escapeHtml(p.callsign)}</strong> ${p.score}</div>`
      )
      .join("");
    ui.roundLabel.textContent = `R${snap.round} · ${snap.scoreGoal}`;
    ui.timerLabel.textContent = formatTime(snap.timeLeft);
    const me = snap.players.find((p) => p.id === snap.you);
    ui.ammoLabel.textContent = me ? `DEF ${me.ammo ?? 0}` : "DEF —";
    ui.rpLabel.textContent = `${me && me.researchPoints != null ? me.researchPoints : 0} RP${me && me.lastPlace ? " · CATCH-UP" : ""}`;
    ui.banner.classList.toggle("hidden", !(snap.banner && snap.banner.text));
    if (snap.banner) ui.banner.textContent = snap.banner.text;

    ui.upgradeRow.innerHTML = "";
    for (const id of C.UPGRADE_ORDER) {
      const def = C.UPGRADES[id];
      const tier = me && me.research ? me.research[id] : 0;
      const btn = document.createElement("button");
      btn.className = "upgrade ghost";
      btn.type = "button";
      const nextCost = tier >= 3 ? "MAX" : `${Math.max(1, C.UPGRADE_COSTS[tier] - (me && me.lastPlace ? 1 : 0))} RP`;
      btn.innerHTML = `<strong>${def.short} ${tier}/3</strong><small>${def.name} · ${tier >= 3 ? def.tiers[2] : nextCost}</small>`;
      btn.addEventListener("click", () => send({ type: "research", upgradeId: id }));
      ui.upgradeRow.appendChild(btn);
    }

    if (snap.round < 2) {
      ui.enemyResearch.textContent = "Enemy research hidden until Round 2.";
    } else {
      ui.enemyResearch.textContent = snap.players
        .filter((p) => p.id !== snap.you)
        .map((p) => {
          const r = p.research || {};
          return `${p.callsign} S${r.fasterMissiles || 0}/T${r.stealthMissiles || 0}/R${r.fasterTurret || 0}/B${r.widerBlast || 0}`;
        })
        .join("  ·  ");
    }

    if (snap.phase === "intermission") {
      ui.overlayMsg.classList.remove("hidden");
      ui.overlayMsg.textContent = "Round over — rebuilding sectors";
    } else if (snap.phase === "matchover") {
      const winners = snap.players.filter((p) => snap.winnerIds.includes(p.id)).map((p) => p.callsign);
      ui.overlayMsg.classList.remove("hidden");
      ui.overlayMsg.textContent = `Match over — ${winners.join(" & ") || "Draw"} wins`;
    } else if (me && me.eliminated) {
      ui.overlayMsg.classList.remove("hidden");
      ui.overlayMsg.textContent = "Sector dark — you are eliminated";
    } else {
      ui.overlayMsg.classList.add("hidden");
    }
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.ceil(sec || 0));
    const m = Math.floor(s / 60);
    const r = String(s % 60).padStart(2, "0");
    return `${m}:${r}`;
  }

  function escapeHtml(text) {
    return String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function resize() {
    state.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    state.width = window.innerWidth;
    state.height = window.innerHeight;
    canvas.width = Math.floor(state.width * state.dpr);
    canvas.height = Math.floor(state.height * state.dpr);
    canvas.style.width = `${state.width}px`;
    canvas.style.height = `${state.height}px`;
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  }

  function worldToScreen(x, y) {
    return {
      x: (x - state.cam.x) * state.cam.zoom + state.width / 2,
      y: (y - state.cam.y) * state.cam.zoom + state.height / 2,
    };
  }

  function screenToWorld(x, y) {
    return {
      x: (x - state.width / 2) / state.cam.zoom + state.cam.x,
      y: (y - state.height / 2) / state.cam.zoom + state.cam.y,
    };
  }

  function mePlayer(snap) {
    return snap && snap.players.find((p) => p.id === snap.you);
  }

  function focusDefense() {
    const snap = state.snapshot;
    const me = mePlayer(snap);
    if (!me || !me.dome) {
      focusRing();
      return;
    }
    state.overview = false;
    state.cam.x = me.dome.x;
    const span = Math.min(state.width, state.height);
    state.cam.zoom = span / (me.dome.radius * 2.85);
    const desiredY = state.height * 0.36;
    state.cam.y = me.dome.y - (desiredY - state.height / 2) / state.cam.zoom;
    ui.zoomBtn.textContent = "OVERVIEW";
  }

  function focusRing() {
    const snap = state.snapshot;
    let extent = ((snap && snap.ringRadius) || 500) + 48;
    if (snap && snap.players) {
      for (const player of snap.players) {
        if (!player.dome) continue;
        extent = Math.max(extent, Math.hypot(player.dome.x, player.dome.y) + player.dome.radius + 28);
      }
    }
    state.overview = true;
    state.cam.x = 0;
    state.cam.y = 0;
    const usableW = state.width - 20;
    const usableH = state.height - 168;
    state.cam.zoom = Math.min(usableW, usableH) / (extent * 2.08);
    ui.zoomBtn.textContent = "DEFENSE";
  }

  function clampZoom() {
    const snap = state.snapshot;
    const radius = (snap && snap.ringRadius) || 500;
    const minZ = Math.min(state.width, state.height) / (radius * 2.7);
    const maxZ = Math.min(state.width, state.height) / 90;
    state.cam.zoom = Math.max(minZ, Math.min(maxZ, state.cam.zoom));
  }

  function drawBackground() {
    ctx.fillStyle = "#05070d";
    ctx.fillRect(0, 0, state.width, state.height);
    ctx.save();
    ctx.translate(state.width / 2, state.height / 2);
    ctx.scale(state.cam.zoom, state.cam.zoom);
    ctx.translate(-state.cam.x, -state.cam.y);

    ctx.strokeStyle = "rgba(80, 140, 200, 0.08)";
    ctx.lineWidth = 1 / state.cam.zoom;
    for (let r = 80; r < 1400; r += 80) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function glowStroke(color, width) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
  }

  function drawDome(player) {
    const d = player.dome;
    if (!d) return;
    const half = d.halfAngle || 0.4;
    const inward = Math.atan2(d.inwardY || -Math.sin(player.angle), d.inwardX || -Math.cos(player.angle));
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(d.x, d.y);
    ctx.arc(d.x, d.y, d.radius, player.angle - half, player.angle + half);
    ctx.closePath();
    ctx.fillStyle = hexAlpha(player.color, player.eliminated ? 0.03 : 0.07);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.radius, inward - 1.15, inward + 1.15);
    glowStroke(hexAlpha(player.color, player.eliminated ? 0.25 : 0.9), 2.2 / state.cam.zoom);
    ctx.stroke();
    ctx.restore();
  }

  function hexAlpha(hex, a) {
    const n = hex.replace("#", "");
    const r = parseInt(n.slice(0, 2), 16);
    const g = parseInt(n.slice(2, 4), 16);
    const b = parseInt(n.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${a})`;
  }

  function drawStructure(structure, color) {
    if (!structure.alive) {
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.beginPath();
      ctx.arc(structure.x, structure.y, 3, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.save();
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.fillStyle = color;
    if (structure.kind === "city") {
      ctx.fillRect(structure.x - 7, structure.y - 6, 14, 12);
      ctx.fillRect(structure.x - 3, structure.y - 11, 6, 5);
    } else if (structure.kind === "offense") {
      ctx.beginPath();
      ctx.moveTo(structure.x, structure.y - 9);
      ctx.lineTo(structure.x + 7, structure.y + 6);
      ctx.lineTo(structure.x - 7, structure.y + 6);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(structure.x, structure.y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#05070d";
      ctx.lineWidth = 2 / state.cam.zoom;
      ctx.beginPath();
      ctx.moveTo(structure.x, structure.y);
      ctx.lineTo(structure.x, structure.y - 12);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawMissile(missile, owner) {
    const color = owner ? owner.color : "#fff";
    const stealth = missile.stealth || 0;
    const trail = missile.trail || [];
    ctx.save();
    if (stealth >= 3) {
      const show = Math.floor(performance.now() / 90) % 3 === 0;
      if (show) {
        ctx.fillStyle = hexAlpha(color, 0.55);
        ctx.beginPath();
        ctx.arc(missile.x, missile.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      const keep = stealth === 0 ? trail.length : stealth === 1 ? Math.ceil(trail.length * (2 / 3)) : Math.ceil(trail.length * (1 / 3));
      const slice = trail.slice(-keep);
      if (slice.length > 1) {
        ctx.beginPath();
        ctx.moveTo(slice[0].x, slice[0].y);
        for (let i = 1; i < slice.length; i += 1) ctx.lineTo(slice[i].x, slice[i].y);
        glowStroke(hexAlpha(color, 0.9), (missile.kind === "defense" ? 1.6 : 2.1) / state.cam.zoom);
        ctx.stroke();
      }
    }
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(missile.x, missile.y, 2.4, 0, Math.PI * 2);
    ctx.fill();
    if (missile.kind === "defense") {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.4 / state.cam.zoom;
      ctx.beginPath();
      ctx.moveTo(missile.tx - 5, missile.ty - 5);
      ctx.lineTo(missile.tx + 5, missile.ty + 5);
      ctx.moveTo(missile.tx + 5, missile.ty - 5);
      ctx.lineTo(missile.tx - 5, missile.ty + 5);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawExplosion(explosion, owner) {
    const color = explosion.kind === "defense" ? "#ffffff" : owner ? owner.color : "#ff8a3c";
    ctx.save();
    ctx.beginPath();
    ctx.arc(explosion.x, explosion.y, explosion.radius, 0, Math.PI * 2);
    ctx.strokeStyle = hexAlpha(color, 0.9);
    ctx.lineWidth = 2.2 / state.cam.zoom;
    ctx.shadowColor = color;
    ctx.shadowBlur = 16;
    ctx.stroke();
    ctx.fillStyle = hexAlpha(color, 0.08);
    ctx.fill();
    ctx.restore();
  }

  function drawGame() {
    drawBackground();
    const snap = state.snapshot;
    if (!snap || state.view !== "game") {
      if (state.view !== "game") drawIdleRing();
      return;
    }

    ctx.save();
    ctx.translate(state.width / 2, state.height / 2);
    ctx.scale(state.cam.zoom, state.cam.zoom);
    ctx.translate(-state.cam.x, -state.cam.y);

    ctx.beginPath();
    ctx.arc(0, 0, snap.ringRadius, 0, Math.PI * 2);
    glowStroke("rgba(120,180,255,0.35)", 1.5 / state.cam.zoom);
    ctx.stroke();

    const byId = Object.fromEntries(snap.players.map((p) => [p.id, p]));
    for (const player of snap.players) {
      drawDome(player);
      for (const structure of player.structures) drawStructure(structure, player.color);
      const labelR = snap.ringRadius + 28;
      ctx.fillStyle = hexAlpha(player.color, player.eliminated ? 0.35 : 0.9);
      ctx.font = `${12 / state.cam.zoom}px sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(player.callsign, Math.cos(player.angle) * labelR, Math.sin(player.angle) * labelR);
    }
    for (const missile of snap.missiles) drawMissile(missile, byId[missile.ownerId]);
    for (const explosion of snap.explosions) drawExplosion(explosion, byId[explosion.ownerId]);
    for (const p of snap.particles || []) {
      ctx.fillStyle = hexAlpha(p.color || "#fff", Math.max(0, p.life));
      ctx.fillRect(p.x, p.y, 2.2, 2.2);
    }
    ctx.restore();
  }

  function drawIdleRing() {
    ctx.save();
    ctx.translate(state.width / 2, state.height / 2);
    ctx.strokeStyle = "rgba(60,240,255,0.18)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, Math.min(state.width, state.height) * 0.28, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function frame() {
    drawGame();
    requestAnimationFrame(frame);
  }

  function fireAt(clientX, clientY) {
    if (state.view !== "game" || !state.snapshot || state.snapshot.phase !== "playing") return;
    const world = screenToWorld(clientX, clientY);
    send({ type: "fire", x: world.x, y: world.y });
  }

  function onPointerDown(ev) {
    window.MMCAudio.unlock();
    canvas.setPointerCapture(ev.pointerId);
    state.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (state.pointers.size === 1) {
      state.drag = { x: ev.clientX, y: ev.clientY, camX: state.cam.x, camY: state.cam.y, moved: false, t: performance.now() };
    } else if (state.pointers.size === 2) {
      const pts = [...state.pointers.values()];
      state.pinch = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        zoom: state.cam.zoom,
        cx: (pts[0].x + pts[1].x) / 2,
        cy: (pts[0].y + pts[1].y) / 2,
        camX: state.cam.x,
        camY: state.cam.y,
      };
      state.drag = null;
    }
  }

  function onPointerMove(ev) {
    if (!state.pointers.has(ev.pointerId)) return;
    state.pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (state.pinch && state.pointers.size >= 2) {
      const pts = [...state.pointers.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const cx = (pts[0].x + pts[1].x) / 2;
      const cy = (pts[0].y + pts[1].y) / 2;
      state.cam.zoom = state.pinch.zoom * (dist / Math.max(1, state.pinch.dist));
      clampZoom();
      state.cam.x = state.pinch.camX - (cx - state.pinch.cx) / state.cam.zoom;
      state.cam.y = state.pinch.camY - (cy - state.pinch.cy) / state.cam.zoom;
      return;
    }
    if (state.drag && state.view === "game") {
      const dx = ev.clientX - state.drag.x;
      const dy = ev.clientY - state.drag.y;
      if (Math.hypot(dx, dy) > 8) state.drag.moved = true;
      if (state.drag.moved) {
        state.cam.x = state.drag.camX - dx / state.cam.zoom;
        state.cam.y = state.drag.camY - dy / state.cam.zoom;
      }
    }
  }

  function onPointerUp(ev) {
    const drag = state.drag;
    state.pointers.delete(ev.pointerId);
    if (state.pointers.size < 2) state.pinch = null;
    if (drag && !drag.moved && performance.now() - drag.t < 350 && state.pointers.size === 0) {
      fireAt(ev.clientX, ev.clientY);
    }
    if (state.pointers.size === 0) state.drag = null;
  }

  ui.hostBtn.addEventListener("click", () => {
    window.MMCAudio.unlock();
    const name = callsign();
    if (name.length < 2) return showError("Enter a callsign first.");
    localStorage.setItem("mmc-callsign", name);
    send({ type: "host", callsign: name });
  });
  ui.leaveBtn.addEventListener("click", () => send({ type: "leave" }));
  ui.startBtn.addEventListener("click", () => send({ type: "start" }));
  ui.catchUpBtn.addEventListener("click", () => {
    if (!state.lobby) return;
    send({ type: "settings", catchUp: !state.lobby.settings.catchUp });
  });
  ui.muteBtn.addEventListener("click", () => {
    const next = !window.MMCAudio.isMuted();
    window.MMCAudio.setMuted(next);
    ui.muteBtn.textContent = next ? "×" : "♪";
  });
  ui.zoomBtn.addEventListener("click", () => {
    if (state.overview) focusDefense();
    else focusRing();
  });

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener(
    "wheel",
    (ev) => {
      if (state.view !== "game") return;
      ev.preventDefault();
      const before = screenToWorld(ev.clientX, ev.clientY);
      state.cam.zoom *= ev.deltaY < 0 ? 1.08 : 0.92;
      clampZoom();
      const after = screenToWorld(ev.clientX, ev.clientY);
      state.cam.x += before.x - after.x;
      state.cam.y += before.y - after.y;
    },
    { passive: false }
  );

  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", resize);
  document.addEventListener("gesturestart", (ev) => ev.preventDefault());
  document.addEventListener(
    "touchmove",
    (ev) => {
      if (state.view === "game") ev.preventDefault();
    },
    { passive: false }
  );

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  resize();
  connect();
  syncViews();
  requestAnimationFrame(frame);
  setInterval(() => send({ type: "list" }), 2000);
})();
