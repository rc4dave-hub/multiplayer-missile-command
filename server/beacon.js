"use strict";

const dgram = require("dgram");
const os = require("os");
const C = require("../shared/constants");

function lanAddresses() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const info of list || []) {
      if (info.family === "IPv4" && !info.internal) out.push(info.address);
    }
  }
  return out;
}

function createBeacon({ port, getLobbies, onRemoteHosts }) {
  const disabled = process.env.MMC_DISABLE_BEACON === "1";
  const remotes = new Map();
  let udp = null;
  let mdns = null;
  let timer = null;
  let mdnsTimer = null;

  function prune() {
    const now = Date.now();
    for (const [key, host] of remotes) {
      if (now - host.seen > C.BEACON_TTL_MS) remotes.delete(key);
    }
  }

  function remoteList() {
    prune();
    return [...remotes.values()].map((h) => ({
      lobbyId: h.lobbyId,
      name: h.name,
      host: h.host,
      players: h.players,
      maxPlayers: h.maxPlayers,
      phase: h.phase,
      origin: `http://${h.address}:${h.port}`,
      wsUrl: `ws://${h.address}:${h.port}/ws`,
      remote: true,
      address: h.address,
      port: h.port,
    }));
  }

  function emit() {
    if (onRemoteHosts) onRemoteHosts(remoteList());
  }

  function remember(msg, rinfo) {
    if (!msg || msg.game !== C.GAME_ID || !msg.lobbyId) return;
    const local = lanAddresses();
    if (local.includes(rinfo.address) && Number(msg.port) === Number(port)) return;
    const key = `${rinfo.address}:${msg.port}:${msg.lobbyId}`;
    remotes.set(key, {
      lobbyId: msg.lobbyId,
      name: msg.name,
      host: msg.host,
      players: msg.players,
      maxPlayers: msg.maxPlayers,
      phase: msg.phase,
      port: msg.port,
      address: rinfo.address,
      seen: Date.now(),
    });
    emit();
  }

  function advertise() {
    if (!udp) return;
    const lobbies = getLobbies();
    for (const lobby of lobbies) {
      const payload = Buffer.from(
        JSON.stringify({
          v: C.PROTOCOL,
          game: C.GAME_ID,
          lobbyId: lobby.lobbyId,
          name: lobby.name,
          host: lobby.host,
          players: lobby.players,
          maxPlayers: lobby.maxPlayers,
          phase: lobby.phase,
          port,
        })
      );
      try {
        udp.send(payload, 0, payload.length, C.BEACON_UDP_PORT, "255.255.255.255");
      } catch (_) {
        /* ignore transient send errors */
      }
    }
    prune();
    emit();
  }

  function startUdp() {
    udp = dgram.createSocket({ type: "udp4", reuseAddr: true });
    udp.on("error", (err) => {
      console.warn("[beacon] UDP error:", err.message);
    });
    udp.on("message", (buf, rinfo) => {
      try {
        remember(JSON.parse(buf.toString("utf8")), rinfo);
      } catch (_) {
        /* ignore malformed packets */
      }
    });
    udp.bind(C.BEACON_UDP_PORT, () => {
      try {
        udp.setBroadcast(true);
      } catch (err) {
        console.warn("[beacon] broadcast unavailable:", err.message);
      }
      console.log(`[beacon] UDP listening on ${C.BEACON_UDP_PORT}`);
    });
  }

  function startMdns() {
    let mdnsLib;
    try {
      mdnsLib = require("multicast-dns");
    } catch (err) {
      console.warn("[beacon] mDNS unavailable:", err.message);
      return;
    }
    try {
      mdns = mdnsLib();
    } catch (err) {
      console.warn("[beacon] mDNS start failed:", err.message);
      return;
    }

    const hostname = `${os.hostname().replace(/[^a-zA-Z0-9-]/g, "") || "mmc"}.local`;

    mdns.on("query", (query) => {
      const wants = (query.questions || []).some(
        (q) => q.name === C.MDNS_SERVICE || q.name === "_services._dns-sd._udp.local"
      );
      if (!wants) return;
      const lobbies = getLobbies();
      if (!lobbies.length) return;
      const answers = [
        {
          name: "_services._dns-sd._udp.local",
          type: "PTR",
          data: C.MDNS_SERVICE,
        },
      ];
      for (const lobby of lobbies) {
        const inst = `${lobby.name.replace(/\s+/g, "-")}._mmc._tcp.local`;
        answers.push({ name: C.MDNS_SERVICE, type: "PTR", data: inst });
        answers.push({
          name: inst,
          type: "SRV",
          data: { port, target: hostname, priority: 0, weight: 0 },
        });
        answers.push({
          name: inst,
          type: "TXT",
          data: [
            `lobbyId=${lobby.lobbyId}`,
            `host=${lobby.host}`,
            `players=${lobby.players}`,
            `phase=${lobby.phase}`,
            `port=${port}`,
          ],
        });
      }
      const addresses = lanAddresses();
      for (const address of addresses) {
        answers.push({ name: hostname, type: "A", data: address });
      }
      try {
        mdns.respond(answers);
      } catch (_) {
        /* ignore */
      }
    });

    mdns.on("response", (response) => {
      const records = [...(response.answers || []), ...(response.additionals || [])];
      const txts = records.filter((r) => r.type === "TXT" && String(r.name).includes("_mmc._tcp"));
      const as = records.filter((r) => r.type === "A");
      for (const txt of txts) {
        const fields = {};
        const parts = Array.isArray(txt.data) ? txt.data : [txt.data];
        for (const part of parts) {
          const text = Buffer.isBuffer(part) ? part.toString("utf8") : String(part);
          const eq = text.indexOf("=");
          if (eq > 0) fields[text.slice(0, eq)] = text.slice(eq + 1);
        }
        if (!fields.lobbyId) continue;
        const address = as[0] && as[0].data;
        if (!address) continue;
        remember(
          {
            game: C.GAME_ID,
            lobbyId: fields.lobbyId,
            name: String(txt.name).split(".")[0].replace(/-/g, " "),
            host: fields.host || "HOST",
            players: Number(fields.players || 1),
            maxPlayers: C.MAX_PLAYERS,
            phase: fields.phase || "lobby",
            port: Number(fields.port || port),
          },
          { address }
        );
      }
    });

    mdnsTimer = setInterval(() => {
      try {
        mdns.query({ questions: [{ name: C.MDNS_SERVICE, type: "PTR" }] });
      } catch (_) {
        /* ignore */
      }
    }, 2000);
  }

  function start() {
    if (disabled) {
      console.log("[beacon] disabled by MMC_DISABLE_BEACON");
      return;
    }
    try {
      startUdp();
    } catch (err) {
      console.warn("[beacon] UDP start failed:", err.message);
    }
    startMdns();
    timer = setInterval(advertise, C.BEACON_INTERVAL_MS);
  }

  function stop() {
    if (timer) clearInterval(timer);
    if (mdnsTimer) clearInterval(mdnsTimer);
    if (udp) {
      try {
        udp.close();
      } catch (_) {
        /* ignore */
      }
    }
    if (mdns) {
      try {
        mdns.destroy();
      } catch (_) {
        /* ignore */
      }
    }
  }

  return { start, stop, remoteList, lanAddresses };
}

module.exports = { createBeacon, lanAddresses };
