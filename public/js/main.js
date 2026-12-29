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
    listenStatus: document.getElementById("listenStatus"),
    manualIp: document.getElementById("manualIp"),
    manualPort: document.getElementById("manualPort"),
    manualJoinBtn: document.getElementById("manualJoinBtn"),
    lobbyError: document.getElementById("lobbyError"),
    leaveBtn: document.getElementById("leaveBtn"),
    readyTitle: document.getElementById("readyTitle"),
    readyRole: document.getElementById("readyRole"),
    seatList: document.getElementById("seatList"),
    hostSettings: document.getElementById("hostSettings"),
    waitHost: document.getElementById("waitHost"),
    goalRow: document.getElementById("goalRow"),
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

  const lan = window.MMCLan.createBridge();
  const state = {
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
    turretAim: {},
    launchFlash: {},
    dpr: 1,
    width: 0,
    height: 0,
  };

  const savedCallsign = localStorage.getItem("mmc-callsign");
  if (savedCallsign) ui.callsign.value = savedCallsign;

  function send(msg) {
    lan.send(msg);
  }

  function callsign() {
    return ui.callsign.value.trim();
  }

  function showError(text) {
    ui.lobbyError.hidden = !text;
    ui.lobbyError.textContent = text || "";
  }

  async function connect() {
    lan.onMessage(onMessage);
    lan.onHosts((hosts) => {
      if (lan.platform === "node") return;
      state.hosts = hosts || [];
      renderHosts();
    });
    lan.onStatus((text) => {
      if (ui.listenStatus) ui.listenStatus.textContent = text || "Listening for Wi-Fi hosts…";
    });
    try {
      await lan.startDiscovery();
      state.connected = true;
    } catch (err) {
      showError(err.message || "Could not start Wi-Fi discovery.");
    }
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
      if (event.type === "launchDefense") {
        audio.launch(true);
        if (event.playerId) state.turretAim[event.playerId] = { x: event.x, y: event.y, t: performance.now() };
      }
      if (event.type === "launchOffense") {
        audio.launch(false);
        const owner = (snap.players || []).find((p) => p.id === event.playerId);
        const missile = (snap.missiles || []).find((m) => m.kind === "offense" && m.ownerId === event.playerId);
        if (owner) {
          let best = null;
          let bestScore = Infinity;
          for (const structure of owner.structures || []) {
            if (structure.kind !== "offense") continue;
            const score = missile
              ? Math.hypot(structure.x - missile.sx, structure.y - missile.sy)
              : structure.reload > 0
                ? -structure.reload
                : 999;
            if (score < bestScore) {
              bestScore = score;
              best = structure;
            }
          }
          if (best) state.launchFlash[best.id] = performance.now();
        }
      }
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
    ui.hostCount.textContent = hosts.length ? `${hosts.length} live` : "listening…";
    if (!hosts.length) {
      const empty = document.createElement("div");
      empty.className = "host-card";
      empty.innerHTML = "<span><strong>No Wi-Fi hosts yet</strong><small>Host a game or wait for a nearby beacon.</small></span>";
      ui.hostList.appendChild(empty);
      return;
    }
    for (const host of hosts) {
      const btn = document.createElement("button");
      btn.className = "host-card";
      btn.type = "button";
      const where = host.address ? ` · ${host.address}` : "";
      btn.innerHTML = `<span><strong>${escapeHtml(host.name || host.hostName)}</strong><small>${host.players}/${host.maxPlayers} · ${host.phase || host.status}${where}</small></span><span>JOIN</span>`;
      btn.addEventListener("click", () => joinHost(host));
      ui.hostList.appendChild(btn);
    }
  }

  async function joinHost(host) {
    unlockAudio();
    const name = callsign();
    if (name.length < 2) return showError("Enter a callsign first.");
    localStorage.setItem("mmc-callsign", name);
    try {
      await lan.joinHost(host, name);
    } catch (err) {
      showError(err.message || "Could not join that host.");
    }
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
    ui.rpLabel.textContent = `${me && me.researchPoints != null ? me.researchPoints : 0} RP`;
    ui.banner.classList.toggle("hidden", !(snap.banner && snap.banner.text));
    if (snap.banner) ui.banner.textContent = snap.banner.text;
    renderUpgrades(me);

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

  function renderUpgrades(me) {
    if (ui.upgradeRow.childElementCount !== C.UPGRADE_ORDER.length) {
      ui.upgradeRow.innerHTML = "";
      for (const id of C.UPGRADE_ORDER) {
        const btn = document.createElement("button");
        btn.className = "upgrade ghost";
        btn.type = "button";
        btn.dataset.upgradeId = id;
        ui.upgradeRow.appendChild(btn);
      }
    }
    const points = me && me.researchPoints != null ? me.researchPoints : 0;
    for (const btn of ui.upgradeRow.querySelectorAll("[data-upgrade-id]")) {
      const id = btn.dataset.upgradeId;
      const def = C.UPGRADES[id];
      const tier = me && me.research ? me.research[id] || 0 : 0;
      const maxed = tier >= 3;
      const cost = maxed ? Infinity : C.UPGRADE_COSTS[tier];
      const affordable = !maxed && points >= cost;
      btn.disabled = maxed || !affordable;
      btn.classList.toggle("maxed", maxed);
      btn.classList.toggle("ready", affordable);
      const nextCost = maxed ? "MAX" : `${cost} RP`;
      const detail = maxed ? def.tiers[2] : def.tiers[tier];
      btn.title = `${def.name}: ${detail}`;
      btn.innerHTML = `<strong>${def.short} ${tier}/3 · ${nextCost}</strong><small>${def.name} · ${detail}</small>`;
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

  function structureAngle(player) {
    return player && Number.isFinite(player.angle) ? player.angle : -Math.PI / 2;
  }

  function drawCity(structure, player) {
    const color = player.color;
    const pulse = 0.55 + 0.45 * Math.sin(performance.now() / 420 + structure.x * 0.01);
    ctx.save();
    ctx.translate(structure.x, structure.y);
    ctx.rotate(structureAngle(player) + Math.PI / 2);

    ctx.fillStyle = hexAlpha(color, 0.16 + pulse * 0.1);
    ctx.beginPath();
    ctx.ellipse(0, 7, 16, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = hexAlpha(color, 0.55 + pulse * 0.3);
    ctx.lineWidth = 1.1 / state.cam.zoom;
    ctx.beginPath();
    ctx.ellipse(0, 7, 16, 5.5, 0, 0, Math.PI * 2);
    ctx.stroke();

    const towers = [
      { x: -10, w: 6, h: 12 },
      { x: -4.2, w: 7.2, h: 20 },
      { x: 3.4, w: 6.4, h: 15 },
      { x: 9.2, w: 5.2, h: 10 },
    ];
    for (const tower of towers) {
      ctx.fillStyle = hexAlpha(color, 0.88);
      ctx.shadowColor = color;
      ctx.shadowBlur = 10;
      ctx.fillRect(tower.x, 6 - tower.h, tower.w, tower.h);
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(5,7,13,0.55)";
      ctx.fillRect(tower.x + 0.8, 6 - tower.h + 1.2, tower.w - 1.6, tower.h - 2);
      ctx.fillStyle = hexAlpha("#fff6c8", 0.55 + pulse * 0.35);
      for (let row = 0; row < Math.floor(tower.h / 3.2); row += 1) {
        ctx.fillRect(tower.x + 1.5, 4.4 - tower.h + row * 3.2, 1.3, 1.3);
        ctx.fillRect(tower.x + tower.w - 2.8, 4.4 - tower.h + row * 3.2, 1.3, 1.3);
      }
    }

    ctx.strokeStyle = hexAlpha("#e8fbff", 0.9);
    ctx.lineWidth = 1.3 / state.cam.zoom;
    ctx.beginPath();
    ctx.moveTo(-0.6, -14);
    ctx.lineTo(-0.6, -24);
    ctx.stroke();
    ctx.fillStyle = hexAlpha("#9ff7ff", 0.55 + pulse * 0.45);
    ctx.shadowColor = "#9ff7ff";
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(-0.6, -25.2, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawCityRubble(structure, player) {
    ctx.save();
    ctx.translate(structure.x, structure.y);
    ctx.rotate(structureAngle(player) + Math.PI / 2);
    ctx.fillStyle = "rgba(28, 18, 14, 0.92)";
    ctx.beginPath();
    ctx.ellipse(0, 3, 15, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(70, 42, 28, 0.9)";
    ctx.beginPath();
    ctx.moveTo(-11, 4);
    ctx.lineTo(-6, -3);
    ctx.lineTo(-1, 3);
    ctx.lineTo(5, -5);
    ctx.lineTo(12, 4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "rgba(255, 120, 48, 0.28)";
    ctx.beginPath();
    ctx.ellipse(1, 2, 5, 2.2, 0, 0, Math.PI * 2);
    ctx.fill();
    const smoke = (performance.now() / 700) % 1;
    ctx.fillStyle = `rgba(180,180,190,${0.22 * (1 - smoke)})`;
    ctx.beginPath();
    ctx.arc(-2, -6 - smoke * 10, 3 + smoke * 3, 0, Math.PI * 2);
    ctx.arc(3, -9 - smoke * 8, 2.4 + smoke * 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawLauncher(structure, player) {
    const color = player.color;
    const ready = !(structure.reload > 0);
    const flashAge = performance.now() - (state.launchFlash[structure.id] || 0);
    const flashing = flashAge >= 0 && flashAge < 220;
    ctx.save();
    ctx.translate(structure.x, structure.y);
    ctx.rotate(structureAngle(player) + Math.PI / 2);
    if (flashing) ctx.translate(0, 1.4);

    ctx.fillStyle = hexAlpha(color, 0.22);
    ctx.beginPath();
    ctx.moveTo(-14, 8);
    ctx.lineTo(-11, -2);
    ctx.lineTo(11, -2);
    ctx.lineTo(14, 8);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = hexAlpha(color, 0.9);
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(-12, 7);
    ctx.lineTo(-9, -1);
    ctx.lineTo(9, -1);
    ctx.lineTo(12, 7);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(5,7,13,0.45)";
    ctx.fillRect(-8.5, 0.5, 7, 5);
    ctx.fillRect(1.5, 0.5, 7, 5);

    ctx.fillStyle = ready ? hexAlpha("#f4fbff", 0.95) : hexAlpha(color, 0.35);
    ctx.fillRect(-7.4, -8, 4.2, 8);
    ctx.fillRect(3.2, -8, 4.2, 8);
    if (ready) {
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.moveTo(-5.3, -12.5);
      ctx.lineTo(-3.2, -8);
      ctx.lineTo(-7.4, -8);
      ctx.closePath();
      ctx.moveTo(5.3, -12.5);
      ctx.lineTo(7.4, -8);
      ctx.lineTo(3.2, -8);
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = ready ? hexAlpha("#7cff6b", 0.95) : hexAlpha("#ff8a3c", 0.7);
    ctx.beginPath();
    ctx.arc(0, 3.2, 1.5, 0, Math.PI * 2);
    ctx.fill();

    if (flashing) {
      ctx.fillStyle = `rgba(255, 230, 160, ${1 - flashAge / 220})`;
      ctx.shadowColor = "#ffe08a";
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.arc(-5.3, -13, 4.5, 0, Math.PI * 2);
      ctx.arc(5.3, -13, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawLauncherWreck(structure, player) {
    ctx.save();
    ctx.translate(structure.x, structure.y);
    ctx.rotate(structureAngle(player) + Math.PI / 2);
    ctx.fillStyle = "rgba(24, 26, 32, 0.95)";
    ctx.beginPath();
    ctx.moveTo(-13, 7);
    ctx.lineTo(-8, -2);
    ctx.lineTo(4, -4);
    ctx.lineTo(13, 6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 1 / state.cam.zoom;
    ctx.beginPath();
    ctx.moveTo(-6, 2);
    ctx.lineTo(7, -1);
    ctx.stroke();
    ctx.restore();
  }

  function turretAimAngle(player, structure) {
    const aim = state.turretAim[player.id];
    if (aim) return Math.atan2(aim.y - structure.y, aim.x - structure.x);
    return structureAngle(player) + Math.PI;
  }

  function drawTurret(structure, player) {
    const color = player.color;
    const aim = turretAimAngle(player, structure);
    const sweep = (performance.now() / 900) % (Math.PI * 2);
    ctx.save();
    ctx.translate(structure.x, structure.y);

    ctx.fillStyle = hexAlpha(color, 0.18);
    ctx.beginPath();
    ctx.arc(0, 0, 13, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.rotate(sweep);
    ctx.strokeStyle = hexAlpha(color, 0.28);
    ctx.lineWidth = 1.2 / state.cam.zoom;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(16, 0);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = hexAlpha(color, 0.92);
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const a = (Math.PI / 8) + (i * Math.PI) / 4;
      const x = Math.cos(a) * 10;
      const y = Math.sin(a) * 10;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(5,7,13,0.5)";
    ctx.beginPath();
    ctx.arc(0, 0, 5.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.rotate(aim);
    ctx.fillStyle = hexAlpha("#f4fbff", 0.95);
    ctx.fillRect(1, -3.4, 13, 2.1);
    ctx.fillRect(1, 1.3, 13, 2.1);
    ctx.fillStyle = hexAlpha(color, 0.95);
    ctx.beginPath();
    ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = hexAlpha("#9ff7ff", 0.9);
    ctx.beginPath();
    ctx.arc(12.4, -2.3, 1.1, 0, Math.PI * 2);
    ctx.arc(12.4, 2.3, 1.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.restore();
  }

  function drawTurretWreck(structure) {
    ctx.save();
    ctx.translate(structure.x, structure.y);
    ctx.fillStyle = "rgba(22, 24, 30, 0.95)";
    ctx.beginPath();
    for (let i = 0; i < 8; i += 1) {
      const a = Math.PI / 8 + (i * Math.PI) / 4;
      const x = Math.cos(a) * 9;
      const y = Math.sin(a) * 9;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.14)";
    ctx.lineWidth = 1.2 / state.cam.zoom;
    ctx.beginPath();
    ctx.moveTo(-4, 1);
    ctx.lineTo(6, -3);
    ctx.stroke();
    ctx.restore();
  }

  function drawStructure(structure, player) {
    if (!structure.alive) {
      if (structure.kind === "city") drawCityRubble(structure, player);
      else if (structure.kind === "offense") drawLauncherWreck(structure, player);
      else drawTurretWreck(structure);
      return;
    }
    if (structure.kind === "city") drawCity(structure, player);
    else if (structure.kind === "offense") drawLauncher(structure, player);
    else drawTurret(structure, player);
  }

  function drawTrail(slice, color, alpha, width) {
    if (!slice || slice.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(slice[0].x, slice[0].y);
    for (let i = 1; i < slice.length; i += 1) ctx.lineTo(slice[i].x, slice[i].y);
    glowStroke(hexAlpha(color, alpha), width / state.cam.zoom);
    ctx.stroke();
  }

  function drawWarhead(missile, alpha) {
    ctx.fillStyle = hexAlpha("#ffffff", alpha);
    ctx.beginPath();
    ctx.arc(missile.x, missile.y, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawMissile(missile, owner, viewer, viewerId) {
    const view = C.stealthView(missile, viewerId, viewer);
    if (!view.include) return;
    const color = owner ? owner.color : "#fff";
    const trail = C.visibleTrail(missile, view);
    const trailWidth = missile.kind === "defense" ? 1.6 : 2.1;
    const age = C.missileAge(missile);
    ctx.save();
    if (view.mode === "own") {
      drawTrail(trail, color, 0.42, trailWidth);
      drawWarhead(missile, 0.72);
      ctx.strokeStyle = hexAlpha(color, 0.55);
      ctx.lineWidth = 1.1 / state.cam.zoom;
      ctx.beginPath();
      ctx.arc(missile.x, missile.y, 4.2, 0, Math.PI * 2);
      ctx.stroke();
    } else if (view.mode === "l1") {
      const fade = Math.max(0, 1 - age / C.STEALTH_L1_TAIL_SECONDS);
      if (fade > 0) drawTrail(trail, color, 0.9 * fade, trailWidth);
      drawWarhead(missile, 1);
    } else if (view.mode === "l2") {
      const fade = Math.max(0, 1 - age / C.STEALTH_L2_TAIL_SECONDS);
      if (fade > 0) {
        drawTrail(trail, color, 0.7 * fade, trailWidth);
        drawWarhead(missile, 0.45 * fade + 0.2);
      } else {
        const show = Math.floor(performance.now() / 110) % 4 === 0;
        if (show) {
          ctx.fillStyle = hexAlpha(color, 0.42);
          ctx.beginPath();
          ctx.arc(missile.x, missile.y, 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      drawTrail(trail, color, 0.9, trailWidth);
      drawWarhead(missile, 1);
    }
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
      for (const structure of player.structures) drawStructure(structure, player);
      const labelR = snap.ringRadius + 28;
      ctx.fillStyle = hexAlpha(player.color, player.eliminated ? 0.35 : 0.9);
      ctx.font = `${12 / state.cam.zoom}px sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(player.callsign, Math.cos(player.angle) * labelR, Math.sin(player.angle) * labelR);
    }
    const viewer = byId[snap.you];
    const previousMissiles = state.prevSnapshot && state.prevSnapshot.missiles;
    let missiles = snap.missiles;
    if (previousMissiles && state.snapAt) {
      // Blend between the last two authoritative snapshots instead of stepping
      // missile positions abruptly at the 15 Hz network snapshot rate.
      const alpha = Math.max(0, Math.min(1, (performance.now() - state.snapAt) / (1000 / C.SNAPSHOT_HZ)));
      const previousById = new Map(previousMissiles.map((missile) => [missile.id, missile]));
      missiles = snap.missiles.map((missile) => {
        const previous = previousById.get(missile.id);
        if (!previous) return missile;
        return {
          ...missile,
          x: previous.x + (missile.x - previous.x) * alpha,
          y: previous.y + (missile.y - previous.y) * alpha,
        };
      });
    }
    for (const missile of missiles) drawMissile(missile, byId[missile.ownerId], viewer, snap.you);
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
    unlockAudio();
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

  function unlockAudio() {
    if (window.MMCAudio) window.MMCAudio.unlock();
  }

  function syncMuteButton() {
    const muted = window.MMCAudio.isMuted();
    ui.muteBtn.textContent = muted ? "MUTED" : "♪";
    ui.muteBtn.classList.toggle("muted", muted);
    ui.muteBtn.setAttribute("aria-label", muted ? "Unmute" : "Mute");
    ui.muteBtn.setAttribute("aria-pressed", muted ? "true" : "false");
  }

  ui.hostBtn.addEventListener("click", async () => {
    unlockAudio();
    const name = callsign();
    if (name.length < 2) return showError("Enter a callsign first.");
    localStorage.setItem("mmc-callsign", name);
    try {
      await lan.hostGame(name);
    } catch (err) {
      showError(err.message || "Could not host a game.");
    }
  });
  ui.leaveBtn.addEventListener("click", async () => {
    try {
      await lan.leave();
    } catch (_) {
      send({ type: "leave" });
    }
    state.lobby = null;
    state.snapshot = null;
    state.view = "lobby";
    state._camInit = false;
    syncViews();
    if (lan.platform === "node") {
      try {
        await lan.startDiscovery();
      } catch (_) {
        /* rediscovery is best-effort */
      }
    }
  });
  if (ui.manualJoinBtn) {
    ui.manualJoinBtn.addEventListener("click", async () => {
      unlockAudio();
      const name = callsign();
      if (name.length < 2) return showError("Enter a callsign first.");
      const ip = (ui.manualIp && ui.manualIp.value.trim()) || "";
      if (!ip) return showError("Enter the host LAN IP.");
      localStorage.setItem("mmc-callsign", name);
      try {
        await lan.joinManual(ip, ui.manualPort && ui.manualPort.value, name);
      } catch (err) {
        showError(err.message || "Could not join that LAN IP.");
      }
    });
  }
  ui.startBtn.addEventListener("click", () => {
    unlockAudio();
    send({ type: "start" });
  });
  ui.muteBtn.addEventListener("click", () => {
    unlockAudio();
    window.MMCAudio.setMuted(!window.MMCAudio.isMuted());
    syncMuteButton();
  });
  ui.upgradeRow.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-upgrade-id]");
    if (!btn || btn.disabled) return;
    unlockAudio();
    send({ type: "research", upgradeId: btn.dataset.upgradeId });
  });
  ["pointerdown", "touchstart", "click"].forEach((type) => {
    document.addEventListener(type, unlockAudio, { capture: true, passive: true });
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

  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol) && !window.mmcDesktop && !(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  resize();
  connect();
  syncViews();
  requestAnimationFrame(frame);
  setInterval(() => {
    if (lan.platform === "node") send({ type: "list" });
  }, 2000);
})();
