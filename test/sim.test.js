"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const game = require("../server/game");
const C = require("../shared/constants");

function seats(n) {
  return Array.from({ length: n }, (_, i) => ({
    id: `P${i + 1}`,
    callsign: `P${i + 1}`,
    isBot: false,
    connected: true,
  }));
}

function settings() {
  return { scoreGoal: 1500, round: 1 };
}

function simulate(match, seconds) {
  const steps = Math.ceil(seconds * 30);
  for (let i = 0; i < steps; i += 1) game.tick(match, 1 / 30);
}

describe("map scaling", () => {
  it("spaces more players on a larger ring", () => {
    assert.ok(game.ringRadius(8) > game.ringRadius(2));
    const match = game.createMatch(seats(4), settings());
    assert.equal(match.players.length, 4);
    for (const player of match.players) {
      assert.equal(player.structures.filter((s) => s.kind === "city").length, 4);
      assert.equal(player.structures.filter((s) => s.kind === "offense").length, 2);
      assert.equal(player.structures.filter((s) => s.kind === "turret").length, 1);
    }
  });
});

describe("combat and scoring", () => {
  it("fires defense inside the dome and offense outside", () => {
    const match = game.createMatch(seats(2), settings());
    const p = match.players[0];
    const inside = game.fire(match, p.id, p.dome.x, p.dome.y);
    assert.equal(inside.ok, true);
    assert.equal(inside.kind, "defense");
    const target = match.players[1].structures[0];
    const outside = game.fire(match, p.id, target.x, target.y);
    assert.equal(outside.ok, true);
    assert.equal(outside.kind, "offense");
  });

  it("awards city destruction points", () => {
    const match = game.createMatch(seats(2), settings());
    const attacker = match.players[0];
    const city = match.players[1].structures.find((s) => s.kind === "city");
    game.fire(match, attacker.id, city.x, city.y);
    simulate(match, 12);
    assert.equal(city.alive, false);
    assert.ok(attacker.score >= C.SCORE_CITY);
  });

  it("awards intercept points for another player's missile", () => {
    const match = game.createMatch(seats(2), settings());
    const attacker = match.players[0];
    const defender = match.players[1];
    const city = defender.structures.find((s) => s.kind === "city");
    game.fire(match, attacker.id, city.x, city.y);
    simulate(match, 0.4);
    const missile = match.missiles.find((m) => m.kind === "offense");
    assert.ok(missile);
    const aimX = missile.x + (missile.tx - missile.x) * 0.15;
    const aimY = missile.y + (missile.ty - missile.y) * 0.15;
    let entered = false;
    for (let i = 0; i < 400; i += 1) {
      game.tick(match, 1 / 30);
      const live = match.missiles.find((item) => item.kind === "offense");
      if (live && game.pointInDome(defender, live.x, live.y)) {
        const dx = live.tx - live.x;
        const dy = live.ty - live.y;
        const dist = Math.hypot(dx, dy) || 1;
        const lead = 0.7;
        let aimX = live.x + (dx / dist) * live.speed * lead;
        let aimY = live.y + (dy / dist) * live.speed * lead;
        if (!game.pointInDome(defender, aimX, aimY)) {
          aimX = live.x;
          aimY = live.y;
        }
        const shot = game.fire(match, defender.id, aimX, aimY);
        assert.equal(shot.ok, true);
        entered = true;
        break;
      }
    }
    assert.equal(entered, true);
    simulate(match, 3);
    assert.ok(defender.score >= C.SCORE_INTERCEPT);
    assert.equal(city.alive, true);
  });
});

