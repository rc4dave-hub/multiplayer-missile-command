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
  return { scoreGoal: 1500, catchUp: true, round: 1 };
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

describe("research and catch-up", () => {
  it("costs 1/2/3 and discounts last place when enabled", () => {
    const match = game.createMatch(seats(2), settings());
    match.players[0].score = 200;
    match.players[1].score = 10;
    match.players[1].researchPoints = 3;
    assert.equal(game.upgradeCost(match.players[1], match, "fasterMissiles"), 1);
    const bought = game.buyResearch(match, "P2", "fasterMissiles");
    assert.equal(bought.ok, true);
    assert.equal(match.players[1].research.fasterMissiles, 1);
    assert.equal(game.upgradeCost(match.players[1], match, "fasterMissiles"), 1);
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
