(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MMC = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const PLAYER_COLORS = [
    "#3cf0ff",
    "#ff4fd8",
    "#ffe14a",
    "#7cff6b",
    "#ff8a3c",
    "#b388ff",
    "#ff5d6c",
    "#6ea8ff",
  ];

  const SCORE_GOALS = [900, 1500, 2000, 3000, 4000];

  const UPGRADES = {
    fasterMissiles: {
      id: "fasterMissiles",
      tree: "offense",
      name: "Faster Missiles",
      short: "SPD",
      tiers: ["+20% speed", "+40% speed", "+60% speed"],
    },
    stealthMissiles: {
      id: "stealthMissiles",
      tree: "offense",
      name: "Stealth Missiles",
      short: "STL",
      tiers: ["Brief fading tail", "Faint blips in flight", "Invisible until dome"],
    },
    fasterTurret: {
      id: "fasterTurret",
      tree: "defense",
      name: "Faster Turret",
      short: "ROF",
      tiers: ["+10% rate", "+20% rate", "+30% rate"],
    },
    widerBlast: {
      id: "widerBlast",
      tree: "defense",
      name: "Wider Turret Blast",
      short: "RAD",
      tiers: ["+15% radius", "+30% radius", "+50% radius"],
    },
  };

  const UPGRADE_ORDER = [
    "fasterMissiles",
    "stealthMissiles",
    "fasterTurret",
    "widerBlast",
  ];

  const STEALTH_L1_TAIL_SECONDS = 0.52;
  const STEALTH_L2_TAIL_SECONDS = 0.2;
  const STEALTH_L1_TAIL_POINTS = 6;
  const STEALTH_L2_TAIL_POINTS = 3;
  const STEALTH_TERMINAL_TRAIL = 8;

  function angleDelta(a, b) {
    let d = a - b;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }

  function pointInDome(player, x, y) {
    if (!player || !player.dome) return false;
    const dx = x - player.dome.x;
    const dy = y - player.dome.y;
    if (Math.hypot(dx, dy) > player.dome.radius) return false;
    const pointAngle = Math.atan2(y, x);
    return Math.abs(angleDelta(pointAngle, player.angle)) <= player.dome.halfAngle;
  }

  function missileAge(missile) {
    return Number.isFinite(missile && missile.age) ? missile.age : 0;
  }

  function stealthView(missile, viewerId, viewer) {
    const own = !!(missile && missile.ownerId === viewerId);
    const stealth = !missile || missile.kind === "defense" ? 0 : missile.stealth || 0;
    const inDome = !!(viewer && missile && pointInDome(viewer, missile.x, missile.y));
    if (own) {
      return { include: true, own: true, inDome, mode: stealth > 0 ? "own" : "full", stealth };
    }
    if (!missile || missile.kind !== "offense" || stealth <= 0) {
      return { include: true, own: false, inDome, mode: "full", stealth };
    }
    if (inDome) {
      return { include: true, own: false, inDome: true, mode: "revealed", stealth };
    }
    if (stealth === 1) {
      return { include: true, own: false, inDome: false, mode: "l1", stealth };
    }
    if (stealth === 2) {
      return { include: true, own: false, inDome: false, mode: "l2", stealth };
    }
    return { include: false, own: false, inDome: false, mode: "hidden", stealth };
  }

  function visibleTrail(missile, view) {
    const trail = (missile && missile.trail) || [];
    if (!view || view.mode === "full" || view.mode === "own") return trail;
    if (view.mode === "revealed") return trail.slice(-STEALTH_TERMINAL_TRAIL);
    const age = missileAge(missile);
    if (view.mode === "l1") {
      return age < STEALTH_L1_TAIL_SECONDS ? trail.slice(-STEALTH_L1_TAIL_POINTS) : [];
    }
    if (view.mode === "l2") {
      return age < STEALTH_L2_TAIL_SECONDS ? trail.slice(-STEALTH_L2_TAIL_POINTS) : [];
    }
    return [];
  }

  return {
    TICK_HZ: 30,
    SNAPSHOT_HZ: 15,
    ROUND_SECONDS: 240,
    RESEARCH_INTERVAL: 30,
    INTERMISSION_SECONDS: 6,
    MATCH_END_SECONDS: 10,
    FINAL_TWO_BANNER_SECONDS: 1,
    MIN_PLAYERS: 2,
    MAX_PLAYERS: 8,
    CITIES_PER_PLAYER: 4,
    OFFENSE_LAUNCHERS: 2,
    DEFENSE_AMMO: 28,
    SCORE_INTERCEPT: 10,
    SCORE_CITY: 100,
    SCORE_LAUNCHER: 75,
    SCORE_GOALS,
    DEFAULT_SCORE_GOAL: 1500,
    PLAYER_COLORS,
    UPGRADES,
    UPGRADE_ORDER,
    UPGRADE_COSTS: [1, 2, 3],
    OFFENSE_SPEED: 155,
    DEFENSE_SPEED: 245,
    OFFENSE_RELOAD: 1.12,
    DEFENSE_RELOAD: 0.52,
    EXPLOSION_LIFE: 0.58,
    DEFENSE_BLAST_RADIUS: 26,
    OFFENSE_IMPACT_RADIUS: 16,
    MISSILE_HIT_RADIUS: 7,
    STRUCTURE_HIT_RADIUS: 11,
    CALLSIGN_MIN: 2,
    CALLSIGN_MAX: 16,
    BEACON_UDP_PORT: 41234,
    BEACON_INTERVAL_MS: 1000,
    BEACON_TTL_MS: 4500,
    DEFAULT_GAME_PORT: 8788,
    MAX_TARGET_COORDINATE: 5000,
    BEACON_TYPE: "mmc-host",
    STEALTH_L1_TAIL_SECONDS,
    STEALTH_L2_TAIL_SECONDS,
    STEALTH_L1_TAIL_POINTS,
    STEALTH_L2_TAIL_POINTS,
    STEALTH_TERMINAL_TRAIL,
    angleDelta,
    pointInDome,
    missileAge,
    stealthView,
    visibleTrail,
  };
});