describe("research upgrades", () => {
  function buyThroughTiers(match, playerId, upgradeId) {
    const player = match.players.find((p) => p.id === playerId);
    const costs = [1, 2, 3];
    for (let tier = 0; tier < 3; tier += 1) {
      player.researchPoints = costs[tier];
      assert.equal(game.upgradeCost(player, upgradeId), costs[tier]);
      const bought = game.buyResearch(match, playerId, upgradeId);
      assert.equal(bought.ok, true);
      assert.equal(player.research[upgradeId], tier + 1);
      assert.equal(player.researchPoints, 0);
    }
    player.researchPoints = 9;
    const maxed = game.buyResearch(match, playerId, upgradeId);
    assert.equal(maxed.ok, false);
    assert.equal(maxed.reason, "maxed");
    assert.equal(player.research[upgradeId], 3);
  }

  it("upgrades offense branches through levels 1, 2, and 3", () => {
    const match = game.createMatch(seats(2), settings());
    buyThroughTiers(match, "P1", "fasterMissiles");
    buyThroughTiers(match, "P1", "stealthMissiles");
  });

  it("upgrades defense branches through levels 1, 2, and 3", () => {
    const match = game.createMatch(seats(2), settings());
    buyThroughTiers(match, "P1", "fasterTurret");
    buyThroughTiers(match, "P1", "widerBlast");
  });

  it("refuses the next tier until the player can pay 1 then 2 then 3", () => {
    const match = game.createMatch(seats(2), settings());
    const player = match.players[0];
    player.researchPoints = 1;
    assert.equal(game.buyResearch(match, "P1", "fasterMissiles").ok, true);
    player.researchPoints = 1;
    const blocked = game.buyResearch(match, "P1", "fasterMissiles");
    assert.equal(blocked.ok, false);
    assert.equal(blocked.reason, "cost");
    assert.equal(player.research.fasterMissiles, 1);
    player.researchPoints = 2;
    assert.equal(game.buyResearch(match, "P1", "fasterMissiles").ok, true);
    assert.equal(player.research.fasterMissiles, 2);
    player.researchPoints = 3;
    assert.equal(game.buyResearch(match, "P1", "fasterMissiles").ok, true);
    assert.equal(player.research.fasterMissiles, 3);
  });

  it("hides enemy research in round 1 and reveals it in round 2", () => {
    const match = game.createMatch(seats(2), settings());
    match.players[1].research.fasterMissiles = 2;
    const r1 = game.snapshot(match, "P1");
    assert.equal(r1.players.find((p) => p.id === "P2").research, null);
    match.round = 2;
    const r2 = game.snapshot(match, "P1");
    assert.equal(r2.players.find((p) => p.id === "P2").research.fasterMissiles, 2);
  });
});

describe("elimination and final two", () => {
  it("eliminates a dark sector and pools leftover turret ammo", () => {
    const match = game.createMatch(seats(3), settings());
    const victim = match.players[2];
    victim.ammo = 9;
    const cities = victim.structures.filter((s) => s.kind === "city");
    const launchers = victim.structures.filter((s) => s.kind === "offense");
    cities.forEach((s) => {
      s.alive = false;
    });
    launchers[0].alive = false;
    game.fire(match, "P1", launchers[1].x, launchers[1].y);
    simulate(match, 14);
    assert.equal(victim.eliminated, true);
    assert.equal(match.finalTwo, true);
    assert.equal(match.players[0].ammo + match.players[1].ammo, C.DEFENSE_AMMO * 2 + 9);
    assert.ok(match.banner || match.elapsed > C.FINAL_TWO_BANNER_SECONDS);
  });
});

describe("research clock", () => {
  it("awards a research point every 30 seconds", () => {
    const match = game.createMatch(seats(2), settings());
    simulate(match, 30.1);
    assert.equal(match.players[0].researchPoints, 1);
    assert.equal(match.players[1].researchPoints, 1);
  });
});

