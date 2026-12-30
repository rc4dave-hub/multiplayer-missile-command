(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.MMCLanProtocol = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const BEACON_TYPE = "mmc-host";
  const BEACON_UDP_PORT = 41234;
  const BEACON_INTERVAL_MS = 1000;
  const BEACON_TTL_MS = 4500;
  const DEFAULT_GAME_PORT = 8788;

  function encodeBeacon(info) {
    return JSON.stringify({
      type: BEACON_TYPE,
      id: String(info.id || ""),
      hostName: String(info.hostName || "HOST"),
      port: Number(info.port) || DEFAULT_GAME_PORT,
      players: Number(info.players) || 1,
      maxPlayers: Number(info.maxPlayers) || 8,
      targetScore: Number(info.targetScore) || 1500,
      status: String(info.status || "lobby"),
      ts: Number(info.ts) || Date.now(),
      address: info.address ? String(info.address) : undefined,
    });
  }

  function parseBeacon(raw) {
    let msg = raw;
    if (typeof raw === "string" || (typeof Buffer !== "undefined" && Buffer.isBuffer && Buffer.isBuffer(raw))) {
      try {
        msg = JSON.parse(String(raw));
      } catch (_) {
        return null;
      }
    }
    if (!msg || msg.type !== BEACON_TYPE || !msg.id) return null;
    const port = Number(msg.port);
    if (!Number.isFinite(port) || port <= 0) return null;
    return {
      type: BEACON_TYPE,
      id: String(msg.id),
      hostName: String(msg.hostName || "HOST"),
      port,
      players: Number(msg.players) || 1,
      maxPlayers: Number(msg.maxPlayers) || 8,
      targetScore: Number(msg.targetScore) || 1500,
      status: String(msg.status || "lobby"),
      ts: Number(msg.ts) || Date.now(),
      address: msg.address ? String(msg.address) : null,
    };
  }

  function hostKey(address, port, id) {
    return `${address}:${port}:${id}`;
  }

  function rememberHost(store, beacon, remoteAddress, now) {
    if (!beacon) return null;
    const address = remoteAddress || beacon.address;
    if (!address) return null;
    const seen = now || Date.now();
    const key = hostKey(address, beacon.port, beacon.id);
    const host = {
      id: beacon.id,
      lobbyId: beacon.id,
      name: `${beacon.hostName}'s Game`,
      host: beacon.hostName,
      hostName: beacon.hostName,
      players: beacon.players,
      maxPlayers: beacon.maxPlayers,
      targetScore: beacon.targetScore,
      scoreGoal: beacon.targetScore,
      status: beacon.status,
      phase: beacon.status,
      address,
      port: beacon.port,
      wsUrl: `ws://${address}:${beacon.port}/ws`,
      seen,
      ts: beacon.ts,
    };
    store.set(key, host);
    return host;
  }

  function pruneHosts(store, now, ttlMs) {
    const cutoff = (now || Date.now()) - (ttlMs || BEACON_TTL_MS);
    for (const [key, host] of store) {
      if (!host || host.seen < cutoff) store.delete(key);
    }
    return store;
  }

  function listHosts(store, now, ttlMs) {
    pruneHosts(store, now, ttlMs);
    return [...store.values()].sort((a, b) => String(a.hostName).localeCompare(String(b.hostName)));
  }

  function isPrivateIPv4(ip) {
    if (!ip || typeof ip !== "string") return false;
    if (ip.startsWith("10.")) return true;
    if (ip.startsWith("192.168.")) return true;
    if (ip.startsWith("127.")) return true;
    const m = ip.match(/^172\.(\d+)\./);
    if (m) {
      const n = Number(m[1]);
      return n >= 16 && n <= 31;
    }
    return false;
  }

  return {
    BEACON_TYPE,
    BEACON_UDP_PORT,
    BEACON_INTERVAL_MS,
    BEACON_TTL_MS,
    DEFAULT_GAME_PORT,
    encodeBeacon,
    parseBeacon,
    hostKey,
    rememberHost,
    pruneHosts,
    listHosts,
    isPrivateIPv4,
  };
});
