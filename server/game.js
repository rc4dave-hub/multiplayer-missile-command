(function (root, factory) {
  const constants =
    (typeof module === "object" && module.exports && typeof require === "function"
      ? require("../shared/constants")
      : null) || (root && root.MMC);
  const api = factory(constants);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MMCGame = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (C) {
  "use strict";

let nextId = 1;
function uid(prefix) {
  nextId += 1;
  return `${prefix}${nextId}`;
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function dist(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return Math.hypot(dx, dy);
}

function ringRadius(playerCount) {
  return 340 + playerCount * 70;
}

function sectorHalfAngle(playerCount) {
  return Math.min(0.4, (Math.PI / playerCount) * 0.72);
}

function domeRadius(playerCount) {
  const R = ringRadius(playerCount);
  const half = sectorHalfAngle(playerCount);
  const centerR = R - 36;
  const cityR = R + 8;
  const edge = half * 0.95;
  const dx = Math.cos(edge) * cityR - centerR;
  const dy = Math.sin(edge) * cityR;
  return Math.max(128, Math.hypot(dx, dy) + 36);
}

function playerAngle(index, count) {
  return -Math.PI / 2 + (index * 2 * Math.PI) / count;
}

function emptyResearch() {
  return {
    fasterMissiles: 0,
    stealthMissiles: 0,
    fasterTurret: 0,
    widerBlast: 0,
  };
}

function upgradeCost(player, upgradeId) {
  const research = player && player.research ? player.research : {};
  const tier = research[upgradeId] || 0;
  if (tier >= 3) return Infinity;
  const cost = C.UPGRADE_COSTS[tier];
  return Number.isFinite(cost) ? cost : Infinity;
}

function offenseSpeed(player) {
  return C.OFFENSE_SPEED * (1 + 0.2 * (player.research.fasterMissiles || 0));
}

function defenseReload(player, match) {
  const rate = 1 + 0.1 * (player.research.fasterTurret || 0);
  return (C.DEFENSE_RELOAD / rate) / fireRateMultiplier(match);
}

function offenseReload(match) {
  return C.OFFENSE_RELOAD / fireRateMultiplier(match);
}

function fireRateMultiplier(match) {
  if (!match.finalTwo) return 1;
  return Math.min(3.2, 1 + match.duelRamp * 0.045);
}

function blastRadius(player) {
  const bonus = [0, 0.15, 0.3, 0.5][player.research.widerBlast || 0];
  return C.DEFENSE_BLAST_RADIUS * (1 + bonus);
}

function livingPlayers(match) {
  return match.players.filter((p) => !p.eliminated);
}

function structureAlive(s) {
  return s && s.alive;
}

function playerStillInFight(player) {
  return player.structures.some((s) => s.alive && (s.kind === "city" || s.kind === "offense"));
}

function makeStructures(player, count) {
  const angle = player.angle;
  const R = ringRadius(count);
  const outward = { x: Math.cos(angle), y: Math.sin(angle) };
  const tangent = { x: -Math.sin(angle), y: Math.cos(angle) };
  const half = sectorHalfAngle(count);
  const structures = [];

  [-0.9, -0.3, 0.3, 0.9].forEach((t, i) => {
    const a = angle + t * half;
    structures.push({
      id: `${player.id}-city-${i}`,
      kind: "city",
      ownerId: player.id,
      x: Math.cos(a) * (R + 8),
      y: Math.sin(a) * (R + 8),
      alive: true,
    });
  });

  [-0.42, 0.42].forEach((t, i) => {
    const a = angle + t * half;
    structures.push({
      id: `${player.id}-off-${i}`,
      kind: "offense",
      ownerId: player.id,
      x: Math.cos(a) * (R - 14),
      y: Math.sin(a) * (R - 14),
      alive: true,
      reload: 0,
    });
  });

  const turretR = R - 30;
  structures.push({
    id: `${player.id}-turret`,
    kind: "turret",
    ownerId: player.id,
    x: outward.x * turretR,
    y: outward.y * turretR,
    alive: true,
    reload: 0,
  });

  const domeR = R - 36;
  player.dome = {
    x: outward.x * domeR,
    y: outward.y * domeR,
    radius: domeRadius(count),
    halfAngle: half * 1.18,
    inwardX: -outward.x,
    inwardY: -outward.y,
    tangentX: tangent.x,
    tangentY: tangent.y,
  };

  return structures;
}

function pointInDome(player, x, y) {
  return C.pointInDome(player, x, y);
}

function missileVisibility(match, missile, viewerId) {
  const viewer = match.players.find((p) => p.id === viewerId) || null;
  return C.stealthView(missile, viewerId, viewer);
}

function snapshotMissile(match, missile, viewerId) {
  const view = missileVisibility(match, missile, viewerId);
  if (!view.include) return null;
  const trail = C.visibleTrail(missile, view).map((p) => ({ x: p.x, y: p.y }));
  return {
    id: missile.id,
    kind: missile.kind,
    ownerId: missile.ownerId,
    x: missile.x,
    y: missile.y,
    sx: missile.sx,
    sy: missile.sy,
    tx: missile.tx,
    ty: missile.ty,
    stealth: missile.stealth,
    age: missile.age || 0,
    trail,
  };
}

function createPlayer(seat, index, count) {
  const player = {
    id: seat.id,
    callsign: seat.callsign,
    color: C.PLAYER_COLORS[index % C.PLAYER_COLORS.length],
    index,
    angle: playerAngle(index, count),
    isBot: !!seat.isBot,
    connected: seat.connected !== false,
    score: seat.score || 0,
    researchPoints: seat.researchPoints || 0,
    research: seat.research ? { ...seat.research } : emptyResearch(),
    eliminated: false,
    ammo: C.DEFENSE_AMMO,
    leftoverAmmo: 0,
    structures: [],
    dome: null,
  };
  player.structures = makeStructures(player, count);
  return player;
}

function createMatch(seats, settings) {
  const count = seats.length;
  const match = {
    phase: "playing",
    round: settings.round || 1,
    timeLeft: C.ROUND_SECONDS,
    elapsed: 0,
    researchClock: 0,
    settings: {
      scoreGoal: settings.scoreGoal,
    },
    players: seats.map((seat, i) => createPlayer(seat, i, count)),
    missiles: [],
    explosions: [],
    particles: [],
    events: [],
    finalTwo: false,
    duelRamp: 0,
    banner: null,
    winnerIds: [],
    ringRadius: ringRadius(count),
  };
  return match;
}

function rebuildRound(match, seats) {
  const preserved = match.players.map((p) => ({
    id: p.id,
    callsign: p.callsign,
    isBot: p.isBot,
    connected: p.connected,
    score: p.score,
    researchPoints: p.researchPoints,
    research: { ...p.research },
  }));
  const nextSeats = seats || preserved;
  const settings = {
    ...match.settings,
    round: match.round + 1,
  };
  const next = createMatch(nextSeats, settings);
  next.round = settings.round;
  return next;
}

function pushEvent(match, event) {
  match.events.push({ t: match.elapsed, ...event });
  if (match.events.length > 40) match.events.splice(0, match.events.length - 40);
}

function awardResearch(match) {
  for (const player of match.players) {
    player.researchPoints += 1;
  }
  pushEvent(match, { type: "research" });
}

function destroyStructure(match, structure, attackerId) {
  if (!structure.alive) return;
  structure.alive = false;
  const owner = match.players.find((p) => p.id === structure.ownerId);
  const attacker = match.players.find((p) => p.id === attackerId);
  if (attacker && owner && attacker.id !== owner.id) {
    attacker.score += structure.kind === "city" ? C.SCORE_CITY : C.SCORE_LAUNCHER;
  }
  spawnBurst(match, structure.x, structure.y, owner ? owner.color : "#ffffff", 14);
  pushEvent(match, {
    type: structure.kind === "city" ? "cityHit" : "structureHit",
    x: structure.x,
    y: structure.y,
    ownerId: structure.ownerId,
    attackerId,
  });
  if (structure.kind === "city" && match.finalTwo) {
    match.duelRamp = 0;
  }
  if (owner) checkElimination(match, owner);
}

function checkElimination(match, player) {
  if (player.eliminated) return;
  if (playerStillInFight(player)) return;
  player.eliminated = true;
  const turret = player.structures.find((s) => s.kind === "turret");
  player.leftoverAmmo = turret && turret.alive ? player.ammo : 0;
  pushEvent(match, { type: "eliminated", playerId: player.id });
  maybeStartFinalTwo(match);
  const alive = livingPlayers(match);
  if (alive.length <= 1) endRound(match);
}

function maybeStartFinalTwo(match) {
  if (match.finalTwo || match.phase !== "playing") return;
  const alive = livingPlayers(match);
  if (alive.length !== 2) return;
  match.finalTwo = true;
  match.duelRamp = 0;
  match.banner = { text: "LAST TWO PLAYERS", until: match.elapsed + C.FINAL_TWO_BANNER_SECONDS };
  const eliminated = match.players.filter((p) => p.eliminated);
  const pool = eliminated.reduce((sum, p) => sum + (p.leftoverAmmo || 0), 0);
  const half = Math.floor(pool / 2);
  let extra = pool % 2;
  const ordered = [...alive].sort((a, b) => a.ammo - b.ammo);
  ordered[0].ammo += half + extra;
  ordered[1].ammo += half;
  pushEvent(match, { type: "finalTwo", pool });
}

function endRound(match) {
  if (match.phase !== "playing") return;
  match.phase = "intermission";
  match.timeLeft = C.INTERMISSION_SECONDS;
  const ranked = [...match.players].sort((a, b) => b.score - a.score);
  const reached = match.players.filter((p) => p.score >= match.settings.scoreGoal);
  if (reached.length) {
    match.phase = "matchover";
    match.timeLeft = C.MATCH_END_SECONDS;
    const best = ranked[0].score;
    match.winnerIds = ranked.filter((p) => p.score === best).map((p) => p.id);
  }
  pushEvent(match, { type: "roundOver", phase: match.phase });
}

function spawnBurst(match, x, y, color, n) {
  for (let i = 0; i < n; i += 1) {
    const a = Math.random() * Math.PI * 2;
    const s = 20 + Math.random() * 70;
    match.particles.push({
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      life: 0.35 + Math.random() * 0.35,
      maxLife: 0.7,
      color,
    });
  }
}

function fire(match, playerId, x, y) {
  if (match.phase !== "playing") return { ok: false, reason: "not-playing" };
  const player = match.players.find((p) => p.id === playerId);
  if (!player || player.eliminated) return { ok: false, reason: "dark" };
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    Math.abs(x) > C.MAX_TARGET_COORDINATE ||
    Math.abs(y) > C.MAX_TARGET_COORDINATE
  ) return { ok: false, reason: "bad-target" };

  if (pointInDome(player, x, y)) {
    return fireDefense(match, player, x, y);
  }
  return fireOffense(match, player, x, y);
}

function fireDefense(match, player, x, y) {
  const turret = player.structures.find((s) => s.kind === "turret");
  if (!structureAlive(turret)) return { ok: false, reason: "turret-down" };
  if (player.ammo <= 0) return { ok: false, reason: "no-ammo" };
  if (turret.reload > 0) return { ok: false, reason: "reload" };
  player.ammo -= 1;
  turret.reload = defenseReload(player, match);
  match.missiles.push({
    id: uid("m"),
    kind: "defense",
    ownerId: player.id,
    x: turret.x,
    y: turret.y,
    sx: turret.x,
    sy: turret.y,
    tx: x,
    ty: y,
    speed: C.DEFENSE_SPEED,
    stealth: 0,
    age: 0,
    trail: [{ x: turret.x, y: turret.y }],
  });
  pushEvent(match, { type: "launchDefense", playerId: player.id, x, y });
  return { ok: true, kind: "defense" };
}

function fireOffense(match, player, x, y) {
  const launchers = player.structures.filter((s) => s.kind === "offense" && s.alive && s.reload <= 0);
  if (!launchers.length) return { ok: false, reason: "no-launcher" };
  launchers.sort((a, b) => dist(a.x, a.y, x, y) - dist(b.x, b.y, x, y));
  const launcher = launchers[0];
  launcher.reload = offenseReload(match);
  match.missiles.push({
    id: uid("m"),
    kind: "offense",
    ownerId: player.id,
    x: launcher.x,
    y: launcher.y,
    sx: launcher.x,
    sy: launcher.y,
    tx: x,
    ty: y,
    speed: offenseSpeed(player),
    stealth: player.research.stealthMissiles || 0,
    age: 0,
    trail: [{ x: launcher.x, y: launcher.y }],
  });
  pushEvent(match, { type: "launchOffense", playerId: player.id, x, y });
  return { ok: true, kind: "offense" };
}

function buyResearch(match, playerId, upgradeId) {
  if (match.phase !== "playing" && match.phase !== "intermission") {
    return { ok: false, reason: "closed" };
  }
  if (!C.UPGRADES[upgradeId]) return { ok: false, reason: "unknown" };
  const player = match.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, reason: "missing" };
  const cost = upgradeCost(player, upgradeId);
  if (!Number.isFinite(cost)) return { ok: false, reason: "maxed" };
  if (player.researchPoints < cost) return { ok: false, reason: "cost" };
  player.researchPoints -= cost;
  player.research[upgradeId] += 1;
  pushEvent(match, { type: "upgrade", playerId, upgradeId, tier: player.research[upgradeId] });
  return { ok: true };
}

function moveMissiles(match, dt) {
  const remain = [];
  for (const missile of match.missiles) {
    missile.age = (missile.age || 0) + dt;
    const dx = missile.tx - missile.x;
    const dy = missile.ty - missile.y;
    const d = Math.hypot(dx, dy);
    const step = missile.speed * dt;
    if (d <= step || d < 0.8) {
      missile.x = missile.tx;
      missile.y = missile.ty;
      detonate(match, missile);
    } else {
      missile.x += (dx / d) * step;
      missile.y += (dy / d) * step;
      missile.trail.push({ x: missile.x, y: missile.y });
      if (missile.trail.length > 28) missile.trail.shift();
      remain.push(missile);
    }
  }
  match.missiles = remain;
}

function detonate(match, missile) {
  if (missile.kind === "defense") {
    const owner = match.players.find((p) => p.id === missile.ownerId);
    match.explosions.push({
      id: uid("e"),
      kind: "defense",
      ownerId: missile.ownerId,
      x: missile.tx,
      y: missile.ty,
      age: 0,
      life: C.EXPLOSION_LIFE,
      maxRadius: owner ? blastRadius(owner) : C.DEFENSE_BLAST_RADIUS,
      hitIds: new Set(),
    });
    pushEvent(match, { type: "defenseBoom", x: missile.tx, y: missile.ty });
  } else {
    match.explosions.push({
      id: uid("e"),
      kind: "offense",
      ownerId: missile.ownerId,
      x: missile.tx,
      y: missile.ty,
      age: 0,
      life: 0.34,
      maxRadius: C.OFFENSE_IMPACT_RADIUS,
      hitIds: new Set(),
    });
    applyOffenseImpact(match, missile);
    pushEvent(match, { type: "offenseBoom", x: missile.tx, y: missile.ty });
  }
}

function applyOffenseImpact(match, missile) {
  for (const player of match.players) {
    for (const structure of player.structures) {
      if (!structure.alive) continue;
      if (dist(structure.x, structure.y, missile.tx, missile.ty) <= C.OFFENSE_IMPACT_RADIUS + C.STRUCTURE_HIT_RADIUS) {
        destroyStructure(match, structure, missile.ownerId);
      }
    }
  }
}

function explosionRadius(explosion) {
  const t = clamp(explosion.age / explosion.life, 0, 1);
  const wave = t < 0.4 ? t / 0.4 : 1 - (t - 0.4) / 0.6;
  return explosion.maxRadius * Math.max(0.12, wave);
}

function updateExplosions(match, dt) {
  const liveMissiles = [];
  const intercepted = new Set();

  for (const explosion of match.explosions) {
    explosion.age += dt;
    if (explosion.kind !== "defense") continue;
    const radius = explosionRadius(explosion);
    for (const missile of match.missiles) {
      if (intercepted.has(missile.id)) continue;
      if (dist(missile.x, missile.y, explosion.x, explosion.y) <= radius + C.MISSILE_HIT_RADIUS) {
        intercepted.add(missile.id);
        const defender = match.players.find((p) => p.id === explosion.ownerId);
        if (defender && missile.ownerId !== defender.id) {
          defender.score += C.SCORE_INTERCEPT;
        }
        spawnBurst(match, missile.x, missile.y, "#ffffff", 8);
        pushEvent(match, {
          type: "intercept",
          x: missile.x,
          y: missile.y,
          defenderId: explosion.ownerId,
          ownerId: missile.ownerId,
        });
      }
    }
  }

  for (const missile of match.missiles) {
    if (!intercepted.has(missile.id)) liveMissiles.push(missile);
  }
  match.missiles = liveMissiles;
  match.explosions = match.explosions.filter((e) => e.age < e.life);
}

function updateParticles(match, dt) {
  for (const p of match.particles) {
    p.life -= dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.96;
    p.vy *= 0.96;
  }
  match.particles = match.particles.filter((p) => p.life > 0);
}

function tickReloads(match, dt) {
  for (const player of match.players) {
    for (const structure of player.structures) {
      if (structure.reload > 0) structure.reload = Math.max(0, structure.reload - dt);
    }
  }
}

function tick(match, dt) {
  if (match.phase === "playing") {
    match.elapsed += dt;
    match.timeLeft = Math.max(0, C.ROUND_SECONDS - match.elapsed);
    match.researchClock += dt;
    if (match.researchClock >= C.RESEARCH_INTERVAL) {
      match.researchClock -= C.RESEARCH_INTERVAL;
      awardResearch(match);
    }
    if (match.finalTwo) match.duelRamp += dt;
    if (match.banner && match.elapsed >= match.banner.until) match.banner = null;
    tickReloads(match, dt);
    moveMissiles(match, dt);
    updateExplosions(match, dt);
    updateParticles(match, dt);
    if (match.timeLeft <= 0) endRound(match);
  } else if (match.phase === "intermission" || match.phase === "matchover") {
    match.timeLeft = Math.max(0, match.timeLeft - dt);
    updateParticles(match, dt);
  }
  return match;
}

function publicResearch(match, viewerId, player) {
  if (player.id === viewerId || match.round >= 2 || match.phase === "matchover") {
    return { ...player.research };
  }
  return null;
}

function snapshot(match, viewerId) {
  return {
    phase: match.phase,
    round: match.round,
    timeLeft: match.timeLeft,
    elapsed: match.elapsed,
    finalTwo: match.finalTwo,
    fireRate: fireRateMultiplier(match),
    banner: match.banner,
    ringRadius: match.ringRadius,
    scoreGoal: match.settings.scoreGoal,
    winnerIds: match.winnerIds,
    players: match.players.map((p) => ({
      id: p.id,
      callsign: p.callsign,
      color: p.color,
      index: p.index,
      angle: p.angle,
      isBot: p.isBot,
      score: p.score,
      researchPoints: p.id === viewerId ? p.researchPoints : undefined,
      research: publicResearch(match, viewerId, p),
      eliminated: p.eliminated,
      ammo: p.id === viewerId || match.finalTwo ? p.ammo : undefined,
      dome: p.dome,
      structures: p.structures.map((s) => ({
        id: s.id,
        kind: s.kind,
        x: s.x,
        y: s.y,
        alive: s.alive,
        reload: p.id === viewerId ? s.reload : undefined,
      })),
    })),
    missiles: match.missiles.map((m) => snapshotMissile(match, m, viewerId)).filter(Boolean),
    explosions: match.explosions.map((e) => ({
      id: e.id,
      kind: e.kind,
      ownerId: e.ownerId,
      x: e.x,
      y: e.y,
      age: e.age,
      life: e.life,
      maxRadius: e.maxRadius,
      radius: explosionRadius(e),
    })),
    particles: match.particles.slice(-80),
    events: match.events.slice(-12),
    you: viewerId,
  };
}

function serializeSeats(match) {
  return match.players.map((p) => ({
    id: p.id,
    callsign: p.callsign,
    isBot: p.isBot,
    connected: p.connected,
    score: p.score,
    researchPoints: p.researchPoints,
    research: { ...p.research },
  }));
}

return {
  createMatch,
  rebuildRound,
  tick,
  fire,
  buyResearch,
  snapshot,
  serializeSeats,
  pointInDome,
  missileVisibility,
  upgradeCost,
  livingPlayers,
  ringRadius,
  domeRadius,
  sectorHalfAngle,
  fireRateMultiplier,
  C,
};
});