describe("stealth missile visibility", () => {
  function grantStealth(match, playerId, level) {
    match.players.find((p) => p.id === playerId).research.stealthMissiles = level;
  }

  function fireAtCity(match, attacker, defender) {
    const city = defender.structures.find((s) => s.kind === "city");
    const shot = game.fire(match, attacker.id, city.x, city.y);
    assert.equal(shot.ok, true);
    assert.equal(shot.kind, "offense");
    return match.missiles.find((m) => m.kind === "offense" && m.ownerId === attacker.id);
  }

  function snapshotMissile(match, viewerId, missileId) {
    return game.snapshot(match, viewerId).missiles.find((m) => m.id === missileId) || null;
  }

  function domePoint(player, radiusScale) {
    return {
      x: player.dome.x + player.dome.inwardX * player.dome.radius * radiusScale,
      y: player.dome.y + player.dome.inwardY * player.dome.radius * radiusScale,
    };
  }

  function placeMissile(match, owner, target, stealth, point) {
    const missile = {
      id: `placed-${stealth}-${owner.id}`,
      kind: "offense",
      ownerId: owner.id,
      x: point.x,
      y: point.y,
      sx: owner.structures.find((s) => s.kind === "offense").x,
      sy: owner.structures.find((s) => s.kind === "offense").y,
      tx: target.x,
      ty: target.y,
      speed: C.OFFENSE_SPEED,
      stealth,
      age: 1.2,
      trail: [
        { x: point.x - 12, y: point.y - 8 },
        { x: point.x - 6, y: point.y - 4 },
        { x: point.x, y: point.y },
      ],
    };
    match.missiles.push(missile);
    return missile;
  }

  function advanceUntil(match, predicate, maxSteps = 500) {
    for (let i = 0; i < maxSteps; i += 1) {
      if (predicate()) return true;
      game.tick(match, 1 / 30);
    }
    return predicate();
  }

  it("uses the same dome check as defensive fire for boundary points", () => {
    const match = game.createMatch(seats(2), settings());
    const defender = match.players[1];
    const outside = domePoint(defender, 1.04);
    const inside = domePoint(defender, 0.92);
    assert.equal(game.pointInDome(defender, outside.x, outside.y), false);
    assert.equal(game.pointInDome(defender, inside.x, inside.y), true);
    assert.equal(C.pointInDome(defender, outside.x, outside.y), false);
    assert.equal(C.pointInDome(defender, inside.x, inside.y), true);
    const tapInside = game.fire(match, defender.id, inside.x, inside.y);
    assert.equal(tapInside.kind, "defense");
  });

  it("keeps Level 0 missiles fully visible to the defender outside and inside the dome", () => {
    const match = game.createMatch(seats(2), settings());
    const attacker = match.players[0];
    const defender = match.players[1];
    grantStealth(match, attacker.id, 0);
    const missile = fireAtCity(match, attacker, defender);
    simulate(match, 0.8);
    const live = match.missiles.find((m) => m.id === missile.id);
    assert.ok(live);
    assert.equal(game.pointInDome(defender, live.x, live.y), false);
    const outside = snapshotMissile(match, defender.id, missile.id);
    assert.ok(outside);
    assert.ok(outside.trail.length > 4);
    assert.equal(game.missileVisibility(match, live, defender.id).mode, "full");

    const entered = advanceUntil(match, () => {
      const current = match.missiles.find((m) => m.id === missile.id);
      return current && game.pointInDome(defender, current.x, current.y);
    });
    assert.equal(entered, true);
    const insideLive = match.missiles.find((m) => m.id === missile.id);
    const inside = snapshotMissile(match, defender.id, missile.id);
    assert.ok(inside);
    assert.equal(game.missileVisibility(match, insideLive, defender.id).mode, "full");
  });

  it("shows Level 1 with a brief tail, then reveals a terminal trail inside the dome", () => {
    const match = game.createMatch(seats(2), settings());
    const attacker = match.players[0];
    const defender = match.players[1];
    grantStealth(match, attacker.id, 1);
    const missile = fireAtCity(match, attacker, defender);
    simulate(match, 0.12);
    const early = match.missiles.find((m) => m.id === missile.id);
    assert.equal(game.missileVisibility(match, early, defender.id).mode, "l1");
    const earlySnap = snapshotMissile(match, defender.id, missile.id);
    assert.ok(earlySnap);
    assert.ok(earlySnap.trail.length >= 1);
    assert.ok(earlySnap.trail.length <= C.STEALTH_L1_TAIL_POINTS);

    simulate(match, 0.7);
    const faded = match.missiles.find((m) => m.id === missile.id);
    assert.ok(faded);
    assert.equal(game.pointInDome(defender, faded.x, faded.y), false);
    assert.ok(faded.age > C.STEALTH_L1_TAIL_SECONDS);
    const fadedSnap = snapshotMissile(match, defender.id, missile.id);
    assert.ok(fadedSnap);
    assert.equal(fadedSnap.trail.length, 0);
    assert.equal(snapshotMissile(match, attacker.id, missile.id).trail.length > 0, true);

    const entered = advanceUntil(match, () => {
      const current = match.missiles.find((m) => m.id === missile.id);
      return current && game.pointInDome(defender, current.x, current.y);
    });
    assert.equal(entered, true);
    const insideLive = match.missiles.find((m) => m.id === missile.id);
    assert.equal(game.missileVisibility(match, insideLive, defender.id).mode, "revealed");
    const insideSnap = snapshotMissile(match, defender.id, missile.id);
    assert.ok(insideSnap);
    assert.ok(insideSnap.trail.length > 0);
    assert.ok(insideSnap.trail.length <= C.STEALTH_TERMINAL_TRAIL);
  });

  it("shows Level 2 as a launch flash then blip-only trail until dome entry", () => {
    const match = game.createMatch(seats(2), settings());
    const attacker = match.players[0];
    const defender = match.players[1];
    grantStealth(match, attacker.id, 2);
    const missile = fireAtCity(match, attacker, defender);
    simulate(match, 0.08);
    const early = match.missiles.find((m) => m.id === missile.id);
    assert.equal(game.missileVisibility(match, early, defender.id).mode, "l2");
    const earlySnap = snapshotMissile(match, defender.id, missile.id);
    assert.ok(earlySnap.trail.length <= C.STEALTH_L2_TAIL_POINTS);

    simulate(match, 0.5);
    const cruising = match.missiles.find((m) => m.id === missile.id);
    assert.ok(cruising);
    assert.equal(game.pointInDome(defender, cruising.x, cruising.y), false);
    const cruiseSnap = snapshotMissile(match, defender.id, missile.id);
    assert.ok(cruiseSnap);
    assert.equal(cruiseSnap.trail.length, 0);
    assert.equal(cruiseSnap.x, cruising.x);
    assert.equal(cruiseSnap.y, cruising.y);

    const entered = advanceUntil(match, () => {
      const current = match.missiles.find((m) => m.id === missile.id);
      return current && game.pointInDome(defender, current.x, current.y);
    });
    assert.equal(entered, true);
    const insideLive = match.missiles.find((m) => m.id === missile.id);
    assert.equal(game.missileVisibility(match, insideLive, defender.id).mode, "revealed");
    assert.ok(snapshotMissile(match, defender.id, missile.id).trail.length > 0);
  });

  it("hides Level 3 from the defender outside the dome, keeps it visible to the attacker, and reveals it on dome entry", () => {
    const match = game.createMatch(seats(2), settings());
    const attacker = match.players[0];
    const defender = match.players[1];
    grantStealth(match, attacker.id, 3);
    const missile = fireAtCity(match, attacker, defender);
    simulate(match, 0.9);
    const live = match.missiles.find((m) => m.id === missile.id);
    assert.ok(live);
    assert.equal(game.pointInDome(defender, live.x, live.y), false);
    assert.equal(game.missileVisibility(match, live, defender.id).mode, "hidden");
    assert.equal(snapshotMissile(match, defender.id, missile.id), null);
    const own = snapshotMissile(match, attacker.id, missile.id);
    assert.ok(own);
    assert.equal(own.x, live.x);
    assert.equal(own.y, live.y);
    assert.ok(own.trail.length > 0);
    assert.equal(game.missileVisibility(match, live, attacker.id).mode, "own");

    const entered = advanceUntil(match, () => {
      const current = match.missiles.find((m) => m.id === missile.id);
      return current && game.pointInDome(defender, current.x, current.y);
    });
    assert.equal(entered, true);
    const insideLive = match.missiles.find((m) => m.id === missile.id);
    assert.equal(game.missileVisibility(match, insideLive, defender.id).mode, "revealed");
    const revealed = snapshotMissile(match, defender.id, missile.id);
    assert.ok(revealed);
    assert.equal(revealed.x, insideLive.x);
    assert.equal(revealed.y, insideLive.y);
  });

  it("reveals a Level 3 missile to whichever dome owner it is inside", () => {
    const match = game.createMatch(seats(3), settings());
    const attacker = match.players[0];
    const target = match.players[1];
    const passer = match.players[2];
    const city = target.structures.find((s) => s.kind === "city");
    const inPasserDome = domePoint(passer, 0.9);
    const outsideBoth = {
      x: (attacker.dome.x + target.dome.x) / 2,
      y: (attacker.dome.y + target.dome.y) / 2,
    };
    assert.equal(game.pointInDome(passer, inPasserDome.x, inPasserDome.y), true);
    assert.equal(game.pointInDome(target, inPasserDome.x, inPasserDome.y), false);
    assert.equal(game.pointInDome(target, outsideBoth.x, outsideBoth.y), false);
    assert.equal(game.pointInDome(passer, outsideBoth.x, outsideBoth.y), false);

    const hidden = placeMissile(match, attacker, city, 3, outsideBoth);
    assert.equal(snapshotMissile(match, target.id, hidden.id), null);
    assert.equal(snapshotMissile(match, passer.id, hidden.id), null);
    assert.ok(snapshotMissile(match, attacker.id, hidden.id));

    match.missiles = [];
    const crossing = placeMissile(match, attacker, city, 3, inPasserDome);
    assert.ok(snapshotMissile(match, passer.id, crossing.id));
    assert.equal(game.missileVisibility(match, crossing, passer.id).mode, "revealed");
    assert.equal(snapshotMissile(match, target.id, crossing.id), null);
    assert.ok(snapshotMissile(match, attacker.id, crossing.id));
  });

  it("keeps Level 3 intercept and impact physics identical to a visible missile", () => {
    const visible = game.createMatch(seats(2), settings());
    const stealthy = game.createMatch(seats(2), settings());
    grantStealth(stealthy, "P1", 3);
    const cityA = visible.players[1].structures.find((s) => s.kind === "city");
    const cityB = stealthy.players[1].structures.find((s) => s.kind === "city");
    game.fire(visible, "P1", cityA.x, cityA.y);
    game.fire(stealthy, "P1", cityB.x, cityB.y);
    simulate(visible, 0.6);
    simulate(stealthy, 0.6);
    const a = visible.missiles.find((m) => m.kind === "offense");
    const b = stealthy.missiles.find((m) => m.kind === "offense");
    assert.ok(a && b);
    assert.equal(a.x, b.x);
    assert.equal(a.y, b.y);

    const defender = stealthy.players[1];
    let entered = false;
    for (let i = 0; i < 400; i += 1) {
      game.tick(stealthy, 1 / 30);
      const live = stealthy.missiles.find((item) => item.kind === "offense");
      if (live && game.pointInDome(defender, live.x, live.y)) {
        const dx = live.tx - live.x;
        const dy = live.ty - live.y;
        const dist = Math.hypot(dx, dy) || 1;
        const lead = 0.7;
        let aimX = live.x + (dx / dist) * live.speed * lead;
        let aimY = live.y + (dy / dist) * live.speed * lead;
        if (!game.pointInDome(defender, aimX, aimY)) {
          aimX = live.x;
          aimY = live.y;
        }
        const shot = game.fire(stealthy, defender.id, aimX, aimY);
        assert.equal(shot.ok, true);
        entered = true;
        break;
      }
    }
    assert.equal(entered, true);
    simulate(stealthy, 3);
    assert.ok(defender.score >= C.SCORE_INTERCEPT);
    assert.equal(cityB.alive, true);

    const impact = game.createMatch(seats(2), settings());
    grantStealth(impact, "P1", 3);
    const city = impact.players[1].structures.find((s) => s.kind === "city");
    game.fire(impact, "P1", city.x, city.y);
    simulate(impact, 12);
    assert.equal(city.alive, false);
    assert.ok(impact.players[0].score >= C.SCORE_CITY);
  });
});
