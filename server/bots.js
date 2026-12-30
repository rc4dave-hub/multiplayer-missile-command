(function (root, factory) {
  const gameApi =
    (typeof module === "object" && module.exports && typeof require === "function"
      ? require("./game")
      : null) || (root && root.MMCGame);
  const api = factory(gameApi);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MMCBots = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (gameApi) {
  "use strict";

  const pointInDome = function (player, x, y) {
    return gameApi.pointInDome(player, x, y);
  };
  const livingPlayers = function (match) {
    return gameApi.livingPlayers(match);
  };

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function threatFor(match, bot) {
  let best = null;
  let bestScore = Infinity;
  for (const missile of match.missiles) {
    if (missile.kind !== "offense") continue;
    if (missile.ownerId === bot.id) continue;
    const inDome = pointInDome(bot, missile.x, missile.y);
    if ((missile.stealth || 0) >= 3 && !inDome) continue;
    const targetsOwn = bot.structures.some(
      (s) => s.alive && Math.hypot(s.x - missile.tx, s.y - missile.ty) < 28
    );
    if (!targetsOwn && !inDome) continue;
    const eta = Math.hypot(missile.tx - missile.x, missile.ty - missile.y);
    if (eta < bestScore) {
      bestScore = eta;
      best = missile;
    }
  }
  return best;
}

function defendPoint(bot, missile) {
  const lead = 0.18;
  const dx = missile.tx - missile.x;
  const dy = missile.ty - missile.y;
  const d = Math.hypot(dx, dy) || 1;
  let x = missile.x + (dx / d) * missile.speed * lead;
  let y = missile.y + (dy / d) * missile.speed * lead;
  if (!pointInDome(bot, x, y)) {
    x = missile.x;
    y = missile.y;
  }
  if (!pointInDome(bot, x, y)) {
    x = bot.dome.x + bot.dome.inwardX * 18;
    y = bot.dome.y + bot.dome.inwardY * 18;
  }
  return { x, y };
}

function offenseTarget(match, bot) {
  const enemies = livingPlayers(match).filter((p) => p.id !== bot.id);
  if (!enemies.length) return null;
  const enemy = pick(enemies);
  const live = enemy.structures.filter((s) => s.alive);
  if (!live.length) return null;
  const cities = live.filter((s) => s.kind === "city");
  const target = cities.length && Math.random() < 0.7 ? pick(cities) : pick(live);
  return {
    x: target.x + (Math.random() - 0.5) * 18,
    y: target.y + (Math.random() - 0.5) * 18,
  };
}

function chooseResearch(bot) {
  const order = ["fasterTurret", "widerBlast", "fasterMissiles", "stealthMissiles"];
  for (const id of order) {
    if ((bot.research[id] || 0) < 3) return id;
  }
  return null;
}

function thinkBots(match, api) {
  if (match.phase !== "playing") {
    if (match.phase === "intermission") {
      for (const bot of match.players.filter((p) => p.isBot)) {
        const upgrade = chooseResearch(bot);
        if (upgrade) api.buyResearch(match, bot.id, upgrade);
      }
    }
    return;
  }

  for (const bot of match.players) {
    if (!bot.isBot || bot.eliminated) continue;
    bot._think = (bot._think || 0) - 1 / 30;
    if (bot._think > 0) continue;
    bot._think = 0.85 + Math.random() * 0.7;

    const turret = bot.structures.find((s) => s.kind === "turret");
    const threat = threatFor(match, bot);
    if (threat && turret && turret.alive && bot.ammo > 0 && turret.reload <= 0) {
      const aim = defendPoint(bot, threat);
      api.fire(match, bot.id, aim.x, aim.y);
      continue;
    }

    if (Math.random() < 0.48) {
      const target = offenseTarget(match, bot);
      if (target) api.fire(match, bot.id, target.x, target.y);
    }

    if (bot.researchPoints > 0 && Math.random() < 0.35) {
      const upgrade = chooseResearch(bot);
      if (upgrade) api.buyResearch(match, bot.id, upgrade);
    }
  }
}

return { thinkBots };
});
