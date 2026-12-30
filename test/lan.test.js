"use strict";

const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const dgram = require("dgram");
const Lan = require("../shared/lan");
const { createBeacon } = require("../server/beacon");
const { createGameRoom } = require("../server/room");
const Uuid = require("../shared/uuid");
const game = require("../server/game");

describe("uuid helper", () => {
  it("returns a UUID even when crypto.randomUUID is missing", () => {
    const id = Uuid.fallbackUuid();
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(typeof Uuid.randomUUID(), "string");
  });
});

describe("LAN beacon protocol", () => {
  it("encodes and parses the mmc-host packet", () => {
    const raw = Lan.encodeBeacon({
      id: "host-1",
      hostName: "NOVA",
      port: 8788,
      players: 2,
      maxPlayers: 8,
      targetScore: 1500,
      status: "lobby",
      ts: 123,
    });
    const parsed = Lan.parseBeacon(raw);
    assert.equal(parsed.type, "mmc-host");
    assert.equal(parsed.id, "host-1");
    assert.equal(parsed.hostName, "NOVA");
    assert.equal(parsed.port, 8788);
    assert.equal(parsed.targetScore, 1500);
  });

  it("expires stale hosts after the TTL", () => {
    const store = new Map();
    const beacon = Lan.parseBeacon(
      Lan.encodeBeacon({
        id: "host-2",
        hostName: "REX",
        port: 8788,
        players: 1,
        maxPlayers: 8,
        targetScore: 900,
        status: "lobby",
        ts: 1,
      })
    );
    Lan.rememberHost(store, beacon, "192.168.1.20", 1000);
    assert.equal(Lan.listHosts(store, 2000, 4500).length, 1);
    assert.equal(Lan.listHosts(store, 6000, 4500).length, 0);
  });
});

describe("UDP discovery", () => {
  let listener;
  let advertiser;

  after(() => {
    if (listener) listener.stop();
    if (advertiser) advertiser.stop();
  });

  it("broadcasts a beacon that a listener can discover", async () => {
    const udpPort = 41234;
    listener = createBeacon({
      udpPort,
      gamePort: 8788,
      ignoreLocal: false,
      ttlMs: 4500,
    });
    advertiser = createBeacon({
      udpPort,
      gamePort: 8788,
      ignoreLocal: false,
      extraTargets: ["127.0.0.1"],
      getBeacon: () => ({
        type: "mmc-host",
        id: "udp-host",
        hostName: "LANHOST",
        port: 8788,
        players: 1,
        maxPlayers: 8,
        targetScore: 1500,
        status: "lobby",
      }),
    });
    await listener.startListening();
    await advertiser.startAdvertising();
    advertiser.sendBeacon();
    const found = await new Promise((resolve) => {
      const started = Date.now();
      const timer = setInterval(() => {
        const hosts = listener.listHosts();
        if (hosts.some((h) => h.id === "udp-host" || h.hostName === "LANHOST")) {
          clearInterval(timer);
          resolve(hosts);
        } else if (Date.now() - started > 2500) {
          clearInterval(timer);
          resolve(hosts);
        }
      }, 50);
    });
    assert.ok(found.some((h) => h.hostName === "LANHOST" && h.port === 8788));
  });

  it("lets two local processes share UDP 41234", async () => {
    const a = createBeacon({ udpPort: 41234, ignoreLocal: false });
    const b = createBeacon({ udpPort: 41234, ignoreLocal: false });
    await a.startListening();
    await b.startListening();
    a.stop();
    b.stop();
  });
});

describe("runtime-agnostic GameRoom", () => {
  it("hosts, accepts fire, and snapshots without Node-only sockets", () => {
    const inbox = [];
    const room = createGameRoom({
      port: 8788,
      send(clientId, msg) {
        inbox.push({ clientId, msg });
      },
    });
    room.addClient("host");
    room.handleMessage("host", { type: "host", callsign: "NOVA" });
    room.addClient("guest");
    room.handleMessage("guest", { type: "join", callsign: "REX" });
    room.handleMessage("host", { type: "settings", bots: 0 });
    room.handleMessage("host", { type: "start" });
    const lobby = room.getLobby();
    assert.equal(lobby.phase, "playing");
    const hostPlayer = lobby.players.find((p) => p.callsign === "NOVA");
    const matchState = inbox.find((item) => item.msg.type === "state" && item.clientId === "host");
    assert.ok(matchState);
    const me = matchState.msg.state.players.find((p) => p.id === hostPlayer.id);
    const snapshotsBeforeRejectedInput = inbox.filter(
      (item) => item.clientId === "host" && item.msg.type === "state"
    ).length;
    room.handleMessage("host", { type: "fire", x: Number.NaN, y: me.dome.y });
    assert.equal(
      inbox.filter((item) => item.clientId === "host" && item.msg.type === "state").length,
      snapshotsBeforeRejectedInput,
      "rejected input must not trigger a full state broadcast"
    );
    room.handleMessage("host", { type: "fire", x: me.dome.x + 6000, y: me.dome.y });
    assert.equal(
      inbox.filter((item) => item.clientId === "host" && item.msg.type === "state").length,
      snapshotsBeforeRejectedInput,
      "out-of-world targets must not trigger a snapshot"
    );
    room.handleMessage("host", { type: "fire", x: me.dome.x, y: me.dome.y });
    assert.equal(
      inbox.filter((item) => item.clientId === "host" && item.msg.type === "state").length,
      snapshotsBeforeRejectedInput + 1,
      "accepted input should still be reflected immediately"
    );
    room.tickOnce(1 / 30);
    const beacon = room.getBeacon(8788);
    assert.equal(beacon.type, "mmc-host");
    assert.equal(beacon.port, 8788);
    room.stop();
    assert.equal(typeof game.createMatch, "function");
  });
});


describe("fixed-step room simulation", () => {
  it("caps catch-up work after a delayed timer callback", () => {
    const inbox = [];
    let clock = 0;
    let timerCallback = null;
    const room = createGameRoom({
      port: 8788,
      clockNow: () => clock,
      setInterval(callback) {
        timerCallback = callback;
        return { unref() {} };
      },
      clearInterval() {},
      send(clientId, msg) {
        inbox.push({ clientId, msg });
      },
    });
    room.addClient("host");
    room.handleMessage("host", { type: "host", callsign: "NOVA" });
    room.addClient("guest");
    room.handleMessage("guest", { type: "join", callsign: "REX" });
    room.handleMessage("host", { type: "settings", bots: 0 });
    room.handleMessage("host", { type: "start" });

    const before = inbox.filter((item) => item.clientId === "host" && item.msg.type === "state").at(-1).msg.state.timeLeft;
    clock = 1000;
    timerCallback();
    const after = inbox.filter((item) => item.clientId === "host" && item.msg.type === "state").at(-1).msg.state.timeLeft;
    assert.ok(Math.abs((before - after) - 4 / 30) < 0.001, "a one-second stall should be capped at five simulation steps (the latest 15 Hz snapshot is step four)");
    room.stop();
  });
});
