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
      tiers: ["Trail −1/3", "Trail −2/3", "Faint blips"],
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

  return {
    GAME_ID: "mmc",
    PROTOCOL: 1,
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
    BEACON_UDP_PORT: 41234,
    BEACON_INTERVAL_MS: 1000,
    BEACON_TTL_MS: 4000,
    MDNS_SERVICE: "_mmc._tcp.local",
    CALLSIGN_MIN: 2,
    CALLSIGN_MAX: 16,
  };
});
