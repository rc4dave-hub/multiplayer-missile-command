"use strict";

const dgram = require("dgram");
const os = require("os");
const Lan = require("../shared/lan");

function lanInterfaces() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const info of list || []) {
      const family = info.family === 4 || info.family === "IPv4";
      if (family && !info.internal) {
        out.push({
          address: info.address,
          netmask: info.netmask,
          broadcast: broadcastAddress(info.address, info.netmask),
        });
      }
    }
  }
  return out;
}

function lanAddresses() {
  return lanInterfaces().map((iface) => iface.address);
}

function broadcastAddress(address, netmask) {
  const ip = address.split(".").map(Number);
  const mask = String(netmask || "255.255.255.0")
    .split(".")
    .map(Number);
  if (ip.length !== 4 || mask.length !== 4) return "255.255.255.255";
  return ip.map((octet, i) => (octet & mask[i]) | (~mask[i] & 255)).join(".");
}

function createBeacon(options) {
  const opts = options || {};
  const udpPort = opts.udpPort || Lan.BEACON_UDP_PORT;
  const intervalMs = opts.intervalMs || Lan.BEACON_INTERVAL_MS;
  const ttlMs = opts.ttlMs || Lan.BEACON_TTL_MS;
  const hosts = new Map();
  let socket = null;
  let listenTimer = null;
  let advertiseTimer = null;
  let advertising = false;
  let getBeacon = opts.getBeacon || (() => null);
  const onHosts = opts.onHosts || function () {};
  const ignoreLocal = opts.ignoreLocal !== false;

  function emit() {
    Lan.pruneHosts(hosts, Date.now(), ttlMs);
    onHosts(Lan.listHosts(hosts, Date.now(), ttlMs));
  }

  function remember(buf, rinfo) {
    const beacon = Lan.parseBeacon(buf);
    if (!beacon) return;
    const address = (rinfo && rinfo.address) || beacon.address;
    if (!address) return;
    if (ignoreLocal && lanAddresses().includes(address) && Number(beacon.port) === Number(opts.gamePort)) {
      return;
    }
    Lan.rememberHost(hosts, beacon, address, Date.now());
    emit();
  }

  function sendBeacon() {
    if (!socket || !advertising) return;
    const info = getBeacon();
    if (!info) return;
    const addresses = lanAddresses();
    const payloadInfo = { ...info, ts: Date.now(), address: addresses[0] || info.address };
    const payload = Buffer.from(Lan.encodeBeacon(payloadInfo));
    const targets = new Set(["255.255.255.255"]);
    for (const iface of lanInterfaces()) {
      if (iface.broadcast) targets.add(iface.broadcast);
    }
    if (opts.extraTargets) {
      for (const target of opts.extraTargets) targets.add(target);
    }
    for (const target of targets) {
      try {
        socket.send(payload, 0, payload.length, udpPort, target);
      } catch (_) {
        /* ignore transient send errors */
      }
    }
  }

  function startSocket() {
    if (socket) return Promise.resolve();
    if (startSocket.pending) return startSocket.pending;
    startSocket.pending = new Promise((resolve, reject) => {
      const udp = dgram.createSocket({ type: "udp4", reuseAddr: true });
      udp.on("error", (err) => {
        if (!socket) {
          startSocket.pending = null;
          reject(err);
        }
      });
      udp.on("message", (buf, rinfo) => remember(buf, rinfo));
      udp.bind({ port: udpPort, address: "0.0.0.0", exclusive: false }, () => {
        try {
          udp.setBroadcast(true);
        } catch (_) {
          /* broadcast may be unavailable in some environments */
        }
        try {
          udp.setRecvBufferSize(256 * 1024);
        } catch (_) {
          /* ignore */
        }
        socket = udp;
        startSocket.pending = null;
        resolve();
      });
    });
    return startSocket.pending;
  }

  async function startListening() {
    await startSocket();
    if (!listenTimer) {
      listenTimer = setInterval(emit, Math.min(1000, ttlMs));
    }
    emit();
  }

  async function startAdvertising(nextGetBeacon) {
    if (typeof nextGetBeacon === "function") getBeacon = nextGetBeacon;
    await startListening();
    advertising = true;
    sendBeacon();
    if (!advertiseTimer) advertiseTimer = setInterval(sendBeacon, intervalMs);
  }

  function stopAdvertising() {
    advertising = false;
    if (advertiseTimer) {
      clearInterval(advertiseTimer);
      advertiseTimer = null;
    }
  }

  function stop() {
    stopAdvertising();
    if (listenTimer) {
      clearInterval(listenTimer);
      listenTimer = null;
    }
    if (socket) {
      try {
        socket.close();
      } catch (_) {
        /* ignore */
      }
      socket = null;
    }
    hosts.clear();
  }

  return {
    startListening,
    startAdvertising,
    stopAdvertising,
    stop,
    sendBeacon,
    listHosts: () => Lan.listHosts(hosts, Date.now(), ttlMs),
    lanAddresses,
    remember,
  };
}

module.exports = { createBeacon, lanAddresses, lanInterfaces, broadcastAddress };
